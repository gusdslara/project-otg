import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AlertCare, MachineAlert, Unit } from '../shared/contract.ts'
import { catalog } from '../src/system/catalog.ts'
import { createMender, mending, movesFor, type Choice, type Minds, type Verdict } from '../src/system/mender.ts'
import { createPlans } from '../src/system/plans.ts'
import { createTasks } from '../src/system/tasks.ts'
import { container, world } from './system/world.ts'

const MINUTE = 60_000
const down = (more: Partial<MachineAlert> = {}): MachineAlert => ({ id: 'down:docker:web', level: 'danger', what: { text: '{{name}} caiu.', params: { name: 'web' } }, fix: { op: 'unit.start', params: { unit: 'docker:web' } }, project: null, ...more })
const swap: MachineAlert = { id: 'no-swap', level: 'warn', what: { text: 'Sem swap: se a RAM acabar, programas fecham.' }, fix: { op: 'swap.create', params: { sizeMb: 2048 } } }
const updates: MachineAlert = { id: 'updates', level: 'warn', what: { text: 'Correções de segurança esperando: {{count}}.', params: { count: 7 } }, fix: { op: 'updates.install', params: { only: 'security' } } }

type Setup = { alerts?: MachineAlert[]; choice?: Choice | Error; verdict?: Verdict; units?: Unit[]; on?: boolean; config?: Record<string, unknown>; level?: 'none' | 'full'; ready?: boolean }
function setup(t: TestContext, { alerts = [down()], choice = { move: 0, why: 'Caiu por falta de memória.' }, verdict = { approved: true, why: 'Só religa o que caiu.' }, units = [container('web', { state: 'failed' })], on = true, config, level, ready = true }: Setup = {}) {
  const a = world(t, { units, config, ...(level ? { level } : {}) }), { context } = a.app.host, asked = { choose: [] as string[][], review: [] as string[] }
  let now = Date.now()
  const list = [...alerts], published: AlertCare[] = [], cards: { project: string; title: string; spec: string }[] = []
  const minds: Minds = {
    ready: async () => ready,
    async choose(alert, moves, facts) { asked.choose.push([alert, moves.join('|'), facts]); if (choice instanceof Error) throw choice; return choice },
    async review(_alert, plan) { asked.review.push(plan); return verdict },
  }
  context.services.metrics = { ...context.services.metrics!, alerts: () => list }
  context.services.board = { card: async (project, draft) => { cards.push({ project, title: draft.title, spec: draft.spec }); return 12 } }
  if (on) a.app.store.configure('mend', 'on')
  // The same tasks of the host are read by the module; these are of the same table.
  const tasks = createTasks(context)
  context.services.tasks = { start: tasks.start, list: () => tasks.list() }
  const mender = createMender({ ...context, publish: (type, data) => { if (type === 'machine.alerts') published.push(...list.flatMap(alert => mender.of(alert.id) ?? [])); else context.publish(type, data) } }, createPlans(context, tasks, catalog), { minds })
  t.after(() => { mender.close(); tasks.close() })
  return { ...a, asked, list, cards, published, mender, care: () => mender.of(list[0]?.id ?? ''), ran: () => tasks.list().map(({ op, state }) => op + ' ' + state),
    /** The clock of the mender moves; the one of the machine does not. */
    async pass(minutes: number) { now += minutes * MINUTE; await mender.look(now) } }
}

test('um serviço que caiu: espera passar sozinho, uma IA escolhe, outra lê o comando exato, e ele sobe', async t => {
  const web = container('web', { state: 'failed' }), a = setup(t, { units: [web] })
  // It is up as soon as Docker is asked for it.
  Object.defineProperty(web, 'state', { get: () => a.calls('docker').some(({ args }) => args[0] === 'start') ? 'running' : 'failed' })
  await a.pass(0)
  assert.deepEqual([a.care()?.state, a.asked.choose.length], ['waiting', 0])
  await a.pass(4)
  assert.deepEqual(a.ran(), ['unit.start done'])
  assert.match(a.asked.review[0], /docker start web/)
  assert.deepEqual(a.calls('docker').filter(({ args }) => args[0] === 'start').map(({ args }) => args), [['start', 'web']])
  assert.equal(a.care()?.state, 'working')
  assert.ok(a.published.some(({ state }) => state === 'working'), 'a tela soube')
  a.list.length = 0
  await a.pass(1)
  assert.equal(a.mender.of('down:docker:web'), undefined)
})

test('sem a aprovação da segunda IA nada roda, e o aviso diz o motivo dela', async t => {
  const a = setup(t, { verdict: { approved: false, why: 'O registro mostra senha errada.' } })
  await a.pass(0); await a.pass(4)
  assert.deepEqual([a.ran(), a.care()?.state], [[], 'person'])
  assert.match(String(a.care()?.why?.params?.why), /senha errada/)
  await a.pass(60)
  assert.equal(a.asked.review.length, 1, 'não insiste a cada volta')
})

test('duas vezes por dia, no máximo; depois a causa vira card no projeto, com os registros', async t => {
  const a = setup(t, { alerts: [down({ project: 'loja' })] })
  await a.pass(0); await a.pass(4); await a.pass(20)
  assert.equal(a.ran().length, 2)
  await a.pass(20); await a.pass(20)
  assert.equal(a.ran().length, 2)
  assert.deepEqual([a.care()?.state, a.cards.map(({ project, title }) => [project, title])], ['person', [['loja', 'Corrigir a causa: web caiu.']]])
  assert.equal(a.care()?.why?.params?.card, 12)
})

test('a lista é fechada: nada reinicia a máquina, apaga imagem, instala tudo ou para serviço', () => {
  const alert = (fix: unknown, id = 'x') => movesFor({ id, level: 'warn', what: { text: 'x' }, fix } as MachineAlert)
  for (const fix of [undefined, { open: 'sessions' }, { op: 'machine.reboot', params: { when: 'now' } }, { op: 'updates.install', params: { only: 'all' } }, { op: 'space.free', params: { what: ['docker-images'] } }, { op: 'unit.stop', params: { unit: 'docker:web' } },
    { op: 'firewall.disable' }, { op: 'swap.remove' }, { op: 'unit.always', params: { unit: 'docker:web', on: false } }, { op: 'unit.start', params: { unit: 'docker:web' } }]) assert.deepEqual(alert(fix), [], JSON.stringify(fix))
  assert.deepEqual(alert({ op: 'space.free', params: { what: ['docker-images', 'docker-cache', 'package-cache'] } }), [{ op: 'space.free', params: { what: ['docker-cache', 'package-cache'] } }])
})

test('desligado, que é o padrão, nada é olhado; e só liga e desliga com valor conhecido', async t => {
  const a = setup(t, { on: false })
  await a.pass(0); await a.pass(10)
  assert.deepEqual([a.asked.choose.length, a.care()], [0, undefined])
  assert.equal((await a.app.call('POST', 'settings', { key: 'mend', value: 'talvez' })).status, 400)
  assert.equal((await a.app.call('POST', 'settings', { key: 'mend', value: 'on' })).status, 200)
  await a.pass(0)
  assert.equal(a.care()?.state, 'waiting')
})

test('o que derruba outro, o que a máquina não deixa e o que só a pessoa resolve ficam com ela; a carga já é segurada', async t => {
  await t.test('sem o ajudante com root', async t => {
    const a = setup(t, { alerts: [swap], level: 'none' })
    await a.pass(0); await a.pass(4)
    // Said by the reason that counts, without asking an AI about what the machine will not let happen.
    assert.deepEqual([a.ran(), a.care()?.state, a.asked.choose.length], [[], 'person', 0])
    assert.match(a.care()!.why!.text, /ajudante com root/)
  })
  await t.test('o Claude sem ninguém dentro', async t => {
    const a = setup(t, { alerts: [swap], ready: false })
    await a.pass(0); await a.pass(4)
    assert.deepEqual([a.ran(), a.care()?.state, a.asked.choose.length], [[], 'person', 0])
    assert.match(a.care()!.why!.text, /^Entre no Claude nesta máquina/)
  })
  await t.test('o Caddy da frente', async t => {
    const door = container('caddy', { brand: 'caddy', ports: [{ port: '443/tcp', bind: '0.0.0.0' }] as unknown as Unit['ports'] })
    const a = setup(t, { units: [door, container('web', { urls: ['https://loja.exemplo.com'] })], alerts: [{ ...down(), id: 'sick:docker:caddy', fix: { op: 'unit.restart', params: { unit: 'docker:caddy' } } }] })
    await a.pass(0); await a.pass(4)
    assert.deepEqual([a.ran(), a.asked.review.length, a.care()?.state], [[], 0, 'person'])
  })
  await t.test('carga e reinício', async t => {
    const a = setup(t, { alerts: [{ id: 'load', level: 'warn', what: { text: 'x' }, fix: { open: 'sessions' } }, { id: 'reboot', level: 'warn', what: { text: 'x' }, fix: { op: 'machine.reboot' } as MachineAlert['fix'] }] })
    await a.pass(0)
    assert.deepEqual([a.mender.of('load')?.state, a.mender.of('reboot')?.state], ['watch', 'person'])
  })
  await t.test('operações travadas no host.json', async t => {
    const a = setup(t, { config: { remote: { ops: false } } })
    await a.pass(0); await a.pass(4)
    assert.deepEqual([a.asked.choose.length, a.care()?.state], [0, 'person'])
  })
})

test('correções de segurança esperam a madrugada, porque serviços podem reiniciar', async t => {
  const a = setup(t, { alerts: [updates] }), before = mending.dawn, hour = new Date().getHours()
  t.after(() => { mending.dawn = before })
  mending.dawn = [hour + 2, hour + 3]
  await a.pass(0); await a.pass(4)
  assert.deepEqual([a.care()?.state, a.asked.choose.length], ['later', 0])
  mending.dawn = [0, 24]
  await a.pass(1)
  assert.equal(a.asked.choose.length, 1)
  assert.deepEqual(a.ran(), ['updates.install done'])
})

test('IA que não responde não conta como tentativa: nada roda e ela é chamada de novo depois', async t => {
  const a = setup(t, { choice: new Error('sem rede') })
  await a.pass(0); await a.pass(4)
  assert.deepEqual([a.ran(), a.care()?.state], [[], 'person'])
  await a.pass(5)
  assert.equal(a.asked.choose.length, 1)
  await a.pass(30)
  assert.equal(a.asked.choose.length, 2)
})
