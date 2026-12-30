import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { HOST_ROUTES, PROTOCOL, RELAY_ROUTES, type Principal } from '../../shared/contract.ts'
import { digest, serve, type Data } from '../../src/common.ts'
import { channelModule } from '../../src/channel/index.ts'
import { relayModuleFactories, type RelayContext, type RelayModule } from '../../src/relay-modules.ts'
import { createRelay } from '../../src/relay.ts'
import { hostApp, until } from '../host-app.ts'
import { kanban, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { PASSWORD, webPassword } from '../people.ts'
import { addUser, join1, listen, world } from './world.ts'

await startPostgres()
after(stopCluster)

/** The relay of version 0.3.1 in what matters to a host: it knows no people, sends the plain request and refuses a whole batch because of one item without a number. */
function oldRelay(token: string) {
  const batches: Data[] = [], polls: Data[] = [], refused: Data[] = [], jobs: Data[] = [], waiting = new Map<string, (result: Data) => void>()
  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const body = text ? JSON.parse(text) : {}, action = request.url!.split('/').at(-1)
    const answer = (status: number, value: Data) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    if (request.headers.authorization !== 'Bearer ' + token) return answer(401, { error: 'Credencial de máquina inválida.' })
    if (action === 'poll') {
      if (!Array.isArray(body.devices) || body.devices.length > 512 || body.devices.some((hash: unknown) => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) return answer(400, {})
      polls.push(body)
      for (let i = 0; i < 5 && !jobs.length; i++) await wait(10)
      const job = jobs.shift()
      return answer(200, job ? { job } : { live: true })
    }
    if (action === 'events') {
      const items = Array.isArray(body.items) ? body.items : []
      batches.push(body)
      if (items.length > 1000 || items.some((item: Data) => !Number.isSafeInteger(item?.seq) || typeof item.type !== 'string')) { refused.push(body); return answer(400, { error: 'Eventos inválidos.' }) }
      return answer(200, { seq: items.at(-1)?.seq ?? body.seq, live: true })
    }
    if (action === 'result') { waiting.get(body.id)?.(body.result); return answer(200, { ok: true }) }
    return answer(404, {})
  })
  let next = 0
  return {
    server, batches, polls, refused,
    ask: (request: Data) => new Promise<Data>(resolve => { const id = 'job-' + ++next; waiting.set(id, resolve); jobs.push({ id, request }) }),
  }
}
const stopServer = async (server: Server) => { server.closeAllConnections(); await new Promise(done => server.close(done)) }

test('intermediador da v3, depois o da 0.3.1, no mesmo endereço: o mesmo host continua atendendo o dono, sem reiniciar', async () => {
  const app = hostApp(), phone = app.store.pair(app.store.issuePairing(), 'Celular')
  const relay = createRelay({ casa: digest('pc-casa') }, { poll: 40, job: 3000, online: 5000 }, webPassword)
  const first = serve({ bind: '127.0.0.1', port: 0, web: false }, relay)
  await once(first, 'listening')
  const { port } = first.address() as AddressInfo, base = 'http://127.0.0.1:' + port, link = join1(base, 'casa', app)
  const inventory = () => fetch(base + '/pc/casa/v1/inventory', { headers: { Authorization: 'Bearer ' + phone } })
  try {
    await until(async () => (await inventory()).status === 200)
    await app.start('na versão nova')
    await until(async () => (await (await inventory()).json()).sessions.length === 1)
    await stopServer(first)

    const old = oldRelay('pc-casa')
    old.server.listen(port, '127.0.0.1')
    await once(old.server, 'listening')
    await until(() => old.polls.length > 1, 20_000)
    // The owner of 0.3.1 is anybody it lets through: a paired device, and its web login.
    const get = { method: 'GET', path: '/v1/inventory', elevated: false }
    assert.equal((await old.ask({ ...get, token: phone, webLogin: false })).status, 200)
    assert.equal((await old.ask({ ...get, token: digest('casa:web'), webLogin: true })).status, 200)
    assert.equal((await old.ask({ ...get, token: 'desconhecido', webLogin: false })).status, 401)
    // A person made up on the way is not believed: this relay does not know people.
    const forged = await old.ask({ ...get, token: 'desconhecido', webLogin: false, principal: { id: 'x', role: 'admin', can: [], projects: '*' }, at: Date.now() })
    assert.equal(forged.status, 401)
    await app.start('na versão antiga')
    for (let i = 0; i < 10; i++) { app.host.context.live({ type: 'machine.live', metrics: app.host.pollInfo().metrics } as never); await wait(20) }
    await until(() => old.batches.flatMap(batch => batch.items).some((item: Data) => item.type === 'session' && item.session.title === 'na versão antiga'))
    assert.deepEqual([old.refused, JSON.stringify(old.batches.map(batch => batch.items)).includes('machine.live')], [[], false], 'fora de items ela ignora')
    await stopServer(old.server)
  } finally { await link.stop(); app.close() }
})

test('sem Postgres há uma pessoa só: entra com a senha e as rotas de hoje funcionam; as de contas dizem que não estão aqui', async () => {
  const app = hostApp(), a = await world({ accounts: false })
  try {
    await a.connect(app)
    assert.deepEqual((await a.call('GET', '/v1/access')).body, { passwordLogin: true, protocol: 3, accounts: false })
    assert.equal((await a.call('POST', '/v1/login', { password: 'errada' })).status, 401)
    const web = await a.login()
    assert.deepEqual([(await a.call('GET', '/v1/me', undefined, web)).body.user.role, (await a.call('GET', '/v1/me', undefined, web)).body.machines.map((item: Data) => item.id)], ['admin', ['casa', 'outro']])
    for (const path of ['inventory', 'search', 'runtime', 'dns']) assert.equal((await a.call('GET', '/pc/casa/v1/' + path, undefined, web, { query: { q: 'nada' } })).status, 200, path)
    const session = await a.call('POST', '/pc/casa/v1/start', { project: 'otg', agent: 'antigravity', text: 'oi' }, web)
    assert.equal(session.status, 201)
    assert.equal((await a.call('GET', '/pc/casa/v1/sessions/' + session.body.session.id, undefined, web)).status, 200)
    assert.equal((await a.call('GET', '/pc/casa/v1/devices', undefined, web)).body.elevate, true)
    await a.elevate(web)
    assert.equal((await a.call('GET', '/pc/casa/v1/devices', undefined, web)).status, 200)
    const phone = (await a.call('POST', '/pc/casa/v1/devices', { action: 'create', name: 'Celular' }, web)).body.token
    assert.deepEqual([(await a.call('GET', '/pc/casa/v1/inventory', undefined, phone)).status, app.store.authorized(phone)], [200, true])
    for (const key of ['GET users', 'GET groups', 'GET audit']) { const [method, path] = key.split(' '); assert.equal((await a.call(method, '/v1/' + path, undefined, web)).status, 422, key) }
    assert.equal((await a.call('POST', '/v1/logout', {}, web)).status, 200)
    assert.equal((await a.call('GET', '/v1/me', undefined, web)).status, 401)
  } finally { await a.close(); app.close() }
})

test('o nome dado no painel é o que aparece em toda parte, mesmo que a máquina se chame de outro jeito', { skip }, async () => {
  const a = await world({ registry: join(mkdtempSync(join(tmpdir(), 'otg-nome-')), 'hosts.json') })
  try {
    const admin = await a.login()
    const asked = async (path: string) => {
      const waiting = a.poll('casa', { name: 'Casa VPS (Dev)', protocol: PROTOCOL }), reply = a.call('GET', '/pc/casa/v1/' + path, undefined, admin), { job } = (await waiting).body
      await a.call('POST', '/host/casa/result', { id: job.id, result: { status: 200, body: { machine: { id: 'casa', name: 'Casa VPS (Dev)' }, sessions: [] } } }, 'pc-casa')
      return (await reply).body.machine
    }
    assert.equal((await asked('inventory')).name, 'Casa VPS (Dev)')
    a.machines.update('casa', { name: 'VPS (Dev)' })
    for (const path of ['inventory', 'machine']) assert.deepEqual(await asked(path), { id: 'casa', name: 'VPS (Dev)' }, path)
    const { items } = (await a.call('GET', '/v1/machines', undefined, admin)).body
    assert.equal(items.find((item: Data) => item.id === 'casa').name, 'VPS (Dev)')
  } finally { await a.close() }
})

test('host sem o protocolo novo: igual a hoje para o administrador, e não existe para os outros papéis', { skip }, async () => {
  const a = await world()
  try {
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}, { machine: 'outro' }] })
    const admin = await a.login(), dev = await a.enter('davi')
    await a.poll('casa', { name: 'Casa' })
    await a.poll('outro')
    const ids = async (token: string) => (await a.call('GET', '/v1/machines', undefined, token)).body.items.map((item: Data) => item.id)
    assert.deepEqual([await ids(admin), await ids(dev)], [['casa', 'outro'], []])
    const waiting = a.poll('casa'), asked = a.call('GET', '/pc/casa/v1/inventory', undefined, admin), { job } = (await waiting).body
    assert.deepEqual(Object.keys(job.request).filter(key => ['principal', 'channel', 'at'].includes(key)), [], 'o pedido chega como antes')
    await a.call('POST', '/host/casa/result', { id: job.id, result: { status: 200, body: { sessions: [] } } }, 'pc-casa')
    assert.equal((await asked).status, 200)
    assert.equal((await a.call('GET', '/pc/casa/v1/inventory', undefined, dev)).status, 404)
    const missing = await a.call('GET', '/pc/casa/v1/machine', undefined, admin)
    assert.deepEqual([missing.status, missing.body.outdated], [501, true])
    // It would open everything at once to whoever has the code, so with several accounts the code waits for the update.
    assert.equal((await a.call('POST', '/pc/casa/v1/pair', { code: 'a'.repeat(12), name: 'X' })).status, 501)
    // As soon as it is updated the machine is there, and loses nothing when it goes back.
    await a.poll('casa', { protocol: 3 })
    assert.deepEqual(await ids(dev), ['casa'])
    await a.poll('casa')
    assert.deepEqual(await ids(dev), [])
  } finally { await a.close() }
})

test('nenhuma máquina encerra o login de quem pede: um 401 dela não chega como login vencido', { skip }, async () => {
  const a = await world()
  try {
    const admin = await a.login()
    await a.elevate(admin)
    await a.poll('casa')
    const ask = async (path: string, body: Data) => {
      const waiting = a.poll('casa'), asked = a.call('POST', '/pc/casa/v1/' + path, body, admin), { job } = (await waiting).body
      await a.call('POST', '/host/casa/result', { id: job.id, result: { status: 401, body: { error: 'recusado' } } }, 'pc-casa')
      return asked
    }
    for (const [path, body, status] of [['github', { action: 'boards' }, 409], ['dns', { action: 'list-domains' }, 409], ['message', { session: 's', text: 'oi' }, 409]] as const) {
      const answer = await ask(path, body)
      assert.deepEqual([answer.status, answer.body.error], [status, 'recusado'], path)
    }
  } finally { await a.close() }
})

test('um módulo do intermediador completa o pedido e a resposta da máquina, e o canal cai na hora em que o acesso muda', { skip }, async () => {
  let context!: RelayContext
  const open = new Map<string, string>(), closed: string[] = []
  const channel = (given: RelayContext): RelayModule => {
    context = given
    const stop = given.onAccessChange(user => { for (const [id, owner] of open) if (owner === user) { open.delete(id); closed.push(id) } })
    return {
      through: { 'POST desktop': async ({ body, principal }, next) => {
        if (body?.action !== 'open') return next()
        const answer = await next({ channel: { id: 'canal-1', ticket: 'bilhete-da-maquina' } })
        if (answer.status !== 200) return answer
        open.set('canal-1', principal!.id)
        return { ...answer, body: { ...answer.body, ticket: 'bilhete-do-navegador' } }
      } },
      close: stop,
    }
  }
  // This module takes the place of the real channel, which owns the same route.
  relayModuleFactories.splice(relayModuleFactories.indexOf(channelModule), 1)
  const a = await world({ options: { modules: [channel] } }).finally(() => relayModuleFactories.unshift(channelModule))
  try {
    const user = await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ extras: ['desktop.open'] }] }), other = await addUser(a.directory!, 'dev', { name: 'Eva', grants: [{}] })
    const dev = await a.enter('davi'), eva = await a.enter('eva')
    await a.poll('casa', { protocol: 3 })
    const ask = () => a.call('POST', '/pc/casa/v1/desktop', { action: 'open' }, dev)
    assert.equal((await ask()).body.fresh, true)
    await a.elevate(dev)
    assert.equal((await a.call('POST', '/pc/casa/v1/desktop', { action: 'open' }, eva)).body.capability, 'desktop.open')
    const waiting = a.poll('casa', { protocol: 3 }), asked = ask(), { job } = (await waiting).body
    assert.deepEqual([job.request.channel, (job.request.principal as Principal).id, job.request.elevated], [{ id: 'canal-1', ticket: 'bilhete-da-maquina' }, user, true])
    await a.call('POST', '/host/casa/result', { id: job.id, result: { status: 200, body: { expiresAt: 1 } } }, 'pc-casa')
    assert.deepEqual((await asked).body, { expiresAt: 1, ticket: 'bilhete-do-navegador' })
    assert.equal(context.principal(dev, 'casa')?.can.includes('desktop.open'), true)
    assert.deepEqual([context.principal(dev, 'outro'), context.principal('falso', 'casa')], [null, null])
    // Somebody else changing does nothing to it.
    await a.directory!.change(run => run("update access.grants set extras = '{}' where tenant_id = $1 and user_id = $2", [other]))
    assert.deepEqual(closed, [])
    await a.directory!.change(run => run("update access.grants set extras = '{}' where tenant_id = $1 and user_id = $2", [user]))
    assert.deepEqual([closed, context.principal(dev, 'casa')?.can.includes('desktop.open')], [['canal-1'], false])
    open.set('canal-2', user)
    await a.call('POST', '/v1/logout', {}, dev)
    assert.deepEqual([closed.at(-1), context.principal(dev, 'casa')], ['canal-2', null])
  } finally { await a.close() }
  assert.throws(() => createRelay({}, undefined, undefined, undefined, undefined, { modules: [() => ({ routes: { 'GET senhas': () => ({ status: 200, body: {} }) } })] }), /fora do contrato/)
  assert.throws(() => createRelay({}, undefined, undefined, undefined, undefined, { modules: [() => ({ routes: { 'GET me': () => ({ status: 200, body: {} }) } })] }), /dois donos/)
})

test('limites: 64 pedidos por máquina, 16 por pessoa, corpo pequeno para desconhecido, com o tempo de esperar na resposta', async () => {
  const a = await world({ accounts: false })
  const server = serve({ bind: '127.0.0.1', port: 0, web: false }, a.relay, a.relay.bodyLimit)
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  try {
    const people = await Promise.all(Array.from({ length: 5 }, () => a.login()))
    await a.poll('casa')
    const ask = (token: string) => fetch(base + '/pc/casa/v1/inventory', { headers: { Authorization: 'Bearer ' + token } })
    const pending = people.slice(0, 4).flatMap(token => Array.from({ length: 16 }, () => ask(token).then(answer => answer.status)))
    await wait(200)
    for (const token of [people[0], people[4]]) {
      const refused = await ask(token)
      assert.deepEqual([refused.status, refused.headers.get('retry-after')], [429, '2'])
    }
    for (let i = 0; i < 64; i++) {
      const { job } = (await a.poll('casa')).body
      await a.call('POST', '/host/casa/result', { id: job.id, result: { status: 200, body: {} } }, 'pc-casa')
    }
    assert.deepEqual([...new Set(await Promise.all(pending))], [200])
    const send = (size: number, token?: string) => fetch(base + '/v1/login', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify({ password: 'x'.repeat(size) }) })
    assert.deepEqual([(await send(20_000)).status, (await send(1000)).status, (await send(20_000, people[0])).status], [413, 401, 401])
    // The door has a limit by address and says how long to wait.
    let last = await send(10)
    for (let i = 0; i < 20 && last.status !== 429; i++) last = await send(10)
    assert.ok(last.status === 429 && Number(last.headers.get('retry-after')) > 0)
  } finally { await stopServer(server as Server); await a.close() }
})

test('toda resposta diz ao navegador para não adivinhar o tipo, e por HTTPS para não voltar ao HTTP', async () => {
  const a = await world({ accounts: false })
  const server = serve({ bind: '127.0.0.1', port: 0, web: true }, a.relay, a.relay.bodyLimit)
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  try {
    const web = await a.login(), stop = new AbortController()
    await a.poll('casa', { protocol: 3 })
    for (const [path, status] of [['/', 200], ['/v1/access', 200], ['/v1/me', 401], ['/nada', 404], ['/pc/casa/v1/events', 200]] as const) for (const proto of ['http', 'https']) {
      const answer = await fetch(base + path, { signal: stop.signal, headers: { 'X-Forwarded-Proto': proto, ...(path.startsWith('/pc') ? { Authorization: 'Bearer ' + web } : {}) } })
      assert.deepEqual([answer.status, answer.headers.get('x-content-type-options'), answer.headers.get('strict-transport-security')], [status, 'nosniff', proto === 'https' ? 'max-age=31536000' : null], path + ' ' + proto)
    }
    stop.abort()
  } finally { await stopServer(server as Server); await a.close() }
})

test('toda rota do contrato existe no intermediador, e sem credencial nenhuma responde outra coisa que não 401', async () => {
  const a = await world({ accounts: false })
  try {
    const web = await a.login()
    await a.elevate(web)
    for (const [key, rule] of Object.entries(RELAY_ROUTES)) {
      const [method, path] = key.split(' ')
      if (!(rule as Data).open) assert.equal((await a.call(method, '/v1/' + path.replace(':id', 'casa').replace(':job', 'pedido'), {})).status, 401, key)
      if (key !== 'POST logout') assert.notEqual((await a.call(method, '/v1/' + path.replace(':id', 'casa').replace(':job', 'pedido'), {}, web)).body.error, 'Rota não encontrada.', key)
    }
    await a.poll('casa')
    for (const key of Object.keys(HOST_ROUTES)) {
      const [method, path] = key.split(' ')
      if (key !== 'POST pair') assert.equal((await a.call(method, '/pc/casa/v1/' + path.replaceAll(/:\w+/g, 'x'), {})).status, 401, key)
    }
  } finally { await a.close() }
})

test('o intermediador recusa sozinho, sem nem perguntar à máquina, o que a pessoa ou o aparelho não pode', { skip }, async () => {
  const a = await world()
  try {
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ extras: ['services.control'] }] })
    const dev = await a.enter('davi')
    await a.poll('casa', { protocol: 3, devices: [digest('fone')] })
    for (const token of [dev, 'fone']) await a.elevate(token)
    // Nobody answers for this machine: what were sent to it would end in 504.
    for (const [token, path, body, capability] of [
      [dev, 'ops', { action: 'plan', op: 'swap.create', params: {} }, 'system.manage'], [dev, 'settings', { key: 'autoCards', value: '' }, 'settings.manage'], ['fone', 'devices', { action: 'approve', device: 'x' }, undefined],
    ] as [string, string, Data, string | undefined][]) {
      const refused = await a.call('POST', '/pc/casa/v1/' + path, body, token)
      assert.deepEqual([refused.status, refused.body.capability], [403, capability], path)
    }
    await addUser(a.directory!, 'dev', { name: 'Eva', grants: [{ projects: [{ id: 'otg', path: '/app' }] }] })
    const eva = await a.enter('eva')
    for (const action of ['boards', 'cards', 'move', 'draft']) for (const project of [undefined, 'otg']) {
      assert.equal((await a.call('POST', '/pc/casa/v1/github', { action, board: 7, ...(project ? { project } : {}) }, eva)).status, 404, action + ' ' + project)
    }
  } finally { await a.close() }
})

test('conversa geral avisa só quem abriu, nem outro administrador; a de um projeto, quem trabalha nele, e a de alguém, só essa pessoa', { skip }, async () => {
  const a = await world()
  try {
    const session = (id: string, more: Data = {}) => ({ id, title: 'Assunto', titleBy: 'user', situation: 'done', situationAt: Date.now(), kind: 'project', owner: null, ...more })
    const send = (seq: number, item: Data, scope?: Data) => a.call('POST', '/host/casa/events', { epoch: 'e', items: [{ seq, type: 'session', at: Date.now(), session: item, scope }] }, 'pc-casa')
    await a.poll('casa', { protocol: 3 })
    const owner = a.directory!.owner()!.id
    await addUser(a.directory!, 'admin', { name: 'Bia' })
    const davi = await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'otg', path: '/app' }] }] })
    await addUser(a.directory!, 'support', { name: 'Sara', grants: [{}] })
    await send(1, session('geral', { kind: 'general', owner }), { owner, general: true })
    await send(2, session('de-host-antigo', { kind: 'general', owner }))
    await send(3, session('sem-dono'), { project: 'otg', path: '/app', owner: null })
    await send(4, session('de-outro-projeto'), { project: 'loja', path: '/loja', owner: null })
    await send(5, session('do-davi'), { project: 'otg', path: '/app', owner: davi })
    assert.deepEqual(a.told.map(item => [item.tag.slice(13), a.gets(item)]), [
      ['geral', ['Administrador']], ['de-host-antigo', ['Administrador']], ['sem-dono', ['Administrador', 'Bia', 'Davi']], ['de-outro-projeto', ['Administrador', 'Bia']], ['do-davi', ['Davi']]])
    assert.equal(a.told[0].body, 'Assunto em casa')
    assert.deepEqual(a.gets({ to: { admins: true } }), ['Administrador', 'Bia'])
    assert.deepEqual(a.gets({ to: { machine: 'casa', can: 'machines.view' } }), ['Administrador', 'Bia', 'Davi'])
  } finally { await a.close() }
})

test('com a trava de operações, nem o administrador grava pelo quadro um comando para a máquina rodar', { skip }, async () => {
  const board = await kanban(), app = hostApp({ config: { remote: { ops: false } } }), a = await world({ options: { kanban: board.service } })
  try {
    const project = await board.project({ testCommand: 'npm test' }), free = await board.project({}, '/repos/loja', 'outro', 'dono/loja')
    await a.connect(app)
    const web = await a.login()
    await a.elevate(web)
    const save = (body: Data, id = project.id) => a.call('PATCH', '/v1/kanban/projects/' + id, body, web)
    for (const body of [{ testCommand: 'touch x' }, { deployCommand: 'touch x' }, { dev: { deployCommand: 'touch x' } }]) {
      const refused = await save(body)
      assert.deepEqual([refused.status, refused.body.lock], [403, 'ops'], JSON.stringify(body))
    }
    assert.equal((await save({ testCommand: 'npm test', autoStart: true })).status, 200, 'o que já estava salvo não impede o resto')
    assert.equal((await save({ testCommand: null })).status, 200)
    assert.equal((await save({ testCommand: 'npm run teste' }, free.id)).status, 200, 'outra máquina não está travada')
  } finally { await a.close(); app.close() }
})

test('no quadro, quem não gerencia cards só propõe ideia, e ninguém fala com a IA por ele sem poder', { skip }, async () => {
  const board = await kanban(), a = await world({ options: { kanban: board.service } })
  try {
    const project = await board.project()
    await addUser(a.directory!, 'sales', { name: 'Vera', grants: [{}] })
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'outro' }] })
    const sales = await a.enter('vera'), dev = await a.enter('davi')
    for (const pc of ['casa', 'outro']) await a.poll(pc, { protocol: 3 })
    const made = await a.call('POST', '/v1/kanban/cards', { title: 'Pedido do cliente', project: project.id, column: 'todo' }, sales)
    assert.deepEqual([made.status, made.body.card.column], [201, 'ideas'])
    assert.equal((await a.call('POST', '/v1/kanban/cards/' + made.body.card.id + '/move', { column: 'todo', version: 1 }, sales)).body.capability, 'cards.manage')
    assert.equal((await a.call('PATCH', '/v1/kanban/projects/' + project.id, { autoStart: true }, sales)).status, 403)
    const cards = async (token: string) => (await a.call('GET', '/v1/kanban/board', undefined, token)).body.cards.length
    assert.deepEqual([await cards(sales), await cards(dev), await cards(await a.login())], [1, 0, 1], 'só o das máquinas de cada um')
    const stream = await listen(() => a.call('GET', '/v1/kanban/events', undefined, dev))
    await a.call('POST', '/v1/logout', {}, dev)
    await until(() => stream.state.ended, 1000)
  } finally { await a.close() }
})
