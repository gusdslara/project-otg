#!/usr/bin/env bash
# O APK do servidor, assinado com a chave do projeto, que não fica no GitHub: por isso ele se monta aqui, com a caixa que o GitHub já provou.
#   bash scripts/apk-servidor.sh <número da execução no GitHub> <pasta de saída> [arm64|x64] [--anexar]
# --anexar põe o APK e a soma dele no rascunho da versão. Uma versão já publicada não muda. x64 serve só para o emulador.
set -euo pipefail
umask 077
[ "$#" -ge 2 ] || { echo 'Uso: bash scripts/apk-servidor.sh <execução> <pasta> [arm64|x64] [--anexar]' >&2; exit 2; }
here=$(cd "$(dirname "$0")/.." && pwd) run=$1; mkdir -p "$2"; out=$(cd "$2" && pwd); shift 2
cpu=arm64 attach=0
for option in "$@"; do case "$option" in arm64|x64) cpu=$option ;; --anexar) attach=1 ;; *) echo "Opção desconhecida: $option" >&2; exit 2 ;; esac; done
cd "$here"
version=$(node scripts/versao.ts); name=project-otg-$version-android-servidor-$cpu.apk
signing=${OTG_SIGNING_PROPERTIES:-$HOME/dev/keystores/project-otg/release.properties}
[ -f "$signing" ] || { echo "Falta a chave do projeto: $signing" >&2; exit 1; }
if [ "$attach" = 1 ]; then
  [ "$cpu" = arm64 ] || { echo 'Só o arm64 vai para a versão.' >&2; exit 1; }
  [ "$(gh release view "v$version" --json isDraft -q .isDraft)" = true ] || { echo "A versão v$version não é um rascunho: um arquivo publicado não muda." >&2; exit 1; }
  # A caixa tem de ser a desta versão, e não a de um commit qualquer.
  [ "$(gh run view "$run" --json headSha -q .headSha)" = "$(git rev-parse "v$version^{commit}")" ] || { echo "A execução $run não é a da v$version." >&2; exit 1; }
fi
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
gh run download "$run" -n "caixa-$cpu" -D "$work"
[ -f "$work/caixa-$version-$cpu.tar.gz" ] || { echo "A execução $run não montou a versão $version." >&2; exit 1; }
# Sai só pelo GitHub: o app não procura versão nova em outro endereço.
OTG_UPDATES_URL=none bash android/servidor.sh "$work" "$cpu" --release
built=$(find android/build/outputs/apk/server/release -name '*.apk')
signer=$(find "${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Android/Sdk}}/build-tools" -name apksigner | sort -V | tail -1)
said=$("$signer" verify --print-certs "$built") || { echo 'A assinatura não confere.' >&2; exit 1; }
case $said in *'CN=Project OTG local debug'*) echo 'Saiu com a chave de teste, e não com a do projeto.' >&2; exit 1 ;; esac
# Nada de quem compilou vai junto: nem a pasta pessoal, nem a máquina, nem o que está no arquivo da chave (senhas e endereços).
{ printf '%s\n' "$HOME/" "$(hostname)"; sed -n 's/^[[:space:]]*\(storePassword\|keyPassword\|updatesUrl\|defaultServer\|storeFile\)[[:space:]]*=[[:space:]]*//p' "$signing"; } | awk 'length($0) >= 6' | sort -u >"$work/proibido"
mkdir "$work/dentro"; unzip -q "$built" -d "$work/dentro"
if grep -raqFf "$work/proibido" "$work/dentro" || gzip -dc "$work/caixa-$version-$cpu.tar.gz" | grep -aFf "$work/proibido" >/dev/null; then echo 'O APK leva um dado desta máquina ou da chave. Nada foi guardado.' >&2; exit 1; fi
cp "$built" "$out/$name"; chmod 644 "$out/$name"
echo "$said" | grep 'SHA-256 digest' | head -1
(cd "$out" && sha256sum "$name")
[ "$attach" = 1 ] || exit 0
gh release download "v$version" -p SHA256SUMS -D "$work"
{ grep -vF "  $name" "$work/SHA256SUMS"; (cd "$out" && sha256sum "$name"); } >"$work/novo"; mv "$work/novo" "$work/SHA256SUMS"
gh release upload "v$version" "$out/$name" "$work/SHA256SUMS" --clobber
# O que está lá é o que saiu daqui.
mkdir "$work/la"; gh release download "v$version" -p SHA256SUMS -p "$name" -D "$work/la"
(cd "$work/la" && grep -F "  $name" SHA256SUMS | sha256sum -c - >/dev/null) || { echo 'O arquivo que ficou no GitHub não confere.' >&2; exit 1; }
echo "Anexado ao rascunho da v$version."
