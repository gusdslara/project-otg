import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { scene } from './scene.ts'
import { errors, skip, startPostgres, stopCluster, until, verdict } from './support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

type Scene = Awaited<ReturnType<typeof scene>>
/** Each card writes a file of its own, so one never conflicts with the other. */
const own = (message: { cwd: string; n: number }) => writeFileSync(join(message.cwd, message.cwd.split('/').at(-1) + '.txt'), 'feito ' + message.n + '\n')
const row = async (s: Scene, id: string): Promise<Data> => (await s.query('select board_column, hold, flag from kanban.cards where id = $1', [id])).rows[0]
const delivered = (s: Scene, ids: string[]) => until(async () => (await Promise.all(ids.map(id => row(s, id)))).every(card => card.board_column === 'delivered'), 'fila entregue')
const coders = (s: Scene) => s.agents.messages.filter(item => item.role === 'coder')

// The first two were already so before the notice of the usage limit, which only the third one needs. They keep it from being lost: they fall when
// a card of the queue waits for somebody to start it, and when a question in one card holds the others of its project.
test('a fila anda sozinha, um card depois do outro, sem nenhuma tela aberta e também quando o serviço reinicia no meio', { skip }, async () => {
  let halfway = () => {}
  const half = new Promise<void>(done => { halfway = done })
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    own(message)
    // The second card is being programmed when the service goes away.
    if (message.session !== 's1' && message.n === 1 && !coders(s).some(item => item.n > 1)) { halfway(); return { state: 'running' } }
  })
  const ids: string[] = []
  for (const title of ['Primeiro', 'Segundo', 'Terceiro']) ids.push((await s.create(s.project.id, { title })).id)
  // From here on nobody asks the board for anything: the loop of the service is alone.
  const first = s.start({ tickMs: 5 })
  first.start()
  await half
  await until(async () => (await row(s, ids[0]!)).board_column === 'delivered')
  await first.stop()
  const cut = coders(s).at(-1)!.session
  s.agents.list.get(cut)!.turn = { state: 'interrupted', stoppedBy: 'restart' }
  const second = s.start({ tickMs: 5 })
  second.start()
  await delivered(s, ids)
  await second.stop()
  assert.equal(s.hub.state.merges, 3)
  await s.close()
})

test('uma pergunta em um card não segura a fila: o próximo começa e termina', { skip }, async () => {
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    if (message.session === 's1') return { text: 'Qual banco devo usar?' }
    own(message)
  })
  const asked = await s.create(s.project.id, { title: 'Pergunta' }), next = await s.create(s.project.id, { title: 'Seguinte' })
  const engine = s.start({ tickMs: 5 })
  engine.start()
  await delivered(s, [next.id])
  await engine.stop()
  assert.deepEqual(await row(s, asked.id), { board_column: 'coding', hold: 'question', flag: 'needs_you' })
  await s.close()
})

test('no limite de uso a fila espera a hora sem gastar os outros cards nele, quem usa outro modelo segue, e depois tudo continua sozinho', { skip }, async () => {
  let limited = true
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    if (limited && s.agents.list.get(message.session)!.input.model !== 'claude-haiku-5') return { state: 'blocked', reason: 'Limite de uso atingido.' }
    own(message)
  })
  const ids: string[] = []
  for (const title of ['Primeiro', 'Segundo', 'Terceiro']) ids.push((await s.create(s.project.id, { title })).id)
  const other = await s.create(s.project.id, { title: 'Outro modelo', coder: { agent: 'claude', model: 'claude-haiku-5', effort: null } })
  const engine = s.start({ tickMs: 5 })
  engine.start()
  await delivered(s, [other.id])
  for (let i = 0; i < 10; i++) await engine.tick()
  assert.deepEqual((await Promise.all(ids.map(id => row(s, id)))).map(card => [card.board_column, card.hold]), [['coding', 'quota'], ['todo', null], ['todo', null]])
  // For whoever decides whether the machine may stop: this work is waiting for the hour, not ready to begin.
  assert.deepEqual(await s.service.cardsOf('casa'), [])
  assert.deepEqual((await s.service.waitingOf('casa')).map(item => [item.title, item.waits]), [['Primeiro', 'limit'], ['Segundo', 'limit'], ['Terceiro', 'limit']])
  limited = false
  await s.query("update kanban.cards set retry_at = now() - interval '1 second' where hold = 'quota'")
  await delivered(s, ids)
  await engine.stop()
  await s.close()
})
