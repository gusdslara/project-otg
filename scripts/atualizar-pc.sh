#!/usr/bin/env bash
# Atualiza o Project OTG deste PC: guarda uma cópia, troca a versão, liga e confere. Se não ligar, volta sozinho.
# Uso, em cada PC: curl -fsSL https://raw.githubusercontent.com/gusdslara/project-otg/main/scripts/atualizar-pc.sh | bash
set -euo pipefail

fail() { echo "Erro: $*" >&2; exit 1; }

main() {
  if [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null 2>&1 || true; fi
  export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"
  local code config database before copy since argv runner logfile='' logsize=0
  value() { sed -n "s/^$1=\"\(.*\)\"$/\1/p" "$runner"; }
  if command -v systemctl >/dev/null && systemctl --user cat otg-host >/dev/null 2>&1; then
    argv="$(systemctl --user show otg-host -p ExecStart --value | sed -E 's/.*argv\[\]=([^;]*) ;.*/\1/')"
    code="$(systemctl --user show otg-host -p WorkingDirectory --value)"
    case "$argv" in */src/main.ts*) code="$(sed -E 's#.* ([^ ]+)/src/main\.ts .*#\1#' <<<"$argv")" ;; esac
    config="$(sed -E 's#.*src/main\.ts host ([^ ]+).*#\1#' <<<"$argv")"
    service() { systemctl --user "$1" otg-host; }
    log() { journalctl --user -u otg-host --since "@$since" --no-pager -o cat 2>/dev/null || true; }
  elif runner="$(command -v otg-host)"; then
    code="$(value REPO_DIR)"; config="$(value CONFIG_PATH)"; logfile="$(value LOG_FILE)"
    if [ -d "${PREFIX:-/usr}/var/service/otg-host" ] && command -v sv >/dev/null; then
      service() { if [ "$1" = stop ]; then sv down otg-host; else sv up otg-host; fi; }
      log() { sv status otg-host 2>/dev/null | grep -q '^run' && echo 'PC conectado ao intermediador (não conferido aqui; veja na tela)'; }
    else
      service() { otg-host "$1"; }
      log() { tail -c "+$((logsize + 1))" "$logfile" 2>/dev/null || true; }
    fi
  else fail 'não achei o serviço otg-host neste PC. Para instalar do zero, use scripts/install-host.sh.'; fi
  [ -d "$code/.git" ] || fail "a pasta do código não é um repositório git: $code"
  [ -f "$config" ] || fail "não achei a configuração: $config"
  command -v node >/dev/null || fail 'instale o Node.js 24 ou mais novo.'
  [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || fail "o Node.js daqui é $(node -v); precisa ser 24 ou mais novo."
  [ -z "$(git -C "$code" status --porcelain --untracked-files=no)" ] || fail "há arquivos do OTG mudados à mão em $code. Nada foi alterado."

  # Tudo o que pode dar errado sem parar o serviço vem primeiro.
  git -C "$code" fetch --quiet origin main
  before="$(git -C "$code" rev-parse HEAD)"
  git -C "$code" merge-base --is-ancestor HEAD origin/main || fail 'esta cópia tem commits próprios, fora da main. Nada foi alterado.'
  if [ "$before" = "$(git -C "$code" rev-parse origin/main)" ]; then echo 'Este PC já está na versão mais nova.'; return; fi
  database="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).database' "$config")"

  copy="$HOME/otg-antes-$(date +%Y%m%d-%H%M%S)"
  echo "Parando o serviço e guardando uma cópia em $copy"
  service stop || true
  ( umask 077; mkdir "$copy"; cp -a "$(dirname "$config")" "$copy/config"; for item in "$database"*; do if [ -e "$item" ]; then cp -a "$item" "$copy/"; fi; done; echo "$before" >"$copy/versao" )

  back() {
    trap - ERR
    echo 'Não deu certo. Voltando para a versão anterior.' >&2
    service stop || true
    git -C "$code" reset --quiet --hard "$before"; install || true
    service start || true
    fail "este PC continua na versão antiga. A cópia ficou em $copy"
  }
  install() {
    [ -z "${TERMUX_VERSION:-}" ] || return 0
    if command -v bun >/dev/null; then (cd "$code" && bun install --frozen-lockfile --production >/dev/null)
    else (cd "$code" && npm install --omit=dev --no-package-lock --no-audit --no-fund >/dev/null); fi
  }
  trap back ERR
  git -C "$code" merge --quiet --ff-only origin/main
  install
  since="$(date +%s)"; logsize="$(stat -c %s "$logfile" 2>/dev/null || echo 0)"
  service start
  trap - ERR

  echo 'Ligando e conferindo a conexão...'
  for _ in $(seq 1 45); do
    if log | grep -q 'PC conectado ao intermediador'; then
      echo "Pronto: versão $(git -C "$code" rev-parse --short HEAD). A cópia da anterior está em $copy"
      return
    fi
    sleep 2
  done
  log | tail -8 >&2
  back
}
main "$@"
