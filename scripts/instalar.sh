#!/bin/sh
# Instala o Project OTG nesta máquina e a conecta ao seu painel. Serve para VPS, PC, notebook e celular com Termux.
#   curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host vps-dev
# Onde já há um OTG, atualiza: guarda uma cópia do banco, troca a versão e volta sozinho se a nova não se conectar.
# Prefere ler antes? Baixe com "curl -o instalar.sh", leia e rode "sh instalar.sh" com as mesmas opções.
#
# Mostra o que vai fazer e pergunta. Baixa a versão escrita aqui, confere a soma de cada arquivo e só então muda alguma coisa.
# O código de ativação é pedido na tela: não vai na linha de comando, no histórico nem na lista de processos.
# Fica em ~/.local/share/otg (programa) e ~/.config/project-otg (configuração). Root só entra com o seu aceite.
set -eu

VERSION=0.23.0
REPO=gusdslara/project-otg
# A soma do pacote desta versão. Vem preenchida no roteiro de uma versão publicada e no que o painel entrega; vazia, vale a da lista da release.
PACKAGE_SUM=''
OWN_VERSION=$VERSION
NODE_VERSION=24.24.0
NODE_SUMS='
a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 darwin-arm64
584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 darwin-x64
b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 linux-arm64
dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 linux-x64
d1925d6e631a2182b4982b0fd694e4e8a5aedee3dae26c82d5f47b13acc616b6 linux-x64-musl
'
# Os testes trocam estas duas linhas: a raiz do sistema e de onde vêm as respostas.
ROOT=''
TTY=/dev/tty

say() { printf '%s\n' "$*"; }
fail() { printf 'Erro: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<'FIM'
Uso: sh instalar.sh --relay https://otg.exemplo.com --host vps-dev [opções]
     sh instalar.sh --local                              tudo nesta máquina: painel, banco e máquina, sem domínio
     sh instalar.sh --setup-relay otg.exemplo.com        instala o painel neste servidor

  --relay <endereço>   endereço do seu painel, com https://
  --host <id>          o id desta máquina, o mesmo cadastrado no painel
  --name <nome>        como ela aparece no painel
  --dir <pasta>        pasta de projeto para mostrar (pode repetir)
  --login <usuário>    cria um usuário Linux só para o OTG, sem sudo e fora do grupo docker (indicado em servidor de produção);
                       se ele já existe com um OTG, atualiza e ajusta as permissões desse
  --helper <nível>     none, read (ver contêineres, sites e logs) ou full (também mudar a máquina); sem ela, fica como está;
                       com as operações travadas no host.json, full vira read
  --agents <lista>     instala também: claude, codex, antigravity (separados por vírgula)
  --version <versão>   outra versão que não a deste arquivo, ou "latest"
  --kit <pasta>        instala do que um pacote .deb, .rpm, .pkg ou parecido trouxe, sem baixar nada
  --package <arquivo>  usa um pacote já baixado; o SHA256SUMS precisa estar na mesma pasta
  --code-stdin         lê o código de ativação da entrada, em uma linha
  --token-stdin        lê da entrada a credencial de uma máquina que já está no painel, no lugar do código
  --no-service         instala sem ligar
  --no-open            com --local, não abre o navegador no fim
  --only-files         só baixa e confere a versão, sem trocar a que está em uso
  --yes                não pergunta nada; o que precisa de resposta fica no "não"
FIM
}

# ---------- opções ----------

relay='' host='' name='' login='' helper='' agents='' package='' panel='' code='' token=''
kit='' here=0 quiet=0
yes=0 service=1 only_files=0 code_stdin=0 token_stdin=0 version_asked=0
SECRET='a credencial da máquina não vai na linha de comando nem em variável: ela apareceria na lista de processos ou no histórico. Mande-a em uma linha pela entrada, com --token-stdin.'
new_dirs() { dirs=$(printf '%s\n%s' "$dirs" "$1"); }
dirs=''

options() {
  while [ "$#" -gt 0 ]; do
    case $1 in
      --help|-h) usage; exit 0 ;;
      --local) here=1 ;; --no-open) quiet=1 ;;
      --yes) yes=1 ;; --no-service) service=0 ;; --only-files) only_files=1 ;; --code-stdin) code_stdin=1 ;; --token-stdin) token_stdin=1 ;;
      --token|--token=*) fail "$SECRET" ;;
      --relay|--host|--id|--name|--dir|--login|--helper|--agents|--version|--package|--kit|--setup-relay)
        [ "$#" -ge 2 ] || fail "faltou o valor de $1."
        case $1 in
          --relay) relay=${2%/} ;; --host|--id) host=$2 ;; --name) name=$2 ;; --login) login=$2 ;; --helper) helper=$2 ;; --agents) agents=$2 ;;
          --version) VERSION=${2#v}; version_asked=1 ;; --package) package=$2 ;; --kit) kit=${2%/} ;; --setup-relay) panel=$2 ;;
          --dir) new_dirs "$2" ;;
        esac
        shift ;;
      *) fail "não conheço a opção $1. Veja sh instalar.sh --help." ;;
    esac
    shift
  done
  [ "${OTG_YES-}" != 1 ] || yes=1
  [ -z "${OTG_HOST_TOKEN-}" ] || fail "$SECRET"
  code=${OTG_CODE:-${OTG_ENROLL_CODE-}}
  unset OTG_CODE OTG_ENROLL_CODE
  case $VERSION in latest) ;; ''|*[!0-9A-Za-z.+-]*|[!0-9]*) fail 'a versão tem de ser como 1.2.3.' ;; esac
  case $helper in ''|none|read|full) ;; *) fail '--helper aceita none, read ou full.' ;; esac
  case $login in '') ;; [!a-z]*|*[!a-z0-9_-]*) fail 'nome de usuário inválido em --login.' ;; esac
  case ",$agents," in ,,) ;; *) for one in $(printf %s "$agents" | tr ',' ' '); do case $one in claude|codex|antigravity) ;; *) fail "não sei instalar o agente $one." ;; esac; done ;; esac
  [ "$code_stdin$token_stdin" != 11 ] || fail 'mande o código ou a credencial, não os dois.'
  if [ "$code_stdin" = 1 ]; then IFS= read -r code || [ -n "$code" ] || fail 'faltou o código na entrada.'; fi
  if [ "$token_stdin" = 1 ]; then IFS= read -r token || [ -n "$token" ] || fail 'faltou a credencial na entrada.'; fi
  # Com estas opções a entrada é só o segredo: ninguém está ali para responder.
  [ "$code_stdin$token_stdin" = 00 ] || yes=1
  [ "$only_files" = 0 ] || yes=1
  if [ "$here" = 1 ] && [ -n "$relay$host$login$panel$code$token" ]; then fail '--local põe o painel nesta máquina: não leva endereço, id, código nem --login.'; fi
  if [ -n "$panel" ]; then
    case $panel in *[!a-z0-9.-]*|.*|*.|-*) fail 'escreva só o domínio do painel, como otg.exemplo.com.' ;; *.*) ;; *) fail 'escreva o domínio do painel, como otg.exemplo.com.' ;; esac
    return
  fi
  [ "$only_files" = 0 ] || return 0
  case $relay in
    ''|https://*|http://127.0.0.1:*|http://localhost:*) ;;
    *) fail 'o endereço do painel precisa começar com https://.' ;;
  esac
  case ${relay#http*://} in *[!A-Za-z0-9.:/_-]*) fail 'endereço do painel inválido.' ;; esac
  case $host in '') ;; [!A-Za-z0-9]*|*[!A-Za-z0-9._-]*) fail 'o id da máquina só aceita letras, números, ponto, traço e sublinhado.' ;; esac
}

# ---------- a máquina ----------

look() {
  uid=$(id -u) user=$(id -un) termux=0 systemd=0 docker=0 libc=''
  if [ -n "${TERMUX_VERSION-}" ] || [ -d "$ROOT/data/data/com.termux" ]; then termux=1; fi
  case $(uname -s) in Linux) os=linux ;; Darwin) os=darwin ;; *) fail "ainda não instalamos em $(uname -s)." ;; esac
  case $(uname -m) in x86_64|amd64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) arch=$(uname -m) ;; esac
  for one in "$ROOT"/lib/ld-musl-*; do [ ! -e "$one" ] || libc=-musl; done
  system=$os
  if [ "$termux" = 1 ]; then system="Android com Termux ${TERMUX_VERSION-}"
  elif [ -r "$ROOT/etc/os-release" ]; then system=$(sed -n 's/^PRETTY_NAME=//p' "$ROOT/etc/os-release" | tr -d '"' | head -n 1); system=${system:-Linux}; fi
  if [ "$os" = linux ] && [ "$termux" = 0 ] && [ -d "$ROOT/run/systemd/system" ] && have systemctl; then systemd=1; fi
  ! have docker || docker=1
  asks=0
  if [ "$yes" = 0 ] && (: <"$TTY") 2>/dev/null; then exec 3<"$TTY"; asks=1; fi
  # Quem não tem sessão própria, como depois de "su", ainda alcança os seus serviços por aqui.
  if [ -z "${XDG_RUNTIME_DIR-}" ] && [ -d "$ROOT/run/user/$uid" ]; then XDG_RUNTIME_DIR=$ROOT/run/user/$uid; export XDG_RUNTIME_DIR; fi
}
ask() { # pergunta; a resposta fica em "answer"
  answer=''
  [ "$asks" = 1 ] || return 1
  printf '%s ' "$1"
  IFS= read -r answer <&3 || :
}
agree() { # pergunta; o que vale sem resposta, "s" ou nada
  if [ "${2-}" = s ]; then ask "$1 [S/n]" || return 0; else ask "$1 [s/N]" || return 1; fi
  case $answer in [sSyY]|[sS]im|[yY]es) return 0 ;; [nN]*) return 1 ;; esac
  [ "${2-}" = s ]
}

as_root() {
  if [ "$uid" = 0 ]; then "$@"
  elif [ "$asks" = 1 ]; then sudo "$@"
  else sudo -n "$@"; fi
}
can_root() { [ "$uid" = 0 ] || { have sudo && { [ "$asks" = 1 ] || sudo -n true >/dev/null 2>&1; }; }; }

# ---------- baixar e conferir ----------

download() { curl -fsSL --proto '=https' --retry 2 --connect-timeout 20 -o "$2" "$1"; }
sum_of() {
  if have sha256sum; then sha256sum "$1"; elif have shasum; then shasum -a 256 "$1"; else openssl dgst -sha256 -r "$1"; fi | cut -d ' ' -f 1
}
check() { # arquivo, soma esperada
  case $2 in *[!0-9a-f]*|'') fail 'a lista de somas não tem este arquivo. Nada foi alterado.' ;; esac
  [ "${#2}" -eq 64 ] && [ "$(sum_of "$1")" = "$2" ] || fail "o arquivo baixado não é o que foi publicado (${1##*/}): a soma não confere. Nada foi alterado."
}

from_kit() { # o pacote do sistema já conferiu os arquivos dele: a soma é a da assinatura ou a da release
  VERSION=$(cat "$kit/app/VERSAO" 2>/dev/null) || fail "esta pasta não é de um pacote do Project OTG: $kit"
  fresh=$kit/app
  [ "$(cat "$kit/SISTEMA" 2>/dev/null)" = "$os-$arch$libc" ] || fail "este pacote é de outro sistema ($(cat "$kit/SISTEMA" 2>/dev/null)); aqui é $os-$arch$libc."
}
fetch_package() {
  if [ -n "$kit" ]; then from_kit; return 0; fi
  from="https://github.com/$REPO/releases/download/v$VERSION"
  if [ -n "$package" ]; then
    [ -f "$package" ] || fail "não achei o pacote $package."
    cp "$(dirname "$package")/SHA256SUMS" "$work/SHA256SUMS" 2>/dev/null || fail 'falta o SHA256SUMS ao lado do pacote.'
    VERSION=$(basename "$package" .tar.gz); VERSION=${VERSION#project-otg-}
    cp "$package" "$work/project-otg-$VERSION.tar.gz"
  else
    [ "$VERSION" != latest ] || from="https://github.com/$REPO/releases/latest/download"
    download "$from/SHA256SUMS" "$work/SHA256SUMS" || fail "não achei a versão $VERSION publicada em github.com/$REPO, ou a internet falhou. Nada foi alterado."
    if [ "$VERSION" = latest ]; then
      VERSION=$(sed -n 's/^[0-9a-f]\{64\} [ *]project-otg-\([0-9][0-9A-Za-z.+-]*\)\.tar\.gz$/\1/p' "$work/SHA256SUMS" | head -n 1)
      [ -n "$VERSION" ] || fail 'não entendi a lista da versão mais nova. Nada foi alterado.'
    fi
    download "$from/project-otg-$VERSION.tar.gz" "$work/project-otg-$VERSION.tar.gz" || fail 'o pacote não baixou inteiro. Nada foi alterado.'
  fi
  package_sum=$(awk -v name="project-otg-$VERSION.tar.gz" '$2 == name || $2 == "*" name { print $1; exit }' "$work/SHA256SUMS")
  # A lista vem do mesmo lugar que o pacote; a soma escrita aqui, não: com ela, trocar os dois não basta.
  if [ "$VERSION" = "$OWN_VERSION" ] && [ -n "$PACKAGE_SUM" ]; then package_sum=$PACKAGE_SUM; fi
  check "$work/project-otg-$VERSION.tar.gz" "$package_sum"
  tar -xzf "$work/project-otg-$VERSION.tar.gz" -C "$work"
  fresh=$work/project-otg-$VERSION
  [ "$(cat "$fresh/VERSAO" 2>/dev/null)" = "$VERSION" ] || fail 'o pacote não é desta versão. Nada foi alterado.'
  # O roteiro que fica instalado, e que o painel entrega às máquinas, leva a soma do que foi conferido agora.
  if grep -qx "VERSION=$VERSION" "$fresh/scripts/instalar.sh"; then
    sed "s/^PACKAGE_SUM=.*/PACKAGE_SUM='$package_sum'/" "$fresh/scripts/instalar.sh" >"$work/instalar.sh"
    cat "$work/instalar.sh" >"$fresh/scripts/instalar.sh"
  fi
}

node_ok() { [ -x "$1" ] && [ "$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 24 ]; }
find_node() {
  node=''
  for one in "$base/node/bin/node" "$(command -v node 2>/dev/null || :)" "$HOME"/.nvm/versions/node/v*/bin/node; do if node_ok "$one"; then node=$one; return 0; fi; done
  return 1
}
node_sum() { printf '%s' "$NODE_SUMS" | awk -v kind="$1" '$2 == kind { print $1 }'; }
fetch_node() {
  [ -z "$kit" ] || return 0
  kind=$os-$arch$libc file=node-v$NODE_VERSION-$os-$arch$libc.tar.gz
  download "https://nodejs.org/dist/v$NODE_VERSION/$file" "$work/$file" || fail 'o Node.js não baixou inteiro. Nada foi alterado.'
  check "$work/$file" "$(node_sum "$kind")"
}

# ---------- o que já existe aqui ----------

find_login() { # O usuário de --login já tem um OTG, de uma instalação anterior?
  theirs=0
  grep -q "^$login:" "$ROOT/etc/passwd" || return 0
  home=$(awk -F : -v user="$login" '$1 == user { print $6 }' "$ROOT/etc/passwd") number=$(awk -F : -v user="$login" '$1 == user { print $3 }' "$ROOT/etc/passwd")
  can_root || fail "mexer no OTG do usuário $login precisa de root. Entre como root ou com uma conta que tenha sudo."
  as_root test -f "$home/.config/project-otg/host.json" || fail "o usuário $login já existe e não tem o OTG. Escolha outro nome em --login, ou entre com ele e rode o instalador sem --login."
  theirs=1
}
as_login() { as_root runuser -u "$login" -- env -i HOME="$home" USER="$login" LOGNAME="$login" XDG_RUNTIME_DIR="/run/user/$number" PATH="$home/.local/bin:/usr/local/bin:/usr/bin:/bin" sh -c 'cd && exec "$@"' otg "$@"; }

required() { # Quem já está cadastrada sabe o endereço, o id e a credencial.
  config=${HOME:?}/.config/project-otg/host.json
  if [ "$here" = 1 ] || [ "$theirs" = 1 ] || { [ -z "$login" ] && [ -f "$config" ]; }; then return 0; fi
  [ -n "$relay" ] || fail 'faltou o endereço do painel, em --relay.'
  [ -n "$host" ] || fail 'faltou o id da máquina, em --host. É o que você cadastrou no painel.'
}

newer() { # a versão $1 vem depois da $2?
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$1" ]
}
OLDER='é mais antiga que a daqui e não abriria o banco de agora. Nada foi alterado. Atualize antes o painel; para desfazer uma atualização, use atualizar-pc.sh --voltar.'

HELPER=/usr/local/lib/otg/otg-admin
helper_of() { # A permissão que este usuário já tem. A pasta das regras só abre para o root; sem ele, quem responde é o sudo.
  if [ ! -e "$ROOT$HELPER" ]; then echo none
  elif [ "$uid" = 0 ] || [ -n "$login" ]; then
    if as_root grep -qs "^$1 ALL=" "$ROOT/etc/sudoers.d/otg-admin"; then echo full; elif as_root grep -qs "^$1 ALL=" "$ROOT/etc/sudoers.d/otg-read"; then echo read; else echo none; fi
  elif ! have sudo; then echo none
  elif sudo -n "$HELPER" ready </dev/null >/dev/null 2>&1; then echo full
  elif sudo -n "$HELPER" read check </dev/null >/dev/null 2>&1; then echo read
  else echo none; fi
}

ops_closed() { # As operações estão travadas no host.json deste usuário? Uma versão antiga do OTG não sabe dizer, e aí quem confere é install_helper, depois da troca.
  if [ "$theirs" = 1 ]; then said=$(as_login "$home/.local/bin/otg" travas ops </dev/null 2>/dev/null); else said=$("$bin/otg" travas ops </dev/null 2>/dev/null); fi || :
  [ "$said" = fechada ]
}

# ---------- instalar ----------

plan() {
  say "Project OTG $VERSION nesta máquina"
  say "  Sistema: $system ($os-$arch$libc), usuário $user$([ "$systemd" = 0 ] || printf ', systemd')$([ "$docker" = 0 ] || printf ', Docker')"
  if [ -n "$panel" ]; then say "  Painel novo: https://$panel"; elif [ "$here" = 1 ]; then say '  Tudo aqui: o painel, o banco e a máquina, em http://localhost:8787'; elif [ -n "$relay" ]; then say "  Painel: $relay, como $host"; fi
  say 'O que vai ser feito:'
  if [ -n "$kit" ]; then say '  - usar os arquivos que o pacote já trouxe, sem baixar nada'; else say '  - baixar o pacote desta versão e conferir a soma'; fi
  if [ "$theirs" = 1 ]; then
    say "  - usar o OTG que já existe no usuário $login: atualizar, se for outra versão, e ajustar o que você pediu"
  elif [ -n "$login" ]; then
    say "  - criar o usuário Linux $login, sem sudo e fora do grupo docker, e instalar o OTG só nele"
  else
    if [ "$need_node" = 1 ]; then if [ "$termux" = 1 ]; then say '  - instalar o nodejs do Termux'; elif [ -n "$kit" ]; then say "  - instalar o Node.js $NODE_VERSION em $base"; else say "  - baixar o Node.js $NODE_VERSION oficial para $base e conferir a soma"; fi; else say "  - usar o Node.js que já existe ($node)"; fi
    say "  - instalar em $base e criar o comando otg"
    if [ -z "$panel" ] && [ -f "$config" ]; then say '  - se for outra versão: guardar uma cópia do banco, trocar, conferir a conexão e voltar sozinho se ela falhar'; fi
    if [ "$here" = 1 ]; then say '  - preparar o banco do painel (Postgres), que só responde nesta máquina'; fi
    if [ -n "$panel" ]; then say '  - preparar o painel com Docker: banco, painel e, se as portas 80 e 443 estiverem livres, o Caddy'
    elif [ "$service" = 1 ]; then
      if [ "$systemd" = 1 ]; then say '  - ligar como serviço deste usuário, que começa com a máquina'; else say '  - ligar em segundo plano, pelo comando otg-host'; fi
    fi
  fi
  [ -z "$agents" ] || say "  - instalar os agentes ($agents) com o instalador de cada fabricante, por HTTPS; o OTG não tem a soma deles para conferir"
}

helper_questions() {
  # Sem opção e sem quem responda, "helper" fica vazio: vale a permissão que já existe, ou nenhuma.
  [ -z "$helper" ] && [ "$termux" = 0 ] && [ "$os" = linux ] && [ "$asks" = 1 ] && can_root || return 0
  has=$(helper_of "${login:-$user}") first='' second=''
  case $has in full) first=s second=s ;; read) first=s ;; esac
  helper=none
  say ''
  say 'O OTG funciona sem root. Há duas permissões separadas, que você pode dar agora ou depois, rodando isto de novo.'
  say "Quem as usa é um script curto, que você pode ler antes: $fresh/scripts/otg-admin"
  agree '1. Ver contêineres, sites e logs desta máquina, sem mudar nada. Permitir?' "$first" || return 0
  helper=read
  if ops_closed; then say '2. Mudar a máquina pelo painel: não perguntei, porque as operações estão travadas no host.json daqui.'; return 0; fi
  if agree '2. Mudar a máquina pelo painel: atualizações, serviços, swap, firewall e reinício. Permitir?' "$second"; then helper=full; fi
}

# Roda como root, com tudo por argumento: raiz, script conferido, usuário e nível.
HELPER_SETUP='set -eu
umask 022
root=$1 source=$2 user=$3 level=$4 folder=$1/usr/local/lib/otg rules=$1/etc/sudoers.d
command -v visudo >/dev/null 2>&1 && [ -d "$rules" ] || { echo "Erro: esta máquina não tem sudo com sudoers.d. A permissão não foi dada." >&2; exit 1; }
if [ "$level" != none ]; then
  mkdir -p "$folder"
  cp "$source" "$folder/.otg-admin.novo"
  chmod 0755 "$folder/.otg-admin.novo"
  mv -f "$folder/.otg-admin.novo" "$folder/otg-admin"
fi
# O sudo ignora arquivo com ponto no nome: enquanto não foi conferido, não vale nada.
for name in otg-read otg-admin; do
  new=$rules/.$name.novo
  { [ ! -e "$rules/$name" ] || grep -v "^$user ALL=" "$rules/$name" || :; } >"$new"
  case $name:$level in
    otg-read:read|otg-read:full) printf "%s ALL=(root) NOPASSWD: /usr/local/lib/otg/otg-admin read *\n" "$user" >>"$new" ;;
    otg-admin:full) printf "%s ALL=(root) NOPASSWD: /usr/local/lib/otg/otg-admin\n" "$user" >>"$new" ;;
  esac
  if [ ! -s "$new" ]; then rm -f "$new" "$rules/$name"; continue; fi
  chmod 0440 "$new"
  visudo -cf "$new" >/dev/null || { rm -f "$new"; echo "Erro: a regra $name não passou no visudo. Nada mudou nela." >&2; exit 1; }
  mv -f "$new" "$rules/$name"
done'
install_helper() { # usuário
  if [ -z "$helper" ]; then
    if [ -f "$ROOT$HELPER" ] && [ "$(sum_of "$ROOT$HELPER")" != "$(sum_of "$fresh/scripts/otg-admin")" ]; then say 'Aviso: o script da permissão com root é de outra versão do OTG. Para trocá-lo, rode de novo com --helper read ou --helper full.'; fi
    if [ "$(helper_of "$1")" = full ] && ops_closed; then say 'Aviso: as operações estão travadas no host.json, mas a permissão completa com root continua aqui, e qualquer programa deste usuário pode usá-la. Para tirá-la, rode de novo com --helper read.'; fi
    return 0
  fi
  # A regra completa serve a qualquer programa deste usuário, não só ao painel. Com a trava fechada ela só abriria o que o dono fechou.
  if [ "$helper" = full ] && ops_closed; then
    helper=read
    say 'Aviso: as operações estão travadas no host.json desta máquina, e a permissão completa valeria para qualquer programa deste usuário. Ficou só a de leitura. Para dar a completa, destrave "ops" no host.json e rode de novo com --helper full.'
  fi
  if [ "$helper" = none ] && [ "$(helper_of "$1")" = none ]; then return 0; fi
  case $1 in *[!a-z0-9_-]*) say "Aviso: não escrevo regra de sudo para o usuário $1. A permissão ficou de fora."; helper=''; return 0 ;; esac
  if as_root sh -c "$HELPER_SETUP" otg "$ROOT" "$fresh/scripts/otg-admin" "$1" "$helper"; then if [ "$helper" = none ]; then say "Permissão tirada do usuário $1."; else say "Permissão dada ao usuário $1: $helper."; fi
  else say 'Aviso: a permissão com root não mudou: fica a que já existia, ou nenhuma. O resto continua.'; helper=''; fi
}

dependencies() { # pasta; no Termux e sem glibc o SDK do Claude não roda
  extra=''
  [ "$termux" = 0 ] || extra=--omit=optional
  (
    cd "$1"
    PATH=$(dirname "$node"):$PATH; export PATH
    # shellcheck disable=SC2086
    if have npm; then "$node" scripts/npm-lock.ts . && npm ci --omit=dev $extra --ignore-scripts --no-audit --no-fund --loglevel=error
    elif have bun; then bun install --frozen-lockfile --production --ignore-scripts $extra
    else echo 'Erro: falta o npm, que costuma vir com o Node.js.' >&2; exit 1; fi
  ) >"$work/dependencias.log" 2>&1 || { tail -n 5 "$work/dependencias.log" >&2; fail 'as dependências não instalaram. A versão que estava em uso, se havia, continua.'; }
}

place_node() {
  if [ "$termux" = 1 ]; then
    missing=''
    have git || missing="$missing git"; have tmux || missing="$missing tmux"; [ "$here" = 0 ] || have initdb || missing="$missing postgresql"; [ "$need_node" = 0 ] || missing="$missing nodejs"
    # shellcheck disable=SC2086
    [ -z "$missing" ] || { say "Instalando no Termux:$missing"; pkg install -y $missing || fail 'o Termux não baixou os programas. Rode "termux-change-repo", escolha outro servidor e rode este comando de novo. Nada foi alterado no OTG.'; }
    [ "$need_node" = 0 ] || find_node || fail 'o nodejs do Termux é mais antigo que o 24. Rode "pkg upgrade" e tente de novo.'
  elif [ "$need_node" = 1 ]; then
    mkdir -p "$base"
    rm -rf "$base/.node.novo"; mkdir "$base/.node.novo"
    if [ -n "$kit" ]; then cp -R "$kit/node/." "$base/.node.novo/"; else tar -xzf "$work/$file" -C "$base/.node.novo" --strip-components=1; fi
    rm -rf "$base/node-v$NODE_VERSION"; mv "$base/.node.novo" "$base/node-v$NODE_VERSION"
    ln -sfn "node-v$NODE_VERSION" "$base/node"
    node=$base/node/bin/node
    node_ok "$node" || fail 'o Node.js baixado não roda nesta máquina.'
  fi
}
place_files() {
  mkdir -p "$base/versoes"
  target=$base/versoes/$VERSION
  # O Postgres tem versão própria e fica fora da pasta da versão: ele não troca quando o OTG troca.
  if [ -n "$kit" ]; then
    for one in "$kit"/postgres/*; do
      if [ -d "$one" ] && [ ! -d "$base/postgres/${one##*/}" ]; then mkdir -p "$base/postgres"; rm -rf "$base/postgres/.novo"; cp -R "$one" "$base/postgres/.novo"; mv "$base/postgres/.novo" "$base/postgres/${one##*/}"; fi
    done
  fi
  # A que está em uso não é mexida: se for a mesma, fica como está.
  if [ -f "$target/VERSAO" ] && [ -d "$target/node_modules" ]; then return 0; fi
  staging=$base/versoes/.novo-$$
  rm -rf "$staging"; cp -R "$fresh" "$staging"
  if [ -z "$kit" ]; then say 'Instalando as dependências…'; dependencies "$staging"; fi
  rm -rf "$target"; mv "$staging" "$target"; staging=''
}

write_command() {
  mkdir -p "$bin"
  # O painel e a máquina podem dividir o usuário, cada um na sua versão: "painel" e "atual" são links separados.
  cat >"$bin/otg" <<FIM
#!/bin/sh
# Project OTG
OTG_NODE="$node"; export OTG_NODE
app="$app"
case "\${1-}:\${2-}" in setup:relay|setup:admin) [ ! -d "$base/painel" ] || app="$base/painel" ;; esac
[ -d "\$app" ] || app="$base/painel"
node="$node"
# O Node.js pode ter mudado de lugar; quem acha o de agora é o mesmo programa que liga o serviço.
if [ ! -x "\$node" ] && [ -x "\$HOME/.local/share/project-otg/otg-node" ]; then node="\$HOME/.local/share/project-otg/otg-node"; fi
exec "\$node" "\$app/src/main.ts" "\$@"
FIM
  chmod 0755 "$bin/otg"
}

lingering() { [ "$(loginctl show-user "$user" --property=Linger --value 2>/dev/null)" = yes ]; }
keep_running() { # Sem isto o serviço para quando a pessoa sai da máquina.
  [ "$systemd" = 1 ] && [ "$service" = 1 ] && ! lingering || return 0
  loginctl enable-linger "$user" >/dev/null 2>&1 || { can_root && as_root loginctl enable-linger "$user"; } || :
  # Quem diz que o sistema recusou é o setup, que vem depois e confere de novo.
  lingering || return 0
  XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-$ROOT/run/user/$uid}; export XDG_RUNTIME_DIR
  tries=0
  while [ ! -e "$XDG_RUNTIME_DIR/bus" ] && [ "$tries" -lt 10 ]; do sleep 1; tries=$((tries + 1)); done
}

# O código entra pela entrada do setup: nunca é argumento nem variável de ambiente dele.
setup() { # o programa que configura
  if [ "$here" = 1 ]; then set -- "$1/src/main.ts" setup local --app-dir "$app" --node "$node"; else
  set -- "$1/src/main.ts" setup --app-dir "$app" --node "$node"; fi
  [ -z "$helper" ] || set -- "$@" --helper "$helper"
  [ -z "$relay" ] || set -- "$@" --relay "$relay"
  [ -z "$host" ] || set -- "$@" --id "$host"
  [ -z "$name" ] || set -- "$@" --name "$name"
  [ "$service" = 1 ] || set -- "$@" --no-service
  # Com alguém no terminal, quem abre o navegador é o guia, no fim.
  [ "$here" = 0 ] || [ "$quiet$asks" = 00 ] || set -- "$@" --no-open
  old_ifs=$IFS; IFS='
'
  for one in $dirs; do [ -z "$one" ] || set -- "$@" --dir "$one"; done
  IFS=$old_ifs
  if [ -n "$code" ]; then printf '%s\n' "$code" | "$node" "$@" --enroll-stdin
  elif [ -n "$token" ]; then printf '%s\n' "$token" | "$node" "$@" --token-stdin
  else "$node" "$@" </dev/null; fi
}

put_back() { # Não terminou, por erro ou interrupção: volta ao que estava em uso, ou tira o que acabou de pôr.
  link=$switched switched=''
  # O painel marca o momento em que os contêineres começam a trocar: dali em diante o que vale é a versão nova.
  [ -n "$link" ] && [ ! -e "$work/trocado" ] || return 0
  if [ -n "$before" ]; then ln -sfn "$before" "$base/$link"; return 0; fi
  # Numa primeira vez que já deixou configuração, o que está aqui serve para continuar de onde parou.
  if [ "$link" = painel ] || [ -f "$config" ]; then return 0; fi
  rm -f "$base/atual"
  if [ ! -d "$base/painel" ]; then rm -rf "$target"; rm -f "$bin/otg"; fi
}
old_versions() { # Ficam a de agora, a anterior, a do painel e as que uma cópia de ~/otg-antes-* ainda precisa para voltar.
  [ "$before" != "versoes/$VERSION" ] || return 0
  kept=$(printf '%s\n' "versoes/$VERSION" "$before"; readlink "$base/painel" 2>/dev/null || :; cat "$HOME"/otg-antes-*/versao 2>/dev/null || :)
  for one in "$base"/versoes/*; do printf '%s\n' "$kept" | grep -Fxq "versoes/${one##*/}" || rm -rf "$one"; done
}

# Já há um OTG aqui: quem troca a versão é o atualizador, que guarda a cópia, confere a conexão e volta sozinho.
upgrade() {
  updater=$fresh/scripts/atualizar-pc.sh
  have bash || fail 'falta o bash, que o atualizador usa. Instale-o e rode de novo. Nada foi alterado.'
  found=$(bash "$updater" --onde </dev/null) || exit 1
  kind=${found%%|*} where=${found#*|}
  if [ -z "$where" ]; then return 0
  elif [ -L "$where" ] && [ -f "$where/VERSAO" ]; then
    now=$(cat "$where/VERSAO")
    [ "$now" != "$VERSION" ] || return 0
    newer "$VERSION" "$now" || fail "a versão $VERSION $OLDER"
  elif [ -d "$where/.git" ]; then app=$where
  else fail "o OTG daqui roda de $where, que não é um pacote nem um clone do git, e eu não sei trocar. Pare e apague o serviço otg-host e rode de novo: a configuração e o banco ficam. Nada foi alterado."; fi
  place_node
  # Um clone só precisa do pacote para usar um código novo.
  if [ ! -d "$where/.git" ] || [ -n "$code$token" ]; then place_files; fi
  if [ -n "$code$token" ]; then
    # A credencial nova vem antes: sem ela a versão nova não teria como se conectar para ser conferida.
    (service=0 helper=''; setup "$target") || fail 'o código não foi aceito. A versão em uso continua.'
    code='' token=''
  fi
  PATH=$(dirname "$node"):$PATH bash "$updater" --version "$VERSION" </dev/null || fail 'a versão não foi trocada. O motivo está acima.'
  upgraded=1
  # Sem nada pedido, a unidade do serviço fica como está.
  if [ "$kind" != nenhum ] && [ -z "$helper$relay$host$name$dirs" ]; then configured=1; fi
}

need_code() {
  known=0
  if [ "$theirs" = 1 ] || { [ -z "$login" ] && [ -f "$config" ]; }; then known=1; fi
  if [ -z "$code$token" ]; then
    if [ "$known" = 0 ]; then
      ask 'Código de ativação (aparece no painel ao adicionar a máquina):' || fail 'falta o código de ativação. Rode num terminal, ou mande o código em uma linha pela entrada, com --code-stdin.'
    # O comando com endereço e id é o de instalar ou trocar a credencial; o de atualizar vem sem eles.
    elif [ "$theirs" = 0 ] && [ -n "$relay" ] && [ -n "$host" ]; then ask 'Código de ativação (Enter mantém a credencial que já está aqui):' || :
    else answer=''; fi
    code=$(printf %s "$answer" | tr -d ' ')
  fi
  case $code in *[!A-Za-z0-9._~-]*) fail 'o código de ativação tem caracteres que não servem. Copie de novo do painel.' ;; esac
  if [ -z "$code$token" ] && [ "$known" = 0 ]; then fail 'falta o código de ativação.'; fi
}

login_extras() { # agentes no usuário de --login
  # shellcheck disable=SC2046
  [ -z "$agents" ] || as_login "$home/.local/bin/otg" agents $(printf %s "$agents" | tr ',' ' ') </dev/null || say 'Aviso: um dos agentes não instalou. Dá para instalar pelo painel, em Ferramentas.'
}
own_user() { # O OTG de outro usuário Linux, criado agora. Quem cria é o verbo "user" do ajudante, que confere tudo de novo.
  can_root || fail "criar o usuário $login precisa de root. Entre como root ou com uma conta que tenha sudo."
  [ "$os" = linux ] && [ "$termux" = 0 ] || fail '--login só existe em Linux.'
  case $relay in https://*) ;; *) fail 'com --login o painel precisa ter https.' ;; esac
  say "Criando o usuário $login…"
  printf '%s\n%s\n%s\n' "$relay" "$host" "$code" | as_root sh "$fresh/scripts/otg-admin" user "$login" || fail "a instalação no usuário $login não terminou."
  code=''
  find_login
  [ "$theirs" = 1 ] || fail "não achei a pasta de $login."
  install_helper "$login"
  # O serviço nasce sem poder chamar o sudo; com a permissão dada, ele é escrito de novo.
  case $helper in ''|none) ;; *) as_login "$home/.local/bin/otg" setup --helper "$helper" </dev/null || fail 'a permissão foi dada, mas o serviço não recomeçou.' ;; esac
  login_extras
  say "Pronto. Esta máquina aparece no painel em instantes, com o usuário $login."
}
same_user() { # O usuário de --login já tem o OTG dele: nada é criado e nenhum código é preciso.
  [ -z "$code$token$relay$host$name$dirs" ] || say "Aviso: o OTG de $login já está cadastrado. O endereço, o id, o nome, as pastas e o código ficam como estão; para mudá-los, entre com esse usuário e rode o instalador sem --login."
  now=$(as_root cat "$home/.local/share/otg/atual/VERSAO" 2>/dev/null) || fail "o OTG do usuário $login não foi instalado por pacote. Entre com ele e rode o instalador sem --login. Nada foi alterado."
  if [ "$now" != "$VERSION" ]; then
    newer "$VERSION" "$now" || fail "a versão $VERSION $OLDER"
    as_login bash "$home/.local/share/otg/atual/scripts/atualizar-pc.sh" --version "$VERSION" </dev/null || fail 'a versão não foi trocada. O motivo está acima.'
  fi
  install_helper "$login"
  [ -z "$helper" ] || as_login "$home/.local/bin/otg" setup --helper "$helper" </dev/null || fail 'a permissão mudou, mas o serviço não recomeçou.'
  login_extras
  say "Pronto. O OTG do usuário $login está na versão $VERSION."
}

path_hint() { case ":$PATH:" in *":$bin:"*) ;; *) say "Para usar o comando otg neste terminal: export PATH=\"$bin:\$PATH\"" ;; esac; }

main() {
  options "$@"
  look
  for one in $([ -n "$kit" ] || echo curl) tar awk sed; do have "$one" || fail "falta o programa $one. Instale-o e rode de novo."; done
  have sha256sum || have shasum || have openssl || fail 'falta o sha256sum para conferir o que for baixado.'
  config=${HOME:?}/.config/project-otg/host.json theirs=0
  if [ "$only_files" = 0 ] && [ -z "$panel" ]; then
    if [ "$uid" = 0 ] && [ "$here" = 1 ] && [ "$termux" = 0 ]; then fail 'o OTG e o banco dele não rodam como root. Entre com o seu usuário de sempre e rode de novo. Nada foi alterado.'; fi
    if [ "$uid" = 0 ] && [ -z "$login" ] && [ "$termux" = 0 ] && [ ! -f "$config" ]; then
      say 'O OTG não roda como root: os agentes de IA teriam a máquina inteira. Ele tem um usuário Linux só dele.'
      ask 'Nome desse usuário, criado agora se ainda não existir [projectotg]:' || fail 'como root, diga o usuário do OTG com --login projectotg.'
      login=${answer:-projectotg}
      case $login in [!a-z]*|*[!a-z0-9_-]*) fail 'nome de usuário inválido.' ;; esac
    fi
    [ -z "$login" ] || find_login
    required
  fi
  base=$HOME/.local/share/otg
  need_node=0; [ -n "$login" ] || find_node || need_node=1
  if [ "$need_node" = 1 ] && [ "$termux" = 0 ] && [ -z "$(node_sum "$os-$arch$libc")" ]; then fail "não há Node.js oficial para $os-$arch$libc. Instale o Node.js 24 ou mais novo e rode de novo."; fi
  if [ "$only_files" = 0 ]; then
    plan
    if [ "$asks" = 1 ]; then ask 'Continuar? [S/n]'; case $answer in [nN]*) say 'Nada foi alterado.'; exit 0 ;; esac; fi
    [ -n "$panel" ] || [ "$here" = 1 ] || need_code
  fi

  work=$(mktemp -d) staging='' before='' switched='' target='' app=$base/atual upgraded=0 configured=0
  bin=$HOME/.local/bin
  [ "$termux" = 0 ] || bin=${PREFIX:-$bin/..}/bin
  trap 'put_back; rm -rf "$work"; [ -z "$staging" ] || rm -rf "$staging"' EXIT
  trap 'exit 130' INT; trap 'exit 143' TERM HUP
  say 'Baixando e conferindo…'
  fetch_package
  [ "$need_node" = 0 ] || [ "$termux" = 1 ] || fetch_node
  # Daqui para cima nada mudou na máquina.
  if [ "$only_files" = 0 ] && [ -z "$panel" ]; then helper_questions; fi
  if [ "$theirs" = 1 ]; then same_user; exit 0; fi
  if [ -n "$login" ]; then own_user; exit 0; fi
  if [ "$only_files" = 1 ]; then place_node; place_files; say "$target"; exit 0; fi
  if [ -n "$panel" ]; then install_panel; exit; fi

  before=$(readlink "$base/atual" 2>/dev/null || :)
  [ ! -f "$config" ] || { keep_running; upgrade; }
  if [ "$upgraded" = 0 ]; then
    place_node
    place_files
    # Só chega aqui com outra versão no link quem perdeu a configuração: não há banco em uso para guardar.
    switched=atual
    ln -sfn "versoes/$VERSION" "$base/atual"
  fi
  write_command
  if [ "$configured" = 0 ]; then
    install_helper "$user"
    keep_running
    setup "$app" || { put_back; fail 'a configuração não terminou. O que estava em uso, se havia, continua.'; }
  fi
  switched='' code=''
  [ "$app" != "$base/atual" ] || old_versions
  # shellcheck disable=SC2046
  [ -z "$agents" ] || "$bin/otg" agents $(printf %s "$agents" | tr ',' ' ') </dev/null || say 'Aviso: um dos agentes não instalou. Dá para instalar pelo painel, em Ferramentas.'
  if [ "$service" = 1 ]; then "$bin/otg" doctor || fail 'o OTG foi instalado, mas a conferência acima achou um problema.'; fi
  path_hint
  if [ "$here" = 1 ] && [ "$asks$quiet$service" = 101 ]; then "$bin/otg" guia <&3 || say 'O guia parou. Para continuar: otg guia'
  elif [ "$here" = 1 ]; then say 'Pronto. Para abrir o painel: otg abrir'; else say 'Pronto. Esta máquina aparece no painel em instantes. Para conectar as IAs e o GitHub por aqui: otg guia'; fi
}

install_panel() { # O painel tem o próprio link: uma máquina do OTG neste mesmo usuário fica na versão dela.
  place_node
  place_files
  before=$(readlink "$base/painel" 2>/dev/null || :)
  switched=painel
  ln -sfn "versoes/$VERSION" "$base/painel"
  # O comando otg que já existe aqui continua cuidando da máquina.
  app=$(sed -n 's/^app="\(.*\)"$/\1/p' "$bin/otg" 2>/dev/null) || :
  app=${app:-$base/atual}
  write_command
  OTG_SWITCHED_FILE=$work/trocado; export OTG_SWITCHED_FILE
  result=0
  if [ "$asks" = 1 ]; then "$bin/otg" setup relay --domain "$panel" <&3 || result=$?; else "$bin/otg" setup relay --domain "$panel" </dev/null || result=$?; fi
  if [ "$result" = 0 ]; then switched=''; fi
  path_hint
  return "$result"
}
# Tudo dentro de funções: um download cortado no meio não executa nada.
main "$@"
