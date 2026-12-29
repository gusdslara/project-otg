import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { unsharpened } from '../src/messages.ts'
import { hostApp, until } from './host-app.ts'

const NEXT = /Interromper não é cancelar/, STOP = /parou o trabalho neste pedido/
const quoted = (prompt: string) => [...prompt.matchAll(/<pedido>\n([^]*?)\n<\/pedido>/g)].map(match => match[1])
type App = ReturnType<typeof hostApp>
const idle = (a: App, id: string) => until(() => ['pronta', 'interrompida', 'erro'].includes(a.store.get(id).status) && !a.host.automation.get(id).running)
const said = (a: App, id: string) => a.store.page(id, undefined, 400).filter(row => row.role === 'user')

test('o pedido que outra mensagem interrompeu vai junto dela, também quando várias interrompem em seguida, e some quando um turno termina', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera primeiro pedido')
    await until(() => a.prompts().length === 1)
    await a.call('POST', 'message', { session: id, text: 'espera segundo pedido', now: true })
    await until(() => a.prompts().length === 2)
    assert.match(a.prompts()[1]!, NEXT)
    assert.deepEqual(quoted(a.prompts()[1]!), ['espera primeiro pedido'])
    await a.call('POST', 'message', { session: id, text: 'terceiro pedido', now: true })
    await until(() => a.prompts().length === 3)
    assert.deepEqual(quoted(a.prompts()[2]!), ['espera primeiro pedido', 'espera segundo pedido'])
    await idle(a, id)
    await a.call('POST', 'message', { session: id, text: 'quarto pedido' })
    await until(() => a.prompts().length === 4)
    assert.equal(a.prompts()[3], 'quarto pedido')
    // The conversation keeps only what the person wrote, and knows which ones went ahead of another.
    const rows = said(a, id)
    assert.deepEqual(rows.map(row => row.text), ['espera primeiro pedido', 'espera segundo pedido', 'terceiro pedido', 'quarto pedido'])
    assert.deepEqual(rows.map(row => row.over), [undefined, rows[0]!.sequence, rows[0]!.sequence, undefined])
    assert.equal(unsharpened(a.prompts()[1]!), 'espera segundo pedido')
  } finally { a.close() }
})

test('depois de Parar, a mensagem seguinte diz à IA qual pedido parou, sem mandar retomá-lo; a fila espera em ordem', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera primeiro pedido')
    await until(() => a.prompts().length === 1)
    // It has begun once something it said got here: stopped before that, there is nothing left half done.
    await until(async () => JSON.stringify((await a.call('GET', 'sessions/' + id)).body).includes('Feito: '))
    await a.call('POST', 'message', { session: id, text: 'da fila' })
    await a.call('POST', 'interrupt', { session: id })
    await idle(a, id)
    assert.equal(a.prompts().length, 1)
    writeFileSync(join(a.path, 'pode'), '')
    await a.call('POST', 'message', { session: id, text: 'outra coisa', now: true })
    await until(() => a.prompts().length === 3)
    assert.deepEqual(a.prompts().map(unsharpened).sort(), ['da fila', 'espera primeiro pedido', 'outra coisa'])
    assert.match(a.prompts()[1]!, STOP); assert.doesNotMatch(a.prompts()[1]!, NEXT)
    assert.deepEqual(quoted(a.prompts()[1]!), ['espera primeiro pedido'])
    assert.doesNotMatch(a.prompts()[2]!, STOP)
  } finally { a.close() }
})

test('o serviço que cai com um pedido na frente do outro não esquece nenhum dos dois', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera primeiro pedido')
    await until(() => a.prompts().length === 1)
    writeFileSync(join(a.path, 'abrindo'), '')
    await a.call('POST', 'message', { session: id, text: 'segundo pedido', now: true })
    await until(() => said(a, id).length === 2)
    a.restart(path => rmSync(join(path, 'abrindo')))
    await until(() => a.prompts().length === 2)
    assert.match(a.prompts()[1]!, /segundo pedido/)
    assert.deepEqual(quoted(a.prompts()[1]!), ['espera primeiro pedido'])
  } finally { a.close() }
})
