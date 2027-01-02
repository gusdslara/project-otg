#!/usr/bin/env bash
# Atualiza o Project OTG desta máquina: guarda uma cópia, troca a versão, liga e confere. Se não ligar, volta sozinho, com o banco junto.
#   bash atualizar-pc.sh                    a versão mais nova (numa cópia do git, a ponta da main)
#   bash atualizar-pc.sh --version 1.2.3    uma versão publicada
#   bash atualizar-pc.sh --voltar [cópia]   desfaz a última atualização; o que foi escrito depois dela fica guardado à parte
#   bash atualizar-pc.sh --voltar --version 0.3.1   volta para uma versão certa, com a cópia do banco que serve para ela
#   bash atualizar-pc.sh --onde             diz como o OTG roda aqui e em que pasta está, sem mudar nada
# Com pipefail, "| grep -q" sai antes de quem escreve, e o que foi achado conta como falha: aqui o grep lê até o fim.
set -euo pipefail

fail() { echo "Erro: $*" >&2; exit 1; }

main() {
  local wanted='' undo=0 from='' where=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --version) [ $# -ge 2 ] || fail 'faltou a versão.'; wanted="${2#v}"; shift ;;
      --voltar) undo=1; if [ $# -ge 2 ] && [ "${2#--}" = "$2" ]; then from="${2%/}"; shift; fi ;;
      --onde) where=1 ;;
      *) fail "não conheço a opção $1. Use --version 1.2.3 ou --voltar." ;;
    esac
    shift
  done
  [ -z "$from" ] || [ -z "$wanted" ] || fail 'diga a cópia ou a versão, não as duas: a cópia já sabe a versão dela.'
  [[ -z "$wanted" || "$wanted" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || fail 'a versão tem de ser como 1.2.3.'

  if [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null 2>&1 || true; fi
  export PATH="$HOME/.local/bin:$HOME/.bun/bin:$HOME/.local/share/otg/node/bin:$PATH"
  local code config database state before target='' copy found since argv runner logfile='' logsize=0 kind=nenhum written=''
  if [ -z "${XDG_RUNTIME_DIR:-}" ] && [ -d "/run/user/$(id -u)" ]; then XDG_RUNTIME_DIR="/run/user/$(id -u)"; export XDG_RUNTIME_DIR; fi
  value() { sed -n "s/^$1=\"\(.*\)\"$/\1/p" "$runner"; }
  if command -v systemctl >/dev/null && systemctl --user cat otg-host >/dev/null 2>&1; then
    kind=systemd written="$HOME/.config/systemd/user/otg-host.service"
    argv="$(systemctl --user show otg-host -p ExecStart --value | sed -E 's/.*argv\[\]=([^;]*) ;.*/\1/')"
    code="$(systemctl --user show otg-host -p WorkingDirectory --value)"
    case "$argv" in */src/main.ts*) code="$(sed -E 's#.* ([^ ]+)/src/main\.ts .*#\1#' <<<"$argv")" ;; esac
    config="$(sed -E 's#.*src/main\.ts host ([^ ]+).*#\1#' <<<"$argv")"
    service() { systemctl --user "$1" otg-host; }
    log() { journalctl --user -u otg-host --since "@$since" --no-pager -o cat 2>/dev/null || true; }
  # Quem entrou por "su" pode não alcançar os próprios serviços: trocar a versão embaixo de um OTG ligado estragaria o banco.
  elif [ -f "$HOME/.config/systemd/user/otg-host.service" ] && [ -d /run/systemd/system ]; then fail "não consigo falar com os serviços de $(id -un). Entre com esse usuário por ssh, em vez de su, e rode de novo. Nada foi alterado."
  elif runner="$(command -v otg-host)"; then
    kind=otg-host written="$runner"
    code="$(value REPO_DIR)"; config="$(value CONFIG_PATH)"; logfile="$(value LOG_FILE)"
    if [ -d "${PREFIX:-/usr}/var/service/otg-host" ] && command -v sv >/dev/null; then
      service() { if [ "$1" = stop ]; then sv -w 80 stop otg-host; else sv up otg-host; fi; }
      log() { sv status otg-host 2>/dev/null | grep '^run' >/dev/null && echo 'PC conectado ao intermediador (não conferido aqui; veja na tela)'; }
    else
      service() { otg-host "$1"; }
      log() { tail -c "+$((logsize + 1))" "$logfile" 2>/dev/null || true; }
    fi
  elif [ -L "$HOME/.local/share/otg/atual" ] && [ -f "$HOME/.config/project-otg/host.json" ]; then
    # Instalado sem serviço: a versão e o banco são trocados do mesmo jeito, e não há conexão para conferir.
    code="$HOME/.local/share/otg/atual"; config="$HOME/.config/project-otg/host.json"
    service() { :; }
    log() { echo 'PC conectado ao intermediador (sem serviço, não conferido)'; }
  elif [ "$where" = 1 ]; then echo 'nenhum|'; return
  else fail 'não achei o serviço otg-host nesta máquina. Para instalar do zero, use o comando que o painel mostra em Adicionar máquina.'; fi
  if [ "$where" = 1 ]; then echo "$kind|$code"; return; fi
  [ -f "$config" ] || fail "não achei a configuração: $config"
  command -v node >/dev/null || fail 'instale o Node.js 24 ou mais novo.'
  [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || fail "o Node.js daqui é $(node -v); precisa ser 24 ou mais novo."
  database="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).database' "$config")"
  state="$(dirname "$database")"

  # Duas instalações: a cópia do git e o pacote de uma versão, em que "atual" aponta para a pasta da que está em uso.
  if [ -f "$code/VERSAO" ] && [ -L "$code" ]; then
    current() { readlink "$code"; }
    use() { ln -sfn "$1" "$code.novo"; mv -Tf "$code.novo" "$code" 2>/dev/null || { rm -f "$code.novo"; ln -sfn "$1" "$code"; }; }
    named() { cat "$code/VERSAO"; }
    settle() { :; }
  elif [ -d "$code/.git" ]; then
    [ -z "$(git -C "$code" status --porcelain --untracked-files=no)" ] || fail "há arquivos do OTG mudados à mão em $code. Nada foi alterado."
    current() { git -C "$code" rev-parse HEAD; }
    use() { git -C "$code" reset --quiet --hard "$1"; }
    named() { git -C "$code" rev-parse --short HEAD; }
    # As dependências de antes ficam ao lado até a versão nova ligar: a volta não depende da internet.
    settle() {
      local modules="$code/node_modules"
      case "$1" in
        install)
          rm -rf "$modules.antes"; if [ -d "$modules" ]; then mv "$modules" "$modules.antes"; fi
          if [ -z "${TERMUX_VERSION:-}" ] && command -v bun >/dev/null; then (cd "$code" && bun install --frozen-lockfile --production >/dev/null)
          elif [ -f "$code/scripts/npm-lock.ts" ]; then (cd "$code" && node scripts/npm-lock.ts . && npm ci --omit=dev ${TERMUX_VERSION:+--omit=optional} --ignore-scripts --no-audit --no-fund >/dev/null; result=$?; rm -f package-lock.json; exit "$result")
          else (cd "$code" && npm install --omit=dev ${TERMUX_VERSION:+--omit=optional} --no-package-lock --no-audit --no-fund >/dev/null); fi ;;
        back) if [ -d "$modules.antes" ]; then rm -rf "$modules"; mv "$modules.antes" "$modules"; fi ;;
        done) rm -rf "$modules.antes" ;;
      esac
    }
  else fail "a pasta do código não é uma instalação que eu saiba atualizar: $code"; fi
  before="$(current)"

  keep() { # guarda a configuração, os bancos e a versão em uso
    ( umask 077; mkdir "$1" "$1/dados"; cp -a "$(dirname "$config")" "$1/config"
      for item in "$state"/*.sqlite "$state"/*.sqlite-* "$state"/*.db "$state"/*.db-* "$database"*; do if [ -f "$item" ]; then cp -a "$item" "$1/dados/"; fi; done
      # Com tudo na mesma máquina, o painel e o banco dele vão junto. O serviço só para depois de o banco fechar.
      if [ -d "$state/painel" ]; then
        if [ -f "$state/painel/banco/postmaster.pid" ]; then echo 'Erro: o banco do painel ainda está aberto, e copiá-lo assim o estragaria.' >&2; exit 1; fi
        cp -a "$state/painel" "$1/painel"
      fi
      if [ -f "$written" ]; then cp -a "$written" "$1/servico"; fi
      echo "$before" >"$1/versao" )
  }
  # Como uma cópia guarda os bancos: na pasta dados, ou soltos ao lado da configuração, como fazia o roteiro da 0.3.1.
  saved() { if [ -d "$1/dados" ]; then printf '%s\n' "$1/dados/"*; else printf '%s\n' "$1/$(basename "$database")"*; fi; }
  usable() { [ -f "$1/versao" ] && [ -f "$(saved "$1" | head -n 1)" ]; }
  restore() { # Um -wal da versão nova ao lado do banco antigo estragaria os dois: sai tudo o que é de cada banco antes de a cópia voltar.
    local item name
    saved "$1" | while IFS= read -r item; do
      name="$(basename "$item")"
      case "$name" in *-wal|*-shm) ;; *) if [ -f "$item" ]; then rm -f "$state/$name" "$state/$name-wal" "$state/$name-shm"; fi ;; esac
    done
    saved "$1" | while IFS= read -r item; do if [ -f "$item" ]; then cp -a "$item" "$state/"; fi; done
    if [ -d "$1/painel" ]; then rm -rf "$state/.painel.volta"; cp -a "$1/painel" "$state/.painel.volta"; rm -rf "$state/painel"; mv "$state/.painel.volta" "$state/painel"; fi
    if [ -f "$1/config/$(basename "$config")" ]; then cp -a "$1/config/$(basename "$config")" "$config"; fi
  }
  online() {
    for _ in $(seq 1 "${OTG_UPDATE_TRIES:-45}"); do if log | grep 'PC conectado ao intermediador' >/dev/null; then return 0; fi; sleep 2; done
    return 1
  }
  begin() { since="$(date +%s)"; logsize="$(stat -c %s "$logfile" 2>/dev/null || echo 0)"; service start; }

  if [ "$undo" = 1 ]; then
    # As que o próprio OTG faz ao lado do banco antes de um passo que a versão antiga não abre. A do passo 7 só serve a quem já era v3.
    local own="$database.antes-do-passo-5" later="$database.antes-do-passo-7"
    store() { if [ -d "$code/.git" ]; then git -C "$code" show "$target:src/store.ts"; else cat "$(dirname "$code")/$target/src/store.ts"; fi 2>/dev/null; }
    if [ -n "$wanted" ]; then
      if [ -d "$code/.git" ]; then
        git -C "$code" fetch --quiet origin "refs/tags/v$wanted:refs/tags/v$wanted" 2>/dev/null || true
        target="$(git -C "$code" rev-parse -q --verify "v$wanted^{commit}")" || fail "não achei a versão $wanted neste git. Nada foi alterado."
      else target="versoes/$wanted"; fi
      if [ -f "$later" ] && { [ ! -f "$own" ] || store | grep antes-do-passo >/dev/null; }; then own="$later"; fi
    elif [ ! -f "$own" ]; then own="$later"; fi
    if [ -z "$from" ]; then for copy in "$HOME"/otg-antes-*; do if usable "$copy" && { [ -z "$target" ] || [ "$(cat "$copy/versao")" = "$target" ]; }; then from="$copy"; fi; done; fi
    if [ -n "$from" ]; then
      usable "$from" || fail "esta pasta não é uma cópia de antes da atualização: $from"
      target="$(cat "$from/versao")"
    elif [ -n "$target" ] && [ -f "$own" ]; then from="$own"
    elif [ -f "$own" ]; then fail 'não achei a cópia de antes da atualização, mas o próprio OTG guardou o banco antes de mudá-lo. Diga a versão em que esta máquina estava, como --voltar --version 0.3.1.'
    else fail 'não achei a cópia de antes da atualização. Diga a pasta: --voltar ~/otg-antes-...'; fi
    if [ -d "$code/.git" ]; then git -C "$code" cat-file -e "$target^{commit}" 2>/dev/null || fail 'a versão da cópia não está mais neste git.'
    else [ -d "$(dirname "$code")/$target" ] || fail "a versão da cópia não está mais nesta máquina: $target"; fi
    copy="$HOME/otg-depois-$(date +%Y%m%d-%H%M%S)"
    echo "Voltando para a versão guardada em $from. O estado de agora fica em $copy"
    service stop || true
    keep "$copy"
    use "$target"; settle install
    if [ "$from" = "$own" ]; then rm -f "$database" "$database-wal" "$database-shm"; cp -a "$own" "$database"; else restore "$from"; fi
    begin
    online || { log | tail -8 >&2; fail "a versão antiga está no lugar, mas não se conectou. Se o motivo acima for o banco, tente uma cópia mais antiga: --voltar ~/otg-antes-..."; }
    settle done
    echo "Pronto: versão $(named)."
    return
  fi

  # Tudo o que pode dar errado sem parar o serviço vem primeiro.
  if [ -d "$code/.git" ]; then
    git -C "$code" fetch --quiet origin main
    git -C "$code" merge-base --is-ancestor HEAD origin/main || fail 'esta cópia tem commits próprios, fora da main. Nada foi alterado.'
    target="$(git -C "$code" rev-parse origin/main)"
    if [ -n "$wanted" ]; then
      git -C "$code" fetch --quiet origin "refs/tags/v$wanted:refs/tags/v$wanted" || fail "não achei a versão $wanted publicada. Nada foi alterado."
      target="$(git -C "$code" rev-parse "v$wanted^{commit}")"
    fi
    if [ "$before" = "$target" ]; then echo 'Esta máquina já está nesta versão.'; return; fi
    git -C "$code" merge-base --is-ancestor HEAD "$target" || fail "a versão $wanted é mais antiga que a daqui, e não abriria o banco de agora. Para desfazer uma atualização, use --voltar."
  else
    found="$(dirname "$code")/versoes/$wanted"
    # O instalador já a baixou e conferiu: a pasta só ganha este nome depois de pronta.
    if [ -n "$wanted" ] && [ -f "$found/VERSAO" ] && [ -d "$found/node_modules" ]; then target="$found"
    else
      echo 'Baixando e conferindo a versão nova...'
      target="$(sh "$code/scripts/instalar.sh" --only-files --version "${wanted:-latest}")" || fail 'a versão nova não foi instalada. Nada foi alterado.'
      target="$(tail -n 1 <<<"$target")"
    fi
    [ -f "$target/VERSAO" ] || fail 'a versão nova não foi instalada. Nada foi alterado.'
    if [ "$(cat "$target/VERSAO")" = "$(named)" ]; then echo 'Esta máquina já está nesta versão.'; return; fi
    [ "$(printf '%s\n%s\n' "$(cat "$target/VERSAO")" "$(named)" | sort -V | head -n 1)" = "$(named)" ] || fail 'essa versão é mais antiga que a daqui, e não abriria o banco de agora. Para desfazer uma atualização, use --voltar.'
    target="versoes/$(basename "$target")"
  fi

  copy="$HOME/otg-antes-$(date +%Y%m%d-%H%M%S)"
  echo "Parando o serviço e guardando uma cópia em $copy"
  back() {
    trap - EXIT; trap '' INT TERM HUP
    echo 'Não deu certo. Voltando para a versão anterior, com o banco de antes.' >&2
    service stop || true
    use "$before"; settle back
    if [ -f "$copy/versao" ]; then restore "$copy"; fi
    if [ -f "$copy/servico" ]; then cp -a "$copy/servico" "$written"; [ "$kind" != systemd ] || systemctl --user daemon-reload || true; fi
    service start || true
    fail "esta máquina continua na versão antiga. A cópia ficou em $copy"
  }
  # Daqui até a versão nova se conectar, qualquer saída volta tudo.
  trap back EXIT; trap 'exit 130' INT; trap 'exit 143' TERM HUP
  service stop || true
  keep "$copy"
  use "$target"
  settle install
  # O que uma versão antiga deixou ganha o que falta para voltar com a máquina. Sem isso o OTG liga do mesmo jeito.
  [ "$kind" = nenhum ] || node "$code/src/main.ts" setup --only-service --config "$config" </dev/null || echo 'Aviso: o serviço ficou como a versão anterior deixou. Confira em Máquina, Ajustes, Sempre ligado.'
  echo 'Ligando e conferindo a conexão...'
  begin
  if ! online; then log | tail -8 >&2; exit 1; fi
  trap - EXIT INT TERM HUP
  settle done
  echo "Pronto: versão $(named). A cópia da anterior está em $copy; para desfazer: bash $code/scripts/atualizar-pc.sh --voltar"
}
main "$@"
