#!/usr/bin/env bash
# Compila o app que também é o servidor (applicationId otg.project.server), para um processador por vez.
#   bash android/servidor.sh <pasta com caixa-<versão>-<x64|arm64>.tar.gz> [arm64|x64] [--release]
# A caixa sai de scripts/caixa.sh. x64 serve para o emulador.
set -euo pipefail
cd "$(dirname "$0")"
[ "$#" -ge 1 ] || { echo 'Uso: bash android/servidor.sh <pasta com a caixa> [arm64|x64] [--release]' >&2; exit 2; }
folder="$(cd "$1" && pwd)"; shift
cpu=arm64 type=debug
for option in "$@"; do case "$option" in arm64|x64) cpu=$option ;; --release) type=release ;; *) echo "Opção desconhecida: $option" >&2; exit 2 ;; esac; done
case $cpu in arm64) abi=arm64-v8a ;; x64) abi=x86_64 ;; esac
version="$(node ../scripts/versao.ts)"
export ANDROID_HOME="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Android/Sdk}}" OTG_SERVER_ABI=$abi
rm -rf build/servidor; mkdir -p build/servidor/assets
cp "$folder/caixa-$version-$cpu.tar.gz" build/servidor/assets/caixa.bin
sh servidor/proot.sh build/servidor/jniLibs "$abi"
if [[ ! -f build/debug.keystore ]]; then
  keytool -genkeypair -keystore build/debug.keystore -storepass android -keypass android -alias androiddebugkey -keyalg RSA -validity 10000 -dname 'CN=Project OTG local debug'
fi
gradle --no-daemon ${OTG_GRADLE_ARGS:-} "assembleServer${type^}"
apk="$folder/project-otg-$version-android-servidor-$cpu$([ "$type" = release ] || echo -debug).apk"
cp build/outputs/apk/server/"$type"/*.apk "$apk"
echo "$apk"
