import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { RELAY_ROUTES, type Machine, type Principal, type Rule } from '../../shared/contract.ts'
import type { PowerView } from '../../shared/power.ts'
import { digest, reply, type Data } from '../../src/common.ts'
import { cloudModule } from '../../src/cloud/index.ts'
import { relayModuleFactories, type RelayCall, type RelayContext, type RelayModule } from '../../src/relay-modules.ts'
import { routeUpgrades } from '../../src/upgrade.ts'
import { hostApp, until } from '../host-app.ts'
import { kanban, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { PASSWORD } from '../people.ts'
import { addUser, folder, listen, TIMING, world, type World } from '../access/world.ts'

await startPostgres()
after(stopCluster)

const BOOT = '1b4e28ba-2fa1-41d2-883f-0016d3cca427', NEXT = '6fa459ea-ee8a-4ca4-894e-db77e160355e', LATER = 'Esta versão do intermediador ainda não tem isto.', NO_DATABASE = 'As contas de provedores ficam no Postgres. Configure o banco do painel para usar isto.'
const send = (a: World, method: string, path: string, token = '', body?: Data) => a.call(method, '/v1/' + path, method === 'GET' ? undefined : body ?? {}, token)
const one = async (a: World, token: string, id = 'casa') => ((await send(a, 'GET', 'machines', token)).body.items as Machine[]).find(item => item.id === id)

/** A relay with one more module, whose context the test uses as the modules of the cloud and of the power will. routes: takes the place of routes of the cloud. */
async function withModule(make: (context: RelayContext) => RelayModule & { answers?: Record<string, (call: RelayCall) => ReturnType<typeof reply>> } = () => ({}), options: Parameters<typeof world>[0] = {}) {
  let context!: RelayContext, answers: Record<string, (call: RelayCall) => ReturnType<typeof reply>> = {}
  const at = relayModuleFactories.indexOf(cloudModule)
  relayModuleFactories[at] = given => { const real = cloudModule(given); return { ...real, routes: Object.fromEntries(Object.entries(real.routes!).map(([key, handler]) => [key, call => (answers[key] ?? handler)(call)])) } }
  const a = await world({ ...options, options: { ...options?.options, modules: [given => { context = given; const { answers: more, ...module } = make(given); answers = more ?? {}; return module }] } }).finally(() => { relayModuleFactories[at] = cloudModule })
  return { a, context }
}

test('regra por máquina: vale o que a pessoa pode naquela máquina, e fora do alcance ela não existe', { skip }, async () => {
  const calls: RelayCall[] = []
  const { a } = await withModule(() => ({ answers: { 'GET machines/:id/power': call => { calls.push(call); return reply({ ok: true }) } } }))
  try {
    const id = await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa', extras: ['machines.power'] }] })
    await addUser(a.directory!, 'dev', { name: 'Eva', grants: [{ machine: 'casa' }, { machine: 'outro', extras: ['machines.power'] }] })
    await addUser(a.directory!, 'sales', { name: 'Vera', grants: [{ machine: 'casa' }] })
    const [dev, eva, sales, owner] = [await a.enter('davi'), await a.enter('eva'), await a.enter('vera'), await a.login()]
    for (const pc of ['casa', 'outro']) await a.poll(pc, { protocol: 3 })
    const plan = async (token: string, pc = 'casa') => { const { status, body } = await send(a, 'POST', 'machines/' + pc + '/power/plan', token, { action: 'stop' }); return [status, body.capability ?? body.error] }
    assert.deepEqual([await plan(dev), await plan(owner)], [[422, NO_DATABASE], [422, NO_DATABASE]])
    assert.deepEqual(await plan(dev, 'outro'), [404, 'Máquina indisponível.'])
    assert.deepEqual(await plan(owner, 'nenhuma'), [404, 'Máquina indisponível.'])
    // The same extra in another machine opens nothing in this one.
    assert.deepEqual([await plan(eva), await plan(eva, 'outro')], [[403, 'machines.power'], [422, NO_DATABASE]])
    assert.deepEqual([(await send(a, 'GET', 'machines/casa/power', sales)).body.capability, (await send(a, 'GET', 'machines/casa/power', dev)).status], ['machines.view', 200])
    // The handler gets the person as that machine sees them.
    assert.deepEqual([calls[0].machine, calls[0].principal!.id, calls[0].principal!.can.includes('machines.power'), calls[0].can.includes('machines.power')], ['casa', id, true, false])
    // Me.can is what one may outside the machines: what is only of one of them is not there.
    const me = (await send(a, 'GET', 'me', dev)).body
    assert.deepEqual(['machines.power', 'machines.view', 'sessions.write'].filter(can => me.can.includes(can)), [])
    assert.ok((await one(a, dev))!.can.includes('machines.power'))
    // First the password, then the module; and the line of what was refused says the machine.
    const start = await send(a, 'POST', 'machines/casa/power/start', dev)
    assert.deepEqual([start.status, start.body.elevate, start.body.fresh], [403, true, undefined])
    await a.elevate(dev)
    assert.equal((await send(a, 'POST', 'machines/casa/power/start', dev)).status, 422)
    assert.equal((await send(a, 'POST', 'machines/casa/power/run', eva, { plan: 'x' })).body.capability, 'machines.power')
    const lines = (await a.lines()).filter(line => /power/.test(line.action)).map(line => [line.action, line.machine, line.result])
    // Asking for the password is not a refusal, so it is not worth a line.
    assert.deepEqual(lines, [['machines/:id/power/start', 'casa', 'failed'], ['machines/:id/power/run', 'casa', 'denied']])
  } finally { await a.close() }
})

test('os módulos novos do intermediador dizem o que falta, sem oferecer uma atualização que não existe', { skip }, async () => {
  const a = await world()
  try {
    const owner = await a.login()
    await a.elevate(owner)
    await a.poll('casa', { protocol: 3 })
    const wanted = (Object.entries(RELAY_ROUTES) as [string, Rule][]).filter(([key, rule]) => rule.machine || /^\w+ (cloud|names)/.test(key))
    assert.equal(wanted.length, 23)
    for (const [key] of wanted) {
      const [method, path] = key.split(' '), { status, body } = await send(a, method, path.replace(':id', 'casa').replace(':job', 'p-1'), owner)
      // What is of the providers exists, and without a Postgres it says that this is what is missing.
      if (/cloud|\/snapshots$|^GET .*:id\/power(\/log)?$|\/power\/(start|plan|run)$/.test(key)) assert.deepEqual([status, /Postgres/.test(body.error)], [422, true], key)
      // The other modules are being made. Whichever is missing something, it is never an update.
      else assert.ok(status === 501 ? body.error === LATER : [400, 422].includes(status) && !/Atualize/.test(body.error), key + ' ' + status + ' ' + body.error)
    }
    const secret = await send(a, 'POST', 'cloud/accounts', owner, { provider: 'hostinger', name: 'Conta', secret: { token: 'chave-que-nao-pode-vazar' } })
    assert.equal(secret.status, 422)
    const line = (await a.lines()).filter(item => item.action === 'cloud/accounts').at(-1)!
    assert.deepEqual([line.params.provider, JSON.stringify(line).includes('vazar')], ['hostinger', false])
  } finally { await a.close() }
})

test('o que a máquina disse vale também fora do ar e depois de reiniciar o intermediador, sem chegar ao navegador; cada partida avisa uma vez', { skip }, async () => {
  const heard: [string, boolean][] = [], kept: Data = {}
  const watch = (given: RelayContext): RelayModule => { given.onPoll(() => { throw new Error('ouvinte com defeito') }); given.onPoll((machine, fresh) => { heard.push([machine, fresh]) }); return {} }
  const first = await withModule(watch, { kept })
  const work = { busy: [{ kind: 'session', what: { text: 'Uma conversa' } }], idleSince: null }, cloud = { provider: 'aws-ec2', uid: 'i-0123', publicIps: ['203.0.113.10'] }
  assert.deepEqual([first.context.told('casa')!.state, first.context.told('nenhuma')], ['waiting', undefined])
  await first.a.poll('casa', { protocol: 3, bootId: BOOT, work, cloud })
  await first.a.poll('casa', { protocol: 3, bootId: BOOT, work, cloud })
  const { state, protocol, bootId, ...rest } = first.context.told('casa')!
  assert.deepEqual([state, protocol, bootId, rest.work, rest.cloud], ['online', 3, BOOT, work, cloud])
  assert.ok(Math.abs(rest.workAt! - Date.now()) < 5000)
  const seen = JSON.stringify((await send(first.a, 'GET', 'machines', await first.a.login())).body)
  assert.doesNotMatch(seen, new RegExp([BOOT, 'i-0123', 'Uma conversa'].join('|')))
  // What is not of the format is not kept: a host cannot make the relay read anything it wants there.
  await first.a.poll('casa', { protocol: 3, bootId: '../../etc', cloud: 'x' })
  assert.deepEqual([first.context.told('casa')!.bootId, first.context.told('casa')!.work, first.context.told('casa')!.workAt], [BOOT, work, rest.workAt])
  await first.a.close()

  const second = await withModule(watch, { kept, databaseUrl: first.a.url })
  try {
    // With the hour of the reading, so nobody decides anything by an old one.
    assert.deepEqual([second.context.told('casa')!.bootId, second.context.told('casa')!.work], [BOOT, work])
    assert.ok(second.context.told('casa')!.workAt! <= rest.workAt!)
    heard.length = 0
    await second.a.poll('casa', { protocol: 3, bootId: BOOT })
    await second.a.poll('casa', { protocol: 3, bootId: NEXT })
    await second.a.poll('casa', { protocol: 3, bootId: NEXT })
    await second.a.poll('outro', { protocol: 3, bootId: BOOT })
    assert.deepEqual(heard, [['casa', false], ['casa', true], ['casa', false], ['outro', false]])
    // An older OTG knows none of it, and what the newer one had said is no longer true.
    await second.a.poll('casa')
    assert.deepEqual(Object.keys(second.context.told('casa')!), ['state', 'seenAt', 'protocol'])
  } finally { await second.a.close() }
})

test('máquina que deixa de dizer o que roda não continua parada: a última leitura sai, e quem decide fica sem nenhuma', { skip }, async () => {
  const { a, context } = await withModule(), idle = { busy: [], idleSince: 1000 }, info = { id: 'casa', name: 'Casa', role: 'dev' }
  try {
    const after = async (more: Data) => { await a.poll('casa', { protocol: 3, info, work: idle }); assert.deepEqual(context.told('casa')!.work, idle); await a.poll('casa', { protocol: 3, ...more }); const said = context.told('casa')!; return [said.state, said.work, said.workAt !== undefined] }
    const many = Array.from({ length: 1200 }, (_, i) => ({ kind: 'session', what: { text: 'Conversa “{{title}}”', params: { title: 'Trabalho em andamento ' + i } }, project: 'otg' }))
    // Right after its service started, with a list that does not fit, and out of form.
    for (const more of [{ info }, { info, work: { busy: many, idleSince: null } }, { work: { busy: 'nada', idleSince: 1 } }, { info, work: { busy: [], idleSince: 'ontem' } }, { info, work: { busy: [null], idleSince: null } }]) assert.deepEqual(await after(more), ['online', undefined, false], JSON.stringify(more).slice(0, 80))
    // The polls between two readings say nothing of it.
    assert.deepEqual(await after({}), ['online', idle, true])
  } finally { await a.close() }
})

test('avisar que o provedor já foi chamado é só do próprio OTG, e quem administra desfaz o preparo de outra pessoa', { skip }, async () => {
  const { a, context } = await withModule(), app = hostApp()
  try {
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa', extras: ['machines.power'] }] })
    await a.connect(app)
    const dev = await a.enter('davi'), owner = await a.login(), work = app.host.context.services.work!
    const ask = async (token: string, action: string, id: string, more: Data = {}) => { const { status, body } = await a.call('POST', '/pc/casa/v1/machine', { action, id, ...more }, token); return { status, body } }
    for (const token of [dev, owner]) for (const sent of [true, 'sim']) assert.deepEqual(await ask(token, 'prepare-stop', 'x-1', { sent }), { status: 403, body: { error: 'Só o próprio OTG avisa que o provedor já foi chamado.' } })
    assert.equal(work.quiet(), false)
    assert.deepEqual((await a.lines()).filter(line => line.action === 'machine prepare-stop').map(line => [line.result, line.params.sent])[0], ['denied', true])
    // Without it a person prepares, for two minutes, and who manages the machine can always take it back.
    assert.equal((await ask(dev, 'prepare-stop', 'x-1')).body.ready, true)
    assert.equal(app.host.context.db.prepare("SELECT value FROM settings WHERE name = 'work.quiet'").get(), undefined)
    const wrong = (await ask(owner, 'cancel-stop', 'do-dono')).body
    assert.deepEqual([wrong.released, wrong.held, work.quiet()], [false, 'x-1', true])
    assert.deepEqual([(await ask(owner, 'cancel-stop', wrong.held)).body.released, work.quiet()], [true, false])
    // The module of energy asks by the relay itself, and there it stands.
    const module = await context.ask('casa', context.system('casa'), { method: 'POST', path: '/v1/machine', body: { action: 'prepare-stop', id: 'p-1', sent: true } })
    assert.deepEqual([module.status, module.body.ready], [200, true])
    assert.match(String(app.host.context.db.prepare("SELECT value FROM settings WHERE name = 'work.quiet'").get()?.value), /"sent":true/)
  } finally { await a.close(); app.close() }
})

test('describe(): o módulo completa a máquina, cortado para quem vê, sem mudar quem ela é nem derrubar a lista quando falha', { skip }, async () => {
  const power = { state: 'running', at: 1 } as PowerView, asked: Principal[] = []
  const { a } = await withModule(() => ({ describe(machine, who) {
    asked.push(who)
    if (machine === 'outro') throw new Error('defeito')
    return { power, name: 'Trocado', role: 'other', can: [], id: 'x' }
  } }))
  try {
    await addUser(a.directory!, 'sales', { name: 'Vera', grants: [{ machine: 'casa' }] })
    await a.poll('casa', { protocol: 3, name: 'Casa', info: { id: 'casa', name: 'Casa', role: 'dev' } })
    const owner = await a.login(), mine = (await one(a, owner))!, hers = (await one(a, await a.enter('vera')))!
    assert.deepEqual([mine.id, mine.role, mine.can.length > 5, mine.power], ['casa', 'dev', true, power])
    assert.equal(mine.name, 'Casa')
    assert.deepEqual([hers.power, hers.name, hers.metrics], [power, 'Casa', undefined])
    assert.ok(asked.some(who => who.role === 'sales' && !who.can.includes('machines.view')), 'o corte é do módulo, que sabe para quem é')
    assert.equal((await one(a, owner, 'outro'))!.id, 'outro')
  } finally { await a.close() }
})

test('pedido guardado: a pessoa volta pela credencial só enquanto a conta e o acesso valem', { skip }, async () => {
  const { a, context } = await withModule()
  try {
    const id = await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa' }] })
    await addUser(a.directory!, 'dev', { name: 'Eva', grants: [{ machine: 'casa' }] })
    for (const pc of ['casa', 'outro']) await a.poll(pc, { protocol: 3 })
    const dev = await a.enter('davi'), eva = await a.enter('eva'), who = context.principal(dev, 'casa')!
    assert.deepEqual(context.person(who.credential, 'casa'), who)
    assert.deepEqual([context.person(who.credential, 'outro'), context.person(digest('nunca'), 'casa'), context.person(dev, 'casa'), context.person('', 'casa')], [null, null, null, null], 'só o hash serve, nunca o próprio token')
    const hers = context.principal(eva, 'casa')!.credential
    await send(a, 'POST', 'logout', eva)
    assert.equal(context.person(hers, 'casa'), null)
    await a.directory!.change(run => run("update access.grants set machine = 'outro' where tenant_id = $1 and user_id = $2", [id]))
    assert.deepEqual([context.person(who.credential, 'casa'), context.person(who.credential, 'outro')?.id], [null, id])
    await a.directory!.change(run => run("update access.users set state = 'disabled' where tenant_id = $1 and id = $2", [id]))
    assert.equal(context.person(who.credential, 'outro'), null)
  } finally { await a.close() }
})

test('o próprio OTG age sozinho, sem senha recente nem conversa geral, e nunca no lugar de quem fez um pedido', { skip }, async () => {
  const changed: (string | undefined)[] = []
  let context!: RelayContext, later: Promise<string> | undefined
  const attempt = () => { try { return context.system('casa').id } catch (error) { return error instanceof Error ? error.message : '' } }
  const { a, context: given } = await withModule(made => {
    made.onAccessChange(() => { changed.push(attempt()) })
    return { answers: { 'GET machines/:id/power': () => { later = wait(20).then(attempt); return reply({ told: attempt() }) } } }
  })
  context = given
  try {
    await a.poll('casa', { protocol: 3 })
    const owner = await a.login(), who = context.system('casa')
    assert.deepEqual([who.id, who.name, who.role, who.projects, who.confirmedAt, who.can.includes('machines.power')], ['otg', 'OTG', 'admin', '*', undefined, true])
    assert.throws(() => context.system('nenhuma'), /Máquina indisponível/)
    assert.match((await send(a, 'GET', 'machines/casa/power', owner)).body.told, /em nome de quem pediu/)
    assert.equal(await later, 'otg', 'o que sobra depois da resposta não é mais do pedido')
    // A listener is woken by a route, but what it does is not of whoever made it.
    const id = await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}] })
    changed.length = 0
    await a.elevate(owner)
    assert.equal((await send(a, 'PATCH', 'users/' + id, owner, { state: 'disabled' })).status, 200)
    assert.ok(changed.length && changed.every(item => item === 'otg'), String(changed))
  } finally { await a.close() }
})

test('conexão WebSocket também é de uma pessoa: nem quem a abre nem quem a ouve age como o próprio OTG', { skip }, async () => {
  const said: string[] = []
  let later: Promise<string> | undefined
  const { a } = await withModule(context => {
    const attempt = () => { try { return context.system('casa').id } catch (error) { return error instanceof Error ? error.message : '' } }
    return { upgrade: { '/v1/prova'(_request, socket) {
      said.push(attempt())
      socket.on('data', async () => { said.push(attempt()); await wait(5); said.push(attempt()) })
      socket.on('end', () => socket.end())
      socket.on('close', () => { said.push(attempt()); later = wait(20).then(attempt) })
    } } }
  })
  const server = createServer(), refused = /em nome de quem pediu/
  try {
    routeUpgrades(server, a.relay.upgrade)
    await once(server.listen(0, '127.0.0.1'), 'listening')
    const socket = connect((server.address() as AddressInfo).port, '127.0.0.1')
    socket.write('GET /v1/prova HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: prova\r\n\r\n')
    await until(() => said.length)
    socket.write('oi')
    await until(() => said.length === 3)
    socket.destroy()
    await until(() => later)
    assert.deepEqual(said.map(text => refused.test(text)), [true, true, true, true], said.join(' | '))
    assert.equal(await later, 'otg', 'o que sobra depois de fechar não é mais da pessoa')
  } finally { server.close(); await a.close() }
})

test('ask(): repetido com o mesmo requestId, a máquina responde o que já respondeu, sem repetir o trabalho', { skip }, async () => {
  const { a, context } = await withModule(), app = hostApp()
  try {
    await a.connect(app)
    const who = context.system('casa'), start = (text: string, requestId?: string) => context.ask('casa', who, { method: 'POST', path: '/v1/start', body: { project: 'otg', agent: 'claude', text }, requestId })
    const first = await start('primeira', 'pedido-guardado-1'), again = await start('primeira', 'pedido-guardado-1')
    assert.ok(first.status < 300, JSON.stringify(first.body))
    assert.deepEqual([again.status, again.body], [first.status, first.body])
    const other = await start('primeira')
    assert.notEqual(other.body.id ?? other.body.session?.id, first.body.id ?? first.body.session?.id)
    assert.equal(app.store.list().length, 2)
  } finally { await a.close(); app.close() }
})

test('present(): quem está com a máquina aberta, uma vez cada, também pelo que um módulo mantém aberto', { skip }, async () => {
  let more: string[] = []
  const { a, context } = await withModule(() => ({ present: machine => machine === 'casa' ? more : [] }))
  try {
    const id = await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa' }] })
    await a.poll('casa', { protocol: 3 })
    const owner = a.directory!.owner()!.id, dev = await a.enter('davi')
    assert.deepEqual(context.present('casa'), [])
    const open = () => listen(() => a.relay({ method: 'GET', path: '/pc/casa/v1/events', token: dev, query: { after: '0', v: '3' } }))
    const [one, two] = [await open(), await open()]
    more = [owner]
    assert.deepEqual(context.present('casa').sort((x, y) => x.name.localeCompare(y.name)), [{ id: owner, name: 'Administrador' }, { id, name: 'Davi' }])
    assert.deepEqual(context.present('outro'), [])
    await one.stop(); await two.stop()
    assert.deepEqual(context.present('casa').map(item => item.name), ['Administrador'])
  } finally { await a.close() }
})

test('cards(): os reservados por esta máquina e os que ela pode pegar, também fora do ar; com o quadro parado não diz que não há nenhum', { skip }, async () => {
  const board = await kanban(), { a, context } = await withModule(undefined, { options: { kanban: board.service } })
  try {
    const app = await board.project({ autoStart: true }), far = await board.project({ autoStart: true }, '/repos/loja', 'outro', 'dono/loja'), quiet = await board.project({ autoStart: false }, '/repos/site', 'casa', 'dono/site')
    const free = await board.create(app.id, { title: 'Livre' })
    await board.create(far.id, { title: 'De outra' })
    // One that was in A fazer before moving there meant releasing it.
    const old = await board.create(quiet.id, { title: 'Espera' })
    await board.query('update kanban.cards set queued = false where id = $1', [old.id])
    const cards = async (machine = 'casa') => (await context.cards(machine)).map(item => [item.title, item.claimable])
    assert.deepEqual([await cards(), await cards('outro'), await cards('nenhuma')], [[['Livre', true]], [['De outra', true]], []])
    assert.deepEqual((await context.cards('casa'))[0], { id: free.id, title: 'Livre', project: '/repos/app', stage: free.stage, claimable: true })
    const claimed = await board.host('claim', { projects: ['/repos/app'], agents: ['claude'], slots: 1 })
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body))
    await until(async () => (await cards()).some(([title, claimable]) => title === 'Livre' && claimable === false))
    await board.client('POST', '/controls', { paused: true })
    assert.deepEqual([await cards(), await cards('outro')], [[['Livre', false]], []], 'com tudo pausado ninguém pega nada, e o que está em curso conta')
    await board.service.close()
    await assert.rejects(context.cards('casa'))
  } finally { await a.close() }
  const none = await withModule()
  try { assert.deepEqual(await none.context.cards('casa'), []) } finally { await none.a.close() }
})

test('notify(): só toca para quem alcança a máquina na hora da entrega, e nunca para quem não foi citado', { skip }, async () => {
  const { a, context } = await withModule()
  try {
    const davi = await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa', extras: ['machines.power'] }] }), eva = await addUser(a.directory!, 'dev', { name: 'Eva', grants: [{ machine: 'outro' }] })
    await addUser(a.directory!, 'admin', { name: 'Bia' })
    await a.poll('casa', { protocol: 3 })
    const notice = { machine: 'casa', title: { text: 'A máquina vai parar' }, body: { text: 'Em 10 minutos.' }, tag: 'power:casa', hash: '#/maquinas/casa' }
    const gets = (users: string[] | 'admins', more: Data = {}) => { a.told.length = 0; context.notify(users, { ...notice, ...more }); return a.gets(a.told[0]) }
    assert.deepEqual([gets([davi, eva]), gets([eva]), gets([]), gets('admins')], [['Davi'], [], [], ['Administrador', 'Bia']])
    assert.deepEqual([gets([davi], { can: 'machines.power' }), gets([davi], { can: 'machines.manage' })], [['Davi'], []])
    context.notify([davi], notice)
    const waiting = a.told.at(-1)!
    await a.directory!.change(run => run("delete from access.grants where tenant_id = $1 and user_id = $2", [davi]))
    assert.deepEqual(a.gets(waiting), [], 'o acesso é conferido na entrega')
  } finally { await a.close() }
})

test('intermediador reiniciado com uma máquina desligada: ela não aparece ligada, e o pedido não espera o limite', { skip }, async () => {
  // A minute of precision: the last time it called was saved a moment before the relay stopped.
  const kept: Data = { records: { casa: { name: 'Casa', seen: Date.now() - 500, away: false, protocol: 3, info: { id: 'casa', name: 'Casa', role: 'dev' } }, outro: { name: 'Outro', seen: Date.now() - 500, away: false, protocol: 3 } } }
  const a = await world({ kept, timing: { ...TIMING, grace: 150 } })
  try {
    const owner = await a.login(), at = Date.now()
    // This one is up, and has the time to come back.
    void a.poll('outro', { protocol: 3 })
    const answer = await a.call('GET', '/pc/casa/v1/inventory', undefined, owner), took = Date.now() - at
    assert.deepEqual([answer.status, answer.body.offline], [503, true])
    assert.ok(took < 1500, 'respondeu em ' + took + ' ms, e o limite de um pedido aqui é de 3000')
    assert.deepEqual([(await one(a, owner))!.state, (await one(a, owner, 'outro'))!.state], ['offline', 'online'])
  } finally { await a.close() }
})

test('a marca de produção volta depois de um tempo com o intermediador 0.3.1, que só guarda nome e hora de cada máquina', { skip }, async () => {
  const kept: Data = {}, place = folder(), registry = place.file('hosts.json'), info = (role: string) => ({ protocol: 3, name: 'Casa', info: { id: 'casa', name: 'casa', role } })
  let a = await world({ kept, registry })
  try {
    const role = async () => (await one(a, await a.login()))!.role
    const old = async () => {
      await a.close()
      for (const [id, { name, seen, away }] of Object.entries<Data>(kept.records)) kept.records[id] = { name, seen, away }
      a = await world({ kept, registry, databaseUrl: a.url })
      await a.poll('casa', info('dev'))
    }
    await a.poll('casa', info('deploy'))
    await a.poll('casa', info('dev'))
    await old()
    assert.equal(await role(), 'deploy')
    // Taken out by a person, it does not come back with the file.
    const owner = await a.login()
    await a.elevate(owner)
    const waiting = a.poll('casa', info('dev')), asked = a.call('POST', '/pc/casa/v1/machine', { action: 'configure', role: 'dev', confirm: 'Casa' }, owner), { job } = (await waiting).body
    await a.call('POST', '/host/casa/result', { id: job.id, result: { status: 200, body: { machine: info('dev').info } } }, 'pc-casa')
    assert.equal((await asked).status, 200)
    await old()
    assert.equal(await role(), 'dev')
  } finally { await a.close(); place.remove() }
})

test('máquina sem papel no cadastro que passa a dizer outro papel sozinha continua de produção, também depois de reiniciar', { skip }, async () => {
  const kept: Data = {}, info = (role: string) => ({ protocol: 3, name: 'Casa', info: { id: 'casa', name: 'casa', role } })
  let a = await world({ kept })
  try {
    let owner = await a.login()
    const role = async (id = 'casa') => (await one(a, owner, id))!.role
    await a.poll('outro', { protocol: 3, name: 'Outro', info: { id: 'outro', name: 'Outro', role: 'dev' } })
    await a.poll('casa', info('deploy'))
    await a.poll('casa', info('dev'))
    assert.deepEqual([await role(), await role('outro')], ['deploy', 'dev'])
    // Also by the event, and after a restart of the relay, when it is the first to speak.
    await a.call('POST', '/host/casa/events', { epoch: 'e', items: [{ seq: 1, type: 'machine', at: Date.now(), machine: info('dev').info }] }, 'pc-casa')
    await a.close()
    a = await world({ kept, databaseUrl: a.url })
    owner = await a.login()
    assert.equal(await role(), 'deploy')
    await a.poll('casa', info('dev'))
    assert.equal(await role(), 'deploy')

    // It leaves with the name the person sees and a password typed now, also by the route of the machine itself.
    const change = (body: Data) => a.call('POST', '/pc/casa/v1/machine', { action: 'configure', role: 'dev', ...body }, owner)
    await a.elevate(owner)
    for (const confirm of [undefined, 'casa', 'CASA']) assert.equal((await change({ confirm })).status, 400, String(confirm))
    assert.equal(await role(), 'deploy')
    const waiting = a.poll('casa', info('dev')), asked = change({ confirm: 'Casa' }), { job } = (await waiting).body
    assert.equal(job.request.body.confirm, 'casa', 'a máquina só conhece o nome que ela mesma se dá')
    await a.call('POST', '/host/casa/result', { id: job.id, result: { status: 200, body: { machine: info('dev').info } } }, 'pc-casa')
    assert.equal((await asked).status, 200)
    assert.equal(await role(), 'dev')
    await a.poll('casa', info('dev'))
    assert.equal(await role(), 'dev')
    // What only names or limits does not touch it, and it can be marked again.
    await a.poll('casa', info('deploy'))
    assert.equal(await role(), 'deploy')
    assert.equal((await send(a, 'POST', 'login', '', { password: PASSWORD })).status, 200)
  } finally { await a.close() }
})
