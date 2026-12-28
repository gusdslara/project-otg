// Um host de verdade (src/) sobre um sistema de mentira (test/system): o PATH só tem os programas falsos do teste, o ajudante com root
// é o do repositório numa pasta descartável, e a internet é a que está escrita aqui. Nada chega na máquina de quem roda.
// Quem sobe é ferramentas.spec.ts, que manda uma linha por vez na entrada: "entrou" e "sem-ajudante".
import { spawnSync } from 'node:child_process'
import { randomBytes, scryptSync } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import type { TestContext } from 'node:test'
import { createInterface } from 'node:readline'
import { digest, secret, serve } from '../../../src/common.ts'
import { connectRelay, createRelay } from '../../../src/relay.ts'
import { web } from '../../../src/tools/latest.ts'
import { world } from '../../../test/system/world.ts'

const port = Number(process.env.OTG_REAL_TOOLS_PORT)
if (!homedir().startsWith(tmpdir())) throw new Error('Use um HOME descartável dentro do TMPDIR.')
const tmux = spawnSync('/bin/sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).stdout.trim()
const row = (cycle: string, latest: string, lts = false) => ({ cycle, latest, lts, eol: false })
const published: Record<string, unknown> = { 'nodejs.json': [row('24', '24.12.0', true), row('22', '22.21.1', true)], 'go.json': [row('1.25', '1.25.5')], '@openai/codex/latest': { version: '0.99.0' } }
web.fetch = async url => { const found = Object.entries(published).find(([end]) => url.endsWith(end)); if (!found) throw new Error('sem internet'); return Response.json(found[1]) }

const ends: (() => unknown)[] = []
const a = world({ after: (end: () => unknown) => { ends.push(end) } } as unknown as TestContext, { files: {
  '.nvm/nvm.sh': 'nvm() { nvm-chamada "$@"; }\n', '.nvm/versions/node/v24.4.0/bin/node': '', '.nvm/versions/node/v22.18.0/bin/node': '', '.nvm/alias/default': '24.4.0\n', 'projeto/.nvmrc': 'v22\n',
} })
a.tool('nvm-chamada', `cd '${a.home}/.nvm'; case "$1" in install) mkdir -p "versions/node/v$2/bin"; : >"versions/node/v$2/bin/node" ;; uninstall) rm -rf "versions/node/v$2" ;; alias) echo "$3" >alias/default ;; esac; echo "nvm $*"`)
a.tool('codex', 'case "$*" in "login --with-api-key") read -r k; echo "chave $k"; echo "$k" >"$STATE/chave" ;; "login status") [ -e "$STATE/chave" ] ;; *) echo 0.9.2 ;; esac')
a.tool('gh', `case "$*" in
  'auth login'*) echo '! First copy your one-time code: AB12-CD34'; printf 'Press Enter to open https://github.com/login/device in your browser... '; read -r x; while [ -d "$STATE" ] && [ ! -e "$STATE/entrou" ]; do espera-real 0.02; done ;;
  *status*) [ -e "$STATE/entrou" ] && echo 'Logged in to github.com account ana-exemplo' ;; *) echo gh 2.80.0 ;; esac`)
a.tool('tmux', 'exec ' + tmux + ' "$@"')

const token = secret(), salt = randomBytes(16).toString('hex')
const relay = createRelay({ casa: digest(token) }, undefined, { salt, hash: scryptSync('senha-de-teste', salt, 32).toString('hex') })
const server = serve({ bind: '127.0.0.1', port, web: true }, relay, relay.bodyLimit), cancel = new AbortController()
void connectRelay('http://127.0.0.1:' + port, 'casa', token, request => a.app.host.handle(request, request.webLogin === true), () => a.app.store.deviceHashes(), cancel.signal, { hub: a.app.host.hub, watch: a.app.host.setRemoteWatch, terminals: () => a.app.store.terminalHashes() })

let closing = false
function close() {
  if (closing) return
  closing = true
  cancel.abort(); server.close(); server.closeAllConnections()
  for (const end of ends.reverse()) end()
  process.exit(0)
}
createInterface({ input: process.stdin }).on('line', line => {
  if (line === 'entrou') a.say('entrou')
  if (line === 'sem-ajudante') a.rule('none')
  // O que cada programa recebeu, para provar que a chave nunca vira argumento.
  if (line === 'chamadas') console.log('CHAMADAS ' + JSON.stringify(a.calls()))
}).on('close', close)
process.on('SIGTERM', close)
process.on('SIGINT', close)
console.log('PRONTO')
