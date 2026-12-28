import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { Store } from '../../src/store.ts'
import { until } from '../kanban/support.ts'
import { conversations, FALLS, linux } from './world.ts'

// The service is a real process here, and it is really ended. The same with the programs of each company is in docs/continuidade.md.

type World = ReturnType<typeof conversations>
/** A long turn in the middle, with a message waiting for its end. */
async function working(w: World, agent: string): Promise<string> {
  const { session, error } = await w.call('start', { project: 'app', agent, text: 'um trabalho longo' })
  assert.ok(session, error)
  await until(async () => (await w.detail(session.id)).draft === 'Comecei o trabalho.', 'o turno começar', 60_000)
  await w.call('message', { session: session.id, text: 'Mensagem DA-FILA' })
  assert.equal((await w.detail(session.id)).queue.length, 1)
  // What is being written is kept once a second, for a fall that gives no time to do it.
  await wait(1200)
  return session.id
}

describe('queda no meio de um turno, com mensagem na fila', { concurrency: 3, skip: linux }, () => {
  for (const agent of ['claude', 'codex', 'antigravity']) for (const [name, fall] of Object.entries(FALLS)) test(agent + ', ' + name, async () => {
    const w = conversations()
    try {
      await w.start()
      const id = await working(w, agent)
      await fall(w)
      await w.start()
      await w.situation(id, 'done')
      const heard = w.heard()
      assert.equal(heard.length, 3, w.log())
      assert.equal(new Set(heard.map(item => item.id)).size, 1, 'a conversa da IA é a mesma')
      assert.match(heard[1]!.text, /reiniciou no meio do turno anterior/)
      assert.match(heard[2]!.text, /DA-FILA/)
      assert.deepEqual(await w.messages(id), ['user: um trabalho longo', 'assistant (cortada): Comecei o trabalho.', 'system: O serviço do OTG reiniciou no meio do trabalho. A IA continuou de onde parou.',
        'assistant: Continuei de onde parei.', 'user: Mensagem DA-FILA', 'assistant: Li a mensagem da fila.'])
      assert.deepEqual((await w.detail(id)).queue, [])
      assert.equal(readFileSync(join(w.project, 'prova.txt'), 'utf8'), 'passo\n')
      assert.ok(!w.working().includes(heard[0]!.pid), 'a IA de antes da queda não continua por baixo')
    } finally { await w.close() }
  })
})

test('queda entre tirar da fila e entregar: a mensagem continua lá, e chega uma vez', { skip: linux }, async () => {
  const w = conversations()
  const inside = <T>(use: (store: Store) => T): T => { const store = new Store(join(w.path, 'db.sqlite')); try { return use(store) } finally { store.close() } }
  try {
    await w.start()
    const { session: { id } } = await w.call('start', { project: 'app', agent: 'claude', text: 'oi' })
    await w.situation(id, 'done')
    await w.stop()
    // A fall right after a turn, with the next message in the queue. What is looked at before it goes does not answer.
    inside(store => { store.enqueue(id, 'Mensagem DA-FILA', []); store.update(id, 'entre turnos') })
    w.hold('agents')
    await w.start()
    await wait(4500)
    await w.stop()
    assert.deepEqual(inside(store => [store.queue(id).map((row: Data) => row.text), store.page(id).length]), [['Mensagem DA-FILA'], 2])
    w.release('agents')
    await w.start()
    await until(() => w.heard().length === 2, 'a entrega')
    await w.situation(id, 'done')
    assert.deepEqual(await w.messages(id), ['user: oi', 'assistant: Feito.', 'user: Mensagem DA-FILA', 'assistant: Li a mensagem da fila.'])
    assert.deepEqual([w.heard().map(item => item.text), (await w.detail(id)).queue], [['oi', 'Mensagem DA-FILA'], []])
  } finally { await w.close() }
})
