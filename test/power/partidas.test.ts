import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import { digest, type Data } from '../../src/common.ts'
import { ruleClock, ruleTiming } from '../../src/power/cycle.ts'
import { wall } from '../../src/power/rule.ts'
import { addUser } from '../access/world.ts'
import { fakeCloud } from '../cloud/fake.ts'
import { fastPower, puppet, relayIn } from '../cloud/support.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { MIN, ruleTime, smart, type Smart } from './world.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), time = ruleTime(), home = relayIn()
cloud.use()
after(async () => { time.restore(); clock.restore(); home(); await cloud.close(); await stopCluster() })
async function scene(work: (f: Smart) => Promise<void>, options: Parameters<typeof smart>[2] = {}) {
  const f = await smart(cloud, time, options)
  try { await work(f) } finally { cloud.settings.held = false; cloud.settings.denied.clear(); await cloud.calm(); await f.close(); cloud.machines.length = 0; ruleTiming.bootMs = 60_000 }
}
const starts = () => cloud.sent(/StartInstances$/), stops = () => cloud.sent(/StopInstances$/), EVERY = [0, 1, 2, 3, 4, 5, 6]
const QUICK = { mode: 'idle', afterMin: 15, warnMin: 5, graceMin: 5 }
/** A place where the day has just begun, so that no test falls on its end. */
const morning = () => { const hour = new Date(ruleClock.now()).getUTCHours(); return hour <= 12 ? 'Etc/GMT+' + hour : 'Etc/GMT-' + (24 - hour) }
const clockAt = (minutes: number, zone: string) => { const { minute } = wall(ruleClock.now() + minutes * MIN, zone); return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0') }
/** Nothing runs, the time passes, and it stops by itself. */
async function sleeps(f: Smart) {
  const before = stops()
  await until(async () => ['idle', 'warning'].includes((await f.idle())?.phase), 'ficar ociosa', 15_000)
  time.state.passed += 21 * MIN
  await f.phase('warning')
  await f.pass(6)
  await until(() => stops() - before === 1 && f.vm.state === 'stopped', 'parar sozinha', 20_000)
  await until(async () => (await f.cycle())?.state === 'stopped', 'a parada terminar', 20_000)
}
const card = (id: string, title = 'Corrigir rodapé') => ({ id, title, project: '/srv/app', stage: 'queued' as const, claimable: true })
/** Some rounds of the rule, with nothing passing in its clock. */
async function rounds(f: Smart) { for (let turn = 0; turn < 3; turn++) await f.seen() }

describe('o que liga uma máquina sozinho', { skip }, () => {
  test('card solto para um OTG que só diz ser da mesma máquina não a liga; depois de alguém confirmar, liga', () => scene(async f => {
    await f.stops({ ...QUICK, zone: 'UTC', cards: 'schedule' })
    const second = puppet(f, 'segundo', { name: 'vps-dev-2' })
    f.others.push(second)
    await f.must('PATCH', 'machines/segundo', { role: 'dev' })
    second.state.boot = f.casa.state.boot
    await second.on()
    await until(() => f.context.services.cloud!.same('casa').length === 2, 'dizerem ser a mesma')
    await sleeps(f)
    second.cut()
    const before = starts()
    f.board.cards = [{ ...card('c1'), machine: 'segundo' }]
    await rounds(f)
    assert.equal(starts() - before, 0)
    assert.equal((await f.send('POST', 'machines/segundo/cloud', { action: 'link', account: f.account, ref: f.ref, uid: f.vm.id })).status, 200)
    await until(() => starts() - before === 1, 'ligar pelo card', 15_000)
    assert.equal((await f.ended()).state, 'done')
  }, { hosts: { casa: digest('pc-casa'), outro: digest('pc-outro'), segundo: digest('pc-segundo') } }))

  test('hora marcada liga uma vez, também se o relay estava fora naquela hora; velha demais, não', () => scene(async f => {
    const zone = morning()
    await f.stops({ ...QUICK, zone, startAt: [{ days: EVERY, at: clockAt(90, zone) }] })
    await sleeps(f)
    const before = starts()
    await rounds(f)
    assert.equal(starts() - before, 0)
    time.state.passed += 80 * MIN
    await until(() => starts() - before === 1, 'ligar na hora', 15_000)
    assert.equal((await f.ended()).by.kind, 'schedule')
    await until(async () => ['idle', 'busy'].includes((await f.idle())?.phase), 'a máquina voltar')
    await rounds(f)
    assert.equal(starts() - before, 1)
    // Stopped by a person, the hour still turns it on: it is what was asked for that hour. And with the relay out of the air in it.
    await f.must('PATCH', 'machines/casa/power', { startAt: [{ days: EVERY, at: clockAt(30, zone) }] })
    await f.run(await f.plan())
    await until(() => f.vm.state === 'stopped', 'parar', 20_000)
    await f.ended()
    await rounds(f)
    const now = starts(), plain = ruleTiming.tickMs
    await f.fall()
    time.state.passed += 50 * MIN
    await until(() => starts() - now === 1, 'ligar atrasada', 20_000)
    await f.ended()
    assert.equal(ruleTiming.tickMs, plain)
    // Three hours later nobody waits for it any more.
    await f.must('PATCH', 'machines/casa/power', { startAt: [{ days: EVERY, at: clockAt(30, zone) }] })
    await f.run(await f.plan())
    await until(() => f.vm.state === 'stopped', 'parar', 20_000)
    await f.ended()
    await rounds(f)
    const late = starts()
    time.state.passed += 200 * MIN
    await rounds(f)
    assert.equal(starts() - late, 0)
  }))

  test('observando, ou em nunca parar, a hora marcada e o card não ligam: só fica anotado', () => scene(async f => {
    const zone = morning(), before = starts(), noted = async () => (await f.lines()).filter(line => /Teria ligado agora/.test(JSON.stringify(line))).length
    await f.must('PATCH', 'machines/casa/power', { mode: 'idle', zone, cards: 'schedule', startAt: [{ days: EVERY, at: clockAt(30, zone) }] })
    await f.run(await f.plan()); await until(() => f.vm.state === 'stopped', 'parar', 20_000); await f.ended(); await rounds(f)
    time.state.passed += 31 * MIN
    await until(noted, 'anotar', 15_000)
    f.board.cards = [card('c1')]
    await rounds(f)
    assert.deepEqual([starts() - before, await noted(), f.vm.state], [0, 1, 'stopped'])
    await f.must('PATCH', 'machines/casa/power', { mode: 'never', startAt: [{ days: EVERY, at: clockAt(30, zone) }] })
    time.state.passed += 31 * MIN
    await rounds(f)
    assert.deepEqual([starts() - before, await noted()], [0, 1])
  }))

  test('card solto para a máquina parada: pergunta, nunca, ou liga; e não liga a que uma pessoa parou', () => scene(async f => {
    await f.stops({ ...QUICK, zone: morning() })
    await sleeps(f)
    const before = starts(), notices = () => f.told.filter(({ tag }) => tag === 'power-card:c1')
    f.board.cards = [card('c1')]
    await until(() => notices().length, 'perguntar')
    const [notice] = notices()
    assert.deepEqual([notice!.title, notice!.body, f.gets(notice!)], ['Um card espera vps-dev ligar', '“Corrigir rodapé” foi solto para ela, que está parada.', ['Administrador']])
    await rounds(f)
    assert.equal(starts() - before, 0)

    await f.must('PATCH', 'machines/casa/power', { cards: 'never' })
    f.told.length = 0
    f.board.cards = [card('c2')]
    await rounds(f)
    assert.deepEqual([starts() - before, f.told.filter(({ tag }) => String(tag).startsWith('power-card')).length], [0, 0])

    await f.must('PATCH', 'machines/casa/power', { cards: 'schedule' })
    await until(() => starts() - before === 1, 'ligar pelo card', 15_000)
    assert.equal((await f.ended()).by.kind, 'schedule')
    await until(async () => (await f.idle())?.phase === 'busy', 'o card segurar')

    f.board.cards = []
    await f.run(await f.plan())
    await until(() => f.vm.state === 'stopped', 'parar', 20_000)
    await f.ended()
    time.state.passed += 40 * MIN
    f.board.cards = [card('c3')]
    await rounds(f)
    assert.equal(starts() - before, 1, 'quem a parou foi uma pessoa')
  }))

  test('card no horário: dentro do horário em que ela pode parar, não liga', () => scene(async f => {
    const zone = morning(), hours = [{ days: EVERY, from: clockAt(-1, zone), to: clockAt(120, zone) }]
    await f.stops({ ...QUICK, zone, hours, cards: 'schedule' })
    await sleeps(f)
    const before = starts()
    f.board.cards = [card('c1')]
    await rounds(f)
    assert.equal(starts() - before, 0)
    time.state.passed += 120 * MIN
    await until(() => starts() - before === 1, 'ligar quando o horário acaba', 15_000)
    await f.ended()
  }))

  test('limite da IA: segura com a opção desligada; ligada, a máquina para e volta na hora', () => scene(async f => {
    await f.stops({ ...QUICK, zone: morning() })
    const at = ruleClock.now() + 300 * MIN, before = [starts(), stops()] as const
    f.board.waiting = [{ id: 'c1', title: 'Grande', project: '/srv/app', waits: 'limit', at }]
    await f.phase('busy')
    time.state.passed += 60 * MIN
    await rounds(f)
    assert.deepEqual([(await f.idle())!.phase, stops() - before[1]], ['busy', 0])
    await f.must('PATCH', 'machines/casa/power', { backForLimit: true })
    await sleeps(f)
    await rounds(f)
    assert.equal(starts() - before[0], 0)
    time.state.passed += at - ruleClock.now() + 1000
    f.board.waiting = []
    await until(() => starts() - before[0] === 1, 'voltar na hora do limite', 15_000)
    assert.equal((await f.ended()).state, 'done')
  }))

  test('teto de partidas: a sétima do dia não acontece sozinha, e uma pessoa ainda liga', () => scene(async f => {
    await f.stops({ ...QUICK, zone: morning(), cards: 'schedule' })
    assert.equal((await f.power()).rule.startsPerDay, 6)
    const before = starts()
    for (let turn = 1; turn <= 6; turn++) {
      f.board.cards = []
      await sleeps(f)
      // Tried again only after a while, whatever turned it on before.
      time.state.passed += 31 * MIN
      f.board.cards = [card('c' + turn)]
      await until(() => starts() - before === turn, 'a partida ' + turn, 15_000)
      await f.ended()
    }
    f.board.cards = []
    await sleeps(f)
    time.state.passed += 31 * MIN
    f.told.length = 0
    f.board.cards = [card('c7')]
    await until(() => f.told.some(({ tag }) => tag === 'power-full:casa'), 'avisar do teto')
    await rounds(f)
    assert.equal(starts() - before, 6)
    assert.match(String(f.told.find(({ tag }) => tag === 'power-full:casa')!.body), /já ligou 6 vezes hoje/)
    assert.equal((await f.start()).status, 202)
    assert.equal((await f.ended()).state, 'done')
    assert.equal(starts() - before, 7)
    assert.match((await f.power()).advice.text, /Com mais tempo sem trabalho antes de parar/)

    // What it saves comes from what the provider measured in the month, over the hours it was on, and only for who administrates.
    const { savings } = await f.power(), month = wall(ruleClock.now(), 'UTC').date.slice(0, 7), from = Date.parse(month + '-01T00:00:00Z')
    assert.ok(savings.hours >= 3 && savings.cents === undefined, JSON.stringify(savings))
    // What a person wrote in the Financeiro is a whole month on: 730 hours.
    f.context.services.informed = async () => [{ machine: 'outra', currency: 'BRL', cents: 1 }, { machine: 'casa', currency: 'BRL', cents: 73000 }]
    const wrote = (await f.power()).savings
    assert.deepEqual([wrote.currency, wrote.cents], ['BRL', Math.round(wrote.hours * 100)])
    f.context.services.informed = undefined
    f.context.services.costs = { ...f.context.services.costs, measured: async () => [{ machine: 'casa', provider: 'aws-ec2', currency: 'USD', cents: 1000, at: Date.now() }] } as never
    assert.equal((await f.power()).savings.cents, undefined, 'com pouco tempo medido, a conta não diz nada')
    await f.db.query("insert into power.samples (tenant_id, machine, at, measures) select '00000000-0000-4000-8000-000000000001', 'casa', to_timestamp($1::bigint / 1000) + turn * interval '5 minutes', '{}' from generate_series(1, 120) turn", [from])
    const known = (await f.power()).savings
    assert.deepEqual([known.currency, Math.abs(known.cents - known.hours * 100) <= 1], ['USD', true], JSON.stringify(known))
    await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] })
    assert.deepEqual(Object.keys((await f.must('GET', 'machines/casa/power', undefined, await f.enter('davi'))).savings), ['hours'])
  }))

  test('parada por ordem do OTG não vira "saiu do ar"; a que caiu sozinha, sim', () => scene(async f => {
    await f.stops({ ...QUICK, zone: morning() })
    f.told.length = 0
    await sleeps(f)
    const away = (id: string) => f.told.filter(({ tag, title }) => tag === 'host:' + id && /saiu do ar/.test(title))
    f.outro.cut()
    await until(() => away('outro').length, 'a outra sair do ar', 20_000)
    await rounds(f)
    assert.deepEqual([away('casa').length, away('outro').length], [0, 1])
  }, { options: { timing: { poll: 60, job: 3000, online: 1000, grace: 30, away: 1500 } } }))
})

test('Hostinger e Lightsail: a tela sabe, antes de aceitar a regra, que parar não reduz a conta', { skip }, async () => {
  for (const [provider, billing] of [['hostinger', 'continues'], ['aws-lightsail', 'continues'], ['aws-ec2', 'partly']] as const) await scene(async f => {
    const { power, rule } = await f.power()
    assert.deepEqual([rule, power.billing], [null, billing], provider)
    const { body } = await f.rule({ mode: 'idle', zone: 'UTC' })
    assert.equal(body.savings === undefined, billing === 'continues', provider + ' ' + JSON.stringify(body.savings))
  }, { provider, proved: false })
})
