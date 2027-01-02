#!/bin/sh
# Compila o proot, que abre o Linux do servidor dentro do app sem root. O código vem de fora, com a soma escrita aqui.
#   sh android/servidor/proot.sh <pasta jniLibs de saída> arm64-v8a [x86_64]
# proot: GPL-2.0-or-later. talloc: LGPL-3.0-or-later. Os dois saem como programas à parte, não ligados ao código do app.
set -eu
PROOT=5.1.107.107 PROOT_SUM=a5281b98fc3780547bcc41aae3e620cff4be81126e1a11d1dab286b225e01ee0
TALLOC=2.6.0 TALLOC_SUM=26e4cfaaf37ef924b453079fcc08ef5deb612caf6579b11fe29ebedd6f60d93d
[ "$#" -ge 2 ] || { echo 'Uso: sh android/servidor/proot.sh <saída> arm64-v8a [x86_64]' >&2; exit 1; }
mkdir -p "$1"; out=$(CDPATH='' cd -- "$1" && pwd); shift
ndk=${ANDROID_NDK_HOME:-}
[ -n "$ndk" ] || ndk=$(ls -d "${ANDROID_HOME:-$HOME/Android/Sdk}"/ndk/* | sort -V | tail -n 1)
tools=$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
cd "$work"
curl -fsSL --proto '=https' -o proot.zip "https://github.com/termux/proot/archive/v$PROOT.zip"
curl -fsSL --proto '=https' -o talloc.tar.gz "https://www.samba.org/ftp/talloc/talloc-$TALLOC.tar.gz"
printf '%s  proot.zip\n%s  talloc.tar.gz\n' "$PROOT_SUM" "$TALLOC_SUM" | sha256sum -c - >/dev/null
unzip -q proot.zip; tar -xzf talloc.tar.gz
# O talloc é um arquivo só; o configure dele serve para sistemas sem o que o Android já tem.
mkdir talloc; cp "talloc-$TALLOC/talloc.c" "talloc-$TALLOC/talloc.h" talloc/
cat >talloc/replace.h <<'FIM'
#pragma once
#include <errno.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/types.h>
#include <unistd.h>
#ifndef MIN
#define MIN(a, b) ((a) < (b) ? (a) : (b))
#endif
#ifndef MAX
#define MAX(a, b) ((a) > (b) ? (a) : (b))
#endif
#define TALLOC_BUILD_VERSION_MAJOR 2
#define TALLOC_BUILD_VERSION_MINOR 6
#define TALLOC_BUILD_VERSION_RELEASE 0
/* O Android só a ganhou há pouco: o volatile impede o compilador de tirar a limpeza. */
static inline void *memset_explicit(void *at, int value, size_t size) { volatile unsigned char *p = at; while (size--) *p++ = (unsigned char)value; return at; }
#define HAVE_VA_COPY 1
#define HAVE_CONSTRUCTOR_ATTRIBUTE 1
#define _PUBLIC_ __attribute__((visibility("default")))
FIM
# A licença do proot vai junto do app; a do talloc está no aviso de terceiros.
mkdir -p "$out/../assets"; cp "proot-$PROOT/COPYING" "$out/../assets/proot-COPYING.txt"
for abi in "$@"; do
  case $abi in arm64-v8a) target=aarch64-linux-android ;; x86_64) target=x86_64-linux-android ;; *) echo "Não conheço $abi." >&2; exit 1 ;; esac
  cc=$tools/${target}30-clang
  rm -rf build; cp -R "proot-$PROOT" build
  "$cc" -O2 -Italloc -c talloc/talloc.c -o build/talloc.o
  "$tools/llvm-ar" rcs build/libtalloc.a build/talloc.o
  # Páginas de 16 KB: o Android 15 em diante as usa em aparelhos novos.
  make -s -C build/src -j"$(nproc)" proot CC="$cc" STRIP="$tools/llvm-strip" OBJCOPY="$tools/llvm-objcopy" OBJDUMP="$tools/llvm-objdump" PROOT_UNBUNDLE_LOADER=/otg \
    CPPFLAGS="-D_FILE_OFFSET_BITS=64 -D_GNU_SOURCE -I. -I$work/talloc -DARG_MAX=131072 -DVERSION=\\\"$PROOT\\\"" \
    LDFLAGS="-L$work/build -ltalloc -Wl,-z,noexecstack -Wl,-z,max-page-size=16384" >"$work/log" 2>&1 || { tail -n 30 "$work/log" >&2; exit 1; }
  mkdir -p "$out/$abi"
  # O instalador do Android só guarda como programa o que se chama lib*.so.
  cp build/src/proot "$out/$abi/libproot.so"; cp build/src/loader/loader "$out/$abi/libproot-loader.so"
  "$tools/llvm-strip" "$out/$abi/libproot.so"
done
