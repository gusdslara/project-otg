#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${OTG_REPO_URL:-https://github.com/gusdslara/project-otg.git}"
INSTALL_DIR="${OTG_DIR:-$HOME/project-otg}"

case "$REPO_URL" in
  https://* | git@*) ;;
  *)
    echo "Erro: OTG_REPO_URL precisa usar HTTPS (https://) ou SSH (git@)." >&2
    exit 1
    ;;
esac

IS_TERMUX=0
if [ -n "${TERMUX_VERSION:-}" ] || [ -d "/data/data/com.termux" ]; then
  IS_TERMUX=1
fi

# Carrega NVM se existir e node não estiver no PATH (ou for antigo)
if [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null 2>&1 || true
fi

export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.bun/bin:$PATH"
if [ -n "${PREFIX:-}" ]; then
  export PATH="$PREFIX/bin:$PATH"
fi

echo "==> Instalando Project OTG Host..."

if [ "$IS_TERMUX" = "1" ]; then
  echo "==> Ambiente Termux detectado."
  MISSING_PKGS=""
  command -v curl >/dev/null 2>&1 || MISSING_PKGS="$MISSING_PKGS curl"
  command -v git >/dev/null 2>&1 || MISSING_PKGS="$MISSING_PKGS git"
  command -v node >/dev/null 2>&1 || MISSING_PKGS="$MISSING_PKGS nodejs"
  if [ -n "$MISSING_PKGS" ]; then
    echo "==> Instalando pacotes no Termux:$MISSING_PKGS"
    pkg update -y
    # shellcheck disable=SC2086
    pkg install -y $MISSING_PKGS
  fi
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Erro: git não encontrado. Instale git e tente novamente." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Erro: Node.js >= 24 não encontrado. Instale Node.js 24+ e tente novamente." >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "Erro: Node.js $(node -v) encontrado, mas o Project OTG requer Node.js >= 24." >&2
  exit 1
fi

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "==> Atualizando repositório em $INSTALL_DIR..."
  git -C "$INSTALL_DIR" fetch --quiet origin main
  git -C "$INSTALL_DIR" checkout --quiet main
  git -C "$INSTALL_DIR" pull --ff-only --quiet origin main || echo "Aviso: não foi possível dar pull automático (alterações locais?)."
else
  echo "==> Clonando Project OTG em $INSTALL_DIR..."
  git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
fi

if command -v claude >/dev/null 2>&1 && [ "$IS_TERMUX" = "0" ]; then
  echo "==> Claude Code detectado — instalando Claude Agent SDK..."
  (cd "$INSTALL_DIR" && if command -v bun >/dev/null 2>&1; then bun install --frozen-lockfile --production; else npm install --omit=dev --no-package-lock --no-audit --no-fund; fi) || echo "Aviso: falha ao instalar SDK opcional do Claude; Antigravity/Codex continuam funcionando."
else
  echo "==> Claude Code não detectado (ou ambiente Termux) — pulando SDK opcional do Claude."
  echo "    Antigravity (agy) e Codex funcionam sem nenhuma dependência npm!"
fi

echo "==> Executando assistente de configuração..."
exec node "$INSTALL_DIR/src/main.ts" setup "$@"
