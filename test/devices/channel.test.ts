import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { after, test, type TestContext } from 'node:test'
import { CHANNEL_PATHS, type ChannelUse, type JobExtras } from '../../shared/contract.ts'
import { CLOSED } from '../../src/channel/codes.ts'
import { dialRelay } from '../../src/channel/dial.ts'
import { CHANNEL_USES, channelTiming } from '../../src/channel/index.ts'
import { serve, type Data } from '../../src/common.ts'
import type { RelayContext } from '../../src/relay-modules.ts'
import { LOCKED_HERE, OLDER_HERE } from '../../src/routes.ts'
import { routeUpgrades } from '../../src/upgrade.ts'
import { addUser, listen, world } from '../access/world.ts'
import { viewer, type Seen } from '../desktop/scene.ts'
import { hostApp, until } from '../host-app.ts'
import { startPostgres, stopCluster } from '../kanban/support.ts'
import { person } from '../people.ts'

await startPostgres()
after(stopCluster)

const PHONE = { device: 'aparelho-1', name: 'celular' }
const other = (use: ChannelUse): ChannelUse => use === 'desktop' ? 'devices' : 'desktop'

/** A real relay on a real port, and a machine that only calls the channel and accepts. */
async function scene(t: TestContext, { accessMs = 40, features = { devices: { ready: true } } as Data } = {}) {
  const before = { ...channelTiming }
  Object.assign(channelTiming, { checkMs: 60_000, accessMs, closeMs: 300 })
  let context: RelayContext | undefined
  const relay = await world({ options: { modules: [given => { context = given; return {} }] } }), server = serve({ bind: '127.0.0.1', port: 0, web: false }, relay.relay, relay.relay.bodyLimit)
  routeUpgrades(server, relay.relay.upgrade)
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port, stop = new AbortController()
  const asked: Data[] = [], lines: Seen['ws'][] = [], tickets: string[] = [], answers = { dial: true }
  const info = { id: 'casa', name: 'Casa', role: 'dev', features }
  const call = (route: string, body: Data) => relay.call('POST', '/host/casa/' + route, body, 'pc-casa')
  const polling = (async () => {
    let received: string[] = []
    while (!stop.signal.aborted) {
      const { status, body } = await call('poll', { devices: [], instance: 'a', protocol: 3, received, info })
      if (status !== 200) await wait(20)
      received = []
      if (!body.job) continue
      received = [body.job.id]
      const request = body.job.request as Data, channel = request.channel as JobExtras['channel'], use: ChannelUse = request.path === '/v1/desktop' ? 'desktop' : 'devices'
      // The relay has things of its own to ask, such as who still opens a dev server.
      if (['/v1/desktop', '/v1/devices/adb'].includes(request.path)) asked.push(request)
      if (channel) { tickets.push(channel.ticket); if (answers.dial) lines.push(await dialRelay(use, { url: base, token: 'pc-casa' }, channel.ticket, 3000)) }
      await call('result', { id: body.job.id, result: { status: 200, body: request.path === '/v1/machine' ? { machine: info } : { ok: true } } })
    }
  })()
  t.after(async () => { stop.abort(); await polling; for (const ws of lines) ws.terminate(); server.closeAllConnections(); await new Promise(done => server.close(done)); await relay.close(); Object.assign(channelTiming, before) })
  const owner = await relay.login()
  await until(async () => (await relay.call('GET', '/v1/machines', undefined, owner)).body.items?.some((item: Data) => item.id === 'casa' && item.state === 'online' && item.features))
  /** The credential the app trades the password for, and the same login in a page. */
  const enter = async (login: string) => {
    await relay.elevate(login)
    const { status, body } = await relay.call('POST', '/v1/device', { name: 'celular' }, login)
    assert.ok(status < 300, JSON.stringify(body))
    await relay.elevate(body.token)
    return String(body.token)
  }
  const app = await enter(owner)
  const ask = (use: ChannelUse, token: string, body: Data = {}) => use === 'desktop' ? relay.call('POST', '/pc/casa/v1/desktop', { action: 'open' }, token, { origin: base })
    : relay.call('POST', '/pc/casa/v1/devices/adb', { action: 'open', hours: 8, ...PHONE, ...body }, token)
  const ticket = async (use: ChannelUse, token: string, body?: Data) => { const answer = await ask(use, token, body); assert.equal(answer.status, 200, JSON.stringify(answer.body)); return String(answer.body.ticket) }
  /** The other end: a page says its origin, and the app says none. */
  const enterChannel = (use: ChannelUse, value: string, token: string, options: Parameters<typeof viewer>[2] = {}) => viewer(base, value, { token, origin: use === 'desktop' ? base : null, path: CHANNEL_PATHS[use], ...options })
  return { relay, base, owner, app, enter, ask, ticket, view: enterChannel, asked, lines, tickets, answers, call, context: context! }
}

test('o aplicativo abre o canal de aparelhos com a credencial dele, sem origem, e os bytes passam nos dois sentidos', async t => {
  const a = await scene(t)
  for (const action of ['pair', 'open', 'resume']) {
    const phone = await a.view('devices', await a.ticket('devices', a.app, { action }), a.app), machine = a.lines.at(-1)!
    assert.deepEqual([phone.opened, phone.ws.protocol], [true, 'otg.v3'], action)
    let heard = 0
    machine.on('message', (data: Buffer) => { heard += data.length })
    phone.ws.send(Buffer.from('CNXN')); machine.send(Buffer.from('STLS!'))
    await until(() => heard === 4 && phone.bytes === 5)
  }
  // Whoever is at the other end of a phone is not looking at the machine; whoever is at the desktop is.
  assert.deepEqual(a.context.present('casa'), [])
  await a.view('desktop', await a.ticket('desktop', a.owner), a.owner)
  assert.equal(a.context.present('casa').length, 1)
})

test('o lado do aparelho prova quem é com a credencial do aplicativo: login de página não recebe canal, e origem ou prova errada não abre', async t => {
  const a = await scene(t)
  // The login of a page: the machine is asked without a channel, and says why it does not open.
  const page = await a.ask('devices', a.owner)
  assert.deepEqual([page.body.ticket, a.asked.at(-1)!.path, a.asked.at(-1)!.channel, a.lines.length], [undefined, '/v1/devices/adb', undefined, 0])
  for (const [name, options] of Object.entries({ 'origem do painel': { origin: a.base }, 'origem alheia': { origin: 'https://outro.exemplo.com' }, 'sem prova': { token: undefined }, 'prova de outra credencial': { token: a.owner } })) {
    const value = await a.ticket('devices', a.app)
    assert.equal((await a.view('devices', value, a.app, options)).status, 403, name)
    assert.equal((await a.view('devices', value, a.app)).status, 403, name + ': recusado também gasta')
  }
})

test('o bilhete de um uso não abre o canal do outro, nem do lado da pessoa nem do lado da máquina', async t => {
  const a = await scene(t)
  for (const use of ['desktop', 'devices'] as const) {
    const token = use === 'desktop' ? a.owner : a.app, wrong = other(use)
    // In the address of the other use, with everything else as its own use asks, and as the other one asks.
    for (const origin of [a.base, null]) assert.equal((await a.view(wrong, await a.ticket(use, token), token, { origin })).status, 403, use + ' em ' + wrong)
    assert.equal((await a.view(use, await a.ticket(use, token), token)).opened, true, use + ' no dele')
    // The machine, with its own credential.
    a.answers.dial = false
    const before = a.tickets.length, pending = a.ask(use, token), value = await until(() => a.tickets[before])
    await assert.rejects(dialRelay(wrong, { url: a.base, token: 'pc-casa' }, value, 3000), /não conseguiu abrir o canal/)
    const answer = await pending
    assert.deepEqual([answer.status, answer.body.error], [502, CHANNEL_USES[use].silent])
    a.answers.dial = true
  }
})

test('sem devices.connect o pedido é recusado sem chegar à máquina, e perder a permissão corta só o canal de aparelhos', async t => {
  const a = await scene(t, { accessMs: 60_000 })
  const set = (id: string, extras: string[]) => a.relay.directory!.change(query => query('update access.grants set extras = $3 where tenant_id = $1 and user_id = $2', [id, extras]))
  const bruno = await addUser(a.relay.directory!, 'dev', { name: 'bruno', grants: [{ machine: 'casa', extras: ['desktop.open'] }] }), page = await a.relay.enter('bruno'), app = await a.enter(page)
  for (const [method, body] of [['GET', undefined], ...['pair', 'open', 'resume', 'close'].map(action => ['POST', { action, ...PHONE }] as const)] as const) {
    const answer = await a.relay.call(method, '/pc/casa/v1/devices/adb', body, app)
    assert.deepEqual([answer.status, answer.body.capability], [403, 'devices.connect'], method + ' ' + (body?.action ?? ''))
  }
  assert.equal(a.asked.length, 0)
  await set(bruno, ['desktop.open', 'devices.connect'])
  const phone = await a.view('devices', await a.ticket('devices', app), app), screen = await a.view('desktop', await a.ticket('desktop', page), page), mine = await a.view('devices', await a.ticket('devices', a.app), a.app)
  assert.ok(phone.opened && screen.opened && mine.opened)
  const late = await a.ticket('devices', app)
  await set(bruno, ['desktop.open'])
  assert.equal((await until(() => phone.closed, 1000)).code, CLOSED.access)
  assert.equal((await a.view('devices', late, app)).status, 403, 'um bilhete de antes também não abre')
  assert.deepEqual([screen.closed, mine.closed], [undefined, undefined])
  // Each use looks at its own permission: now the other way around.
  await set(bruno, ['devices.connect'])
  assert.equal((await until(() => screen.closed, 1000)).code, CLOSED.access)
  // The device taken out of the list ends what it had open.
  const again = await a.view('devices', await a.ticket('devices', app), app)
  await a.relay.call('POST', '/pc/casa/v1/revoke', {}, app)
  assert.equal((await until(() => again.closed, 1000)).code, CLOSED.access)
})

test('parear e começar um prazo pedem senha de agora; voltar depois de uma queda, não; e o código não fica no registro', async t => {
  const a = await scene(t), app = await (async () => { await a.relay.elevate(a.owner); return String((await a.relay.call('POST', '/v1/device', { name: 'celular' }, a.owner)).body.token) })()
  for (const action of ['pair', 'open']) assert.deepEqual((({ elevate, fresh }) => [elevate, fresh])((await a.ask('devices', app, { action })).body), [true, true], action)
  await a.ticket('devices', app, { action: 'resume' })
  await a.relay.elevate(app)
  await a.ticket('devices', app, { action: 'pair', code: '482913' })
  const lines = (await a.relay.lines()).filter(line => String(line.action).startsWith('devices/adb'))
  assert.deepEqual(lines.filter(line => line.result === 'ok').map(line => [line.action, line.target]), [['devices/adb pair', PHONE.device]])
  assert.ok(!JSON.stringify(await a.relay.lines()).includes('482913'))
})

test('o limite é de cada uso: aparelhos demais não tiram o lugar da área de trabalho', async t => {
  const a = await scene(t)
  for (let count = 0; count < CHANNEL_USES.devices.perPerson; count++) await a.ticket('devices', a.app)
  const full = await a.ask('devices', a.app)
  assert.deepEqual([full.status, full.body.error], [429, CHANNEL_USES.devices.full])
  for (let count = 0; count < CHANNEL_USES.desktop.perPerson; count++) await a.ticket('desktop', a.owner)
  assert.deepEqual([(await a.ask('desktop', a.owner)).body.error, CHANNEL_USES.desktop.perPerson], [CHANNEL_USES.desktop.full, 4])
})

test('trava ausente no host.json recusa com o motivo, também para administrador; só "devices": true escrito a abre', async () => {
  const relay = { url: 'https://painel.exemplo.com', token: 'pc-casa' }, channel = { id: 'a', ticket: 'x'.repeat(43) }
  const open = async (remote: unknown) => {
    const app = hostApp({ config: { relay, adb: '/nao/existe/adb', ...(remote === undefined ? {} : { remote }) } })
    try {
      const who = { principal: person('admin'), token: 'credencial-do-relay', channel }, call = (action: string) => app.call('POST', 'devices/adb', { action, hours: 8, ...PHONE }, who)
      const answers = [await call('pair'), await call('open'), await call('resume')], list = await app.call('GET', 'devices/adb', undefined, who)
      assert.deepEqual([list.status, list.body], [200, { items: [] }])
      assert.equal((await call('close')).status, 404, 'desligar não tem trava')
      assert.equal((await app.call('POST', 'devices/adb', { action: 'open' }, { principal: person('dev'), token: 'x', channel })).body.capability, 'devices.connect', 'o host confere a permissão de novo')
      return { answers, locks: app.host.context.locks(), feature: app.host.context.machine().features.devices }
    } finally { app.close() }
  }
  for (const remote of [undefined, {}, true, { ops: true }, { devices: 'true' }, { devices: 1 }, { devices: false }, null]) {
    const { answers, feature } = await open(remote), name = JSON.stringify(remote) ?? 'ausente'
    for (const { status, body } of answers) assert.deepEqual([status, body.lock, body.error], [403, 'devices', 'Esta máquina não aceita aparelhos por adb. Só se libera no host.json dela.'], name)
    assert.deepEqual(feature, { ready: false, reason: LOCKED_HERE }, name)
  }
  // The others stay as they were: open when not written.
  assert.deepEqual((await open(undefined)).locks, { ops: true, terminal: true, desktop: true, devices: false })
  const { answers, feature, locks } = await open({ devices: true })
  assert.deepEqual(locks, { ops: true, terminal: true, desktop: true, devices: true })
  const missing = 'Falta o adb nesta máquina. Instale o pacote adb (platform-tools do Android).'
  assert.deepEqual([answers.map(({ status, body }) => [status, body.error]), feature], [[[409, missing], [409, missing], [409, missing]], { ready: false, reason: missing }])
})

test('painel novo com máquina antiga: o recurso e a rota dizem para atualizar o OTG dela, sem repassar o pedido', async t => {
  const a = await scene(t, { features: { desktop: { ready: true } } })
  const machine = async () => (await a.relay.call('GET', '/v1/machines', undefined, a.owner)).body.items.find((item: Data) => item.id === 'casa')
  assert.deepEqual((await machine()).features, { desktop: { ready: true }, devices: { ready: false, reason: OLDER_HERE } })
  for (const answer of [await a.relay.call('GET', '/pc/casa/v1/devices/adb', undefined, a.app), await a.ask('devices', a.app)]) assert.deepEqual([answer.status, answer.body.outdated], [501, true])
  assert.equal(a.asked.length, 0)
  assert.equal((await a.relay.call('GET', '/pc/casa/v1/machine', undefined, a.owner)).body.machine.features.devices.reason, OLDER_HERE, 'também no que ela mesma responde')
  // Also in what it tells while somebody watches.
  const stream = await listen(() => a.relay.call('GET', '/pc/casa/v1/events', undefined, a.owner, { query: { v: '3' } }))
  await a.call('events', { epoch: 'e', seq: 1, items: [{ seq: 1, type: 'machine', machine: { id: 'casa', features: { desktop: { ready: true } } } }] })
  assert.equal((await until(() => stream.items.find(item => item.type === 'machine'))).machine.features.devices.reason, OLDER_HERE)
  await stream.stop()
  // The desktop of that machine goes on as before.
  assert.equal((await a.view('desktop', await a.ticket('desktop', a.owner), a.owner)).opened, true)
})

test('máquina nova com painel antigo: o recurso diz para atualizar o painel, avisa quem está olhando, e volta quando ele é atualizado', async () => {
  // Without looking for a newer OTG, which also tells how the machine is.
  const app = hostApp({ config: { versions: false, adb: '/nao/existe/adb', relay: { url: 'https://painel.exemplo.com', token: 'pc-casa' }, remote: { devices: true } } }), a = await world()
  const reason = () => app.host.context.machine().features.devices.reason, told = () => app.items.filter(item => item.type === 'machine').map(item => item.machine.features.devices.reason)
  const older = 'Atualize o OTG do painel: o dele ainda não liga aparelhos por adb.', usual = reason()
  try {
    assert.notEqual(usual, older, 'antes da primeira resposta ninguém sabe')
    // What a panel of version 0.18.0 answers, and then one of 0.3.1.
    for (const answer of [{ protocol: 3, approvePairing: false }, {}, { protocol: 3, channels: ['desktop' as const] }]) { app.host.relayAnswered(answer); assert.equal(reason(), older) }
    assert.deepEqual(told(), [older], 'um aviso, e não um por resposta')
    const { body } = await a.poll('casa', { protocol: 3 })
    assert.deepEqual(body.channels, ['desktop', 'devices'])
    app.host.relayAnswered(body)
    assert.deepEqual([reason(), told()], [usual, [older, usual]])
  } finally { await a.close(); app.close() }
})
