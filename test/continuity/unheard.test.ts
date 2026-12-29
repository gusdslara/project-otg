import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { unsharpened } from '../../src/messages.ts'
import { Store } from '../../src/store.ts'
import { hostApp, until } from '../host-app.ts'

// What the person asked, cancelled or was asked, when the service falls in the instants between one state and the next.

type App = ReturnType<typeof hostApp>
const file = (a: App, name: string) => join(a.path, name)
/** A conversation whose turn was cut before the AI said anything. */
function cut(a: App, provider: string | null, text: string): string {
  const { id } = a.store.create('otg', 'antigravity', 'Conversa', provider)
  if (provider) { a.store.append(id, 'user', 'oi'); a.store.append(id, 'assistant', 'Feito.') }
  a.store.append(id, 'user', text)
  a.store.update(id, 'em execução')
  return id
}
const texts = (a: App, id: string, role = 'user') => a.store.page(id).filter(row => row.role === role).map(row => row.text)
const shown = async (a: App, id: string): Promise<Data[]> => (await a.call('GET', 'inventory')).body.pending.filter((item: Data) => item.session === id)
/** From here until the fall the end of a turn does not reach the disk, as when the program of the AI takes a while to close. */
const slowEnd = (a: App) => { a.store.closeTools = () => { throw new Error('o turno ainda fecha') } }
/** The service falls again in the middle of its start, right after it marked the turns that were cut. */
const fallStarting = (a: App) => () => { const store = new Store(file(a, 'db.sqlite')); store.recover(); store.close() }

test('queda logo depois de a mensagem sair da fila: ela chega à IA, e o texto do turno anterior não volta', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera')
    await until(() => a.store.setting('draft:' + id))
    await a.call('POST', 'message', { session: id, text: 'da fila, importante' })
    writeFileSync(file(a, 'abrindo'), '')
    writeFileSync(file(a, 'pode'), '')
    await until(() => texts(a, id).length === 2)
    assert.equal(a.store.setting('draft:' + id), undefined, 'o que era do turno anterior sai na mesma gravação')
    a.restart(() => rmSync(file(a, 'abrindo')))
    await a.line(id, 'done')
    assert.equal(a.prompts().filter(text => text.includes('da fila, importante')).length, 1)
    assert.ok(!a.store.page(id).some(row => row.interrupted))
    assert.equal(texts(a, id, 'assistant').filter(text => text === 'Feito: espera').length, 1)
  } finally { a.close() }
})

test('texto guardado que responde a um pedido anterior não vira resposta do último', () => {
  const store = new Store(':memory:')
  try {
    const { id } = store.create('p', 'claude', 'Conversa')
    store.append(id, 'user', 'primeiro')
    store.keepDraft(id, 'Parte um.')
    store.append(id, 'user', 'segundo')
    store.recoverDrafts()
    assert.deepEqual([store.page(id).length, store.setting('draft:' + id)], [2, undefined])
    store.keepDraft(id, 'Parte dois.')
    store.recoverDrafts()
    assert.deepEqual([store.page(id).at(-1)!.text, store.page(id).at(-1)!.interrupted], ['Parte dois.', true])
  } finally { store.close() }
})

test('escrever outra coisa enquanto a conversa espera: a IA ouve também o que faltou', async () => {
  for (const provider of [null, 's-1']) {
    const a = hostApp({ timing: { online: async () => false } })
    try {
      const id = cut(a, provider, 'PEDIDO-UM')
      a.restart()
      await a.line(id, 'queued')
      // The second one is cut before it is heard, and the third brings both.
      writeFileSync(file(a, 'abrindo'), '')
      assert.equal((await a.call('POST', 'message', { session: id, text: 'PEDIDO-DOIS' })).status, 202)
      a.restart(() => rmSync(file(a, 'abrindo')))
      await a.line(id, 'queued')
      await a.call('POST', 'message', { session: id, text: 'PEDIDO-TRES' })
      await a.line(id, 'done')
      assert.equal(a.prompts().length, 1)
      assert.match(a.prompts()[0]!, /PEDIDO-UM.*PEDIDO-DOIS.*Mensagem de agora:\n\nPEDIDO-TRES$/s)
      assert.deepEqual(texts(a, id).slice(-3), ['PEDIDO-UM', 'PEDIDO-DOIS', 'PEDIDO-TRES'], 'na conversa, só o que a pessoa escreveu')
      await wait(150)
      assert.deepEqual([a.prompts().length, a.store.retries()], [1, []])
      await a.call('POST', 'message', { session: id, text: 'outra' })
      await until(() => a.prompts().length === 2)
      assert.equal(a.prompts()[1], 'outra', 'o que já foi ouvido não vai de novo')
    } finally { a.close() }
  }
})

test('o que a pessoa interrompeu não volta junto da mensagem seguinte', async () => {
  const a = hostApp({ timing: { online: async () => false } })
  try {
    const id = cut(a, 's-1', 'APAGUE TUDO')
    a.restart()
    await a.line(id, 'queued')
    await a.call('POST', 'interrupt', { session: id })
    await a.call('POST', 'message', { session: id, text: 'faça outra coisa' })
    await a.line(id, 'done')
    assert.deepEqual(a.prompts(), ['faça outra coisa'])
  } finally { a.close() }
})

test('mensagem recusada não tira a conversa da espera', async () => {
  const a = hostApp({ timing: { online: async () => false } })
  try {
    const { id } = a.store.create('otg', 'claude', 'Conversa', 'c-1')
    a.store.append(id, 'user', 'PEDIDO-UM')
    a.store.update(id, 'em execução')
    a.restart()
    await a.line(id, 'queued')
    writeFileSync(file(a, 'claude-falha'), '')
    assert.equal((await a.call('POST', 'message', { session: id, text: 'PEDIDO-DOIS' })).status, 503)
    assert.equal((await a.line(id, 'queued')).retry.cause, 'restart')
    assert.equal(a.store.retries()[0]!.attempts, 1)
    assert.deepEqual(texts(a, id), ['PEDIDO-UM'])
  } finally { a.close() }
})

test('outra queda no meio da partida: a conversa ainda retoma, e a fila segue', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera')
    await until(() => a.store.get(id).providerId && a.prompts().length === 1)
    await a.call('POST', 'message', { session: id, text: 'da fila' })
    a.restart(() => { fallStarting(a)(); fallStarting(a)() })
    writeFileSync(file(a, 'pode'), '')
    await until(() => a.prompts().includes('da fila'))
    await a.line(id, 'done')
    assert.match(a.prompts()[1]!, /reiniciou no meio do turno anterior/)
    assert.deepEqual([a.prompts().length, a.store.queue(id).length], [3, 0])
    // Once it is known how it goes on, a new start does not look at that fall again.
    a.restart()
    await wait(200)
    assert.equal(a.prompts().length, 3)
  } finally { a.close() }
})

test('pergunta aberta continua na tela depois da segunda queda, e a IA ouve que ela se perdeu', async () => {
  let online: boolean | undefined = false
  const a = hostApp({ timing: { online: async () => online } })
  try {
    const { id } = await a.start('autorizar')
    await a.line(id, 'permission')
    for (let fall = 0; fall < 3; fall++) {
      a.restart(fall === 2 ? fallStarting(a) : undefined)
      await a.line(id, 'queued')
      assert.deepEqual((await shown(a, id)).map(item => item.again), [true], 'queda ' + (fall + 1))
    }
    online = undefined
    await until(() => a.prompts().length === 2)
    assert.match(a.prompts()[1]!, /O pedido que estava aberto se perdeu/)
    // Nothing goes on by itself any more, so nothing will be asked again.
    a.restart()
    a.store.configure('autoResume', 'off')
    a.restart()
    assert.deepEqual([await shown(a, id), a.store.asks()], [[], []])
  } finally { a.close() }
})

test('interromper vale mesmo que o serviço caia antes de o programa da IA fechar', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera')
    await until(() => a.store.get(id).providerId && a.prompts().length === 1)
    await a.call('POST', 'message', { session: id, text: 'da fila' })
    slowEnd(a)
    assert.equal((await a.call('POST', 'interrupt', { session: id })).status, 202)
    a.restart(fallStarting(a))
    const line = await a.line(id, 'interrupted')
    assert.equal(line.stoppedBy, 'user')
    await wait(200)
    assert.deepEqual([a.prompts().length, a.store.retries(), a.store.queue(id).length], [1, [], 1], 'nada continua, e a fila espera a pessoa')
    // It was about that turn alone.
    await a.call('POST', 'message', { session: id, text: 'espera de novo' })
    await until(() => a.prompts().length === 2)
    a.restart()
    await until(() => a.prompts().length === 3)
    assert.match(a.prompts()[2]!, /reiniciou no meio/)
  } finally { a.close() }
})

test('enviar agora vale mesmo que o serviço caia antes de o turno fechar', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera')
    await until(() => a.store.get(id).providerId && a.prompts().length === 1)
    slowEnd(a)
    await a.call('POST', 'message', { session: id, text: 'esta no lugar', now: true })
    a.restart()
    await until(() => a.prompts().length === 2)
    await a.line(id, 'done')
    assert.deepEqual([unsharpened(a.prompts()[1]!), a.store.queue(id).length], ['esta no lugar', 0])
  } finally { a.close() }
})
