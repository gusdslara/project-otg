import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { Store } from '../../src/store.ts'
import { hostApp, until } from '../host-app.ts'

test('a fila só solta a mensagem quando ela já está na conversa; o que falha no meio não muda nada', () => {
  const store = new Store(':memory:')
  try {
    const { id } = store.create('p', 'claude', 'Conversa'), told: string[] = []
    store.onMessage = (_session, message) => { told.push(message.text) }
    const item = store.enqueue(id, 'primeira', [])
    assert.throws(() => store.atomic(() => { store.dequeue(id, item); store.append(id, 'user', 'primeira'); throw new Error('caiu') }))
    assert.deepEqual([store.queue(id).length, store.page(id).length, told], [1, 0, []], 'nem gravada, nem contada')
    store.atomic(() => { store.dequeue(id, item); store.append(id, 'user', 'primeira') })
    assert.deepEqual([store.queue(id).length, store.page(id).map(row => row.text), told], [0, ['primeira'], ['primeira']])
  } finally { store.close() }
})

test('queda entre tirar da fila e entregar, com a janela esticada: a mensagem continua na fila', async () => {
  const a = hostApp()
  try {
    // With a conversation of Claude the host first asks who else is running it: that is the window, here one second long.
    const { id } = a.store.create('otg', 'claude', 'Conversa', 'c-1')
    writeFileSync(join(a.path, 'claude-lento'), '')
    a.store.enqueue(id, 'não me perca', [])
    const item = a.store.queue(id)[0].id
    await a.call('POST', 'queue', { session: id, action: 'edit', id: item, text: 'não me perca' })
    await wait(200)
    assert.equal(a.store.page(id).length, 0, 'ainda conferindo')
    assert.equal(a.store.queue(id).length, 1, 'fora da fila só depois das conferências')
    a.restart()
    assert.deepEqual(a.store.queue(id).map((row: Data) => row.text), ['não me perca'])
    // What could not be checked does not go either, and the person is told where the message is.
    rmSync(join(a.path, 'claude-lento'))
    writeFileSync(join(a.path, 'claude-falha'), '')
    await a.call('POST', 'queue', { session: id, action: 'edit', id: item, text: 'não me perca' })
    await a.line(id, 'error')
    assert.equal(a.store.queue(id).length, 1)
    assert.match(a.store.page(id).at(-1)!.text, /não foi enviada.*continua na fila/)
  } finally { a.close() }
})

test('queda depois do fim de um turno e antes do seguinte: o que terminou não se repete e a fila segue', async () => {
  const a = hostApp()
  try {
    const { id } = a.store.create('otg', 'antigravity', 'Conversa', 's-1')
    a.store.append(id, 'user', 'faça')
    a.store.append(id, 'assistant', 'Feito, tudo certo.')
    a.store.update(id, 'entre turnos')
    a.store.enqueue(id, 'a seguinte', [])
    a.restart()
    await until(() => a.prompts().length)
    await a.line(id, 'done')
    assert.deepEqual([a.prompts(), a.store.queue(id).length], [['a seguinte'], 0])
  } finally { a.close() }
})

test('tirar a última mensagem da fila no instante em que o turno acaba não deixa a conversa presa', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera')
    await until(() => a.prompts().length)
    await a.call('POST', 'message', { session: id, text: 'desisti desta' })
    const [item] = a.store.queue(id), atomic = a.store.atomic.bind(a.store)
    // The person is faster by one instant: the item leaves right before it would become a message.
    a.store.atomic = work => { a.store.atomic = atomic; a.store.dequeue(id, item.id); return atomic(work) }
    writeFileSync(join(a.path, 'pode'), '')
    const line = await a.line(id, 'done')
    assert.deepEqual([line.status, a.prompts(), a.store.queue(id).some(row => row.id === item.id)], ['pronta', ['espera'], false])
  } finally { a.close() }
})
