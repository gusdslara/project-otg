import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { arch } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test, { type TestContext } from 'node:test'
import type { OpId, Tool } from '../../shared/contract.ts'
import { web } from '../../src/tools/latest.ts'
import { MISE_VERSION } from '../../src/tools/steps.ts'
import { fits, wantsOf } from '../../src/tools/usage.ts'
import { until } from '../host-app.ts'
import type { Data } from '../../src/common.ts'
import { person } from '../people.ts'
import { world } from '../system/world.ts'

const TMUX = spawnSync('/bin/sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).stdout.trim()
const lines = (...rows: [cycle: string, latest: string, lts?: boolean][]) => rows.map(([cycle, latest, lts = false]) => ({ cycle, latest, lts, eol: false }))
const PUBLISHED: Record<string, unknown> = {
  'nodejs.json': lines(['25', '25.9.0'], ['24', '24.12.0', true], ['22', '22.21.1', true]), 'eclipse-temurin.json': lines(['26', '26.0.1+8'], ['25', '25.0.5+9', true], ['21', '21.0.13+2', true]),
  'python.json': lines(['3.14', '3.14.2'], ['3.13', '3.13.11']), 'go.json': lines(['1.25', '1.25.5']), 'rust.json': lines(['1.92', '1.92.0']), 'bun.json': lines(['1', '1.4.2']), 'dotnet.json': lines(['10', '10.0.4', true]), 'deno.json': lines(['2.6', '2.6.3']),
  '@anthropic-ai/claude-code/latest': { version: '2.2.0' }, '@openai/codex/latest': { version: '0.99.0' }, 'cli/cli/releases/latest': { tag_name: 'v2.90.0' }, 'gitlab-org%2Fcli/releases?per_page=1': [{ tag_name: 'v1.141.0' }], 'v1/models?limit=1': { data: [] }, 'versions/all': '21.0.9-tem,21.0.13-tem,21.0.13-zulu,25.0.5-tem,26.0.1-tem',
}
type Options = Parameters<typeof world>[1] & { offline?: boolean }
/** A home with nvm, SDKMAN and rustup, and an internet that only has what the test wrote. */
async function home(t: TestContext, { files = {}, offline, ...options }: Options = {}, before: (a: ReturnType<typeof world>) => void = () => {}) {
  const asked: string[] = [], real = web.fetch
  web.fetch = async url => {
    asked.push(url)
    const found = Object.entries(PUBLISHED).find(([end]) => url.endsWith(end))
    if (offline || !found) throw new Error('sem internet')
    return typeof found[1] === 'string' ? new Response(found[1]) : Response.json(found[1])
  }
  t.after(() => { web.fetch = real })
  const a = world(t, { files, ...options })
  for (const name of ['sdk-chamada', 'nvm-chamada', 'rustup', 'npm', 'curl', 'tar', 'install']) a.tool(name)
  a.without('mise')
  before(a)
  const put = (name: string, content: string, mode = 0o644) => { mkdirSync(dirname(join(a.home, name)), { recursive: true }); writeFileSync(join(a.home, name), content, { mode }) }
  const list = async (who?: Parameters<typeof a.as>[0]): Promise<Record<string, Tool>> => {
    const { status, body } = await a.app.call('GET', 'tools', {}, a.as(who))
    assert.equal(status, 200)
    return Object.fromEntries((body.items as Tool[]).map(tool => [tool.id, tool]))
  }
  await list()
  if (!offline) await until(async () => (await list()).claude.latest)
  return { ...a, put, list, asked }
}
const MANAGED = {
  '.nvm/nvm.sh': 'nvm() { nvm-chamada "$@"; }\n', '.nvm/versions/node/v24.4.0/bin/node': '', '.nvm/versions/node/v22.18.0/bin/node': '', '.nvm/versions/node/v9.11.2/bin/node': '', '.nvm/alias/default': 'lts/*\n', '.nvm/alias/lts/*': 'lts/krypton\n', '.nvm/alias/lts/krypton': 'v24.4.0\n',
  '.sdkman/bin/sdkman-init.sh': 'sdk() { read -r one; sdk-chamada "$@" "[$one]"; }\n', '.sdkman/candidates/java/21.0.9-tem/release': '', '.sdkman/candidates/java/17.0.1-tem/release': '',
  '.rustup/settings.toml': 'default_toolchain = "1.90.0-x86_64-unknown-linux-gnu"\n', '.rustup/toolchains/1.90.0-x86_64-unknown-linux-gnu/bin/rustc': '',
  'projeto/.nvmrc': 'v22\n', 'projeto/pom.xml': '<maven.compiler.release>21</maven.compiler.release>', 'projeto/api/package.json': '{"engines":{"node":">=20"}}',
}
const withJava = (a: { home: string }) => symlinkSync(join(a.home, '.sdkman/candidates/java/21.0.9-tem'), join(a.home, '.sdkman/candidates/java/current'))

test('o que cada projeto pede sai dos arquivos dele, e a versão casa por número', () => {
  assert.deepEqual([fits('24.4.0', false, '24'), fits('24.4.0', false, 'v24.4'), fits('24.4.0', false, '^24.9.1'), fits('22.4.0', false, '^24.9.1'), fits('24.4.0', false, '~24.5'), fits('2.4.0', false, '24'), fits('21.0.9-tem', false, '21'), fits('22.1.0', true, '>=20'), fits('22.1.0', false, '>=20'), fits('22.1.0', true, '')],
    [true, true, true, false, false, false, true, true, false, true])
})

test('respeita o nvm, o SDKMAN e o rustup que já existem, e mostra qual versão está em uso e por quem', async t => {
  const a = await home(t, { files: MANAGED }, withJava), found = await a.list()
  assert.deepEqual(found.nodejs.versions!.map(item => [item.version, item.active, item.from, item.usedBy]), [['24.4.0', true, 'nvm', []], ['22.18.0', false, 'nvm', ['OTG']], ['9.11.2', false, 'nvm', []]])
  assert.deepEqual([found.nodejs.version, found.nodejs.latest, found.nodejs.from], ['24.4.0', '24.12.0', 'nvm'])
  assert.deepEqual(found.java.versions!.map(item => [item.version, item.active, item.from, item.usedBy]), [['21.0.9-tem', true, 'SDKMAN', ['OTG']], ['17.0.1-tem', false, 'SDKMAN', []]])
  assert.deepEqual(found.rust.versions!.map(item => [item.version, item.active, item.from]), [['1.90.0', true, 'rustup']])
  assert.deepEqual(found.nodejs.actions, ['tool.install', 'tool.update', 'tool.remove', 'tool.default'])
  // Not Go: the one of the system (/usr/local/go) is seen from here too.
  assert.deepEqual([found.deno.installed, found.deno.actions], [false, ['tool.install']])
  assert.deepEqual(found.claude.actions, ['tool.update', 'tool.remove', 'agent.connect'])
  // What came with the system says why there is nothing to do with it from here.
  assert.ok(found.git.actions.length === 0 && found.git.locked)
})

test('quem usa é cortado pelo alcance, e a conta só aparece para quem cuida das ferramentas', async t => {
  const a = await home(t, { files: { ...MANAGED, 'segredo/.nvmrc': '24' } }, a => { withJava(a); a.app.host.context.addProject({ path: join(a.home, 'segredo'), name: 'segredo' }) })
  a.tool('gh', 'echo "  Logged in to github.com account ana-exemplo (x)"')
  const mine = await a.list(), cut = await a.list(person('dev', { can: ['machines.view'] }))
  assert.deepEqual(mine.nodejs.usedBy.sort(), ['OTG', 'segredo'])
  assert.deepEqual(cut.nodejs.usedBy, ['OTG', 'Outros'])
  assert.deepEqual([mine.github.login!.account, cut.github.login!.account, cut.github.login!.state], ['ana-exemplo', undefined, 'ok'])
  assert.doesNotMatch(JSON.stringify(cut), /segredo|ana-exemplo/)
})

/** Operation, parameters, what the plan shows, who is called and with what. */
const RUNS: [OpId, unknown, string[], string, string[][]][] = [
  ['tool.install', { tool: 'nodejs', version: '22' }, ['nvm install 22.21.1'], 'nvm-chamada', [['install', '22.21.1']]],
  ['tool.install', { tool: 'nodejs' }, ['nvm install 24.12.0'], 'nvm-chamada', [['install', '24.12.0']]],
  ['tool.install', { tool: 'java', version: '25' }, ['sdk install java 25.0.5-tem'], 'sdk-chamada', [['install', 'java', '25.0.5-tem', '[n]']]],
  ['tool.install', { tool: 'rust', version: '1.92.0' }, ['rustup toolchain install 1.92.0 --profile default --no-self-update'], 'rustup', [['toolchain', 'install', '1.92.0', '--profile', 'default', '--no-self-update']]],
  ['tool.update', { tools: ['nodejs'] }, ['nvm install 24.12.0', 'nvm alias default 24.12.0'], 'nvm-chamada', [['install', '24.12.0'], ['alias', 'default', '24.12.0']]],
  ['tool.update', { tools: ['java'] }, ['sdk install java 21.0.13-tem', 'sdk default java 21.0.13-tem'], 'sdk-chamada', [['install', 'java', '21.0.13-tem', '[n]'], ['default', 'java', '21.0.13-tem', '[n]']]],
  ['tool.default', { tool: 'nodejs', version: '22.18.0' }, ['nvm alias default 22.18.0'], 'nvm-chamada', [['alias', 'default', '22.18.0']]],
  ['tool.default', { tool: 'java', version: '17.0.1-tem' }, ['sdk default java 17.0.1-tem'], 'sdk-chamada', [['default', 'java', '17.0.1-tem', '[n]']]],
  ['tool.remove', { tool: 'nodejs', version: '22.18.0' }, ['nvm uninstall 22.18.0'], 'nvm-chamada', [['uninstall', '22.18.0']]],
  ['tool.remove', { tool: 'rust' }, ['rustup toolchain uninstall 1.90.0-x86_64-unknown-linux-gnu'], 'rustup', [['toolchain', 'uninstall', '1.90.0-x86_64-unknown-linux-gnu']]],
]
test('instalar, atualizar, remover e escolher a versão pelo gerenciador do dono, com os argumentos exatos', async t => {
  for (const [op, params, commands, name, expected] of RUNS) await t.test(op + ' ' + JSON.stringify(params), async t => {
    const a = await home(t, { files: MANAGED }, withJava)
    a.forget()
    const made = await a.plan(op, params)
    assert.deepEqual(made.commands, commands)
    assert.deepEqual(a.calls(name), [], 'a prévia não chama o gerenciador')
    const { status, body } = await a.start(made)
    assert.equal(status, 202, JSON.stringify(body))
    const ended = await a.ended(body.id)
    assert.equal(ended.state, 'done', JSON.stringify(ended))
    assert.deepEqual(a.calls(name).map(call => call.args), expected)
    assert.ok(a.app.items.some(item => item.type === 'tools'))
  })
})

test('remover pede o nome com a versão, lista quem usa e não tira o chão do próprio OTG', async t => {
  const a = await home(t, { files: MANAGED }, withJava), made = await a.plan('tool.remove', { tool: 'nodejs', version: '22.18.0' })
  assert.equal(made.confirm, 'Node.js 22.18.0')
  assert.equal(made.effects.notes[0].params!.names, 'OTG')
  assert.equal((await a.start(made, { confirm: 'Node.js' })).status, 400)
  assert.equal((await a.ask('tool.remove', { tool: 'nodejs' })).status, 400)
  assert.equal((await a.ask('tool.remove', { tool: 'nodejs', version: '18.0.0' })).status, 404)
  assert.equal((await a.ask('tool.default', { tool: 'nodejs', version: '18.0.0' })).status, 404)
  assert.match((await a.plan('tool.default', { tool: 'nodejs', version: '24.4.0' })).blocked!.text, /já é a padrão/)
  assert.match((await a.plan('tool.remove', { tool: 'git' })).blocked!.text, /Veio com o sistema/)
  const { execPath } = process
  try {
    process.execPath = join(a.home, '.nvm/versions/node/v24.4.0/bin/node')
    assert.match((await a.plan('tool.remove', { tool: 'nodejs', version: '24.4.0' })).blocked!.text, /O próprio OTG/)
  } finally { process.execPath = execPath }
})

test('parâmetro inválido de ferramenta e de agente é recusado, e nada roda', async t => {
  const a = await home(t, { files: MANAGED }, withJava)
  a.forget()
  const evil = ['24 1', '24;id', '$24', '-24', '--help', '', '24\n1', 'latest', 24, null]
  const refused: [OpId, unknown][] = [
    ...evil.flatMap(version => (['tool.install', 'tool.remove', 'tool.default'] as OpId[]).map((op): [OpId, unknown] => [op, { tool: 'nodejs', version }])),
    ...['sudo', '', 'nodejs;id', '-x', 7, 'constructor'].flatMap((tool): [OpId, unknown][] => [['tool.install', { tool }], ['tool.remove', { tool }], ['tool.default', { tool, version: '1' }], ['tool.update', { tools: [tool] }]]),
    ['tool.update', {}], ['tool.update', { tools: [] }], ['tool.update', { tools: 'git' }], ['tool.install', { tool: 'git', version: '2' }], ['tool.install', { tool: 'nodejs', force: true }], ['tool.default', { tool: 'claude', version: '2' }],
    ['agent.connect', { agent: 'claude' }], ['agent.connect', { agent: 'outro', method: 'account' }], ['agent.connect', { agent: 'antigravity', method: 'key' }], ['agent.connect', { agent: 'claude', method: 'senha' }], ['agent.connect', { agent: 'constructor', method: 'account' }],
    ['agent.connect', { agent: 'claude', method: 'key', key: 'sk-ant-' + 'a'.repeat(40) }], ['agent.disconnect', { agent: 'git' }], ['agent.disconnect', {}],
  ]
  for (const [op, params] of refused) assert.equal((await a.ask(op, params)).status, 400, op + ' ' + JSON.stringify(params))
  assert.deepEqual(a.calls().filter(call => /chamada|rustup|mise|curl/.test(call.name)), [])
})

test('sem gerenciador, entra o mise: baixado na versão certa e conferido antes de abrir', async t => {
  const a = await home(t), made = await a.plan('tool.install', { tool: 'go' })
  assert.equal(made.title.params!.version, '1.25.5')
  assert.match(made.commands[0], new RegExp('^curl .*releases/download/v' + MISE_VERSION.replaceAll('.', '\\.') + '/mise-v'))
  assert.equal(made.commands.at(-1), 'mise use --global go@1.25.5')
  a.tool('curl', 'while [ $# -gt 1 ]; do [ "$1" != -o ] || { mkdir -p "${2%/*}"; echo adulterado >"$2"; }; shift; done')
  const { body } = await a.start(made), ended = await a.ended(body.id)
  assert.deepEqual([ended.state, ended.error!.text], ['failed', 'O arquivo baixado não é o que foi publicado. Nada foi instalado.'])
  assert.deepEqual([a.calls('tar').length, a.calls('install').length, existsSync(join(a.home, '.cache/otg'))], [0, 0, false])
})

test('com o mise: lê as versões dele e usa o nome que ele conhece', async t => {
  const a = await home(t, {}, a => { a.tool('mise', '[ "$1" != ls ] || cat "$STATE/mise"'); a.say('mise', JSON.stringify({ java: [{ version: 'temurin-21.0.9+10.0.LTS', installed: true, active: true, install_path: '/x' }], python: [{ version: '3.13.1', installed: true, active: true }, { version: '3.12.0', installed: false }] })) })
  const found = await a.list()
  assert.deepEqual(found.python.versions!.map(item => [item.version, item.active, item.from]), [['3.13.1', true, 'mise']])
  assert.match(found.java.version!, /^21\.0\.9/)
  assert.deepEqual((await a.plan('tool.update', { tools: ['python'] })).commands, ['mise use --global python@3.13.11'])
  assert.deepEqual((await a.plan('tool.install', { tool: 'java' })).commands, ['mise install java@temurin-25'])
  a.forget()
  assert.equal((await a.go('tool.remove', { tool: 'java' })).state, 'done')
  assert.deepEqual(a.calls('mise').filter(call => call.args[0] !== 'ls').map(call => call.args), [['uninstall', 'java@temurin-21.0.9+10.0.LTS']])
})

test('pacote do sistema passa pelo ajudante; sem ele, vem o comando para copiar', async t => {
  const a = await home(t)
  assert.deepEqual((await a.plan('tool.install', { tool: 'redis' })).commands, ['sudo -n ' + a.helper + ' package redis-server'])
  assert.equal((await a.go('tool.install', { tool: 'redis' })).state, 'done')
  assert.ok(a.calls('apt-get').some(call => call.args.slice(-2).join(' ') === 'install redis-server'))
  a.rule('none'); await a.settled()
  const made = await a.plan('tool.install', { tool: 'redis' })
  assert.deepEqual([made.commands, Boolean(made.blocked)], [['sudo apt-get install --no-remove redis-server'], true])
})

test('instalar pacote como root pede a mesma permissão por qualquer porta', async t => {
  const a = await home(t), dev = person('dev', { can: ['machines.view', 'tools.manage'] }), boss = person('dev', { can: ['machines.view', 'tools.manage', 'system.manage'] })
  for (const tool of ['redis', 'caddy']) {
    const { status, body } = await a.ask('tool.install', { tool }, dev)
    assert.deepEqual([status, body.capability], [403, 'system.manage'])
    assert.equal((await a.ask('tool.install', { tool }, boss)).status, 200)
  }
  assert.equal((await a.ask('tool.install', { tool: 'go' }, dev)).status, 200)
  assert.deepEqual([(await a.list(dev)).redis.actions, (await a.list(boss)).redis.actions, (await a.list(dev)).go.actions], [[], ['tool.install'], ['tool.install']])
})

test('agente: instala, atualiza e remove pelo caminho oficial, sem root', async t => {
  const a = await home(t)
  a.without('codex')
  assert.deepEqual((await a.plan('tool.install', { tool: 'codex' })).commands, ['curl -fsSL --proto =https --retry 2 --create-dirs -o ' + a.home + '/.cache/otg/codex-instalar.sh https://chatgpt.com/codex/install.sh', 'sh ' + a.home + '/.cache/otg/codex-instalar.sh'])
  assert.match((await a.plan('tool.install', { tool: 'claude' })).blocked!.text, /já está instalado/)
  assert.deepEqual((await a.plan('tool.update', { tools: ['claude'] })).commands, ['claude update'])
  const gone = await a.plan('tool.remove', { tool: 'claude' })
  assert.deepEqual([gone.confirm, gone.commands], ['Claude Code', ['rm -rf -- ' + a.home + '/claude ' + a.home + '/.local/share/claude']])
  assert.equal((await a.go('tool.remove', { tool: 'claude' })).state, 'done')
  assert.equal(existsSync(join(a.home, 'claude')), false)
  assert.equal(a.calls('sudo').filter(call => !['ready', 'read'].includes(call.args[2])).length, 0)
})

for (const [tool, program, begin, title] of [['github', 'gh', 'gh_2.90.0', 'GitHub CLI'], ['gitlab', 'glab', 'glab_1.141.0', 'GitLab CLI']] as const) test(title + ': a soma do arquivo é conferida com a lista publicada', { skip: !['x64', 'arm64'].includes(arch()) }, async t => {
  const a = await home(t), name = begin + '_linux_' + (arch() === 'x64' ? 'amd64' : 'arm64') + '.tar.gz', sum = createHash('sha256').update('pacote\n').digest('hex')
  a.without(program)
  a.say('somas', '0'.repeat(64) + '  outro.tar.gz\n' + sum + '  ' + name + '\n')
  a.tool('curl', 'while [ $# -gt 1 ]; do [ "$1" != -o ] || out=$2; shift; done; mkdir -p "${out%/*}"; case $1 in *checksums.txt) cat "$STATE/somas" >"$out" ;; *) echo pacote >"$out" ;; esac')
  const ended = await a.go('tool.install', { tool })
  assert.equal(ended.state, 'done', JSON.stringify(ended))
  assert.deepEqual(a.calls('install')[0].args.slice(0, 3), ['-D', '-m', '755'])
  assert.ok(a.calls('install')[0].args.at(-1)!.endsWith('/bin/' + program))
  a.say('somas', '0'.repeat(64) + '  ' + name + '\n')
  assert.equal((await a.go('tool.install', { tool })).state, 'failed')
  assert.equal(a.calls('install').length, 1)
})

test('sem internet a lista aparece do mesmo jeito, e instalar diz o que falta', async t => {
  const a = await home(t, { files: MANAGED, offline: true }, withJava), found = await a.list()
  assert.deepEqual([found.nodejs.version, found.nodejs.latest], ['24.4.0', undefined])
  assert.equal((await a.ask('tool.install', { tool: 'nodejs' })).status, 409)
  assert.deepEqual((await a.plan('tool.install', { tool: 'nodejs', version: '22.1.0' })).commands, ['nvm install 22.1.0'])
  assert.equal((await a.ask('tool.install', { tool: 'java', version: '25' })).status, 409)
  // Only fixed addresses go out, with nothing about the machine or its projects.
  assert.ok(a.asked.every(url => /^https:\/\/(endoflife\.date|registry\.npmjs\.org|api\.github\.com|gitlab\.com|api\.sdkman\.io)\//.test(url) && !/otg|vps|projeto/i.test(url)))
})

const KEYS = { claude: 'sk-ant-api03-' + 'Ab1_'.repeat(8), codex: 'sk-proj-' + 'Cd2-'.repeat(8), github: 'ghp_' + 'Ef3'.repeat(12) } as const
for (const [agent, key] of Object.entries(KEYS)) test('a chave de ' + agent + ' não aparece em prévia, tarefa, banco de tarefas, evento, saída nem argumento', async t => {
  const a = await home(t)
  // A program that repeats what it received, and that signs in only with it.
  a.tool('codex', 'case "$*" in "login --with-api-key") read -r k; echo "chave $k"; echo "$k" >"$STATE/entrou" ;; "login status") [ -e "$STATE/entrou" ] ;; logout) rm "$STATE/entrou" ;; *) echo 0.9.2 ;; esac')
  a.tool('gh', 'case "$*" in *--with-token) read -r k; echo "token $k" >&2; echo "$k" >"$STATE/entrou" ;; *status*) [ -e "$STATE/entrou" ] && echo "Logged in to github.com account ana-exemplo" ;; *logout*) rm "$STATE/entrou" ;; *) echo gh 2.80.0 ;; esac')
  const made = await a.plan('agent.connect', { agent, method: 'key' })
  for (const wrong of [undefined, '', 'errada', key + ' x', '-' + key]) { const { status, body } = await a.start(made, { key: wrong }); assert.equal(status, 400); assert.ok(!JSON.stringify(body).includes(key)) }
  const { status, body } = await a.start(made, { key }), ended = await a.ended(body.id)
  assert.deepEqual([status, ended.state], [202, 'done'], JSON.stringify(ended))
  const login = (await a.list())[agent].login!
  assert.equal(login.state, 'ok'); assert.ok(login.keySavedAt! > Date.now() - 60_000)
  const rows = a.app.store.db.prepare('SELECT * FROM tasks').all()
  for (const place of [made, body, ended, rows, a.app.items, a.calls(), await a.list()]) assert.ok(!JSON.stringify(place).includes(key))
  if (agent === 'claude') assert.equal(a.app.store.setting('claudeKey'), key); else assert.equal(a.told('entrou'), key + '\n')

  assert.equal((await a.go('agent.disconnect', { agent })).state, 'done')
  assert.equal(a.app.store.setting('claudeKey'), undefined)
  assert.notEqual((await a.list())[agent].login!.state, 'ok')
  assert.equal((await a.list())[agent].login!.keySavedAt, undefined)
})

test('a chave do Claude é conferida antes de guardar: recusada ou sem resposta, nada fica', async t => {
  const a = await home(t), key = KEYS.claude, before = web.fetch, sent: Record<string, string>[] = []
  t.after(() => { web.fetch = before })
  const connect = async (answer: () => Promise<Response>) => { web.fetch = async (url, signal, headers) => url.startsWith('https://api.anthropic.com/v1/models') ? (sent.push(headers!), answer()) : before(url, signal); return a.go('agent.connect', { agent: 'claude', method: 'key' }, { key }) }
  assert.match((await connect(async () => new Response('', { status: 401 }))).error!.text, /não aceitou a chave/)
  assert.match((await connect(async () => { throw new Error('sem internet') })).error!.text, /Não deu para conferir/)
  assert.match((await connect(async () => new Response('', { status: 529 }))).error!.text, /Não deu para conferir/)
  assert.deepEqual([a.app.store.setting('claudeKey'), (await a.list()).claude.login!.state, (await a.list()).claude.login!.keySavedAt], [undefined, 'missing', undefined])
  assert.equal((await connect(async () => Response.json({ data: [] }))).state, 'done')
  assert.deepEqual([a.app.store.setting('claudeKey'), sent.every(headers => headers['x-api-key'] === key)], [key, true])
})

const signing = async (t: TestContext) => { const a = await home(t); a.tool('tmux', 'exec ' + TMUX + ' "$@"'); return a }
const asks = (a: Awaited<ReturnType<typeof home>>, id: string) => until(async () => { const found = await a.task(id); if (found.endedAt) throw new Error(JSON.stringify(found)); return found.asks })

test('entrar com a conta do GitHub: o endereço e o código saem do terminal invisível, e a tarefa segue sozinha', { skip: !TMUX }, async t => {
  const a = await signing(t)
  a.tool('gh', `case "$*" in
    'auth login'*) echo '! First copy your one-time code: AB12-CD34'; printf 'Press Enter to open https://github.com/login/device in your browser... '; read -r x; echo "segredo do terminal"; while [ -d "$STATE" ] && [ ! -e "$STATE/entrou" ]; do espera-real 0.02; done ;;
    *status*) [ -e "$STATE/entrou" ] && echo 'Logged in to github.com account ana-exemplo' ;; esac`)
  const { body } = await a.start(await a.plan('agent.connect', { agent: 'github', method: 'account' }))
  assert.deepEqual(await asks(a, body.id), { kind: 'link', url: 'https://github.com/login/device', code: 'AB12-CD34' })
  a.say('entrou')
  const ended = await a.ended(body.id)
  assert.deepEqual([ended.state, ended.output, ended.asks], ['done', '', undefined])
  assert.ok(a.calls('tmux').some(call => call.args.includes('kill-server')))
})

test('autorizar os quadros do GitHub pede só a permissão Projects a mais, e só entrando com a conta', async t => {
  const a = await home(t)
  a.tool('gh', 'echo gh 2.90.0'); a.tool('tmux', 'exit 0')
  const commands = async (params: Data) => (await a.plan('agent.connect', params)).commands.map((item: Data | string) => typeof item === 'string' ? item : JSON.stringify(item)).join()
  assert.match(await commands({ agent: 'github', method: 'account', projects: true }), /--web --scopes project/)
  assert.doesNotMatch(await commands({ agent: 'github', method: 'account' }), /scopes/)
  for (const params of [{ agent: 'claude', method: 'account', projects: true }, { agent: 'github', method: 'key', projects: true }, { agent: 'github', method: 'account', projects: 'repo,admin' }]) assert.equal((await a.ask('agent.connect', params)).status, 400)
})

test('entrar com a conta do Claude: pede o código de volta, e ele não vira argumento', { skip: !TMUX }, async t => {
  const a = await signing(t), url = 'https://claude.ai/oauth/authorize?code=true&state=' + 'x'.repeat(300), code = 'codigo-de-mentira#' + 'y'.repeat(20)
  a.put('claude', `#!/bin/sh
case "$*" in
  'auth login') printf "Opening browser to sign in...\\nIf the browser didn't open, visit: ${url}\\nPaste code here if prompted > "; read -r code; [ "$code" = '${code}' ] || exit 1; : >"$HOME/entrou" ;;
  'auth status') [ -e "$HOME/entrou" ] && echo '{"loggedIn":true,"email":"ana@exemplo.com"}' || echo '{"loggedIn":false}' ;;
  agents) echo '[]' ;; *) echo 2.1.0 ;;
esac`, 0o755)
  const begin = async () => { const { body } = await a.start(await a.plan('agent.connect', { agent: 'claude', method: 'account' })); return body.id as string }
  const first = await begin(), asked = await asks(a, first)
  assert.ok(asked!.kind === 'input' && asked.label.params!.url === url, JSON.stringify(asked))
  await a.act(first, { action: 'answer', text: 'errado-errado' })
  assert.match((await a.ended(first)).error!.text, /não aceitou o código/)
  const second = await begin()
  await asks(a, second)
  assert.equal((await a.act(second, { action: 'answer', text: code })).status, 200)
  const ended = await a.ended(second)
  assert.equal(ended.state, 'done', JSON.stringify(ended))
  assert.equal((await a.list()).claude.login!.account, 'ana@exemplo.com')
  for (const place of [a.calls(), ended, a.app.items]) assert.ok(!JSON.stringify(place).includes(code))
})

/** A Codex that waits for the browser as the real one does: in this machine, and ending only after its last page is opened. */
const CODEX = `#!${process.execPath}
const { existsSync, writeFileSync } = require('node:fs'), at = process.env.HOME + '/entrou', asked = process.argv.slice(2).join(' ')
if (asked === 'login status') { console.log(existsSync(at) ? 'Logged in using ChatGPT' : 'Not logged in'); process.exit(existsSync(at) ? 0 : 1) }
if (asked === 'login --device-auth') { console.log('Enable device code login for Codex in ChatGPT security settings'); process.exit(1) }
if (asked !== 'login') { console.log('codex-cli 0.99.0'); process.exit(0) }
const server = require('node:http').createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost'), port = server.address().port
  if (url.pathname === '/success') { response.end('pronto', () => process.exit(0)); return }
  if (url.pathname !== '/auth/callback' || url.searchParams.get('state') !== 'estado-1') { response.writeHead(400).end(); return }
  if (url.searchParams.get('code') !== 'codigo-de-mentira') { response.end('erro', () => process.exit(1)); return }
  writeFileSync(at, ''); response.writeHead(302, { location: 'http://localhost:' + port + '/success?id_token=x' }).end()
}).listen(0, '127.0.0.1', () => console.log('Starting local login server on http://localhost:' + server.address().port + '.\\nIf your browser did not open, navigate to this URL to authenticate:\\n\\nhttps://auth.openai.com/oauth/authorize?response_type=code&client_id=app_x&redirect_uri=' + encodeURIComponent('http://localhost:' + server.address().port + '/auth/callback') + '&code_challenge=' + 'z'.repeat(300) + '&state=estado-1\\n\\nOn a remote or headless machine? Use codex login --device-auth instead.'))
`
test('entrar com a conta do Codex: sem ligar nada no ChatGPT, o endereço de volta é entregue ao programa na própria máquina', { skip: !TMUX }, async t => {
  const a = await signing(t)
  a.put('codex', CODEX, 0o755)
  const begin = async () => {
    const { body } = await a.start(await a.plan('agent.connect', { agent: 'codex', method: 'account' })), asked = await asks(a, body.id)
    assert.ok(asked!.kind === 'input', JSON.stringify(asked))
    return { id: body.id as string, back: new URL(new URL(String(asked.label.params!.url)).searchParams.get('redirect_uri')!) }
  }
  const answered = async (make: (back: URL) => string) => { const { id, back } = await begin(); await a.act(id, { action: 'answer', text: make(back) }); return a.ended(id) }
  for (const [make, why] of [
    [() => 'codigo-de-mentira', /não é o endereço da página/], [() => 'http://127.0.0.1:1/auth/callback?code=codigo-de-mentira&state=estado-1', /não é o endereço da página/],
    [back => back + '?code=codigo-de-mentira&state=outro', /outra tentativa/], [back => back + '?error=access_denied&state=estado-1', /não liberou/], [back => back + '?code=vencido&state=estado-1', /não terminou de entrar/],
  ] as [(back: URL) => string, RegExp][]) assert.match((await answered(make)).error!.text, why)
  assert.equal((await a.list()).codex.login!.state, 'missing')
  const ended = await answered(back => back + '?code=codigo-de-mentira&state=estado-1')
  assert.deepEqual([ended.state, ended.output], ['done', ''], JSON.stringify(ended))
  assert.equal((await a.list()).codex.login!.state, 'ok')
  for (const place of [a.calls(), ended, a.app.items]) assert.ok(!JSON.stringify(place).includes('codigo-de-mentira'))

  // The browser of the machine itself needs nobody to paste anything.
  a.put('entrou', ''); const { id, back } = await begin()
  await fetch(back + '?code=codigo-de-mentira&state=estado-1')
  assert.equal((await a.ended(id)).state, 'done')
})

test('cancelar fecha o terminal invisível', { skip: !TMUX }, async t => {
  const a = await signing(t)
  a.tool('gh', 'case "$*" in "auth login"*) echo "code: AB12-CD34 https://github.com/login/device"; espera-real 30 ;; esac')
  const { body } = await a.start(await a.plan('agent.connect', { agent: 'github', method: 'account' }))
  await asks(a, body.id)
  assert.equal((await a.act(body.id, { action: 'cancel' })).body.state, 'cancelled')
  const socket = await until(() => a.calls('tmux').find(call => call.args.includes('kill-server'))?.args[1])
  await until(() => spawnSync(TMUX, ['-S', socket, 'list-sessions']).status !== 0)
})

test('os arquivos de um projeto são só lidos', t => {
  const a = world(t, { files: { 'x/package.json': '{"engines":{"node":"^24"},"packageManager":"bun@1.4.0"}', 'x/mise.toml': '[env]\nnode = "9"\n[tools]\njava = "temurin-21"\ngo = ["1.25", "1.24"]\n', 'x/quebrado/package.json': '{', 'x/node_modules/y/.nvmrc': '4', 'x/.tool-versions': 'python 3.13.1\n# ruby 3\n' } })
  const wants = wantsOf([{ id: 'x', name: 'X', path: join(a.home, 'x') }])
  assert.deepEqual(Object.fromEntries([...wants].map(([tool, by]) => [tool, by.get('x')])), { nodejs: '^24', bun: '1.4.0', java: 'temurin-21', go: '1.25', python: '3.13.1' })
  assert.equal(readFileSync(join(a.home, 'x/quebrado/package.json'), 'utf8'), '{')
})
