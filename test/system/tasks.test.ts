import assert from 'node:assert/strict'
import test from 'node:test'
import { LOCAL_OWNER, type Principal, type Task } from '../../shared/contract.ts'
import type { TaskHandle } from '../../src/modules.ts'
import { STOPPING } from '../../src/work/index.ts'
import { until } from '../host-app.ts'
import { person } from '../people.ts'
import { container, world } from './world.ts'

const text = (value: string) => ({ text: value })
const owner = { ...person('admin'), id: LOCAL_OWNER } as Principal
type Options = { who?: Principal; alone?: boolean; limitMs?: number; steps?: string[] }
const begin = (a: ReturnType<typeof world>, work: (task: TaskHandle) => Promise<void>, { who = owner, steps = ['Um', 'Dois'], ...more }: Options = {}) =>
  a.app.host.context.services.tasks!.start({ op: 'project.test', title: text('Rodar os testes'), steps: steps.map(text), who, params: { project: 'otg' }, ...more }, work)

test('uma tarefa conta os passos, guarda a saída sem segredo e só as últimas 400 linhas', async t => {
  const a = world(t)
  const { id } = begin(a, async task => {
    task.step(0, 'running')
    for (let i = 1; i <= 450; i++) task.output('linha ' + i + '\n')
    // A key that comes in two pieces is still a key.
    task.output('chave sk-ant-api03-AbCdEf'); task.output('GhIjKlMnOpQrSt fim\n\x1b[31mvermelho\x1b[0m\n')
    task.step(1, 'running')
    task.output('sem quebra no fim')
  })
  const { state, steps, output } = await a.ended(id), lines = output.trim().split('\n')
  assert.deepEqual([state, steps.map(step => step.state), lines.length], ['done', ['done', 'done'], 400])
  assert.deepEqual(lines.slice(-3), ['chave [segredo] fim', 'vermelho', 'sem quebra no fim'])
  const told = a.app.items.filter(item => item.type === 'task.output').map(item => item.text).join('')
  assert.match(told, /linha 1\n/)
  assert.ok(!told.includes('AbCdEf') && !JSON.stringify(a.app.items).includes('AbCdEf'))
  assert.equal((await a.app.call('GET', 'tasks', {}, a.as())).body.items[0].output, undefined)
})

test('cancelar para o trabalho, e responder só vale quando ela espera', async t => {
  const a = world(t)
  let aborted = false, said: string | undefined
  const { id } = begin(a, task => new Promise(done => { task.step(0, 'running'); task.signal.addEventListener('abort', () => { aborted = true; done() }) }))
  assert.equal((await a.act(id, { action: 'answer', text: 'x' })).status, 409)
  assert.equal((await a.act(id, { action: 'keep' })).status, 409)
  assert.equal((await a.act(id, { action: 'cancel' })).body.state, 'cancelled')
  assert.equal(aborted, true)
  assert.deepEqual((await a.task(id)).steps.map(step => step.state), ['failed', 'pending'])
  assert.equal((await a.act(id, { action: 'cancel' })).status, 409)

  const other = begin(a, async task => { said = await task.ask({ kind: 'input', label: text('Código') }); task.output('recebi ' + said + '\n') })
  assert.equal((await until(async () => { const found = await a.task(other.id); return found.asks && found })).state, 'waiting')
  assert.equal((await a.act(other.id, { action: 'answer', text: 'a\nb' })).status, 400)
  assert.equal((await a.act(other.id, { action: 'answer', text: 'codigo#colado' })).status, 200)
  const ended = await a.ended(other.id)
  assert.deepEqual([said, ended.output, ended.asks], ['codigo#colado', 'recebi [segredo]\n', undefined])
  assert.ok(!JSON.stringify(a.app.items).includes('codigo#colado'))
})

test('uma operação de sistema por vez: a segunda espera, e cancelada na fila não roda', async t => {
  const a = world(t), order: string[] = [], gate = Promise.withResolvers<void>()
  const one = begin(a, async () => { order.push('um'); await gate.promise; order.push('fim') }, { alone: true })
  const two = begin(a, async () => { order.push('dois') }, { alone: true }), three = begin(a, async () => { order.push('três') }, { alone: true })
  const free = begin(a, async () => { order.push('livre') })
  await a.ended(free.id)
  assert.deepEqual([(await a.task(one.id)).state, (await a.task(two.id)).state, order.splice(0).sort()], ['running', 'waiting', ['livre', 'um']])
  await a.act(two.id, { action: 'cancel' })
  gate.resolve()
  await a.ended(three.id)
  assert.deepEqual(order, ['fim', 'três'])
})

test('passa do teto e falha; o erro que o programa não previu não mostra o texto dele', async t => {
  const a = world(t)
  t.mock.method(console, 'error', () => {})
  assert.match((await a.ended(begin(a, () => new Promise(() => {}), { limitMs: 30 }).id)).error!.text, /tempo máximo/)
  const { error } = await a.ended(begin(a, async () => { throw new Error('ENOENT /home/ana/segredo') }).id)
  assert.equal(error!.text, 'A tarefa falhou por um erro interno.')
})

test('o tempo de espera na fila não conta no teto', async t => {
  const a = world(t), rest = (ms: number) => new Promise<void>(done => setTimeout(done, ms))
  begin(a, () => rest(500), { alone: true })
  const second = begin(a, () => rest(200), { alone: true, limitMs: 400 }), third = begin(a, () => rest(2000), { alone: true, limitMs: 100 })
  assert.equal((await a.ended(second.id)).state, 'done')
  assert.match((await a.ended(third.id)).error!.text, /tempo máximo/)
})

test('tarefa é de quem abriu e dos administradores; para os outros não existe', async t => {
  const a = world(t), dev = person('dev'), other = person('dev', { id: 'dev-2' }), { id } = begin(a, async () => {}, { who: dev })
  await a.ended(id)
  assert.equal((await a.task(id, dev)).owner, 'dev-1')
  assert.equal((await a.task(id, person('admin'))).id, id)
  for (const answer of [await a.app.call('GET', 'tasks/' + id, {}, a.as(other)), await a.act(id, { action: 'cancel' }, other)]) assert.equal(answer.status, 404)
  assert.deepEqual((await a.app.call('GET', 'tasks', {}, a.as(other))).body.items, [])
  const told = a.app.items.filter(item => item.type === 'task')
  assert.ok(told.length >= 2 && told.every(item => item.scope.owner === 'dev-1'))
})

test('o que estava no meio quando o OTG reiniciou aparece como falha, com a saída que tinha', async t => {
  const a = world(t), { id } = begin(a, task => new Promise(() => { task.step(0, 'running'); task.output('começou\n') }))
  a.restart()
  const { state, error, output, endedAt } = await a.task(id)
  assert.deepEqual([state, error!.text, output], ['failed', 'O OTG reiniciou no meio. O que já tinha começado pode ter continuado na máquina: confira.', 'começou\n'])
  assert.ok(endedAt)
})

test('com a máquina parando nenhuma operação começa, e a que esperava a vez não roda', async t => {
  const a = world(t, { units: [container('web')] }), stop = (more: object = {}) => a.app.call('POST', 'machine', { action: 'prepare-stop', id: 'a-1', ...more }, a.as())
  const gate = Promise.withResolvers<void>(), ran: string[] = [], plan = await a.plan('unit.restart', { unit: 'docker:web' })
  const first = begin(a, async () => { await gate.promise }, { alone: true }), waits = begin(a, async () => { ran.push('segunda') }, { alone: true })
  await stop()
  const refused = await a.start(plan)
  assert.deepEqual([refused.status, refused.body.error], [409, STOPPING])
  assert.throws(() => begin(a, async () => {}), new RegExp(STOPPING))
  // The machine stayed on: the same plan is still good, and nothing had to be asked again.
  await a.app.call('POST', 'machine', { action: 'cancel-stop', id: 'a-1' }, a.as())
  assert.deepEqual(a.calls('docker').filter(({ args }) => args[0] === 'restart'), [])
  const again = await a.start(plan)
  assert.equal(again.status, 202)
  assert.equal((await a.ended((again.body as unknown as Task).id)).state, 'done')
  await stop({ sent: true })
  gate.resolve()
  assert.equal((await a.ended(first.id)).state, 'done')
  const left = await a.ended(waits.id)
  assert.deepEqual([left.state, left.error!.text, ran], ['failed', STOPPING, []])
})
