#!/usr/bin/env bash
# Instala nesta máquina o motor que transforma fala em texto, e texto em fala, sem chave e sem mandar o áudio para fora.
# Baixa cerca de 840 MB para ~/.local/share/otg-voz (ou OTG_VOICE_DIR) e confere o SHA-256 de cada arquivo.
# Pode rodar de novo: o que já está certo não é baixado outra vez, e um arquivo estragado é trocado.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="${OTG_VOICE_DIR:-$HOME/.local/share/otg-voz}"
FILES="${OTG_VOICE_FILES:-$HERE/voice-files.txt}"

fail() { echo "Erro: $*" >&2; exit 1; }

[ "$(uname -s)-$(uname -m)" = "Linux-x86_64" ] && [ -z "${TERMUX_VERSION:-}" ] || fail "o motor de voz só é instalado em Linux x86_64. Neste aparelho, use uma chave do Gemini ou da OpenAI em Ajustes."
for tool in curl tar sha256sum node; do command -v "$tool" >/dev/null 2>&1 || fail "$tool não encontrado. Instale e tente de novo."; done
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || fail "o Project OTG requer Node.js 24 ou mais novo."

umask 077
mkdir -p "$DIR"
exec 9>"$DIR/.instalando"
if command -v flock >/dev/null 2>&1; then flock -n 9 || fail "outra instalação da voz está em andamento."; fi
TMP="$(mktemp -d "$DIR/.baixando-XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

sum() { sha256sum "$1" | cut -d ' ' -f 1; }

while read -r hash target url; do
  case "$hash" in '' | \#*) continue ;; esac
  # De um pacote fica o SHA-256 dele ao lado do conteúdo; dos outros arquivos, confere o próprio conteúdo.
  case "$url" in
    *.tgz) [ "$(cat "$DIR/$target/.sha256" 2>/dev/null || true)" = "$hash" ] && { echo "==> Já instalado: $target"; continue; } ;;
    *) [ -f "$DIR/$target" ] && [ "$(sum "$DIR/$target")" = "$hash" ] && { echo "==> Já instalado: $target"; continue; } ;;
  esac
  echo "==> Baixando $target"
  # Enquanto falta trocar algo, o OTG não usa o motor.
  rm -f "$DIR/pronto"
  curl -fL --retry 3 --connect-timeout 20 --progress-bar -o "$TMP/arquivo" "$url" || fail "não foi possível baixar $url"
  [ "$(sum "$TMP/arquivo")" = "$hash" ] || fail "o arquivo de $url não confere com o SHA-256 esperado. Nada foi trocado."
  mkdir -p "$(dirname "$DIR/$target")"
  case "$url" in
    *.tgz)
      mkdir "$TMP/pacote"
      tar -xzf "$TMP/arquivo" -C "$TMP/pacote" --strip-components=1 --no-same-owner
      echo "$hash" > "$TMP/pacote/.sha256"
      rm -rf "${DIR:?}/$target"
      mv "$TMP/pacote" "$DIR/$target"
      ;;
    *) mv -f "$TMP/arquivo" "$DIR/$target" ;;
  esac
done < "$FILES"

echo "==> Conferindo se o motor abre nesta máquina..."
node "$HERE/../src/voice-local.ts" "$DIR" >/dev/null || { rm -f "$DIR/pronto"; fail "o motor foi baixado, mas não abre nesta máquina."; }
date -u +%Y-%m-%dT%H:%M:%SZ > "$DIR/pronto"

command -v ffmpeg >/dev/null 2>&1 || echo "Aviso: instale também o ffmpeg. Sem ele o OTG não lê o áudio gravado."
echo "==> Pronto. O ditado, os áudios anexados e a conversa por voz já funcionam nesta máquina. Para desligar, use Ajustes no OTG."
