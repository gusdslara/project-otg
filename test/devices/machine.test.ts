import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { connect, createServer, type AddressInfo, type Server } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { after, test, type TestContext } from 'node:test'
import type { AdbDevice } from '../../shared/contract.ts'
import { CLOSED } from '../../src/channel/codes.ts'
import { channelTiming } from '../../src/channel/index.ts'
import { serve, type Data } from '../../src/common.ts'
import { devicesTiming, FIRST_PORT, LAST_PORT } from '../../src/devices/index.ts'
import { trText } from '../../src/i18n.ts'
import { routeUpgrades } from '../../src/upgrade.ts'
import { addUser, join1, world } from '../access/world.ts'
import { viewer, type Seen } from '../desktop/scene.ts'
import { hostApp, until } from '../host-app.ts'
import { startPostgres, stopCluster } from '../kanban/support.ts'
import { person } from '../people.ts'
import { pretendAdb } from './adb.ts'

await startPostgres()
after(stopCluster)

const ONE = { device: 'aparelho-1', name: 'celular' }, TWO = { device: 'aparelho-2', name: 'celular 2' }
const at = (port: number) => '127.0.0.1:' + port
const portOf = (device: AdbDevice) => Number(device.address!.split(':')[1])
/** What one whole connection asks of adb. */
const joined = (port: number) => ['connect ' + at(port), `-s ${at(port)} get-state`]
/** Everything this machine listens on, by port: the addresses as the system writes them. */
const listening = (port: number) => ['tcp', 'tcp6'].flatMap(kind => readFileSync('/proc/net/' + kind, 'utf8').split('\n').slice(1).map(line => line.trim().split(/\s+/)).filter(row => row[3] === '0A' && parseInt(row[1].split(':')[1], 16) === port).map(row => row[1].split(':')[0]))
async function hold(port: number): Promise<Server> { const server = createServer().listen(port, '127.0.0.1'); await once(server, 'listening'); return server }

const moduleOf = (app: ReturnType<typeof hostApp>) => app.host.modules.find(module => 'GET devices/adb' in module.routes)!

/** A real relay, a real host tied to it, a pretend adb and a pretend app. */
async function scene(t: TestContext, { hourMs = 3_600_000, config = {} as Data, timing = {} as Partial<typeof devicesTiming> } = {}) {
  const before = [{ ...channelTiming }, { ...devicesTiming }] as const, logged: string[] = [], methods = ['log', 'error', 'warn', 'info'] as const, real = methods.map(name => console[name])
  for (const name of methods) console[name] = (...words: unknown[]) => { logged.push(words.map(String).join(' ')) }
  Object.assign(channelTiming, { checkMs: 60_000, accessMs: 40, closeMs: 300 })
  Object.assign(devicesTiming, { hourMs, stepMs: 20, checkMs: 20, readyMs: 400, ...timing })
  const adb = await pretendAdb(), relay = await world(), server = serve({ bind: '127.0.0.1', port: 0, web: false }, relay.relay, relay.relay.bodyLimit)
  routeUpgrades(server, relay.relay.upgrade)
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const app = hostApp({ config: { versions: false, relay: { url: base, token: 'pc-casa' }, remote: { devices: true }, adb: adb.file, ...config } })
  let link = join1(base, 'casa', app)
  const phones: Seen[] = []
  t.after(async () => {
    for (const { ws } of phones) ws.terminate()
    await link.stop(); const module = moduleOf(app); app.close()
    // What the service left running still talks to the pretend adb.
    await module.close!()
    server.closeAllConnections(); await new Promise(done => server.close(done)); await relay.close(); adb.close()
    methods.forEach((name, index) => { console[name] = real[index] })
    Object.assign(channelTiming, before[0]); Object.assign(devicesTiming, before[1])
  })
  const online = (token: string) => until(async () => (await relay.call('GET', '/v1/machines', undefined, token)).body.items?.some((item: Data) => item.id === 'casa' && item.state === 'online' && item.features?.devices?.ready !== undefined))
  const owner = await relay.login()
  await online(owner)
  const enter = async (login: string) => { await relay.elevate(login); const token = String((await relay.call('POST', '/v1/device', { name: 'app' }, login)).body.token); await relay.elevate(token); return token }
  const phoneApp = await enter(owner)
  const ask = (body: Data, token = phoneApp) => relay.call('POST', '/pc/casa/v1/devices/adb', body, token, { requestId: randomUUID() })
  const list = async (token = phoneApp): Promise<AdbDevice[]> => (await relay.call('GET', '/pc/casa/v1/devices/adb', undefined, token)).body.items
  /** The app: it opens the channel, and answers as the device would. */
  const phone = async (body: Data, token = phoneApp, answers: Record<string, string> = { CNXN: 'OKAY', ['PAIR ' + adb.world.code]: 'YES' }) => {
    const answer = await ask(body, token)
    assert.equal(answer.status, 200, JSON.stringify(answer.body))
    const seen = await viewer(base, answer.body.ticket, { token, origin: null, path: '/v1/channel/devices' })
    phones.push(seen)
    seen.ws.on('message', (data: Buffer) => { const text = String(data); if (text.startsWith('PAIR ') || text === 'CNXN') seen.ws.send(Buffer.from(answers[text] ?? 'NO')) })
    return seen
  }
  const device = (id: string, state: AdbDevice['state'], token?: string) => until(async () => (await list(token)).find(item => item.id === id && item.state === state), 5000)
  const connected = async (body: Data = ONE, hours: 1 | 8 | null = 8, token = phoneApp) => { const seen = await phone({ action: 'open', hours, ...body }, token); return { seen, device: await device(body.device, 'connected', token) } }
  return {
    adb, relay, app, base, owner, phoneApp, enter, ask, list, phone, device, connected, logged,
    events: () => app.items.filter(item => item.type === 'devices'),
    async restart(between: () => void | Promise<void> = () => {}) { await link.stop(); app.restart(); await between(); link = join1(base, 'casa', app); await online(owner) },
  }
}

test('parear, conectar e desligar fazem só as chamadas esperadas, e o aparelho só vira Conectado depois do get-state', async t => {
  const a = await scene(t)
  const pairing = await a.phone({ action: 'pair', code: a.adb.world.code, ...ONE, model: 'Pixel 9' })
  assert.equal((await until(() => pairing.closed)).code, 1000)
  const [pair, ...rest] = a.adb.calls.splice(0)
  assert.match(pair.args.join(' '), /^pair 127\.0\.0\.1:255\d\d$/)
  assert.deepEqual([pair.input, rest], [a.adb.world.code + '\n', []])
  await until(async () => !(await a.list()).length)

  const { seen, device } = await a.connected({ ...ONE, model: 'Pixel 9' }), port = portOf(device)
  assert.deepEqual([device.name, device.model, device.kind, device.by.name, device.until! - device.since], ['celular', 'Pixel 9', 'phone', 'Administrador', 8 * 3_600_000])
  assert.ok(port >= FIRST_PORT && port <= LAST_PORT)
  assert.deepEqual(a.adb.said(), joined(port))
  // The bytes of adb pass both ways, more than one message of the channel at a time.
  const big = Buffer.alloc(3 * 1024 * 1024, 7), line = a.adb.lines.get(at(port))!, start = seen.bytes
  let back = 0
  line.on('data', data => { back += data.length })
  line.write(big)
  seen.ws.send(Buffer.alloc(500_000, 1))
  await until(() => seen.bytes - start === big.length && back === 500_000)

  assert.deepEqual((await a.ask({ action: 'close', device: ONE.device })).body, { ok: true })
  assert.equal((await until(() => seen.closed)).code, CLOSED.stopped)
  assert.deepEqual([a.adb.said(), await a.list(), listening(port)], [['disconnect ' + at(port)], [], []])
  assert.equal((await a.ask({ action: 'close', device: ONE.device })).status, 404)
})

test('acabado o prazo, a máquina fecha o canal e a porta, desconecta só aquele endereço e o registro do painel diz quando', async t => {
  const a = await scene(t, { hourMs: 1500 })
  const { device: stays } = await a.connected(TWO, null), { seen, device } = await a.connected(ONE, 1)
  a.adb.said()
  assert.equal(stays.until, null)
  assert.equal((await until(() => seen.closed, 5000)).code, CLOSED.stopped)
  await until(() => a.adb.calls.length)
  assert.deepEqual(a.adb.said(), ['disconnect ' + device.address])
  await until(() => !listening(portOf(device)).length)
  assert.deepEqual((await a.list()).map(({ id, state }) => [id, state]), [[TWO.device, 'connected']])
  const line = await until(async () => (await a.relay.lines()).find(line => line.action === 'devices/adb end'))
  assert.deepEqual([line.machine, line.target, line.detail, line.result, line.params], ['casa', ONE.device, 'Acabou o prazo.', 'ok', { device: ONE.device, name: ONE.name, user: 'Administrador', at: device.until }])
  // Out of time, the same device does not come back without the password.
  const late = await a.ask({ action: 'resume', device: ONE.device })
  assert.deepEqual([late.status, late.body.elevate, late.body.fresh], [403, true, true])
  // A new period has the same port, with a lower one free, and also when it comes before adb let go of the old one.
  await a.ask({ action: 'close', device: TWO.device })
  assert.equal((await a.connected(ONE, 1)).device.address, device.address)
  a.adb.world.slow = 400
  await until(async () => !(await a.list()).length, 5000)
  assert.equal((await a.connected(ONE, 8)).device.address, device.address)
})

test('a porta só escuta em 127.0.0.1, e sem canal ou com ele ocupado corta quem conecta', async t => {
  const a = await scene(t), { seen, device } = await a.connected(), port = portOf(device)
  assert.deepEqual(listening(port), ['0100007F'], 'nem 0.0.0.0 nem ::')
  const cut = async () => { const line = connect(port, '127.0.0.1'); line.on('error', () => {}); line.resume(); await once(line, 'close') }
  await cut()
  assert.equal((await a.device(ONE.device, 'connected')).id, ONE.device)
  seen.ws.close(1000)
  await a.device(ONE.device, 'away')
  assert.deepEqual(listening(port), ['0100007F'], 'a porta continua sendo dele')
  await cut()
})

test('o código de pareamento não aparece em argumento, log, evento, estado guardado nem registro, aceito ou não', async t => {
  const a = await scene(t), right = a.adb.world.code, wrong = '907251'
  const accepted = await a.phone({ action: 'pair', code: right, ...ONE })
  assert.equal((await until(() => accepted.closed)).code, 1000)
  const refused = await a.phone({ action: 'pair', code: wrong, ...ONE }), { code, reason } = await until(() => refused.closed)
  assert.deepEqual([code, reason], [CLOSED.ended, 'O código não foi aceito ou já venceu. Gere outro no aparelho.'])
  const bad = await a.ask({ action: 'pair', code: wrong + '1', ...ONE })
  assert.deepEqual([bad.status, bad.body.error], [400, 'O código de pareamento tem 6 números.'])
  await a.connected()
  const inputs = a.adb.calls.map(call => call.input).join('')
  assert.ok(inputs.includes(right) && inputs.includes(wrong), 'ele chega pela entrada padrão')
  const states = a.app.store.db.prepare('SELECT * FROM settings').all(), operations = a.app.store.db.prepare('SELECT * FROM operations').all()
  const places = { argumentos: a.adb.calls.map(call => call.args), log: a.logged, eventos: a.app.items, guardado: [states, operations], registro: await a.relay.lines() }
  assert.ok(places.eventos.length && places.registro.some(line => line.action === 'devices/adb pair'))
  for (const [place, content] of Object.entries(places)) for (const secret of [right, wrong]) assert.ok(!JSON.stringify(content).includes(secret), place)
})

test('desligar um aparelho não derruba o outro, e kill-server nunca é chamado', async t => {
  const a = await scene(t), one = await a.connected(ONE), two = await a.connected(TWO)
  assert.notEqual(one.device.address, two.device.address)
  // One of somebody else, which the OTG knows nothing of.
  a.adb.states.set('emulator-5554', 'device')
  const all = a.adb.said()
  await a.ask({ action: 'close', device: ONE.device })
  const after = a.adb.said()
  assert.deepEqual(after, ['disconnect ' + one.device.address])
  assert.deepEqual([two.seen.closed, [...a.adb.states.keys()].sort()], [undefined, [two.device.address, 'emulator-5554'].sort()])
  let back = 0
  two.seen.ws.on('message', () => { back++ })
  a.adb.lines.get(two.device.address!)!.write('ainda aqui')
  await until(() => back)
  await a.restart()
  for (const call of [...all, ...after, ...a.adb.said()]) assert.match(call, /^(connect|disconnect|-s) 127\.0\.0\.1:255\d\d( get-state)?$/)
  // Neither is it written anywhere a later change could reach by mistake.
  for (const name of ['adb', 'bridge', 'index']) assert.doesNotMatch(readFileSync(new URL(`../../src/devices/${name}.ts`, import.meta.url), 'utf8'), /['"]kill-server|['"]disconnect['"]\]/)
})

test('reiniciado o OTG, dentro do prazo o aparelho volta na mesma porta sem senha; fora dele não volta, e nada fica pendurado no adb', async t => {
  const a = await scene(t, { hourMs: 4000 }), { device: short } = await a.connected(TWO, 1), { seen, device } = await a.connected(ONE, null)
  a.adb.said()
  await a.restart()
  assert.equal((await until(() => seen.closed)).code, CLOSED.lost, 'o app entende como queda')
  const waiting = await a.device(ONE.device, 'away')
  assert.deepEqual([waiting.address, waiting.since, waiting.until, waiting.by], [device.address, device.since, null, device.by])
  await until(() => a.adb.calls.length >= 2 && !a.adb.states.size)
  assert.deepEqual([...new Set(a.adb.said())].sort(), ['disconnect ' + device.address, 'disconnect ' + short.address].sort())
  await a.phone({ action: 'resume', device: ONE.device })
  assert.equal((await a.device(ONE.device, 'connected')).address, device.address)
  await until(() => a.adb.calls.length >= 2)
  assert.deepEqual(a.adb.said().filter(call => !call.startsWith('disconnect')), joined(portOf(device)))
  // The other period ends with the service off.
  await wait(Math.max(0, short.until! - Date.now()) + 50)
  await a.restart()
  assert.deepEqual((await a.list()).map(item => item.id), [ONE.device])
  assert.deepEqual(listening(portOf(short)), [])
  assert.equal((await a.ask({ action: 'resume', device: TWO.device })).status, 403)
})

test('prazo que acabou com o OTG parado: nem a porta nem o aparelho voltam, e o fim entra no registro', async t => {
  const a = await scene(t, { hourMs: 1200 }), { device } = await a.connected(ONE, 1)
  // It stops before the end, and starts after it.
  void moduleOf(a.app).close!()
  await wait(device.until! - Date.now() + 50)
  a.adb.states.set(device.address!, 'offline')
  await a.restart()
  await until(() => !a.adb.states.has(device.address!))
  assert.deepEqual([await a.list(), listening(portOf(device))], [[], []])
  const line = await until(async () => (await a.relay.lines()).find(line => line.action === 'devices/adb end'))
  assert.deepEqual([line.detail, line.params.at], ['Acabou o prazo.', device.until])
})

test('sem adb na máquina, o recurso e a resposta dizem o motivo; com ele, o recurso fica pronto', async t => {
  const reason = 'Falta o adb nesta máquina. Instale o pacote adb (platform-tools do Android).'
  const a = await scene(t, { config: { adb: '/nao/existe/adb' } })
  const feature = async () => (await a.relay.call('GET', '/v1/machines', undefined, a.owner)).body.items.find((item: Data) => item.id === 'casa').features.devices
  assert.deepEqual(await feature(), { ready: false, reason })
  for (const body of [{ action: 'pair', code: '123456', ...ONE }, { action: 'open', hours: 8, ...ONE }, { action: 'resume', device: ONE.device }]) {
    const answer = await a.ask(body)
    assert.deepEqual([answer.status, answer.body.error], [409, reason], body.action)
  }
  assert.deepEqual(await a.list(), [])
  const ready = hostApp({ config: { versions: false, relay: { url: a.base, token: 'pc-casa' }, remote: { devices: true }, adb: a.adb.file } })
  try { assert.deepEqual(ready.host.context.machine().features.devices, { ready: true }) } finally { ready.close() }
})

test('porta guardada ocupada: o aparelho ganha outra, e a lista mostra a nova', async t => {
  const a = await scene(t), { device } = await a.connected()
  let other: Server | undefined
  t.after(() => other?.close())
  await a.ask({ action: 'close', device: ONE.device })
  other = await hold(portOf(device))
  const { device: moved } = await a.connected()
  assert.notEqual(moved.address, device.address)
  // Also when it is taken while the service is off.
  const free = other
  let second: Server | undefined
  t.after(() => second?.close())
  void moduleOf(a.app).close!()
  second = await hold(portOf(moved))
  await a.restart()
  const again = await until(async () => (await a.list()).find(item => item.address !== moved.address))
  assert.ok(free.listening && ![device.address, moved.address].includes(again.address))
  await a.phone({ action: 'resume', device: ONE.device })
  assert.equal((await a.device(ONE.device, 'connected')).address, again.address)
  assert.ok(a.events().some(event => event.devices[0]?.address === again.address))
})

test('com as 100 portas ocupadas a recusa é clara, e uma que vaga já serve', async t => {
  const a = await scene(t)
  // A port that another program already holds is as taken as the others. The ones held here are let go even when the test fails: open, they would hang the file and refuse the tests after it.
  const taken = (await Promise.allSettled(Array.from({ length: LAST_PORT - FIRST_PORT + 1 }, (_, index) => hold(FIRST_PORT + index)))).flatMap(one => one.status === 'fulfilled' ? [one.value] : [])
  t.after(() => { for (const server of taken) server.close() })
  for (const body of [{ action: 'open', hours: 1, ...ONE }, { action: 'pair', code: '123456', ...ONE }]) {
    const answer = await a.ask(body)
    assert.deepEqual([answer.status, answer.body.error], [409, 'Não há porta livre para mais um aparelho nesta máquina (de 25500 a 25599). Desligue um e tente de novo.'])
  }
  assert.deepEqual([await a.list(), a.adb.calls], [[], []])
  const freed = taken.pop()!, { port } = freed.address() as AddressInfo
  await new Promise(done => freed.close(done))
  assert.equal(portOf((await a.connected()).device), port)
})

test('get-state diferente de "device" não vira Conectado: o canal fecha com o motivo no idioma da pessoa, e o aparelho espera dentro do prazo', async t => {
  const a = await scene(t)
  for (const [state, text] of [['offline', 'O aparelho conectou e não respondeu ao adb.'], ['unauthorized', 'O aparelho não aceitou a chave desta máquina. Pareie de novo.']]) {
    a.adb.world.state = state
    const seen = await a.phone({ action: 'open', hours: 8, ...ONE }), closed = await until(() => seen.closed)
    assert.deepEqual([closed.code, closed.reason], [CLOSED.ended, text])
    const device = await a.device(ONE.device, 'away')
    assert.deepEqual(device.error, { text })
    await until(() => !a.adb.states.size)
  }
  assert.ok(!a.events().some(event => event.devices.some((item: AdbDevice) => item.state === 'connected')))
  // One that refuses the connection itself.
  const seen = await a.phone({ action: 'resume', device: ONE.device }, undefined, {}), closed = await until(() => seen.closed)
  assert.deepEqual([closed.code, closed.reason], [CLOSED.ended, 'O adb não conectou ao aparelho. Pareie de novo.'])
  // Accepted after a while, as when the person has to say yes on its screen.
  a.adb.world.state = 'unauthorized'
  await until(() => !a.adb.states.size)
  devicesTiming.readyMs = 5000
  await a.phone({ action: 'resume', device: ONE.device })
  const address = await until(() => [...a.adb.states.keys()][0])
  assert.equal((await a.device(ONE.device, 'connecting')).address, address)
  a.adb.states.set(address, 'device')
  assert.equal((await a.device(ONE.device, 'connected')).error, undefined)
  // The reason goes whole in the goodbye of a WebSocket.
  for (const language of ['pt-BR', 'en', 'es', 'fr']) for (const text of ['O código não foi aceito ou já venceu. Gere outro no aparelho.', 'O adb não conectou ao aparelho. Pareie de novo.', 'O aparelho não aceitou a chave desta máquina. Pareie de novo.', 'O aparelho conectou e não respondeu ao adb.']) assert.ok(Buffer.byteLength(trText(language, { text })) <= 120, language + ': ' + text)
})

test('resume só vale dentro do prazo, para aquele aparelho e aquela pessoa; não muda o prazo e volta na mesma porta', async t => {
  const a = await scene(t), { seen, device } = await a.connected()
  await addUser(a.relay.directory!, 'admin', { name: 'bruno' })
  const other = await a.enter(await a.relay.enter('bruno'))
  a.adb.said()
  for (const [name, answer] of Object.entries({ 'outro aparelho': await a.ask({ action: 'resume', device: TWO.device }), 'outra pessoa, mesmo administradora': await a.ask({ action: 'resume', device: ONE.device }, other) })) assert.deepEqual([answer.status, answer.body.elevate, answer.body.fresh, answer.body.ticket], [403, true, true, undefined], name)
  assert.deepEqual([a.adb.said(), seen.closed], [[], undefined], 'quem foi recusado não mexe no que está ligado')
  seen.ws.terminate()
  await a.device(ONE.device, 'away')
  await until(() => a.adb.calls.length)
  assert.deepEqual(a.adb.said(), ['disconnect ' + device.address])
  const back = await a.phone({ action: 'resume', device: ONE.device }), again = await a.device(ONE.device, 'connected')
  assert.deepEqual([again.address, again.since, again.until], [device.address, device.since, device.until])
  assert.deepEqual(a.adb.said(), joined(portOf(device)))
  // A new channel before the old one was noticed to be gone takes its place.
  await a.phone({ action: 'resume', device: ONE.device })
  assert.equal((await until(() => back.closed)).code, CLOSED.taken)
  await until(() => a.adb.calls.length === 3)
  await a.device(ONE.device, 'connected')
  assert.deepEqual(a.adb.said(), ['disconnect ' + device.address, ...joined(portOf(device))])
})

test('o adb que larga a conexão não deixa o aparelho como Conectado: o canal cai, e o app volta com resume', async t => {
  const a = await scene(t), { seen, device } = await a.connected()
  a.adb.lines.get(device.address!)!.destroy()
  assert.equal((await until(() => seen.closed, 5000)).code, CLOSED.lost)
  await a.device(ONE.device, 'away')
  await a.phone({ action: 'resume', device: ONE.device })
  assert.equal((await a.device(ONE.device, 'connected')).address, device.address)
})

test('só quem ligou ou um administrador desliga, e o aparelho de outra pessoa não se toma pelo id', async t => {
  const a = await scene(t), grants = [{ machine: 'casa', extras: ['devices.connect' as const] }]
  for (const name of ['ana', 'bruno']) await addUser(a.relay.directory!, 'dev', { name, grants })
  const ana = await a.enter(await a.relay.enter('ana')), bruno = await a.enter(await a.relay.enter('bruno')), { seen, device } = await a.connected(ONE, 8, ana)
  assert.equal((await a.list(bruno))[0].by.name, 'ana')
  const refused = await a.ask({ action: 'close', device: ONE.device }, bruno)
  assert.deepEqual([refused.status, refused.body.error], [403, 'Só quem ligou este aparelho ou um administrador o desliga.'])
  for (const body of [{ action: 'open', hours: 8 }, { action: 'pair', code: '123456' }]) assert.deepEqual((({ status, body }) => [status, body.error])(await a.ask({ ...body, ...ONE }, bruno)), [409, 'ana já ligou este aparelho.'])
  assert.equal(seen.closed, undefined)
  assert.equal((await a.ask({ action: 'close', device: ONE.device }, ana)).status, 200)
  await a.connected(ONE, 8, ana)
  assert.equal((await a.ask({ action: 'close', device: ONE.device })).status, 200, 'o administrador')
  // An administrator may also take it: a new period, in their name, with nothing of the old one.
  const mine = await a.connected(ONE, 8, ana), taken = await a.connected(ONE, 1)
  assert.equal((await until(() => mine.seen.closed)).code, CLOSED.stopped)
  assert.deepEqual([taken.device.by.name, taken.device.address], ['Administrador', device.address])
})

test('perdido o acesso, a máquina fecha tudo e desconecta só aquele endereço', async t => {
  const a = await scene(t), id = await addUser(a.relay.directory!, 'dev', { name: 'ana', grants: [{ machine: 'casa', extras: ['devices.connect'] }] })
  const ana = await a.enter(await a.relay.enter('ana')), { seen, device } = await a.connected(ONE, null, ana), other = await a.connected(TWO)
  a.adb.said()
  await a.relay.directory!.change(query => query("update access.grants set extras = '{}' where tenant_id = $1 and user_id = $2", [id]))
  assert.equal((await until(() => seen.closed)).code, CLOSED.access)
  await until(() => a.adb.calls.length && !listening(portOf(device)).length)
  assert.deepEqual([a.adb.said(), (await a.list()).map(item => item.id), other.seen.closed], [['disconnect ' + device.address], [TWO.device], undefined])
  const line = await until(async () => (await a.relay.lines()).find(line => line.action === 'devices/adb end'))
  assert.deepEqual([line.detail, line.params.user], ['Quem ligou perdeu o acesso.', 'ana'])
})

test('ao parar o serviço, as portas fecham e só os endereços do OTG são desconectados', async t => {
  const a = await scene(t), one = await a.connected(ONE), two = await a.connected(TWO)
  a.adb.said()
  await moduleOf(a.app).close!()
  assert.deepEqual(a.adb.said().sort(), ['disconnect ' + one.device.address, 'disconnect ' + two.device.address].sort())
  assert.deepEqual([...listening(portOf(one.device)), ...listening(portOf(two.device))], [])
  for (const { seen } of [one, two]) assert.equal((await until(() => seen.closed)).code, CLOSED.lost)
})

test('corpo inválido é recusado antes de abrir porta, e sem o canal do painel ninguém liga', async () => {
  const adb = await pretendAdb(), app = hostApp({ config: { versions: false, relay: { url: 'https://painel.exemplo.com', token: 'pc-casa' }, remote: { devices: true }, adb: adb.file } })
  try {
    const who = { principal: person('admin'), token: 'credencial-do-relay' }, channel = { id: 'a', ticket: 'x'.repeat(43) }, call = async (body: Data, more: Data = { channel }) => { const answer = await app.call('POST', 'devices/adb', body, { ...who, ...more }); return [answer.status, answer.body.error] }
    const open = { action: 'open', hours: 8, ...ONE }, pair = { action: 'pair', code: '123456', ...ONE }
    for (const body of [{ ...open, hours: 2 }, { ...open, hours: undefined }, { ...open, hours: '8' }, { ...open, device: '../a' }, { ...open, device: undefined }, { ...open, name: '' }, { ...open, name: 'x'.repeat(81) }, { ...open, kind: 'geladeira' }, { ...open, model: 3 }, { ...pair, code: undefined }, { ...pair, code: 123456 }, { ...pair, code: '12345' }, { ...pair, code: '12345\n' }, { action: 'resume' }, { action: 'close' }]) assert.equal((await call(body))[0], 400, JSON.stringify(body))
    for (const action of ['pair', 'open', 'resume']) assert.deepEqual(await call({ ...pair, ...open, action }, {}), [409, 'Um aparelho só se liga pelo aplicativo do OTG, com a máquina ligada ao painel.'])
    assert.deepEqual([adb.calls, app.items.filter(item => item.type === 'devices')], [[], []])
  } finally { app.close(); adb.close() }
})
