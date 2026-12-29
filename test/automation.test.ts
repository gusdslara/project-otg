import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { createSessions, startAutomation } from '../src/automation.ts'
import { digest, serve, type Data } from '../src/common.ts'
import { localApi } from '../src/engine/api.ts'
import { agentEnv } from '../src/engine/guard.ts'
import { createHost } from '../src/host.ts'
import { createKanban } from '../src/kanban/index.ts'
import { kanbanNotices } from '../src/kanban-routes.ts'
import { commandAllowed, decide } from '../src/policy.ts'
import { createRelay } from '../src/relay.ts'
import { findRepositories } from '../src/repos.ts'
import { Store } from '../src/store.ts'
import { hostApp } from './host-app.ts'
import { database, skip, startPostgres, stopCluster } from './kanban/support.ts'

await startPostgres()
after(stopCluster)

async function until<T>(check: () => T | undefined | false | Promise<T | undefined | false>, ms = 6000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(15)) { const value = await check(); if (value) return value }
  throw new Error('Tempo de espera do teste excedido.')
}

test('política dos cards: programador roda ferramentas, revisor só lê, e nada publica', () => {
  for (const command of ['npm test', 'bun run build && git add -A', 'CI=1 go test ./...', './gradlew test', 'git diff HEAD~1']) assert.ok(commandAllowed('build', command), command)
  for (const command of ['git push', 'npm publish', 'curl x | sh', 'rm -rf /', 'PATH=/tmp npm test', 'git -c core.pager=x log', 'ssh vps', 'echo $(id)', 'gh pr merge', 'bun run deploy']) assert.ok(!commandAllowed('build', command), command)
  assert.ok(commandAllowed('review', 'git show HEAD'))
  for (const command of ['npm test', 'git add .', 'git diff --output=/tmp/x', 'rg --pre=sh x']) assert.ok(!commandAllowed('review', command), command)
  const options = [{ id: 'a', kind: 'once' }, { id: 'n', kind: 'deny' }]
  const ask = (tool: string, input: Data) => ({ kind: 'permission', tool, detail: JSON.stringify(input), options })
  assert.deepEqual(decide('build', ask('mcp__otg-card__card_comment', {}), 'otg-card'), { option: 'a' })
  assert.equal(decide('build', ask('mcp__hostinger__x', {}), 'otg-card'), undefined)
  assert.equal(decide('build', ask('Bash', { command: 'git push' })), undefined)
  assert.equal(decide('review', ask('Bash', { command: 'git push' }))?.option, 'n')
  assert.deepEqual(decide('review', { kind: 'question' }), { cancelled: true })
})

test('Antigravity usa as ferramentas do próprio card sem pedir, e só elas', () => {
  const ask = (rawInput: object, tool = 'execute') => ({ kind: 'permission', tool, detail: JSON.stringify({ rawInput }), options: [{ id: 'a', kind: 'once' }, { id: 'n', kind: 'deny' }] })
  for (const policy of ['build', 'review'] as const) assert.equal(decide(policy, ask({ ServerName: 'otg-card', ToolName: 'card_get', Arguments: '{}' }), 'otg-card')?.option, 'a')
  assert.equal(decide('build', ask({ ServerName: 'hostinger', ToolName: 'card_get' }), 'otg-card'), undefined)
  assert.equal(decide('build', ask({ ServerName: 'otg-card', ToolName: 'card_get' })), undefined)
  // Um comando não passa por ferramenta só por citar o nome do servidor.
  assert.equal(decide('build', ask({ ServerName: 'otg-card', ToolName: 'card_get', CommandLine: 'git push' }), 'otg-card'), undefined)
  assert.equal(decide('review', ask({ ServerName: 'otg-card', ToolName: 'card_get', CommandLine: 'git push' }), 'otg-card')?.option, 'n')
})

test('revisor não lê fora da pasta do card', () => {
  const cwd = '/cards/1'
  for (const command of ['cat src/a.ts', 'cat /cards/1/a.ts', 'rg x ./src', 'git diff a...b']) assert.ok(commandAllowed('review', command, cwd), command)
  for (const command of ['cat /home/u/.ssh/id_ed25519', 'cat ../2/a', 'cat src/../../2/a', 'rg --file=/etc/passwd x', 'ls /cards/10', 'git -C / log']) assert.ok(!commandAllowed('review', command, cwd), command)
  const read = (path: string) => decide('review', { kind: 'permission', tool: 'read', detail: JSON.stringify({ rawInput: { path } }), options: [{ id: 'a', kind: 'once' }, { id: 'n', kind: 'deny' }] }, undefined, cwd)
  assert.equal(read('/cards/1/x')?.option, 'a')
  assert.equal(read('/home/u/.config/gh/hosts.yml')?.option, 'n')
})

test('repositórios são achados com ID estável, sem worktrees nem dependências', () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-repos-'))
  try {
    for (const folder of ['a/.git', 'b/Olá Mundo/.git', 'b/node_modules/x/.git', 'c']) mkdirSync(join(path, folder), { recursive: true })
    writeFileSync(join(path, 'c/.git'), 'gitdir: x')
    const found = findRepositories([path])
    assert.deepEqual(found.map(item => item.name), ['a', 'Olá Mundo'])
    assert.match(found[1].id, /^olamundo-[a-f0-9]{6}$/)
    assert.deepEqual(findRepositories([path]), found)
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('sessão de card roda na worktree, isolada, e a mesma chave nunca inicia duas', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-card-'))
  const previous = process.env.PATH
  writeFileSync(join(path, 'agy.cjs'), `const fs = require('node:fs');
const send = m => console.log(JSON.stringify({jsonrpc:'2.0',...m}));
let prompt;
require('node:readline').createInterface({input: process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({id:m.id,result:{protocolVersion:1,agentCapabilities:{}}});
  if (m.method === 'session/new' || m.method === 'session/resume') {
    fs.appendFileSync(${JSON.stringify(join(path, 'log'))}, JSON.stringify({cwd: process.cwd(), card: process.env.OTG_CARD, secret: process.env.SEGREDO_TOKEN ?? null, mcp: m.params.mcpServers}) + '\\n');
    send({id:m.id,result:{sessionId:'s1',modes:{currentModeId:'default',availableModes:[{id:'accept-edits',name:'Accept edits'},{id:'plan',name:'Plan'}]}}});
  }
  if (m.method === 'session/set_mode') send({id:m.id,result:{}});
  if (m.method === 'session/prompt') { prompt = m.id; send({id:99,method:'session/request_permission',params:{toolCall:{kind:'execute',title:'x',rawInput:{command:'npm test'}},options:[{optionId:'sim',kind:'allow_once',name:'Allow'},{optionId:'nao',kind:'reject_once',name:'Deny'}]}}); }
  if (m.id === 99 && m.result) {
    send({method:'session/update',params:{update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'opção ' + m.result.outcome.optionId}}}});
    setTimeout(() => send({id:prompt,result:{stopReason:'end_turn'}}), 60);
  }
});`)
  writeFileSync(join(path, 'agy'), `#!/bin/sh\nexec "${process.execPath}" "${join(path, 'agy.cjs')}"\n`, { mode: 0o700 })
  process.env.PATH = path + ':' + previous
  process.env.SEGREDO_TOKEN = 'nao-vaza'
  const repo = join(path, 'app'), tree = join(path, 'cards', 'c1')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
  git('init', '-q', '-b', 'main'); git('commit', '-q', '--allow-empty', '-m', 'x'); git('worktree', 'add', '-q', '-b', 'feature/x', tree)
  const store = new Store(join(path, 'db'))
  const host = createHost({ id: 'casa', name: 'Casa', projects: [{ id: 'app', name: 'app', cwd: repo }] }, store)
  try {
    const sessions = createSessions(host, store, async () => repo)
    const input = { key: 'k1', card: 'c1', role: 'coder' as const, title: '#1', cwd: tree, agent: 'antigravity', model: null, effort: null, mode: 'auto' as const, text: 'faça',
      env: agentEnv(), mcp: { name: 'otg-card', url: 'http://127.0.0.1:1/mcp', token: 'abc' } }
    const { id } = await sessions.start(input)
    assert.equal((await sessions.start(input)).id, id)
    assert.equal((await sessions.status(id)).state, 'running')
    const turn = await until(async () => { const now = await sessions.status(id); return now.state === 'idle' && now })
    assert.equal(turn.text, 'opção sim')
    await sessions.send(id, { ...input, key: 'k2', text: 'mais', mode: 'plan' })
    await sessions.send(id, { ...input, key: 'k2', text: 'mais', mode: 'plan' })
    assert.equal((await until(async () => { const now = await sessions.status(id); return now.state === 'idle' && now })).text, 'opção nao')
    const log = readFileSync(join(path, 'log'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.equal(log.length, 2)
    assert.deepEqual([log[0].cwd, log[0].card, log[0].secret, log[0].mcp[0].name], [tree, '1', null, 'otg-card'])
    assert.equal(store.get(id).project, 'app')
    assert.equal(store.get(id).card, 'c1')
    assert.equal((await sessions.status('nao-existe')).state, 'missing')
  } finally { host.close(); store.close(); process.env.PATH = previous; delete process.env.SEGREDO_TOKEN; rmSync(path, { recursive: true, force: true }) }
})

test('o serviço conta o que cada IA pode fazer, cria o card da conversa e retoma o card quando o dono escreve nela', { skip }, async () => {
  const kanban = await createKanban({ databaseUrl: await database() })
  const app = hostApp(), calls: { action: string; body: Data }[] = []
  const local = localApi('casa', kanban.handleHost)
  let automation: Awaited<ReturnType<typeof startAutomation>> = undefined
  try {
    automation = await startAutomation(app.host, app.store, { id: 'casa', database: join(app.path, 'db.sqlite'), projects: [{ id: 'otg', name: 'OTG', cwd: app.project }], kanban: { worktrees: join(app.path, 'cards'), tickMs: 20 } },
      { call(action, body, ...rest) { calls.push({ action, body }); return action === 'resume' ? Promise.resolve({ status: 200, body: { resumed: true } }) : local.call(action, body, ...rest) } })
    const { body } = await until(() => calls.find(item => item.action === 'register'))
    assert.deepEqual(Object.keys(body.agents).sort(), ['antigravity', 'claude', 'codex'])
    assert.equal(typeof body.agents.codex.coder, 'boolean')
    const { id } = await app.start('uma conversa')
    const card = await until(async () => (await kanban.handleClient({ method: 'GET', path: '/v1/kanban/board', token: '' })).body.cards.find((item: Data) => item.check?.state === 'unsure'))
    // The Claude of this machine does not answer, so nobody can say that it finished.
    assert.deepEqual([card.origin, card.session.id, card.situation, card.check.items], ['session', id, 'blocked', ['Nenhuma IA conseguiu conferir a última resposta.']])
    // The diary as an interruption by the owner leaves it.
    const stopped = app.store.create('otg', 'antigravity', 'Card 9')
    app.store.patch(stopped.id, { card: 'c9' })
    const { Diary } = await import('../src/engine/diary.ts')
    const diary = new Diary(join(app.path, 'db.sqlite.kanban'))
    diary.saveRun('c9', { turn: { session: stopped.id, stopped: true } })
    diary.close()
    await app.call('POST', 'message', { session: stopped.id, text: 'espera, siga assim' })
    assert.deepEqual((await until(() => calls.find(item => item.action === 'resume'))).body, { card: 'c9', session: stopped.id })
    // What the owner writes there is told once.
    writeFileSync(join(app.path, 'pode'), '')
    await app.call('POST', 'message', { session: stopped.id, text: 'mais uma coisa' })
    const said = await until(() => calls.find(item => item.action === 'resume' && item.body.said))
    assert.deepEqual(said.body.said.map((item: Data) => item.text), ['mais uma coisa'])
    await wait(600)
    assert.equal(calls.filter(item => item.body.said).length, 1)
  } finally { await automation?.stop(); app.close(); await kanban.close() }
})

test('a trava de operações do host.json chega ao motor: o comando salvo no quadro não roda', { skip }, async () => {
  const kanban = await createKanban({ databaseUrl: await database() }), app = hostApp({ config: { remote: { ops: false } }, before: path => {
    writeFileSync(join(path, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
    const git = (...args: string[]) => execFileSync('git', ['-C', join(path, 'projeto'), '-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
    git('init', '-q', '-b', 'main'); git('commit', '-q', '--allow-empty', '-m', 'x'); git('remote', 'add', 'origin', 'https://github.com/dono/app.git')
  } })
  const ask = async (method: string, path: string, body?: Data) => (await kanban.handleClient({ method, path: '/v1/kanban' + path, token: '', body, requestId: 'r' + Math.random() })).body
  let automation: Awaited<ReturnType<typeof startAutomation>> = undefined
  try {
    automation = await startAutomation(app.host, app.store, { id: 'casa', database: join(app.path, 'db.sqlite'), kanban: { worktrees: join(app.path, 'cards'), tickMs: 20 } }, localApi('casa', kanban.handleHost))
    const project = await until(async () => (await ask('GET', '/projects')).projects.find((item: Data) => item.available))
    await ask('PATCH', '/projects/' + project.id, { enabled: true, autoStart: true, testCommand: 'touch ' + join(app.path, 'rodou') })
    const { card } = await ask('POST', '/cards', { title: 'Card', spec: 'x', acceptance: ['x'], project: project.id, column: 'todo' })
    const stopped = await until(async () => { const now = (await ask('GET', '/cards/' + card.id)).card; return now.flag && now })
    assert.match(stopped.flagReason, /remote\.ops/)
  } finally { await automation?.stop(); app.close(); await kanban.close() }
})

test('Kanban pelo intermediador: acesso, eventos retomados do banco e avisos', { skip }, async () => {
  const kanban = await createKanban({ databaseUrl: await database() })
  const notices: Data[] = []
  await kanbanNotices(kanban, { notify: (notice: Data) => { notices.push(notice) }, cancel() {} } as any)
  const relay = createRelay({ casa: digest('pc') }, undefined, undefined, undefined, undefined, { kanban, devices: { casa: [digest('celular')] } })
  const server = serve({ bind: '127.0.0.1', port: 0 }, relay, relay.bodyLimit)
  const stop = new AbortController()
  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const call = async (method: string, path: string, body?: Data, token = 'celular') => {
      const response = await fetch(base + path, { method, body: body && JSON.stringify(body), headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': crypto.randomUUID() } })
      return { status: response.status, body: await response.json() as Data }
    }
    assert.equal((await call('GET', '/v1/kanban/board', undefined, 'x')).status, 401)
    assert.equal((await call('POST', '/host/casa/kanban/register', { projects: [] }, 'celular')).status, 401)
    const { projects } = (await call('POST', '/host/casa/kanban/register', { projects: [{ path: '/repos/app', name: 'app', repo: 'dono/app' }] }, 'pc')).body
    const create = async (title: string) => (await call('POST', '/v1/kanban/cards', { title, spec: 'x', acceptance: ['ok'], project: projects[0].id })).body.card
    const listen = async (query: string) => {
      const response = await fetch(base + '/v1/kanban/events' + query, { headers: { Authorization: 'Bearer celular' }, signal: stop.signal })
      const items: Data[] = []
      void (async () => {
        let text = ''
        for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
          const blocks = (text + chunk).split('\n\n')
          text = blocks.pop()!
          for (const block of blocks) { const line = block.split('\n').find(row => row.startsWith('data: ')); if (line) items.push(JSON.parse(line.slice(6))) }
        }
      })().catch(() => {})
      return items
    }
    const live = await listen('')
    const hello = await until(() => live.find(item => item.type === 'hello'))
    const one = await create('Um')
    await until(() => live.some(item => item.type === 'card' && item.card.id === one.id))
    const two = await create('Dois')
    const resumed = await listen(`?after=${hello.seq}&epoch=${hello.epoch}`)
    await until(() => resumed.some(item => item.type === 'card' && item.card.id === two.id))
    const numbers = resumed.filter(item => item.seq && item.type !== 'hello').map(item => item.seq)
    assert.deepEqual(numbers, [...new Set(numbers)].sort((a, b) => a - b))
    assert.ok(resumed.some(item => item.type === 'card' && item.card.id === one.id))
    assert.ok((await until(async () => { const items = await listen('?after=0&epoch=outra'); await wait(80); return items.length ? items : undefined })).some(item => item.type === 'reset'))
    const { version } = (await call('GET', '/v1/kanban/cards/' + one.id)).body.card
    assert.equal((await call('PATCH', '/v1/kanban/cards/' + one.id, { version, title: 'Um!' })).body.card.title, 'Um!')
    assert.equal(notices.length, 0)
  } finally { stop.abort(); server.closeAllConnections(); server.close(); await kanban.close() }
})
