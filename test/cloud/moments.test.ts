import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { powerTiming } from '../../src/cloud/power.ts'
import { addUser } from '../access/world.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { fakeCloud } from './fake.ts'
import { fastPower, fleet, puppet, relayIn, type Fleet } from './support.ts'

// What happens in the middle of a stop, and what the preview tells to each person.
await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), restoreHome = relayIn(), realFetch = globalThis.fetch
cloud.use()
after(async () => { clock.restore(); restoreHome(); await cloud.close(); await stopCluster() })
const calls = () => cloud.sent(/(Stop|Start|Reboot)Instances?$|(POST .*\/(stop|start|restart|reboot)$)/)
const talk = (title: string, more: Data = {}) => ({ kind: 'session' as const, what: { text: 'Conversa “{{title}}”', params: { title } }, project: 'app', ...more })
async function scene(work: (f: Fleet) => Promise<void>, options: Parameters<typeof fleet>[1] = {}) {
  const f = await fleet(cloud, options)
  try { await work(f) } finally { globalThis.fetch = realFetch; cloud.settings.held = false; cloud.settings.denied.clear(); await cloud.calm(); await f.close(); cloud.machines.length = 0 }
}
const gate = () => { let open!: () => void; const wait = new Promise<void>(done => { open = done }); return { wait, open } }
type Ask = Fleet['context']['ask']

test('cancelar "Esperar terminarem" no meio da primeira leitura vale: a máquina não para depois', { skip }, () => scene(async f => {
  f.casa.work(talk('A'))
  const plan = await f.plan(), before = calls(), ask = f.context.ask, { wait, open } = gate()
  let reads = 0, inside = false
  // The first is of the click, and the second of who waits.
  f.context.ask = (async (...args: Parameters<Ask>) => { const answer = await ask(...args); if (args[2].path === '/v1/machine/work' && ++reads === 2) { inside = true; await wait } return answer }) as Ask
  assert.equal((await f.run(plan, { when: 'idle' })).status, 202)
  await until(() => inside, 'a leitura começar')
  assert.equal((await f.start()).status, 202)
  open()
  f.casa.work()
  const { state, why } = await f.ended()
  assert.deepEqual([state, why.text, calls() - before, f.vm.state], ['failed', 'Cancelada por {{name}}.', 0, 'running'])
}))

test('ligar pedido durante a leitura que confirma a parada não se perde', { skip }, () => scene(async f => {
  const before = calls(), { wait, open } = gate()
  cloud.settings.held = true
  await f.run(await f.plan())
  await f.flow('machine')
  await cloud.calm()
  let inside = false
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => { const answer = await realFetch(...args); if (f.vm.state === 'stopped' && !f.vm.moving && !inside) { inside = true; await wait } return answer }) as typeof fetch
  cloud.settings.held = false
  await until(() => inside, 'a leitura que a vê parada')
  assert.equal((await f.start()).status, 202)
  open()
  await until(async () => { const [last] = (await f.power()).actions; return last.action === 'start' && last.state === 'done' }, 'ligar de novo', 40_000)
  assert.deepEqual([calls() - before, f.vm.state], [2, 'running'])
}))

test('quem abriu a máquina entre a prévia e o clique aparece antes de ela parar', { skip }, () => scene(async f => {
  await addUser(f.directory!, 'admin', { name: 'Ana' })
  const ana = await f.enter('ana'), plan = await f.plan(), before = calls(), stop = new AbortController()
  const running = (await f.call('GET', '/pc/casa/v1/events', undefined, ana)).stream!(() => true, stop.signal)
  try {
    await until(() => f.context.present('casa').length, 'a Ana aparecer')
    const { status, body } = await f.run(plan)
    assert.deepEqual([status, body.plan?.people.map((person: Data) => person.name), calls() - before], [409, ['Ana'], 0])
    assert.match(body.error, /Outra pessoa/)
    // Confirmed with her in sight, it goes on.
    assert.equal((await f.run(body.plan)).status, 202)
    assert.equal((await f.ended()).state, 'done')
  } finally { stop.abort(); await running }
}))

test('"Esperar terminarem" acompanha o card de etapa em etapa e a conversa que ganha fila ou pergunta; outro card é trabalho novo', { skip }, async () => {
  const card = (kind: 'card' | 'test' | 'publishing', text: string, number = 7) => ({ kind, what: { text: 'Card #{{number}}, ' + text, params: { number } }, project: 'app' })
  await scene(async f => {
    f.casa.work(card('card', 'em andamento'), talk('Migrar'))
    const before = calls()
    assert.equal((await f.run(await f.plan(), { when: 'idle' })).status, 202)
    for (const work of [[card('test', 'testando'), { ...talk('Migrar'), kind: 'question' as const, what: { text: 'Conversa “{{title}}”, esperando uma resposta', params: { title: 'Migrar' } } }], [card('card', 'em revisão'), { ...talk('Migrar'), kind: 'queue' as const, what: { text: 'Conversa “{{title}}”, com mensagem na fila', params: { title: 'Migrar' } } }], [card('publishing', 'publicando')]]) {
      f.casa.work(...work)
      await clock.pass(60_000)
      assert.equal((await f.power()).power.flow?.step, 'preparing', work[0]!.what.text)
    }
    f.casa.work()
    assert.deepEqual([(await f.ended()).state, calls() - before], ['done', 1])
  })
  await scene(async f => {
    f.casa.work(card('card', 'em andamento'))
    const before = calls()
    await f.run(await f.plan(), { when: 'idle' })
    f.casa.work(card('card', 'em andamento', 8))
    assert.deepEqual([(await f.ended()).state, calls() - before], ['failed', 0])
  })
})

test('a máquina que não respondia volta publicando no meio da parada: a publicação é esperada', { skip }, () => scene(async f => {
  f.casa.state.mute = true
  const limit = powerTiming.askMs
  powerTiming.askMs = 1200
  try {
    const plan = await f.plan(), before = calls(), ask = f.context.ask
    let first = true
    // It comes back right after the first word it did not hear.
    f.context.ask = ((...args: Parameters<Ask>) => {
      if (!first || args[2].body?.action !== 'prepare-stop') return ask(...args)
      first = false
      f.casa.state.mute = false
      f.casa.work({ kind: 'publishing', what: { text: 'Uma publicação em andamento' }, project: null })
      return new Promise(() => {})
    }) as Ask
    const ran = await f.run(plan)
    powerTiming.askMs = limit
    assert.equal(ran.status, 202)
    // The first word may still be waiting with the short limit.
    await until(async () => { const { power, actions } = await f.power(); return /publicação/.test(power.flow?.why?.text ?? '') || actions[0]?.state !== 'running' }, 'esperar a publicação')
    await clock.pass(5 * 60_000)
    assert.deepEqual([calls() - before, f.vm.state, f.casa.state.quiet?.sent], [0, 'running', false])
    f.casa.work()
    assert.deepEqual([(await f.ended()).state, calls() - before], ['done', 1])
  } finally { powerTiming.askMs = limit }
}))

test('máquina muda com o quadro de cards fora do ar: nem com o nome digitado, pelos mesmos 30 min', { skip }, () => scene(async f => {
  f.casa.state.mute = true
  const limit = powerTiming.askMs, blind = powerTiming.blindMs
  powerTiming.askMs = 1200
  f.context.cards = async () => { throw new Error('fora') }
  try {
    const plan = await f.plan(), before = calls()
    assert.match(plan.blocked?.text ?? 'não bloqueou', /não deu para conferir se há um card publicando/)
    assert.equal((await f.run(plan, { confirm: 'vps-dev' })).status, 409)
    assert.equal(calls() - before, 0)
    powerTiming.blindMs = -1
    assert.equal((await f.plan()).blocked, undefined, 'passado o prazo')
  } finally { powerTiming.askMs = limit; powerTiming.blindMs = blind }
}))

test('a leitura de antes do último contato não diz que a máquina está parada', { skip }, () => scene(async f => {
  await f.run(await f.plan())
  await f.ended()
  assert.equal((await f.see('casa'))!.power.state, 'stopped')
  const heal = cloud.fail(/GET /, { status: 503, body: 'x' })
  try {
    // Turned on outside, it called, and went silent. The provider says nothing meanwhile.
    f.vm.state = 'running'
    await f.casa.on()
    await until(async () => (await f.see('casa'))!.state === 'online', 'a máquina voltar')
    f.casa.cut()
    const { power } = await until(async () => { const seen = (await f.see('casa'))!; return seen.state === 'offline' && seen }, 'a máquina sumir') as Data
    assert.deepEqual([power.state, power.stoppedBy, power.can.stop.reason], ['unknown', undefined, undefined])
  } finally { heal() }
  // Stopped outside later, it was not who stopped it the other time.
  f.vm.state = 'stopped'
  const { power } = await until(async () => { const report = await f.power(); return report.power.state === 'stopped' && report }, 'ler de novo', 40_000) as Data
  assert.equal(power.stoppedBy.kind, 'outside')
}, { provider: 'hostinger' }))

test('os nomes que apontam para a máquina saem inteiros, e os de outros projetos só entram na conta', { skip }, () => scene(async f => {
  const { id, error } = (await f.send('POST', 'names/plan', { action: 'create', name: 'cliente-secreto', zone: 'exemplo.com', machine: 'casa' })).body
  assert.equal(error, undefined)
  assert.equal((await f.send('POST', 'names/run', { plan: id })).status, 200)
  const mine = await f.plan()
  assert.deepEqual([mine.names, mine.otherNames], [['cliente-secreto.exemplo.com'], undefined])
  await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa', projects: [{ id: 'meu', path: '/srv/meu' }], extras: ['machines.power'] }] })
  const dev = await f.enter('davi')
  await f.elevate(dev)
  const plan = await f.plan('stop', 'casa', dev)
  assert.deepEqual([plan.names, plan.otherNames], [[], 1])
  assert.doesNotMatch(JSON.stringify([plan, await f.power('casa', dev)]), /secreto/)
  // The notice of a new address goes to who asked, and follows the same rule.
  const names = f.context.services.names!, told = f.told.length
  f.context.services.names = { ...names, follow: async () => ({ changed: [], left: ['cliente-secreto.exemplo.com'] }) }
  await f.run(plan, {}, 'casa', dev)
  await f.ended()
  f.vm.ips = ['203.0.113.199']
  await f.start('casa', dev)
  await f.ended()
  const notices = f.told.slice(told)
  assert.ok(notices.some(notice => /O IP de vps-dev mudou/.test(notice.title)))
  assert.doesNotMatch(JSON.stringify(notices), /secreto/)
}, { provider: 'hostinger' }))

test('onde não dá para saber o que roda, "Esperar terminarem" é recusado na hora, com o motivo', { skip }, () => scene(async f => {
  f.casa.cut()
  const old = puppet(f, 'casa', { name: 'vps-dev', old: true })
  f.others.push(old)
  await old.on()
  await until(async () => (await f.see('casa'))!.state === 'online' && !f.context.told('casa')?.work, 'a versão antiga chamar')
  const plan = await f.plan(), before = calls(), { status, body } = await f.run(plan, { when: 'idle' })
  assert.deepEqual([plan.waits, status, calls() - before], [false, 409, 0])
  assert.match(body.error, /Não dá para esperar/)
  // The plan still stands for who stops it now.
  assert.equal((await f.run(plan)).status, 202)
  assert.equal((await f.ended()).state, 'done')
}))

test('suspensa não é parada: continua cobrada inteira', { skip }, () => scene(async f => {
  f.vm.state = 'suspended'
  await f.casa.off()
  await until(async () => (await f.see('casa'))!.state === 'offline', 'a máquina sumir')
  const { power } = await until(async () => { const report = await f.power(); return report.power.state === 'suspended' && report }, 'ler suspensa', 40_000) as Data
  assert.equal(power.billing, 'continues')
}, { provider: 'magalu' }))
