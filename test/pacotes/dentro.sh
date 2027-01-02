#!/bin/sh
# Roda dentro do contêiner, com o usuário da pessoa: prepara o OTG do jeito que ela faria e confere tudo até a conta entrar.
set -eu
say() { printf '== %s\n' "$*"; }
# Sem internet, quando o teste a tira: o pacote tem de trazer tudo.
"$@"
PATH=$HOME/.local/bin:$PATH; export PATH
url=$(otg abrir --mostrar)
say "endereço: ${url%%ativar/*}ativar/…"
case $url in http://localhost:8787/#/ativar/*) ;; *) echo "endereço inesperado: $url" >&2; exit 1 ;; esac
NODE=$HOME/.local/share/otg/node/bin/node
[ -x "$NODE" ] || NODE=node
"$NODE" - "${url##*/}" <<'FIM'
const code = process.argv[2], base = 'http://localhost:8787', password = 'um cavalo correto grampeia'
const post = async (path, body) => { const answer = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return [answer.status, await answer.json()] }
const page = await fetch(base + '/'); if (!page.ok || !(await page.text()).includes('/assets/')) throw new Error('o console não veio no pacote')
const [status, made] = await post('/v1/setup', { code, organization: 'Casa', name: 'Ana', email: 'ana', password, language: 'pt-BR' })
if (status !== 200) throw new Error(JSON.stringify(made))
const [, { token }] = await post('/v1/login', { email: 'ana', password })
for (let left = 60; left--;) {
  const { items } = await (await fetch(base + '/v1/machines', { headers: { Authorization: 'Bearer ' + token } })).json()
  if (items.some(item => item.state === 'online')) { console.log('== a conta entrou e a máquina está conectada'); process.exit(0) }
  await new Promise(done => setTimeout(done, 1000))
}
throw new Error('a máquina não apareceu no painel')
FIM
otg doctor
guia=$(otg guia </dev/null); printf '%s\n' "$guia"
case $guia in *'Painel: http://localhost:8787'*'Claude Code: não instalado'*) ;; *) echo 'o guia não disse como a máquina está' >&2; exit 1 ;; esac
case $(otg atualizar --yes) in *'nenhum pacote desta máquina traz uma mais nova'*) ;; *) echo 'otg atualizar não respondeu' >&2; exit 1 ;; esac
say 'para e liga de novo'
if command -v otg-host >/dev/null; then service() { otg-host "$1"; }; else service() { systemctl --user "$1" otg-host; }; fi
service stop
if ls "$HOME"/.local/share/project-otg/painel/banco/postmaster.pid 2>/dev/null; then echo 'o banco ficou aberto' >&2; exit 1; fi
service start
for _ in $(seq 60); do if curl -fsS http://localhost:8787/health >/dev/null 2>&1; then say pronto; exit 0; fi; sleep 1; done
echo 'não voltou depois de parar' >&2; exit 1
