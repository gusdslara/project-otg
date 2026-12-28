import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { Store } from '../../src/store.ts'
import { until } from '../kanban/support.ts'
import { conversations, linux } from './world.ts'

// The work belongs to the machine: no window has to be open for it, and every one that is open shows the same thing. The service here is the
// real one, over HTTP, and a window does what the console does: reads the conversation, follows the events and comes back with the last number.
// This was already so before the same conversation could go on in the CLI, and nothing here was written to make it true: these tests keep it
// from being lost. They fall when the queue stops going on by itself at the end of a turn, or when a window that comes back loses an event.

type World = ReturnType<typeof conversations>
function watcher(w: World) {
  const store = new Store(join(w.path, 'db.sqlite')), token = store.pair(store.issuePairing(), 'Janela')
  store.close()
  const seen = new Map<number, string>(), numbers: number[] = []
  let epoch = '', cut = new AbortController(), queue: string[] = [], state = ''
  const line = (row: Data) => row.role + ': ' + row.text
  return {
    seen, numbers, state: () => state, queue: () => queue, messages: () => [...seen].sort(([a], [b]) => a - b).map(([, text]) => text),
    async open(session: string) {
      cut = new AbortController()
      const headers = { Authorization: 'Bearer ' + token }, from = numbers.at(-1), base = 'http://127.0.0.1:' + w.port() + '/v1/'
      const answer = await fetch(base + 'events?v=3' + (from === undefined ? '' : '&after=' + from + '&epoch=' + epoch), { headers, signal: cut.signal })
      void (async () => {
        let rest = ''
        for await (const piece of answer.body!.pipeThrough(new TextDecoderStream())) {
          const parts = (rest + piece).split('\n\n')
          rest = parts.pop()!
          for (const part of parts) {
            const text = /^data: (.*)$/m.exec(part)?.[1], item = text && JSON.parse(text) as Data
            if (!item) continue
            if (item.type === 'hello') { epoch = item.epoch; if (!numbers.length) numbers.push(item.seq); continue }
            assert.notEqual(item.type, 'reset', 'a volta continua de onde parou')
            if (typeof item.seq === 'number') numbers.push(item.seq)
            if (item.type === 'message' && item.session === session) { assert.ok(!seen.has(item.message.sequence), 'mensagem repetida'); seen.set(item.message.sequence, line(item.message)) }
            if (item.type === 'queue' && item.session === session) queue = item.queue.map((row: Data) => row.text)
            if (item.type === 'session' && item.session.id === session) state = item.session.situation
          }
        }
      })().catch(() => {})
    },
    close() { cut.abort() },
  }
}

for (const agent of ['claude', 'codex', 'antigravity']) test('sem nenhuma janela aberta, a conversa e a fila vão até o fim: ' + agent, { skip: linux, timeout: 180_000 }, async () => {
  const w = conversations()
  try {
    await w.start()
    writeFileSync(join(w.path, 'segura-volta'), '')
    const { session } = await w.call('start', { project: 'app', agent, text: 'reiniciou, comece' })
    await until(() => w.heard().length === 1, 'o turno começar', 60_000)
    for (const text of ['primeira DA-FILA', 'segunda DA-FILA']) await w.call('message', { session: session.id, text })
    // Nobody looks from here on: only the program of the AI is followed.
    rmSync(join(w.path, 'segura-volta'))
    await until(() => w.heard().length === 3, 'a fila andar sozinha', 60_000)
    await w.situation(session.id, 'done')
    assert.deepEqual(await w.messages(session.id), ['user: reiniciou, comece', 'assistant: Continuei de onde parei.', 'user: primeira DA-FILA', 'assistant: Li a mensagem da fila.', 'user: segunda DA-FILA', 'assistant: Li a mensagem da fila.'])
    assert.deepEqual((await w.detail(session.id)).queue, [])
  } finally { await w.close() }
})

test('duas abas e um celular na mesma conversa: nada se repete, e todos chegam ao mesmo estado', { skip: linux, timeout: 180_000 }, async () => {
  const w = conversations()
  try {
    await w.start()
    writeFileSync(join(w.path, 'segura-volta'), '')
    const { session } = await w.call('start', { project: 'app', agent: 'claude', text: 'reiniciou, comece' }), id = String(session.id)
    await until(() => w.heard().length === 1, 'o turno começar', 60_000)
    const [one, two, phone] = [watcher(w), watcher(w), watcher(w)], all = [one, two, phone]
    for (const window of all) await window.open(id)
    await wait(200)
    // Each one sends at the same moment, and the phone loses the network right after.
    await Promise.all(['aba um DA-FILA', 'aba dois DA-FILA', 'celular DA-FILA'].map(text => w.call('message', { session: id, text })))
    await until(() => all.every(window => window.queue().length === 3), 'todos verem a fila', 60_000)
    assert.deepEqual([one.queue(), two.queue()], [phone.queue(), phone.queue()], 'na mesma ordem')
    phone.close()
    rmSync(join(w.path, 'segura-volta'))
    await until(() => w.heard().length === 4, 'a fila andar', 60_000)
    await w.situation(id, 'done')
    await phone.open(id)
    const saved = await w.messages(id)
    assert.equal(saved.length, 8)
    // The first message was there before the windows opened.
    await until(() => all.every(window => window.state() === 'done' && window.messages().length === 7), 'todos chegarem ao fim', 60_000)
    for (const window of all) {
      assert.deepEqual(window.messages(), saved.slice(1))
      assert.deepEqual(window.numbers, [...new Set(window.numbers)].sort((a, b) => a - b), 'cada evento uma vez, na ordem')
      window.close()
    }
    assert.equal(new Set(w.heard().map(item => item.text)).size, 4, 'a IA ouviu cada mensagem uma vez')
  } finally { await w.close() }
})
