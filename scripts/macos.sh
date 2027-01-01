#!/bin/sh
# Monta o .pkg do macOS a partir do kit. Só roda num Mac, por causa do pkgbuild.
#   sh scripts/macos.sh <pasta com o kit e saída> arm64|x64
# Sem certificado da Apple, o pacote não é assinado: o macOS avisa ao abrir, como docs/instalacao.md explica.
set -eu
umask 022
here=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd) out=$(CDPATH='' cd -- "$1" && pwd) cpu=$2
version=$(cd "$here" && node scripts/versao.ts) work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/usr/local/lib/project-otg" "$work/usr/local/bin" "$work/Applications"
cp "$out/kit-$version-darwin-$cpu.tar.xz" "$work/usr/local/lib/project-otg/kit.tar.xz"
printf '%s\n' "$version" >"$work/usr/local/lib/project-otg/VERSAO"
cp "$here/deploy/pacotes/otg" "$work/usr/local/bin/otg"
cp "$here/deploy/macos/Project OTG.command" "$work/Applications/"
chmod 755 "$work/usr/local/bin/otg" "$work/Applications/Project OTG.command"
pkgbuild --root "$work" --identifier otg.project.server --version "$version" --install-location / "$out/project-otg-$version-macos-$cpu.pkg"
