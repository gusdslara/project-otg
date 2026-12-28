import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { parseAgyModels } from '../src/agents.ts'
import { digest, errorReply, reply, secret, serve, type Data, type Request } from '../src/common.ts'
import { connectRelay, createRelay } from '../src/relay.ts'
import { createHost } from '../src/host.ts'
import { Store } from '../src/store.ts'
import { temporaryFolder } from './temporary.ts'

const skip = process.env.OTG_TEST_LOOPBACK !== '1'
const get = (path: string, token = ''): Request => ({ path, token, method: 'GET' })
const post = (path: string, body: Data, token = '', extra: Partial<Request> = {}): Request =>
  ({ path, token, body, method: 'POST', requestId: randomUUID(), ...extra })

function setup(timing = { poll: 200, job: 1500, online: 5000 }) {
  const key = secret()
  const relay = createRelay({ casa: digest(key) }, timing)
  const call = async (request: Request) => { try { return await relay(request) } catch (error) { return errorReply(error) } }
  const poll = (body: Data = {}, signal?: AbortSignal) =>
    call(post('/host/casa/poll', { devices: [digest('celular')], ...body }, key, { signal }))
  return { key, relay, call, poll }
}

test('pedido entregue a uma conexão morta volta na próxima consulta do PC', async () => {
  const { call, poll, key } = setup()
  const first = poll({ instance: 'a', received: [] })
  const answer = call(get('/pc/casa/v1/inventory', 'celular'))
  const lost = (await first).body.job
  assert.ok(lost)
  // The answer never reached the machine, so its next poll does not list the job.
  const again = (await poll({ instance: 'a', received: [] })).body.job
  assert.equal(again.id, lost.id)
  // Once confirmed, it is not delivered a third time.
  assert.equal((await poll({ instance: 'a', received: [lost.id] })).body.job, undefined)
  await call(post('/host/casa/result', { id: lost.id, result: reply({ ok: true }) }, key))
  assert.equal((await answer).status, 200)
})

test('o mesmo PC substitui a própria conexão antiga, e outro processo espera', async () => {
  const { poll } = setup()
  const stale = poll({ instance: 'a', received: [] })
  const fresh = poll({ instance: 'a', received: [] })
  assert.equal((await stale).body.job, undefined)
  assert.equal((await poll({ instance: 'b', received: [] })).status, 409)
  assert.equal((await fresh).status, 200)
})

test('conexão fechada libera a vaga na hora', async () => {
  const { poll } = setup({ poll: 5000, job: 1500, online: 5000 })
  const gone = new AbortController()
  const first = poll({ instance: 'a' }, gone.signal)
  gone.abort()
  await first
  const next = new AbortController()
  const second = poll({ instance: 'b' }, next.signal)
  next.abort()
  assert.equal((await second).status, 200)
})

test('tentativas de senha de um endereço não bloqueiam os outros', async () => {
  const relay = createRelay({}, undefined, { salt: 'x', hash: '0'.repeat(64) })
  const login = async (ip: string) => {
    try { return (await relay(post('/v1/login', { password: 'errada' }, '', { ip }))).status } catch (error) { return errorReply(error).status }
  }
  for (let i = 0; i < 5; i++) assert.equal(await login('203.0.113.1'), 401)
  assert.equal(await login('203.0.113.1'), 429)
  assert.equal(await login('203.0.113.2'), 401)
})

test('o console compilado de novo com o relay no ar abre: os arquivos de nome novo são achados, e nada fora da pasta', { skip }, async () => {
  const path = temporaryFolder('otg-console-'), assets = join(path, 'dist', 'assets')
  mkdirSync(assets, { recursive: true })
  const build = (name: string) => { rmSync(assets, { recursive: true }); mkdirSync(assets); writeFileSync(join(assets, name), 'const console = 1'); writeFileSync(join(path, 'dist', 'index.html'), '<script src="/assets/' + name + '"></script>') }
  build('app-antigo.js'); writeFileSync(join(path, 'segredo.js'), 'x')
  const server = serve({ bind: '127.0.0.1', port: 0, web: true, built: pathToFileURL(join(path, 'dist') + '/') }, () => reply({ error: 'Rota não encontrada.' }, 404))
  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const script = async () => { const page = await (await fetch(base + '/')).text(); return fetch(base + /src="([^"]+)"/.exec(page)![1]) }
    assert.equal((await script()).status, 200)
    build('app-novo.js')
    // The folder is read at most once a second.
    await wait(1050)
    const found = await script()
    assert.deepEqual([found.status, await found.text(), found.headers.get('content-type')], [200, 'const console = 1', 'text/javascript; charset=utf-8'])
    for (const name of ['/assets/nada.js', '/assets/..%2f..%2fsegredo.js', '/assets/%2e%2e/%2e%2e/segredo.js']) assert.equal((await fetch(base + name)).status, 404, name)
  } finally { server.closeAllConnections(); server.close(); rmSync(path, { recursive: true, force: true }) }
})

test('5.000 sessões chegam pelo intermediador, limitadas às mais recentes', { skip }, async () => {
  const path = temporaryFolder('otg-big-')
  const file = join(path, 'db.sqlite')
  const store = new Store(file)
  const raw = new DatabaseSync(file)
  raw.exec('BEGIN')
  const insert = raw.prepare("INSERT INTO sessions(id,project,agent,title,status,updated) VALUES (?, 'otg', 'codex', ?, 'pronta', ?)")
  const say = raw.prepare("INSERT INTO messages(session,role,text,at) VALUES (?, ?, 'x', ?)")
  for (let i = 0; i < 5000; i++) {
    insert.run('s' + i, 'Sessão com um título longo o bastante para pesar ' + 'x'.repeat(120) + i, i)
    for (let j = 0; j < 20; j++) say.run('s' + i, j % 2 ? 'assistant' : 'tool', j)
  }
  raw.exec('COMMIT')
  raw.close()
  // The conversations of who runs the tests are not part of the count.
  const home = process.env.HOME
  process.env.HOME = path
  const host = createHost({ id: 'casa', name: 'Casa', projects: [{ id: 'otg', name: 'OTG', cwd: path }] }, store)
  const key = secret()
  const relay = createRelay({ casa: digest(key) })
  const server = serve({ bind: '127.0.0.1', port: 0 }, relay, relay.bodyLimit)
  const cancel = new AbortController()
  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const token = store.pair(store.issuePairing(), 'Android')
    void connectRelay(base, 'casa', key, request => host.handle(request), () => store.deviceHashes(), cancel.signal)
    await wait(300)
    const response = await fetch(base + '/pc/casa/v1/inventory', { headers: { Authorization: 'Bearer ' + token } })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.sessions.length, 500)
    assert.equal(body.sessionsTotal, 5000)
    assert.equal(body.sessions[0].id, 's4999')
    const started = Date.now()
    await host.handle(get('/v1/inventory', token))
    assert.ok(Date.now() - started < 1500, 'inventário levou ' + (Date.now() - started) + ' ms')
  } finally {
    cancel.abort(); server.closeAllConnections(); server.close(); host.close(); store.close()
    if (home === undefined) delete process.env.HOME; else process.env.HOME = home
    rmSync(path, { recursive: true, force: true })
  }
})

test('queda do intermediador: o PC se conecta sozinho quando ele volta', { skip }, async () => {
  const key = secret(), cancel = new AbortController()
  const open = async (port: number) => {
    const server = serve({ bind: '127.0.0.1', port }, createRelay({ casa: digest(key) }, { poll: 40, job: 2000, online: 1200 }))
    await once(server, 'listening')
    return server
  }
  const shut = (server: Awaited<ReturnType<typeof open>>) => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) }
  let server = await open(0)
  const { port } = server.address() as AddressInfo, base = 'http://127.0.0.1:' + port
  const read = () => fetch(base + '/pc/casa/v1/inventory', { headers: { Authorization: 'Bearer celular' } }).then(response => response.status, () => 0)
  const answers = async () => {
    let status = 0
    for (const end = Date.now() + 8000; status !== 200 && Date.now() < end; await wait(50)) status = await read()
    return status
  }
  const connection = connectRelay(base, 'casa', key, async () => reply({ ok: true }), () => [digest('celular')], cancel.signal)
  try {
    assert.equal(await answers(), 200)
    await shut(server)
    assert.equal(await read(), 0)
    server = await open(port)
    assert.equal(await answers(), 200, 'a máquina voltou sem ninguém mexer nele')
  } finally { cancel.abort(); await connection; await shut(server) }
})

test('corpo grande só é aceito do PC autenticado', { skip }, async () => {
  const key = secret()
  const relay = createRelay({ casa: digest(key) })
  const server = serve({ bind: '127.0.0.1', port: 0 }, relay, relay.bodyLimit)
  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const send = (token: string) => fetch(base + '/host/casa/result', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'x', result: { status: 200, body: { text: 'a'.repeat(700_000) } } }),
    }).then(response => response.status, () => 413)
    assert.equal(await send(key), 200)
    assert.equal(await send('outro'), 413)
  } finally { server.closeAllConnections(); server.close() }
})

test('sessão em subpasta pertence ao projeto mais específico', () => {
  const path = temporaryFolder('otg-sub-')
  const inner = join(path, 'app')
  mkdirSync(join(inner, 'src'), { recursive: true })
  const store = new Store(':memory:')
  const host = createHost({ id: 'casa', name: 'Casa', projects: [
    { id: 'tudo', name: 'Tudo', cwd: path }, { id: 'app', name: 'App', cwd: inner }] }, store)
  try {
    assert.equal(host.projectAt(join(inner, 'src'))?.id, 'app')
    assert.equal(host.projectAt(path)?.id, 'tudo')
    assert.equal(host.projectAt(join(path, '..')), undefined)
    assert.equal(host.projectAt(join(path, 'nao-existe')), undefined)
  } finally { host.close(); store.close(); rmSync(path, { recursive: true, force: true }) }
})

test('banco antigo recebe as migrations uma vez e preserva os dados', () => {
  const path = temporaryFolder('otg-mig-')
  const file = join(path, 'db.sqlite')
  try {
    const old = new DatabaseSync(file)
    old.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, project TEXT NOT NULL, agent TEXT NOT NULL, title TEXT NOT NULL,
        providerId TEXT, status TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE messages (sequence INTEGER PRIMARY KEY, session TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL);
      INSERT INTO sessions VALUES ('a','p','claude','Antiga',NULL,'pronta',1);
      INSERT INTO messages VALUES (1,'a','user','oi')`)
    old.close()
    new Store(file).close()
    const store = new Store(file)
    assert.equal(store.get('a').title, 'Antiga')
    assert.equal(store.get('a').cwd, null)
    assert.equal(store.messages('a').length, 1)
    store.close()
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('repetição com o mesmo ID durante a execução recebe a mesma resposta', async () => {
  const path = temporaryFolder('otg-op-')
  const store = new Store(':memory:')
  const host = createHost({ id: 'casa', name: 'Casa', projects: [{ id: 'otg', name: 'OTG', cwd: path }] }, store)
  try {
    const token = store.pair(store.issuePairing(), 'Web')
    const request = post('/v1/start', { project: 'otg', agent: 'codex' }, token)
    const [first, second] = await Promise.all([host.handle(request), host.handle(request)])
    assert.equal(first.status, 201)
    assert.equal(second.body.session?.id, first.body.session.id)
    assert.equal(store.list().length, 1)
  } finally { host.close(); store.close(); rmSync(path, { recursive: true, force: true }) }
})

test('modelos do agy agrupam as variantes de esforço', () => {
  assert.deepEqual(parseAgyModels('Fetching available models...\ngemini-4-neon-high\tGemini Neon (High)\ngemini-4-neon-low\tGemini Neon (Low)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\n'), [
    { id: 'gemini-4-neon', label: 'Gemini Neon', efforts: ['low', 'high'] },
    { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)', efforts: [] },
  ])
})
