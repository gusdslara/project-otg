import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { addUser } from '../access/world.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { fakeCloud, KEYS, secretsOf } from './fake.ts'
import { fastPower, fleet, relayIn, shortTimeout, type Fleet } from './support.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), restoreHome = relayIn(), restoreLimit = shortTimeout(1500)
cloud.use()
after(async () => { clock.restore(); restoreHome(); restoreLimit(); await cloud.close(); await stopCluster() })
const STOP = /POST .*\/stop$/, calls = () => cloud.sent(/(Stop|Start|Reboot)Instances?$|(POST .*\/(stop|start|restart|reboot)$)/)
async function scene(work: (f: Fleet) => Promise<void>, options: Parameters<typeof fleet>[1] = {}) {
  const f = await fleet(cloud, options)
  try { await work(f) } finally { cloud.settings.held = false; cloud.settings.denied.clear(); await cloud.calm(); await f.close(); cloud.machines.length = 0 }
}
const publishing = { kind: 'publishing' as const, what: { text: 'Card #7, publicando' }, project: 'app' }

test('o relay cai antes de chamar o provedor: nada é chamado, a máquina volta ao normal e a pessoa sabe', { skip }, () => scene(async f => {
  f.casa.work(publishing)
  const before = calls()
  assert.equal((await f.run(await f.plan())).status, 202)
  await until(() => f.casa.state.quiet, 'preparar')
  await f.fall()
  const { state, why } = await f.ended()
  assert.deepEqual([state, why.text, calls() - before], ['failed', 'O intermediador reiniciou antes de chamar o provedor. Nada mudou.', 0])
  await until(() => !f.casa.state.quiet, 'a máquina voltar ao normal')
}, { provider: 'hostinger' }))

test('o relay cai com o pedido no caminho: o próximo só acompanha, e o pedido nunca sai de novo', { skip }, async () => {
  // The provider obeyed and nobody read its answer.
  await scene(async f => {
    const before = cloud.sent(STOP)
    cloud.fail(STOP, { hang: true, after: true }, 1)
    assert.equal((await f.run(await f.plan())).status, 202)
    await until(() => cloud.sent(STOP) > before, 'o pedido chegar')
    await f.fall()
    assert.deepEqual([(await f.ended()).state, cloud.sent(STOP) - before, f.vm.state], ['done', 1, 'stopped'])
  }, { provider: 'hostinger' })
  // It never obeyed. Two minutes at rest say so, and the machine goes back to normal.
  await scene(async f => {
    const before = cloud.sent(STOP)
    cloud.fail(STOP, { hang: true }, 1)
    assert.equal((await f.run(await f.plan())).status, 202)
    await until(() => cloud.sent(STOP) > before, 'o pedido chegar')
    await f.fall()
    const { state, why } = await f.ended()
    assert.deepEqual([state, why.text, cloud.sent(STOP) - before, f.vm.state], ['failed', 'O provedor não recebeu o pedido. Nada mudou.', 1, 'running'])
    await until(() => !f.casa.state.quiet, 'a máquina voltar ao normal')
  }, { provider: 'hostinger' })
})

test('"Esperar terminarem" atravessa uma queda do relay, e ligar pedido no meio da parada também', { skip }, () => scene(async f => {
  f.casa.work({ kind: 'session', what: { text: 'Conversa' }, project: 'app' })
  const before = calls()
  assert.equal((await f.run(await f.plan(), { when: 'idle' })).status, 202)
  await f.fall()
  assert.equal((await f.power()).power.flow.step, 'preparing')
  f.casa.work()
  await until(async () => (await f.power()).actions[0]?.state === 'done', 'parar', 40_000)
  assert.equal(calls() - before, 1)
}))

test('o relay cai antes de guardar o que "Esperar terminarem" espera: o próximo ouve a máquina antes de anotar, e não toma por novo o que já rodava', { skip }, () => scene(async f => {
  f.casa.work({ kind: 'session', what: { text: 'Conversa' }, project: 'app' })
  const before = calls(), pg = (await import('pg')).default, client = new pg.Client({ connectionString: f.url })
  assert.equal((await f.run(await f.plan(), { when: 'idle' })).status, 202)
  await client.connect()
  try {
    await until(async () => (await client.query("select 1 from cloud.actions where details ? 'keys'")).rows.length, 'anotar o que espera')
    f.casa.cut()
    await until(async () => (await f.see('casa'))!.state === 'offline', 'a máquina sumir')
    await client.query("update cloud.actions set details = details - 'keys' - 'people'")
  } finally { await client.end() }
  await f.fall()
  await clock.pass(60_000)
  await f.casa.on()
  await until(async () => (await f.see('casa'))!.state === 'online', 'a máquina chamar')
  await clock.pass(60_000)
  assert.equal((await f.power()).power.flow?.step, 'preparing')
  f.casa.work()
  await until(async () => (await f.power()).actions[0]?.state === 'done', 'parar', 40_000)
  assert.equal(calls() - before, 1)
}))

test('reiniciar pelo sistema prepara a máquina, termina só com outro início, e o do Sistema passa pelas mesmas travas', { skip }, () => scene(async f => {
  f.casa.state.admin = true
  await until(async () => (await f.see('casa'))!.features?.admin?.ready, 'o ajudante aparecer')
  const plan = await f.plan('restart'), before = calls()
  assert.equal(plan.via, 'system')
  assert.match(JSON.stringify(plan.notes), /pelo sistema da própria máquina/)
  assert.equal((await f.run(plan)).status, 202)
  await until(() => f.casa.state.reboots === 1, 'o pedido chegar na máquina')
  await clock.pass(60_000)
  assert.equal((await f.power()).power.flow.action, 'restart', 'enquanto responde com o mesmo início, não reiniciou')
  await f.casa.off()
  await f.casa.on()
  assert.deepEqual([(await f.ended()).state, calls() - before], ['done', 0])

  // The panel is in "outro": only by the system, and only when it is sure to come back.
  const reboot = (body: Data) => f.call('POST', '/pc/outro/v1/ops', body, f.owner), planned = async () => (await reboot({ action: 'plan', op: 'machine.reboot', params: { when: 'now' } })).body
  const good = await planned()
  assert.equal(good.error, undefined)
  assert.deepEqual([good.blocked, JSON.stringify(good.effects.notes).includes('O painel também sai do ar')], [undefined, true])
  f.outro.state.checks = [{ id: 'unit', state: 'warn', what: { text: 'x' } }]
  assert.match((await planned()).blocked.text, /Sempre ligado/)
  assert.equal((await reboot({ action: 'run', plan: good.id, confirm: 'vps-deploy' })).status, 409)
  assert.equal(f.outro.state.reboots, 0)
  f.outro.state.checks = [{ id: 'unit', state: 'ok', what: { text: 'x' } }]
  const again = await planned()
  assert.equal((await reboot({ action: 'run', plan: again.id, confirm: 'vps-deploy' })).status, 202)
  await f.outro.off()
  await f.outro.on()
  await until(async () => (await f.power('outro')).actions[0]?.state === 'done', 'o reinício terminar', 40_000)
  assert.deepEqual([f.outro.state.reboots, (await f.power('outro')).actions[0].action], [1, 'restart'])
}))

test('reiniciar pelo provedor quando não há ajudante: um pedido, e termina quando ela volta com outro início', { skip }, () => scene(async f => {
  const plan = await f.plan('restart'), before = calls()
  assert.equal(plan.via, 'provider')
  assert.equal((await f.run(plan)).status, 202)
  assert.deepEqual([(await f.ended()).state, calls() - before], ['done', 1])
}))

test('máquina muda com card publicando: nem com o nome digitado, até 30 min depois do último contato', { skip }, () => scene(async f => {
  f.context.cards = async id => id === 'casa' ? [{ id: 'c1', title: 'Loja nova', project: '/repos/app', stage: 'publishing', claimable: false }] as never : []
  f.casa.state.mute = true
  const plan = await f.plan()
  assert.match(plan.blocked.text, /card publicando/)
  assert.deepEqual(plan.busy.map((item: Data) => item.kind), ['publishing'])
  assert.equal((await f.run(plan)).status, 409)
  // The board out is not the same as having none.
  f.context.cards = async () => { throw new Error('fora') }
  const other = await f.plan()
  assert.deepEqual([other.confirm, other.busy.map((item: Data) => item.kind)], ['vps-dev', ['unknown']])
}))

test('a prévia de quem só alcança um projeto conta o resto sem dizer o que é', { skip }, () => scene(async f => {
  f.casa.work({ kind: 'session', what: { text: 'Conversa da loja' }, project: 'loja' }, { kind: 'session', what: { text: 'Conversa do cofre' }, project: 'cofre' }, { kind: 'card', what: { text: 'Card do cofre' }, project: 'cofre' })
  await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa', projects: [{ id: 'loja', path: '/repos/loja' }], extras: ['machines.power'] }] })
  const dev = await f.enter('davi')
  await f.elevate(dev)
  const plan = await f.plan('stop', 'casa', dev)
  assert.deepEqual([plan.busy.map((item: Data) => item.what.text), plan.others], [['Conversa da loja'], 2])
  assert.doesNotMatch(JSON.stringify([plan, await f.power('casa', dev), await f.see('casa', dev)]), /cofre/)
}))

test('log, medidas e cópias: só com o que o provedor tem, sem segredo, e a cópia do console fica depois de parar', { skip }, async () => {
  await scene(async f => {
    f.vm.console.push('token de teste: ' + KEYS.magalu.key, 'mysql --password=abc123forte')
    const plan = await f.plan()
    assert.match(JSON.stringify(plan.notes), /Magalu não cobra a máquina desligada/)
    await f.run(plan)
    assert.equal((await f.ended()).state, 'done')
    const { console: kept, events } = await f.must('GET', 'machines/casa/power/log')
    assert.deepEqual([kept.kept, /Linux version/.test(kept.text), events[0].action], [true, true, 'stop'])
    for (const secret of [...secretsOf(), 'abc123forte']) assert.ok(!JSON.stringify(kept).includes(secret))
    assert.doesNotMatch(kept.text, /\x1b/)
    const copies = await f.must('GET', 'machines/casa/snapshots')
    assert.equal(copies.keeps, 'many')
    assert.equal((await f.send('POST', 'machines/casa/snapshots', { name: 'antes-da-troca' })).status, 202)
    assert.equal((await f.must('GET', 'machines/casa/snapshots')).items.length, copies.items.length + 1)
  }, { provider: 'magalu' })
  await scene(async f => {
    const { console: none } = await f.must('GET', 'machines/casa/power/log')
    assert.ok(none.missing.text)
    assert.equal((await f.power()).measured, undefined, 'com o host no ar valem as medidas dele')
    f.casa.cut()
    await until(async () => (await f.see('casa'))!.state === 'offline', 'a máquina sumir')
    assert.ok((await f.power()).measured?.at, 'medido pelo provedor')
  }, { provider: 'hostinger' })
})
