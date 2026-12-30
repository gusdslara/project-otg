import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, serve, type Data, type Request } from '../src/common.ts'
import type { PollInfo } from '../shared/contract.ts'
import { EventHub } from '../src/events.ts'
import { connectRelay, createRelay } from '../src/relay.ts'
import { addProjects, renderSystemdUnit, runSetup, savedConfig, saveConfig } from '../src/setup.ts'
import { Store } from '../src/store.ts'
import { antigravitySeen, codexSeen } from '../src/terminal-agents.ts'
import { hostApp, until } from './host-app.ts'
import { temporaryFolder } from './temporary.ts'
import { freePort } from './ports.ts'

const skip = process.env.OTG_TEST_LOOPBACK !== '1'
const temporary = () => temporaryFolder('otg-iso-')
const root = new URL('../', import.meta.url).pathname

/** The real service in a process of its own. */
function service(mode: string, file: string, env: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, [join(root, 'src', 'main.ts'), mode, file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => { output += text })
  return { child, output: () => output, ended: once(child, 'exit'), async stop() { if (child.exitCode === null) { child.kill(); await once(child, 'exit') } } }
}

test('banco da main e banco da v2 recebem a migration, com os estados preenchidos e nada perdido', () => {
  const path = temporary()
  try {
    const main = `CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, project TEXT NOT NULL, agent TEXT NOT NULL, title TEXT NOT NULL, providerId TEXT, status TEXT NOT NULL,
        updated INTEGER NOT NULL, approval TEXT, finished INTEGER, model TEXT, effort TEXT);
      CREATE TABLE messages (sequence INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id), role TEXT NOT NULL, text TEXT NOT NULL, at INTEGER);
      CREATE TABLE pairing (hash TEXT PRIMARY KEY, expiry INTEGER NOT NULL);
      CREATE TABLE pairing_limits (stamp INTEGER PRIMARY KEY, attempts INTEGER NOT NULL);
      CREATE TABLE devices (hash TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE operations (key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, received INTEGER NOT NULL, response TEXT);
      CREATE TABLE hook_requests (id TEXT PRIMARY KEY, pid INTEGER NOT NULL, project TEXT NOT NULL, providerId TEXT NOT NULL, expiry INTEGER NOT NULL, data TEXT NOT NULL, result TEXT);`
    const second = `CREATE INDEX messages_by_session ON messages(session, role, at); CREATE INDEX messages_in_order ON messages(session, sequence);
      ALTER TABLE sessions ADD COLUMN cwd TEXT; ALTER TABLE messages ADD COLUMN data TEXT; ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0; ALTER TABLE sessions ADD COLUMN mode TEXT; ALTER TABLE sessions ADD COLUMN usage TEXT;
      ALTER TABLE sessions ADD COLUMN todos TEXT; ALTER TABLE sessions ADD COLUMN card TEXT;
      CREATE TABLE queue (id TEXT PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id), position REAL NOT NULL, text TEXT NOT NULL, attachments TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE INDEX queue_by_session ON queue(session, position);
      CREATE TABLE uploads (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL, received TEXT NOT NULL, sha256 TEXT, file TEXT NOT NULL, updated INTEGER NOT NULL);
      ALTER TABLE devices ADD COLUMN terminal INTEGER NOT NULL DEFAULT 0; PRAGMA user_version = 3;`
    for (const [name, schema] of [['main', main], ['v2', main + second]]) {
      const file = join(path, name + '.sqlite'), old = new DatabaseSync(file)
      old.exec(schema)
      const add = old.prepare('INSERT INTO sessions (id, project, agent, title, providerId, status, updated, finished) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      for (const [id, status] of [['fim', 'pronta'], ['nova', 'pronta'], ['falha', 'erro'], ['parada', 'interrompida'], ['viva', 'em execução']]) add.run(id, 'otg', 'claude', 'Conversa ' + id, 'p-' + id, status, 10, id === 'fim' ? 7 : null)
      old.exec("INSERT INTO messages (session, role, text, at) VALUES ('fim', 'assistant', 'Pronto.', 7); INSERT INTO settings VALUES ('autoResume', 'off'); INSERT INTO devices (hash, name) VALUES ('h', 'Celular')")
      old.close()
      new Store(file).close()
      const store = new Store(file)
      assert.deepEqual(['fim', 'nova', 'falha', 'parada', 'viva'].map(id => store.get(id).situation), ['done', 'idle', 'error', 'interrupted', 'working'], name)
      assert.deepEqual([store.get('fim').situationAt, store.get('fim').title, store.lastText('fim'), store.setting('autoResume'), store.devices().length], [7, 'Conversa fim', 'Pronto.', 'off', 1])
      assert.deepEqual(store.recover().map(row => [row.id, row.situation, row.stoppedBy]), [['viva', 'interrupted', 'restart']])
      store.close()
    }
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('banco ocupado no fim do turno é tentado de novo e a conversa não fica presa', async () => {
  const a = hostApp()
  try {
    const settle = a.store.settle.bind(a.store)
    let refused = 0
    a.store.settle = (...values) => { if (refused++ < 2) throw new Error('database is locked'); settle(...values) }
    const { id } = await a.start('oi')
    await a.line(id, 'done')
    assert.equal(refused, 3)
    assert.equal(a.host.automation.get(id).running, false)
  } finally { a.close() }
})

test('banco ocupado por mais tempo que as primeiras tentativas: a conversa interrompida não fica trabalhando para sempre', async () => {
  const a = hostApp({ timing: { save: 1 } })
  try {
    const settle = a.store.settle.bind(a.store)
    let refused = 0
    a.store.settle = (...values) => { if (refused++ < 12) throw Object.assign(new Error('database is locked'), { errcode: 5 }); settle(...values) }
    const { id } = await a.start('espera')
    await until(() => a.prompts().length)
    assert.equal((await a.call('POST', 'interrupt', { session: id })).status, 202)
    assert.equal((await a.line(id, 'interrupted')).stoppedBy, 'user')
    assert.equal(refused, 13)
    assert.equal(a.host.automation.get(id).running, false)
  } finally { a.close() }
})

test('erro em quem escuta não atrapalha a conversa', async () => {
  const a = hostApp()
  try {
    a.host.automation.onSession(() => { throw new Error('ouvinte com defeito') })
    const { id } = await a.start('oi')
    await a.line(id, 'done')
  } finally { a.close() }
})

test('retomada tenta de novo enquanto não dá para conferir o PC e, no fim, explica', async () => {
  // Esperas longas o bastante para a primeira leitura cair no meio das tentativas, mesmo com a máquina ocupada.
  const a = hostApp({ timing: { observe: 60, resume: 30, retries: [600, 600] } })
  try {
    const session = a.store.create('otg', 'claude', 'Minha', 'prov-1')
    a.store.append(session.id, 'user', 'faça')
    a.store.update(session.id, 'em execução')
    a.restart(path => writeFileSync(join(path, 'claude-falha'), ''))
    assert.equal((await a.line(session.id)).situation, 'working', 'enquanto tenta, não diz que parou')
    const line = await a.line(session.id, 'interrupted')
    assert.equal(line.stoppedBy, 'restart')
    assert.match(a.store.page(session.id).at(-1)!.text, /não continuou sozinha: Não foi possível conferir/)
  } finally { a.close() }
})

test('Antigravity e Codex abertos no terminal: estado lido do que cada um grava', () => {
  const path = temporary(), now = Date.now()
  try {
    const agy = join(path, 'agy.db'), one = new DatabaseSync(agy)
    one.exec('CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, workspace_uris TEXT, status TEXT, has_waiting_steps INTEGER, last_modified_time TEXT, non_top_level INTEGER)')
    const add = one.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?)'), at = (ago: number) => new Date(now - ago).toISOString().replace('T', ' ')
    const folder = JSON.stringify(['file:///home/x/meu%20projeto'])
    add.run('a', 'Trabalha', folder, 'CASCADE_RUN_STATUS_RUNNING', 0, at(1000), 0)
    add.run('b', 'Espera', folder, 'CASCADE_RUN_STATUS_RUNNING', 1, at(2000), 0)
    add.run('c', 'Parada', folder, 'CASCADE_RUN_STATUS_IDLE', 0, at(3000), 0)
    add.run('d', 'Morreu', folder, 'CASCADE_RUN_STATUS_RUNNING', 0, at(3_600_000), 0)
    add.run('e', 'Subagente', folder, 'CASCADE_RUN_STATUS_RUNNING', 0, at(1000), 1)
    add.run('f', 'Sem pasta', 'nada', '', 0, at(1000), 0)
    one.close()
    assert.deepEqual(antigravitySeen(now, agy).map(row => [row.id, row.live, row.cwd]), [['a', 'busy', '/home/x/meu projeto'], ['b', 'waiting', '/home/x/meu projeto'], ['c', 'idle', '/home/x/meu projeto'], ['d', 'idle', '/home/x/meu projeto']])

    const index = join(path, 'codex.sqlite'), two = new DatabaseSync(index)
    two.exec('CREATE TABLE threads (id TEXT, title TEXT, cwd TEXT, approval_mode TEXT, updated_at INTEGER, rollout_path TEXT, archived INTEGER)')
    const thread = (id: string, ...types: string[]) => {
      writeFileSync(join(path, id), types.map(type => JSON.stringify({ timestamp: 'x', type: 'event_msg', payload: { type } })).join('\n') + '\n')
      two.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, 0)').run(id, id, '/x', 'on-request', Math.floor(now / 1000), join(path, id))
    }
    thread('meio', 'task_started', 'agent_message'); thread('fim', 'task_started', 'task_complete'); thread('corte', 'task_started', 'turn_aborted')
    two.close()
    assert.deepEqual(Object.fromEntries(codexSeen(now, index).map(row => [row.id, [row.live, row.ended]])), { meio: ['busy', undefined], fim: ['idle', 'done'], corte: ['idle', 'interrupted'] })
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('Codex no terminal numa subpasta aparece trabalhando e depois terminado', async () => {
  const a = hostApp({ before: path => {
    mkdirSync(join(path, '.codex')); mkdirSync(join(path, 'projeto', 'web'))
    const db = new DatabaseSync(join(path, '.codex', 'state_5.sqlite'))
    db.exec('CREATE TABLE threads (id TEXT, title TEXT, cwd TEXT, approval_mode TEXT, updated_at INTEGER, rollout_path TEXT, archived INTEGER)')
    db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, 0)').run('t1', 'Ajusta o rodapé', join(path, 'projeto', 'web'), 'on-request', Math.floor(Date.now() / 1000), join(path, 'rollout'))
    db.close()
    writeFileSync(join(path, 'rollout'), JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }) + '\n')
  } })
  try {
    const last = () => a.items.findLast(item => item.type === 'session' && item.session.providerId === 't1')?.session
    await until(() => last()?.situation === 'working')
    assert.deepEqual([last().project, last().agent, last().title], ['otg', 'codex', 'Ajusta o rodapé'])
    writeFileSync(join(a.path, 'rollout'), JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete' } }) + '\n')
    await until(() => last()?.situation === 'done')
  } finally { a.close() }
})

test('lacuna nos eventos faz o PC contar de novo como tudo está', { skip }, async () => {
  const batches: Data[] = [], stop = new AbortController(), hub = new EventHub('e')
  const server = serve({ bind: '127.0.0.1', port: 0, web: false }, async (request: Request) => {
    if (request.path.endsWith('/poll')) { await wait(40); return { status: 200, body: { live: false } } }
    if (request.path.endsWith('/events')) batches.push(request.body as Data)
    return { status: 200, body: { ok: true, live: false } }
  })
  await once(server, 'listening')
  try {
    for (let i = 0; i < 4200; i++) hub.publish('x', { i })
    let calls = 0
    const link = connectRelay('http://127.0.0.1:' + (server.address() as AddressInfo).port, 'casa', 'k', async () => ({ status: 200, body: {} }), () => [], stop.signal,
      { hub, watch: () => {}, terminals: () => [], name: 'Casa', resync: () => { calls++; hub.publish('session', { session: { id: 's', situation: 'question' } }) } })
    await until(() => batches.some(batch => (batch.items ?? []).some((item: Data) => item.type === 'session')))
    assert.equal(calls, 1)
    stop.abort()
    await link
  } finally { stop.abort(); server.closeAllConnections(); server.close() }
})

test('PC que acabou de abrir diz o que roda assim que souber, e não meio minuto depois', { skip }, async () => {
  const told: Data[] = [], stop = new AbortController(), work = { busy: [], idleSince: 1000 }
  const server = serve({ bind: '127.0.0.1', port: 0, web: false }, async (request: Request) => {
    if (request.path.endsWith('/poll')) { told.push(request.body as Data); await wait(100); return { status: 200, body: { live: false } } }
    return { status: 200, body: { ok: true, live: false } }
  })
  await once(server, 'listening')
  try {
    // The signals take a moment to be read for the first time, and the first call leaves before.
    const begun = Date.now(), link = connectRelay('http://127.0.0.1:' + (server.address() as AddressInfo).port, 'casa', 'k', async () => ({ status: 200, body: {} }), () => [], stop.signal,
      { hub: new EventHub('e'), watch: () => {}, terminals: () => [], name: 'Casa', resync: () => {}, info: () => ({ protocol: 3, bootId: 'b', ...(Date.now() - begun > 500 ? { work } : {}) }) as unknown as PollInfo })
    await until(() => told.some(body => body.work), 15_000)
    assert.ok(told.filter(body => body.bootId && !body.work).length < 3, 'sem repetir tudo a cada chamada')
    const known = told.length
    await until(() => told.length > known + 3)
    assert.ok(told.slice(known).every(body => !body.work), 'depois volta ao ritmo de sempre')
    stop.abort()
    await link
  } finally { stop.abort(); server.closeAllConnections(); server.close() }
})

test('print de card passa pelo intermediador; outro corpo grande continua recusado', async () => {
  const relay = createRelay({ casa: digest('k') }, undefined, { salt: 'sal', hash: scryptSync('senha-de-teste', 'sal', 32).toString('hex') })
  const evidence = '/v1/kanban/cards/0197a0e0-0000-7000-8000-000000000001/evidence'
  assert.equal(relay.bodyLimit('POST', evidence, 'sem login'), 16 * 1024, 'só depois do login')
  const { token } = (await relay({ method: 'POST', path: '/v1/login', token: '', body: { password: 'senha-de-teste' } })).body
  assert.ok(relay.bodyLimit('POST', evidence, token)! >= 1_572_864 * 4 / 3)
  assert.equal(relay.bodyLimit('POST', '/v1/kanban/cards', token), undefined)
  assert.ok(relay.bodyLimit('POST', '/host/casa/kanban/session', 'k')! >= 8 * 1024 * 1024)
  assert.equal(relay.bodyLimit('POST', '/host/casa/kanban/session', 'errado'), 16 * 1024)
})

test('intermediador sobe com o Postgres fora do ar e com arquivos secundários estragados', { skip }, async () => {
  const path = temporary(), port = await freePort(), closed = 1 // Nobody listens there; a free port could be taken by the Postgres of another test.
  const file = join(path, 'relay.json')
  for (const name of ['devices.json', 'machines.json', 'hosts.json', 'push.json']) writeFileSync(join(path, name), '{quebrado', { mode: 0o600 })
  writeFileSync(file, JSON.stringify({ bind: '127.0.0.1', port, web: false, hosts: { casa: digest('k'), 'ruim demais': 'x' }, webPassword: undefined }), { mode: 0o600 })
  const relay = service('relay', file, { OTG_STATE_DIR: path, OTG_KANBAN_DATABASE_URL: `postgres://otg:segredo@127.0.0.1:${closed}/otg` })
  try {
    await until(() => relay.output().includes('Intermediador OTG disponível.'), 15_000)
    assert.match(relay.output(), /O banco do Kanban não respondeu/)
    assert.doesNotMatch(relay.output(), /segredo@/)
    const base = 'http://127.0.0.1:' + port
    const polled = await fetch(base + '/host/casa/poll', { method: 'POST', headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' }, body: JSON.stringify({ devices: [digest('celular')], instance: 'a', received: [], name: 'Casa' }), signal: AbortSignal.timeout(15_000) })
    assert.equal(polled.status, 200, 'as máquinas conectam')
    const board = await fetch(base + '/host/casa/kanban/work', { method: 'POST', headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' }, body: '{}' })
    assert.equal(board.status, 503)
  } finally { await relay.stop(); rmSync(path, { recursive: true, force: true }) }
})

test('projeto estragado na configuração não derruba a automação dos cards', { skip }, async () => {
  const path = temporary(), file = join(path, 'host.json'), folder = join(path, 'app')
  mkdirSync(folder)
  writeFileSync(file, JSON.stringify({ id: 'casa', name: 'Casa', bind: '127.0.0.1', port: await freePort(), web: false, database: join(path, 'db.sqlite'), autoProjects: false,
    relay: { url: 'https://127.0.0.1:1', token: 'credencial-de-teste-123' }, projects: [null, 7, { id: 'app', name: 'App', cwd: folder }] }), { mode: 0o600 })
  const host = service('host', file, { HOME: path })
  try {
    // The engine is up when it tries to talk to the relay, which is away in this test.
    await until(() => /Kanban: /.test(host.output()), 15_000)
    assert.doesNotMatch(host.output(), /Cannot read|undefined/)
    assert.match(host.output(), /Projeto “Projeto 1” fora de uso/)
  } finally { await host.stop(); rmSync(path, { recursive: true, force: true }) }
})

test('segunda cópia do serviço para antes de mexer nas conversas da primeira', { skip }, async () => {
  const path = temporary(), port = await freePort(), file = join(path, 'host.json'), database = join(path, 'db.sqlite')
  writeFileSync(file, JSON.stringify({ id: 'casa', name: 'Casa', bind: '127.0.0.1', port, web: false, database, autoProjects: false, projects: [{ id: 'some', name: 'Some', cwd: join(path, 'nao-existe') }] }), { mode: 0o600 })
  const env = { HOME: path }
  const first = service('host', file, env)
  try {
    await until(() => first.output().includes('Serviço OTG disponível.'), 15_000)
    assert.match(first.output(), /Projeto “Some” fora de uso/)
    const store = new Store(database), { id } = store.create('some', 'claude', 'Em andamento')
    store.update(id, 'em execução')
    const second = service('host', file, env)
    const [code] = await second.ended
    assert.equal(code, 1)
    assert.match(second.output(), /porta \d+ já está em uso/)
    assert.equal(store.get(id).status, 'em execução')
    store.close()
  } finally { await first.stop(); rmSync(path, { recursive: true, force: true }) }
})

test('setup preserva credencial e projetos: arquivo estragado usa a cópia ou para, sem gerar outra chave', async () => {
  const path = temporary(), file = join(path, 'host.json'), folder = join(path, 'novo'), home = process.env.HOME
  mkdirSync(folder)
  process.env.HOME = path
  const log = console.log, lines: string[] = []
  console.log = (...values: unknown[]) => { lines.push(values.join(' ')) }
  try {
    const good = { id: 'casa', name: 'Casa', port: 8790, tunnel: { target: 'x@y' }, database: join(path, 'db.sqlite'), relay: { url: 'https://otg.example.com', token: 'credencial-de-teste-123' }, projects: [{ id: 'velho', name: 'Velho', cwd: join(path, 'sumiu') }] }
    saveConfig(file, good)
    await runSetup(['--config', file, '--no-service', '--dir', folder])
    const { data } = savedConfig(file)
    assert.deepEqual([data!.relay.token, data!.tunnel, data!.projects.map((item: Data) => item.id)], ['credencial-de-teste-123', { target: 'x@y' }, ['velho', 'novo']])
    assert.ok(lines.some(line => line.includes('pasta não encontrada: Velho')))
    assert.equal(statSync(file + '.bak').mode & 0o777, 0o600)

    writeFileSync(file, '{"id": "casa", ')
    await runSetup(['--config', file, '--no-service', '--prune'])
    assert.equal(savedConfig(file).data!.relay.token, 'credencial-de-teste-123')
    assert.deepEqual(savedConfig(file).data!.projects.map((item: Data) => item.id), [], 'a cópia era a primeira versão, e --prune tirou a pasta que sumiu')

    writeFileSync(file, '{"id": "casa", '); writeFileSync(file + '.bak', '')
    await assert.rejects(runSetup(['--config', file, '--no-service']), /Nada foi alterado/)
    assert.equal(readFileSync(file, 'utf8'), '{"id": "casa", ')
    assert.doesNotMatch(lines.join('\n'), /credencial-de-teste/)
  } finally { console.log = log; process.env.HOME = home; rmSync(path, { recursive: true, force: true }) }
})

test('projeto somado no setup nunca muda o ID dos que já existem', () => {
  const old = [{ id: 'app', name: 'App', cwd: '/a/app' }]
  assert.deepEqual(addProjects(old, [{ id: 'app', name: 'app', cwd: '/b/app' }, { id: 'outro', name: 'App', cwd: '/a/app' }]), [...old, { id: 'app-2', name: 'app', cwd: '/b/app' }])
})

test('serviço do systemd espera cada vez mais entre as tentativas e nunca desiste', () => {
  const units = [renderSystemdUnit({ hostId: 'casa', repoDir: '/r', nodeBin: '/n', configPath: '/c', pathEnv: '/p' }), ...['otg-host', 'otg-relay'].map(name => readFileSync(join(root, 'deploy', name + '.service'), 'utf8'))]
  for (const unit of units) for (const setting of ['StartLimitIntervalSec=0', 'Restart=always', 'RestartSteps=6', 'RestartMaxDelaySec=300']) assert.match(unit, new RegExp('^' + setting + '$', 'm'))
})

test('imagem do intermediador leva toda pasta que o código usa', () => {
  const used = new Set<string>()
  const visit = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) visit(join(folder, entry.name))
      else if (entry.name.endsWith('.ts')) for (const [, target] of readFileSync(join(folder, entry.name), 'utf8').matchAll(/(?:from|new URL\()\s*'((?:\.\.?\/)+[^']+)'/g)) {
        const inside = join(folder, target).slice(root.length).split('/')
        if (inside.length > 1) used.add(inside[0])
      }
    }
  }
  visit(join(root, 'src'))
  used.delete('src')
  assert.ok(used.has('shared'))
  const docker = readFileSync(join(root, 'deploy', 'Dockerfile.relay'), 'utf8'), [build, final] = docker.split(/^FROM node/m), allowed = readFileSync(join(root, 'deploy', 'Dockerfile.relay.dockerignore'), 'utf8').split('\n')
  for (const name of used) {
    assert.match(final, new RegExp('COPY .*\\./' + name + '\\b'), name)
    assert.ok(allowed.includes('!' + name), name)
  }
  assert.match(build, /COPY shared \.\/shared[\s\S]*bun run build/, 'o console também lê a tabela de estados')
})
