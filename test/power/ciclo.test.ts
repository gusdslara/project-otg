import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { ruleTiming } from '../../src/power/cycle.ts'
import { addUser, listen } from '../access/world.ts'
import { fakeCloud } from '../cloud/fake.ts'
import { fastPower, relayIn } from '../cloud/support.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { MIN, ruleTime, smart, type Smart } from './world.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), time = ruleTime(), home = relayIn()
cloud.use()
after(async () => { time.restore(); clock.restore(); home(); await cloud.close(); await stopCluster() })
const STOP = /StopInstances$/, START = /StartInstances$/, stops = () => cloud.sent(STOP), starts = () => cloud.sent(START)
const talk = (title: string, more: Data = {}) => ({ kind: 'session' as const, what: { text: 'Conversa “{{title}}”', params: { title } }, project: 'app', ...more })
async function scene(work: (f: Smart) => Promise<void>, options: Parameters<typeof smart>[2] = {}) {
  const f = await smart(cloud, time, options)
  try { await work(f) } finally { cloud.settings.held = false; cloud.settings.denied.clear(); await cloud.calm(); await f.close(); cloud.machines.length = 0; time.state.jumped = 0 }
}
/** The stop that begins after this one ends, with how it ended. */
async function next(f: Smart, before: string | undefined) { return until(async () => { const [last] = (await f.power()).actions; return last && last.id !== before && last.state !== 'running' && last }, 'a parada terminar', 20_000) as Promise<Data> }
const lastId = async (f: Smart) => (await f.power()).actions[0]?.id as string | undefined
/** To the warning, which has just begun: the machine was turned on just now, so its 15 minutes of grace come before the hour. */
async function warned(f: Smart) { await f.seen(); await f.phase('idle'); time.state.passed += 76 * MIN; const idle = await f.phase('warning'); return idle }

describe('ciclo da parada sozinha', { skip }, () => {
  test('primeiro só observa: diz quando teria parado, e nada chega ao provedor', () => scene(async f => {
    const before = stops(), answer = await f.rule({ mode: 'idle', zone: 'UTC' })
    assert.equal(answer.status, 200, JSON.stringify(answer.body))
    assert.ok(answer.body.rule.observing.until > Date.now())
    assert.deepEqual(answer.body.wouldStop, [])
    assert.equal((await f.phase('watching')).until, answer.body.rule.observing.until)
    await f.seen(); await f.pass(1); time.state.passed += 75 * MIN; await f.seen()
    assert.equal((await f.power()).wouldStop.length, 0, 'falta o tempo do aviso')
    time.state.passed += 11 * MIN; await f.seen()
    let [line] = (await f.power()).wouldStop
    assert.match(line.why.text, /Nada rodava nela havia/)
    assert.ok(line.why.params.minutes >= 85)
    assert.equal(line.until, undefined)
    // It would come back when somebody needed it, and that is how long it would have been off.
    time.state.passed += 120 * MIN; await f.seen()
    f.casa.work(talk('Voltou')); await until(async () => (await f.power()).wouldStop[0]?.until, 'a linha fechar')
    ;[line] = (await f.power()).wouldStop
    assert.ok(Math.abs(line.until - line.at - 120 * MIN) < 5 * MIN)
    assert.deepEqual([(await f.power()).savings.hours, stops() - before, f.vm.state], [2, 0, 'running'])
    assert.equal(f.told.filter(({ tag }) => tag === 'power-idle:casa').length, 0)
    // Three days later it goes on only watching: nobody said yet that it may stop.
    f.casa.work(); time.state.passed += 4 * 24 * 60 * MIN; await f.seen(); await f.pass(2)
    assert.deepEqual([stops() - before, (await f.idle())!.phase], [0, 'watching'])
  }))

  test('ociosa, avisando, parando, parada: um pedido só ao provedor, com o motivo certo, e volta quando alguém liga', () => scene(async f => {
    const before = stops()
    await f.stops()
    f.casa.work(talk('Migrar'))
    await f.phase('busy')
    assert.deepEqual((await f.see('casa'))!.power.holding, [{ text: 'Conversa “{{title}}”', params: { title: 'Migrar' } }])
    f.casa.work()
    const idle = await f.phase('idle')
    assert.ok(idle.until - idle.since >= 74 * MIN)
    time.state.passed += 73 * MIN; await f.seen()
    assert.equal((await f.idle())!.phase, 'idle')
    time.state.passed += 3 * MIN
    const warning = await f.phase('warning')
    const [notice] = f.told.filter(({ tag }) => tag === 'power-idle:casa')
    assert.match(notice!.title, /^vps-dev para em 10 min$/)
    assert.deepEqual([notice!.actions.map((item: Data) => item.id), notice!.until, notice!.to.can], [['delay', 'today', 'stop'], warning.until, 'sessions.write'])
    await f.pass(9)
    assert.deepEqual([(await f.idle())!.phase, stops() - before], ['warning', 0])
    await f.pass(2)
    const done = await f.ended()
    assert.deepEqual([done.action, done.state, done.by.kind, stops() - before, f.vm.state], ['stop', 'done', 'idle', 1, 'stopped'])
    assert.equal(f.casa.state.asked.find(item => item.action === 'prepare-stop' && item.reason === 'idle')?.who, 'otg')
    await until(async () => (await f.cycle())?.state === 'stopped', 'o ciclo saber')
    const seen = (await f.see('casa'))!
    assert.deepEqual([seen.power.stoppedBy.kind, seen.power.idle], ['idle', undefined])
    // It is off because the OTG turned it off: nobody hears that it left the air.
    // The provider says so a moment before the panel sees the connection fall.
    await until(() => f.context.told('casa')?.state !== 'online', 'o painel ver que ela saiu', 15_000)
    // A long way with it off asks for nothing.
    time.state.passed += 300 * MIN; await f.seen()
    assert.deepEqual([stops() - before, starts()], [1, starts()])
    await f.start(); await f.ended()
    await f.phase('idle')
    // The grace after turning on comes before the time without work.
    time.state.passed += 62 * MIN; await f.seen()
    assert.equal((await f.idle())!.phase, 'idle')
    time.state.passed += 14 * MIN
    await f.phase('warning')
    const { savings, wouldStop } = await f.power()
    assert.ok(savings.hours >= 5, JSON.stringify(savings))
    assert.equal(wouldStop, undefined)
  }))

  test('qualquer sinal cancela o aviso, e a contagem recomeça inteira', () => scene(async f => {
    await f.stops()
    const before = stops(), dev = await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] }), token = await f.enter('davi')
    const cards = f.board, card = { id: 'c1', title: 'Corrigir rodapé', project: '/srv/app', stage: 'queued', claimable: true }
    const cases: Record<string, [() => unknown, () => unknown]> = {
      'conversa': [() => f.casa.work(talk('x')), () => f.casa.work()],
      'algo que o OTG não conseguiu ler': [() => f.casa.work({ kind: 'unknown', what: { text: 'Não deu para conferir.' } }), () => f.casa.work()],
      'card que ela pode pegar': [() => { cards.cards = [card] }, () => { cards.cards = [] }],
      'reserva viva que a máquina ainda não contou': [() => { cards.cards = [{ ...card, claimable: false, stage: 'coding' }] }, () => { cards.cards = [] }],
      'card à espera do limite da IA': [() => { cards.waiting = [{ id: 'c1', title: 'x', project: '/srv/app', waits: 'limit', at: Date.now() + time.state.passed + 5 * 60 * MIN }] }, () => { cards.waiting = [] }],
      'card à espera de uma pessoa': [() => { cards.waiting = [{ id: 'c1', title: 'x', project: '/srv/app', waits: 'person', at: Date.now() + time.state.passed - 60 * MIN }] }, () => { cards.waiting = [] }],
      'quadro que não responde': [() => { cards.out = true }, () => { cards.out = false }],
      'pedido de manter ligada': [async () => { assert.equal((await f.hold({ action: 'hold', until: Date.now() + time.state.passed + 60 * MIN }, token)).status, 200) }, async () => { for (const { id } of (await f.power()).holds) await f.hold({ action: 'cancel', id }) }],
      'pedido guardado de alguém': [async () => { assert.equal((await f.wake({ start: false, untilMs: 60 * MIN, call: { route: 'POST message', body: { session: 's', text: 'oi' }, id: randomUUID() } })).status, 201) }, () => f.db.query("update power.wake_jobs set state = 'cancelled'")],
      // In the first minute of the relay it only waits for the machines to call.
      'máquina que deixa de responder': [() => { ruleTiming.bootMs = 0; f.casa.cut() }, () => f.casa.on()],
    }
    for (const [name, [begin, end]] of Object.entries(cases)) {
      if (name === 'pedido guardado de alguém') f.casa.state.mute = true
      await warned(f)
      await begin()
      await until(async () => (await f.cycle())?.state === 'active', name + ' cancelar o aviso', 15_000)
      assert.equal((await f.cycle())!.idle_since, null, name)
      await end()
      f.casa.state.mute = false
      await until(async () => (await f.idle())?.phase === 'idle', name + ' soltar', 15_000)
      assert.equal(stops() - before, 0, name)
    }
    ruleTiming.bootMs = 60_000
    assert.ok(dev)
    assert.ok(f.told.some(({ tag, clear }) => tag === 'power-idle:casa' && clear), 'o aviso some dos aparelhos')
  }))

  test('trabalho que começa durante o preparo, e pedido que só o relay conhece, cancelam até a chamada', () => scene(async f => {
    await f.stops()
    const before = stops()
    // The machine itself says that something began, only when it is asked to get ready.
    await warned(f)
    const late = f.casa.state.asked, watch = setInterval(() => { if (late.some(item => item.action === 'prepare-stop' && item.reason === 'idle')) f.casa.work(talk('No último segundo')) }, 1)
    await f.pass(11)
    const failed = await f.ended()
    clearInterval(watch)
    assert.deepEqual([failed.action, failed.state, failed.by.kind, stops() - before, f.casa.state.quiet], ['stop', 'failed', 'idle', 0, undefined])
    await until(async () => (await f.cycle())?.state === 'active', 'voltar a contar')
    f.casa.work()
    // And what only the relay heard, with the provider about to be called.
    await warned(f)
    const plain = f.context.ask
    let held = false, last = await lastId(f)
    f.context.ask = async (...args) => { if (!held && (args[2].body as Data)?.action === 'prepare-stop') { held = true; f.board.cards = [{ id: 'c', title: 'Solto agora', project: '/srv/app', stage: 'queued', claimable: true }]; await new Promise(done => setTimeout(done, 400)) } return plain(...args) }
    await f.pass(11)
    await until(() => held, 'o preparo começar')
    assert.equal((await next(f, last)).state, 'failed')
    f.context.ask = plain
    assert.deepEqual([stops() - before, f.vm.state], [0, 'running'])
    f.board.cards = []
    // Somebody postpones during it.
    await warned(f)
    held = false
    last = await lastId(f)
    f.context.ask = async (...args) => { if (!held && (args[2].body as Data)?.action === 'prepare-stop') { held = true; const answer = await f.hold({ action: 'today' }); assert.equal(answer.status, 200, JSON.stringify(answer.body)) } return plain(...args) }
    await f.pass(11)
    await until(() => held, 'o preparo começar')
    assert.equal((await next(f, last)).state, 'failed')
    f.context.ask = plain
    await f.phase('busy')
    assert.deepEqual([stops() - before, f.vm.state], [0, 'running'])
  }))

  test('a regra que muda depois do aviso cancela a parada até a chamada: nunca, observar, horário, tempo, e a máquina que vira produção', () => scene(async f => {
    const before = stops(), plain = f.context.ask
    /** Something happens in the middle: when the machine is asked what runs, or when it is asked to get ready. */
    async function during(when: 'work' | 'prepare-stop', act: () => Promise<unknown>) {
      await f.stops()
      await warned(f)
      const last = await lastId(f)
      let held = false
      f.context.ask = async (...args) => { if (!held && (when === 'work' ? args[2].path === '/v1/machine/work' : (args[2].body as Data)?.action === when)) { held = true; await act() } return plain(...args) }
      await f.pass(11)
      await until(() => held, 'a parada começar')
      // The next look only begins after the one that was stopping it, and what the cloud had begun ends too.
      await f.seen()
      const [action] = await until(async () => { const { power, actions } = await f.power(); return (!power.flow || power.flow.step === 'refused') && actions }, 'a parada terminar', 20_000) as Data[]
      f.context.ask = plain
      if (when === 'prepare-stop') assert.notEqual(action!.id, last)
      if (action!.id !== last) assert.deepEqual([action!.state, action!.by.kind], ['failed', 'idle'])
      assert.deepEqual([stops() - before, f.vm.state], [0, 'running'])
    }
    const kept = (rule: Data) => until(async () => { const [row] = await f.row("select rule from power.rules where machine = 'casa'"); return Object.entries(rule).every(([name, value]) => JSON.stringify(row!.rule[name]) === JSON.stringify(value)) }, 'gravar a regra')
    const day = new Date(Date.now() + time.state.passed).getUTCDay(), hours = [{ days: [(day + 3) % 7], from: '10:00', to: '11:00' }]
    // The answer of the route waits for the machine too, so here only the writing is waited for.
    for (const when of ['work', 'prepare-stop'] as const) for (const [change, wanted] of [[{ mode: 'never' }, { mode: 'never' }], [{ observe: true }, {}], [{ hours }, { hours }], [{ afterMin: 120 }, { afterMin: 120 }]] as const) {
      await during(when, async () => { void f.rule(change); await kept(wanted); if ('observe' in change) await until(async () => (await f.row("select rule from power.rules where machine = 'casa'"))[0]!.rule.observing, 'voltar a observar') })
      await f.must('PATCH', 'machines/casa/power', { mode: 'never', hours: null, afterMin: 60 })
    }
    // A public site makes it a machine of production, and nobody accepted the rule for one.
    await during('prepare-stop', async () => { f.casa.work({ kind: 'site', what: { text: '{{name}}, em {{address}}', params: { name: 'loja', address: 'loja.exemplo.com' } }, project: 'app', holds: false }); await until(async () => (await f.power()).production, 'virar produção') })
  }))

  test('a regra gravada por outro relay vale na mesma hora, na contagem e na parada que já começou', () => scene(async f => {
    const { createPowerStore } = await import('../../src/power/store.ts'), pg = (await import('pg')).default, pool = new pg.Pool({ connectionString: f.url, max: 2 }), other = createPowerStore(pool), before = stops()
    try {
      await other.open()
      const write = async (mode: 'never' | 'idle') => { await other.readRules(); await other.saveRule('casa', { ...other.rule('casa')!, mode }, null) }
      await f.stops()
      await f.phase('idle')
      await write('never')
      await f.phase('off')
      time.state.passed += 76 * MIN; await f.seen(); await f.pass(11)
      assert.deepEqual([(await f.idle())!.phase, stops() - before], ['off', 0])
      await write('idle')
      await warned(f)
      const plain = f.context.ask, last = await lastId(f)
      let held = false
      f.context.ask = async (...args) => { if (!held && (args[2].body as Data)?.sent) { held = true; await write('never') } return plain(...args) }
      await f.pass(11)
      await until(() => held, 'o último aviso')
      assert.deepEqual([(await next(f, last)).state, stops() - before, f.vm.state], ['failed', 0, 'running'])
      f.context.ask = plain
    } finally { await pool.end() }
  }))

  test('relay reiniciado: a contagem segue; fora por 20 min no meio do aviso, ou com o relógio que saltou, o aviso recomeça inteiro', () => scene(async f => {
    await f.stops()
    const before = stops()
    await f.seen(); time.state.passed += 30 * MIN; await f.seen()
    const since = (await f.cycle())!.idle_since
    await f.fall()
    await until(async () => (await f.idle())?.phase === 'idle', 'a regra voltar a ver')
    assert.deepEqual((await f.cycle())!.idle_since, since)
    time.state.passed += 46 * MIN
    let warning = await f.phase('warning')
    await f.pass(9)
    await f.fall()
    time.state.passed += 20 * MIN
    await until(async () => (await f.idle())?.until > warning.until, 'o aviso recomeçar')
    assert.equal(stops() - before, 0)
    const next = await f.phase('warning')
    assert.ok(next.until - (Date.now() + time.state.passed) > 9 * MIN)
    warning = next
    await f.pass(5)
    // The hour of the computer jumps, and nobody was warned for that time.
    time.state.jumped += 40 * MIN
    await until(async () => (await f.idle())?.phase !== 'warning' || (await f.idle())!.until > warning.until, 'perceber o salto')
    assert.equal(stops() - before, 0)
  }))

  test('dois relays ao mesmo tempo pedem uma parada só', () => scene(async f => {
    await f.stops()
    const before = stops()
    await warned(f)
    // Each one decides by the line of the database, and here both look at the same instant.
    const { createPowerStore } = await import('../../src/power/store.ts'), pg = (await import('pg')).default, pool = new pg.Pool({ connectionString: f.url, max: 4 })
    try {
      const other = createPowerStore(pool), now = Date.now() + time.state.passed
      await other.open()
      let inside = 0, most = 0
      const look = () => other.cycle('casa', now, async cycle => { inside++; most = Math.max(most, inside); await new Promise(done => setTimeout(done, 30)); inside--; return { cycle, result: true } })
      const got = await Promise.all([look(), look(), look()])
      assert.equal(most, 1)
      assert.ok(got.filter(Boolean).length >= 1 && got.filter(Boolean).length < 3)
    } finally { await pool.end() }
    await f.pass(12)
    await f.ended()
    assert.equal(stops() - before, 1)
    assert.equal((await f.row("select count(*)::int as total from cloud.actions where action = 'stop' and by_kind = 'idle'"))[0]!.total, 1)
  }))

  test('banco fora: nada para, e a contagem não anda sozinha', () => scene(async f => {
    await f.stops()
    const before = stops()
    await warned(f)
    await f.db.query('alter table power.cycles rename to guardada')
    time.state.passed += 30 * MIN
    assert.match((await f.phase('busy')).why.text, /banco do painel não respondeu/)
    assert.deepEqual([stops() - before, f.vm.state], [0, 'running'])
    await f.db.query('alter table power.guardada rename to cycles')
    await until(async () => { const idle = await f.idle(); return idle?.phase === 'warning' && idle.until > Date.now() + time.state.passed + 8 * MIN }, 'o aviso recomeçar inteiro')
  }))

  test('a contagem começa ou é cancelada, e quem está com a tela aberta fica sabendo na hora', () => scene(async f => {
    await f.stops()
    const open = (query?: Record<string, string>) => listen(() => f.relay({ method: 'GET', path: '/pc/casa/v1/events', query, token: f.owner, requestId: randomUUID(), ip: '203.0.113.7' }))
    const page = await open({ v: '3' }), old = await open(), told = (from: { items: Data[] }) => from.items.filter(({ type }) => type === 'machine.power').length
    try {
      await f.seen(); await f.phase('idle')
      const before = told(page)
      time.state.passed += 76 * MIN; await f.phase('warning')
      await until(() => told(page) > before, 'o relay avisar que a contagem começou')
      const during = told(page)
      f.casa.work(talk('Voltou')); await f.phase('busy')
      await until(() => told(page) > during, 'o relay avisar que a contagem parou')
      // Nothing about the person or the machine goes in it, and an app of 0.3.1 does not get an event it does not know.
      assert.deepEqual(page.items.find(({ type }) => type === 'machine.power'), { type: 'machine.power' })
      assert.equal(told(old), 0)
    } finally { await page.stop(); await old.stop() }
  }))

  test('aba esquecida aberta não segura', () => scene(async f => {
    await f.stops()
    const before = stops(), stop = new AbortController(), page = await f.relay({ method: 'GET', path: '/pc/casa/v1/events', token: f.owner, requestId: 'aba', ip: '203.0.113.7' })
    void page.stream?.(() => true, stop.signal)
    await until(() => f.context.present('casa').length, 'a aba abrir')
    try {
      await warned(f); await f.pass(11)
      assert.deepEqual([(await f.ended()).state, stops() - before], ['done', 1])
    } finally { stop.abort() }
  }))
  assert.ok(ruleTiming.gapMs >= 60_000)
})