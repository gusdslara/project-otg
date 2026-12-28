import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { addUser, world } from '../access/world.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { fakeCloud } from './fake.ts'
import { fastPower, fleet, puppet, relayIn, type Fleet } from './support.ts'

// Where the panel is: the address people open it by, and the restart of its own machine.
await startPostgres()
const RELAY = '0d2f7c1e-1111-4222-8333-944455556666', dns: Record<string, string[]> = {}
const cloud = await fakeCloud(), clock = fastPower(), restoreHome = relayIn(RELAY, dns)
cloud.use()
after(async () => { clock.restore(); restoreHome(); await cloud.close(); await stopCluster() })
const calls = () => cloud.sent(/(Stop|Start|Reboot)Instances?$|(POST .*\/(stop|start|restart|reboot)$)/)
async function scene(work: (f: Fleet) => Promise<void>, options: Parameters<typeof fleet>[1] = {}) {
  const f = await fleet(cloud, options)
  try { await work(f) } finally { await cloud.calm(); await f.close(); cloud.machines.length = 0; for (const name of Object.keys(dns)) delete dns[name] }
}
/** As who opened the panel by this name. */
const by = (f: Fleet, name: string, path: string, body: Data, token = f.owner) => f.call('POST', '/v1/machines/' + path, body, token, { origin: 'https://' + name })
const locate = (f: Fleet, name: string, more: Data = {}) => by(f, name, 'outro/cloud', { action: 'relay', here: true, confirm: 'vps-deploy', ...more })
async function davi(f: Fleet) {
  await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa', extras: ['machines.power'] }] })
  const token = await f.enter('davi')
  await f.elevate(token)
  return token
}
const blocked = async (f: Fleet) => (await f.plan()).blocked?.text as string | undefined

test('o DNS que falha na hora de parar não solta a máquina por onde o painel abre: vale o último endereço conhecido', { skip }, () => scene(async f => {
  dns['painel.exemplo.com'] = [f.vm.ips[0]]
  assert.equal((await locate(f, 'painel.exemplo.com')).status, 200)
  delete dns['painel.exemplo.com']
  const before = calls()
  // Another relay over the same database: nothing is in memory.
  await f.fall()
  assert.match(await blocked(f) ?? 'não bloqueou', /O painel depende desta máquina/)
  assert.equal(calls() - before, 0)
}, { relay: false }))

test('endereço do painel que nunca abriu daqui: ninguém para até a pessoa responder de novo', { skip }, () => scene(async f => {
  assert.equal(await blocked(f), undefined)
  const { body } = await by(f, 'novo.exemplo.com', 'casa/power/plan', { action: 'stop' })
  assert.match(body.blocked?.text ?? 'não bloqueou', /Não deu para conferir/)
  assert.match(await blocked(f) ?? 'não bloqueou', /Não deu para conferir/)
  // Who opens it by a name only their computer knows says where it is, and that is enough.
  assert.equal((await locate(f, 'novo.exemplo.com')).status, 200)
  assert.equal(await blocked(f), undefined)
  // The name begins to lead somewhere, and it is here.
  dns['novo.exemplo.com'] = [f.vm.ips[0]]
  await f.fall()
  assert.match(await blocked(f) ?? 'não bloqueou', /O painel depende desta máquina/)
}))

test('o nome que vem no pedido só conta de quem administra, e nunca empurra os da resposta', { skip }, async () => {
  await scene(async f => {
    // It says the panel opens by a name that leads to this machine.
    dns['mau.exemplo.com'] = [f.vm.ips[0]]
    const dev = await davi(f)
    await by(f, 'mau.exemplo.com', 'casa/power/plan', { action: 'stop' }, dev)
    assert.equal(await blocked(f), undefined)
    assert.equal((await f.power()).panel.needed, false)
  })
  await scene(async f => {
    dns['painel.exemplo.com'] = ['203.0.113.77']
    for (const at of [0, 1, 2, 3, 4, 5, 6]) dns['n' + at + '.exemplo.com'] = ['203.0.113.99']
    assert.equal((await locate(f, 'painel.exemplo.com')).status, 200)
    const dev = await davi(f)
    for (const token of [dev, f.owner]) for (const at of [0, 1, 2, 3, 4, 5, 6]) await by(f, 'n' + at + '.exemplo.com', 'casa/power/plan', { action: 'stop' }, token)
    assert.equal(await blocked(f), undefined, 'o painel não mudou de lugar')
    f.vm.ips = ['203.0.113.77']
    assert.match(await blocked(f) ?? 'não bloqueou', /O painel depende desta máquina/)
  }, { relay: false })
})

test('reiniciar a máquina do painel: a prévia que o relay não conhece não executa, nem depois de ele cair', { skip }, () => scene(async f => {
  const ops = (body: Data) => f.call('POST', '/pc/outro/v1/ops', body, f.owner), planned = async () => (await ops({ action: 'plan', op: 'machine.reboot', params: { when: 'now' } })).body
  f.outro.state.checks = [{ id: 'unit', state: 'warn', what: { text: 'x' } }]
  const plan = await planned()
  assert.match(plan.blocked.text, /Sempre ligado/)
  await f.fall()
  const { status, body } = await ops({ action: 'run', plan: plan.id, confirm: 'vps-deploy' })
  assert.deepEqual([status, body.expired, f.outro.state.reboots], [409, true, 0])
  // Seen by this relay, and in order, it goes, with the line and the preparation.
  f.outro.state.checks = [{ id: 'unit', state: 'ok', what: { text: 'x' } }]
  assert.equal((await ops({ action: 'run', plan: (await planned()).id, confirm: 'vps-deploy' })).status, 202)
  assert.deepEqual([f.outro.state.reboots, (await f.power('outro')).actions[0].action], [1, 'restart'])
}))

test('a prévia que outra máquina responde, com o mesmo número, não toma o lugar desta', { skip }, () => scene(async f => {
  const ops = (machine: string, body: Data) => f.call('POST', '/pc/' + machine + '/v1/ops', body, f.owner)
  const plan = (await ops('outro', { action: 'plan', op: 'machine.reboot', params: { when: 'now' } })).body
  f.casa.state.asked = Array.from({ length: Number(plan.id.slice(3)) - 1 }, () => ({}))
  assert.equal((await ops('casa', { action: 'plan', op: 'updates.install', params: {} })).body.id, plan.id)
  assert.equal((await ops('outro', { action: 'run', plan: plan.id, confirm: 'vps-deploy' })).status, 202)
  assert.deepEqual([f.outro.state.reboots, (await f.power('outro')).actions[0].action], [1, 'restart'])
}))

test('sem banco, o reinício da máquina do painel também é conferido no clique', { skip }, async () => {
  const a = await world({ accounts: false }), casa = puppet(a, 'casa', { name: 'vps' })
  casa.state.boot = RELAY
  casa.state.admin = true
  try {
    const token = await a.login(), ops = (body: Data) => a.call('POST', '/pc/casa/v1/ops', body, token), planned = async () => (await ops({ action: 'plan', op: 'machine.reboot', params: { when: 'now' } })).body
    await a.elevate(token)
    await casa.on()
    await until(async () => (await a.call('GET', '/v1/machines', undefined, token)).body.items.find((item: Data) => item.id === 'casa')?.state === 'online', 'chamar')
    const good = await planned()
    assert.equal(good.blocked, undefined)
    casa.state.checks = [{ id: 'unit', state: 'warn', what: { text: 'x' } }]
    const plan = await planned()
    assert.match(plan.blocked.text, /Sempre ligado/)
    for (const id of [plan.id, good.id, 'inventada']) assert.equal((await ops({ action: 'run', plan: id, confirm: 'vps' })).status, 409, id)
    assert.equal(casa.state.reboots, 0)
    casa.state.checks = [{ id: 'unit', state: 'ok', what: { text: 'x' } }]
    assert.equal((await ops({ action: 'run', plan: (await planned()).id, confirm: 'vps' })).status, 202)
    assert.equal(casa.state.reboots, 1)
  } finally { casa.cut(); await a.close() }
})
