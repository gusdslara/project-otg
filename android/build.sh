#!/usr/bin/env bash
# Compila os dois APKs (telefone e relógio). Uso: build.sh [--release] [--test]
# --companion é aceito por compatibilidade: a ponte com o relógio agora faz parte de todo build.
set -euo pipefail
cd "$(dirname "$0")"
export ANDROID_HOME="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Android/Sdk}}"
type=debug
tasks=()
for option in "$@"; do
  case "$option" in
    --release) type=release ;;
    --test) tasks+=(testPhoneDebugUnitTest testWearDebugUnitTest) ;;
    --companion) ;;
    *) echo "Opção desconhecida: $option" >&2; exit 2 ;;
  esac
done
build="$PWD/build"
mkdir -p "$build"
if [[ ! -f "$build/debug.keystore" ]]; then
  keytool -genkeypair -keystore "$build/debug.keystore" -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -validity 10000 -dname 'CN=Project OTG local debug'
fi
options=()
if [[ -n "${OTG_GRADLE_CACHE:-}" ]]; then options+=(--gradle-user-home "$OTG_GRADLE_CACHE"); fi
gradle "${options[@]}" --no-daemon "${tasks[@]}" "assemblePhone${type^}" "assembleWear${type^}"
suffix=""
if [[ "$type" == release ]]; then suffix=-release; fi
cp "$build/outputs/apk/phone/$type/project-otg-android-phone-$type.apk" "$build/project-otg-android$suffix.apk"
cp "$build/outputs/apk/wear/$type/project-otg-android-wear-$type.apk" "$build/project-otg-wear$suffix.apk"
ls -l "$build/project-otg-android$suffix.apk" "$build/project-otg-wear$suffix.apk"
