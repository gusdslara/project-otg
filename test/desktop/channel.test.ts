import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo, Socket } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { after, test, type TestContext } from 'node:test'
import type { JobExtras } from '../../shared/contract.ts'
import { CLOSED, proofOf } from '../../src/channel/codes.ts'
import { channelTiming } from '../../src/channel/index.ts'
import { MESSAGE, QUEUE } from '../../src/channel/pump.ts'
import { digest, serve, type Data } from '../../src/common.ts'
import { routeUpgrades } from '../../src/upgrade.ts'
import { addUser, folder, world } from '../access/world.ts'
import { until } from '../host-app.ts'
import { startPostgres, stopCluster } from '../kanban/support.ts'
import { viewer, type Seen } from './scene.ts'

await startPostgres()
after(stopCluster)

/** A real relay, and a machine that only answers the request to open. */
async function relayOnly(t: TestContext, checkMs = 40, accessMs = checkMs) {
  const before = { ...channelTiming }, kept = folder()
  Object.assign(channelTiming, { checkMs, accessMs, closeMs: 300 })
  const relay = await world({ registry: kept.file('hosts.json') }), server = serve({ bind: '127.0.0.1', port: 0, web: false }, relay.relay, relay.relay.bodyLimit), stop = new AbortController(), given: NonNullable<JobExtras['channel']>[] = []
  const sockets = new Set<Socket>()
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
  routeUpgrades(server, relay.relay.upgrade)
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port, machines: Seen[] = []
  const pc = { headers: { Authorization: 'Bearer pc-casa' }, origin: null }
  /** What the machine does and says; "credential" is the one it calls with. */
  const answers = { dial: true, credential: 'pc-casa', devices: [] as string[] }
  const call = (route: string, body: Data) => relay.call('POST', '/host/casa/' + route, body, answers.credential)
  const polling = (async () => {
    let received: string[] = []
    while (!stop.signal.aborted) {
      const { status, body } = await call('poll', { devices: answers.devices, instance: 'a', protocol: 3, received })
      if (status !== 200) await wait(20)
      received = []
      if (!body.job) continue
      received = [body.job.id]
      const channel = (body.job.request as Data).channel as JobExtras['channel']
      if (channel) { given.push(channel); if (answers.dial) machines.push(await viewer(base, channel.ticket, pc)) }
      await call('result', { id: body.job.id, result: { status: 200, body: { ok: true } } })
    }
  })()
  t.after(async () => { stop.abort(); await polling; for (const { ws } of machines) ws.terminate(); server.closeAllConnections(); await new Promise(done => server.close(done)); await relay.close(); kept.remove(); Object.assign(channelTiming, before) })
  const owner = await relay.login()
  await relay.elevate(owner)
  const open = async (token = owner, requestId = String(Math.random())) => relay.call('POST', '/pc/casa/v1/desktop', { action: 'open' }, token, { origin: base, requestId })
  const ticket = async (token = owner) => { const { status, body } = await open(token); assert.equal(status, 200, JSON.stringify(body)); return String(body.ticket) }
  return { relay, base, owner, open, ticket, given, machines, sockets, pc, answers, view: (value: string, options?: Parameters<typeof viewer>[2]) => viewer(base, value, { token: owner, ...options }) }
}

test('o bilhete abre uma vez só, na origem do painel, e nunca pelo endereço', async t => {
  const a = await relayOnly(t), said: string[] = [], { log, error } = console
  console.log = console.error = (...text: unknown[]) => { said.push(text.join(' ')) }
  try {
    const good = await a.ticket(), one = await a.view(good)
    assert.deepEqual([one.opened, one.ws.protocol], [true, 'otg.v3'])
    assert.equal((await a.view(good)).status, 403, 'usado')
    assert.equal((await a.view(a.given[0].ticket, a.pc)).status, 403, 'o da máquina, usado')
    for (const origin of ['https://outro.exemplo.com', a.base + '0', 'null', null]) {
      const ticket = await a.ticket()
      assert.equal((await a.view(ticket, { origin })).status, 403, 'origem ' + origin)
      assert.equal((await a.view(ticket)).status, 403, 'recusado também gasta')
    }
    const ticket = await a.ticket()
    assert.equal((await a.view(ticket, { protocols: ['otg.v3'], path: '/v1/channel?ticket=' + ticket })).status, 403, 'no endereço não vale')
    assert.equal((await a.view(ticket, { protocols: ['ticket.' + ticket, 'proof.' + proofOf(ticket, a.owner)] })).status, 403, 'sem o protocolo')
    assert.equal((await a.view('x'.repeat(43))).status, 403)
    // The line that works carries only bytes, both ways.
    a.machines[0].ws.send(Buffer.from('RFB 003.008')); one.ws.send(Buffer.from([1, 2, 3]))
    await until(() => one.bytes === 11 && a.machines[0].bytes === 3)
    const all = JSON.stringify([said, await a.relay.lines()])
    for (const { ticket } of a.given) assert.ok(!all.includes(ticket))
    assert.ok(!all.includes(good) && !all.includes(ticket))
  } finally { Object.assign(console, { log, error }) }
})

test('o bilhete vence, o da máquina pede a credencial dela, e o de quem perdeu o acesso não abre', async t => {
  const a = await relayOnly(t)
  a.answers.dial = false
  // The machine answers without calling: there is nothing to show, and no ticket comes out.
  assert.equal((await a.open()).status, 502)
  const pending = a.open()
  const { ticket } = await until(() => a.given[1])
  assert.equal((await a.view(ticket, { headers: { Authorization: 'Bearer pc-outro' }, origin: null })).status, 403, 'credencial de outra máquina')
  assert.equal((await a.view(ticket, a.pc)).status, 403, 'e o bilhete já foi gasto')
  await pending
  a.answers.dial = true

  const bruno = await addUser(a.relay.directory!, 'dev', { name: 'bruno', grants: [{ machine: 'casa', extras: ['desktop.open'] }] }), token = await a.relay.enter('bruno')
  await a.relay.elevate(token)
  const his = await a.ticket(token)
  await a.relay.directory!.change(query => query("update access.grants set extras = '{}' where tenant_id = $1 and user_id = $2", [bruno]))
  assert.equal((await a.view(his, { token })).status, 403, 'perdeu a permissão antes de usar')
  assert.equal((await a.open(token)).status, 403)

  channelTiming.ticketMs = 80
  const late = await a.ticket()
  await wait(120)
  assert.equal((await a.view(late)).status, 403, 'vencido')
  await until(() => a.machines.at(-1)!.closed, 2000)
})

test('tirar a permissão, sair e desligar a pessoa fecham o canal na hora, sem tocar no das outras', async t => {
  // Only the notice of the change can close it here, not the periodic check.
  const a = await relayOnly(t, 60_000)
  const open = async (name: string, role: 'dev' | 'admin' = 'dev') => { const id = await addUser(a.relay.directory!, role, { name, grants: [{ machine: 'casa', extras: ['desktop.open'] }] }), token = await a.relay.enter(name); await a.relay.elevate(token); return { id, token, seen: await a.view(await a.ticket(token), { token }) } }
  const mine = await a.view(await a.ticket()), bruno = await open('bruno'), carla = await open('carla'), davi = await open('davi')
  assert.ok(mine.opened && bruno.seen.opened && carla.seen.opened && davi.seen.opened)
  await a.relay.directory!.change(query => query("update access.grants set extras = '{}' where tenant_id = $1 and user_id = $2", [bruno.id]))
  assert.equal((await until(() => bruno.seen.closed, 1000)).code, CLOSED.access)
  await a.relay.call('POST', '/v1/logout', {}, carla.token)
  assert.equal((await until(() => carla.seen.closed, 1000)).code, CLOSED.access)
  await a.relay.call('PATCH', '/v1/users/' + davi.id, { state: 'disabled' }, a.owner)
  assert.equal((await until(() => davi.seen.closed, 1000)).code, CLOSED.access)
  // The machine hears it too.
  await until(() => a.machines.slice(1).every(item => item.closed))
  assert.equal(mine.closed, undefined)
})

test('o bilhete de uma pessoa não abre no navegador de outra, mesmo com permissão na mesma máquina', async t => {
  const a = await relayOnly(t)
  await addUser(a.relay.directory!, 'dev', { name: 'bruno', grants: [{ machine: 'casa', extras: ['desktop.open'] }] })
  const token = await a.relay.enter('bruno')
  assert.equal((await a.view(await a.ticket(), { token })).status, 403, 'com o login do Bruno')
  assert.equal((await a.view(await a.ticket(), { token: undefined })).status, 403, 'sem login nenhum')
  assert.equal((await a.view(await a.ticket())).opened, true)
})

test('trocar a credencial da máquina fecha o canal que a antiga abriu, assim que a nova passa a valer', async t => {
  const a = await relayOnly(t, 60_000), one = await a.view(await a.ticket()), old = a.machines[0]
  await a.relay.machines.rotate('casa', digest('pc-nova'))
  await wait(100)
  assert.equal(one.closed, undefined, 'até a máquina chamar com a nova, a antiga ainda é a dela')
  a.answers.credential = 'pc-nova'
  assert.equal((await until(() => one.closed, 2000)).code, CLOSED.lost)
  await until(() => old.closed)
  // The next one is of the new credential, and stays.
  const pending = a.open()
  const { ticket } = await until(() => a.given[1])
  assert.equal((await a.view(ticket, { headers: { Authorization: 'Bearer pc-casa' }, origin: null })).status, 403, 'a antiga não abre mais')
  await pending
})

test('aparelho retirado na própria máquina, que não é avisado aqui, perde o canal na checagem de acesso', async t => {
  const a = await relayOnly(t, 60_000, 50)
  a.answers.devices = [digest('aparelho')]
  await until(async () => (await a.relay.call('GET', '/v1/machines', undefined, 'aparelho')).status === 200)
  await a.relay.elevate('aparelho')
  const his = await a.view(await a.ticket('aparelho'), { token: 'aparelho' }), mine = await a.view(await a.ticket())
  a.answers.devices = []
  assert.equal((await until(() => his.closed, 2000)).code, CLOSED.access)
  assert.equal(mine.closed, undefined)
})

test('máquina removida do painel fecha o canal na hora', async t => {
  const a = await relayOnly(t, 60_000), mine = await a.view(await a.ticket())
  a.relay.machines.remove('casa')
  assert.equal((await until(() => mine.closed, 500)).code, CLOSED.access)
})

test('quem lê devagar segura a origem: 200 MB passam e o relay nunca guarda mais que o limite da fila', async t => {
  const a = await relayOnly(t, 60_000), one = await a.view(await a.ticket()), machine = a.machines[0].ws, block = Buffer.alloc(256 * 1024, 7), total = 200 * 2 ** 20
  one.ws.pause()
  let sent = 0, most = 0
  const sending = (async () => { while (sent < total) { await new Promise<void>((done, fail) => machine.send(block, error => error ? fail(error) : done())); sent += block.length } })()
  // What the relay keeps: the bytes in the sockets of its side.
  const kept = () => [...a.sockets].reduce((sum, socket) => sum + socket.writableLength + socket.readableLength, 0)
  const watch = setInterval(() => { most = Math.max(most, kept()) }, 1)
  // Nobody reads: it stops, far from the end, with what fits in the queue and in the sockets of the system.
  await wait(700)
  const held = sent
  await wait(300)
  assert.equal(sent, held, 'a origem continua parada')
  assert.ok(kept() > QUEUE, 'a fila encheu')
  assert.ok(held < 40 * 2 ** 20, 'pararam ' + held / 2 ** 20 + ' MB no caminho')
  one.ws.resume()
  await sending
  await until(() => one.bytes === total, 60_000)
  clearInterval(watch)
  assert.ok(most <= QUEUE + 2 * MESSAGE, 'chegou a ' + most / 2 ** 20 + ' MB')
})

test('o mesmo pedido repetido recebe o mesmo bilhete, e o canal fecha no teto de tempo e quando um lado some', async t => {
  const a = await relayOnly(t)
  const [first, again] = await Promise.all([a.open(a.owner, 'mesmo'), a.open(a.owner, 'mesmo')])
  assert.equal(first.body.ticket, again.body.ticket)
  assert.equal(a.given.length, 1)
  const one = await a.view(String(first.body.ticket))
  a.machines[0].ws.terminate()
  assert.equal((await until(() => one.closed)).code, CLOSED.lost)
  const two = await a.view(await a.ticket())
  a.machines[1].ws.close(CLOSED.taken, 'Bruno')
  assert.deepEqual(await until(() => two.closed), { code: CLOSED.taken, reason: 'Bruno' })
  const three = await a.view(await a.ticket())
  three.ws.send('texto')
  assert.equal((await until(() => three.closed)).code, CLOSED.lost, 'só binário')
  channelTiming.lifeMs = 100
  const four = await a.view(await a.ticket())
  assert.equal((await until(() => four.closed)).code, CLOSED.limit)
  await until(async () => (await a.open()).status === 200)
})
