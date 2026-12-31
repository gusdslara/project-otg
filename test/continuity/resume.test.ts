import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { hostApp, until } from '../host-app.ts'

const begun = (a: ReturnType<typeof hostApp>, count = 1) => until(() => a.prompts().length >= count)
const lineOf = async (a: ReturnType<typeof hostApp>, id: string): Promise<Data> => (await a.call('GET', 'inventory')).body.sessions.find((item: Data) => item.id === id)

test('três quedas seguidas: a conversa ainda retoma, esperando mais a cada vez, e a conta zera quando o turno termina', async () => {
  const a = hostApp({ timing: { resume: 30, retries: [150, 400, 60_000] } })
  try {
    const { id } = await a.start('espera')
    await until(() => a.store.get(id).providerId && a.prompts().length === 1)
    await a.call('POST', 'message', { session: id, text: 'da fila' })
    const waits: number[] = []
    for (let fall = 1; fall <= 3; fall++) {
      // Counted from before the fall: on a slow machine part of the wait is already gone when it is read.
      const fell = Date.now()
      a.restart()
      const [row] = a.store.retries()
      assert.deepEqual([row!.attempts, row!.reason], [fall, 'restart'])
      if (fall === 1) assert.ok(row!.next! - Date.now() <= 30, 'a primeira não espera como as outras')
      waits.push(row!.next! - fell)
      await begun(a, fall + 1)
      await until(() => a.store.retries()[0]?.next === null)
    }
    assert.ok(waits[0]! >= 30 && waits[1]! >= 150 && waits[2]! >= 400, 'esperas: ' + waits.join(', '))
    // The person sees why, and the message that waited is still there.
    assert.equal(a.store.queue(id).length, 1)
    writeFileSync(join(a.path, 'pode'), '')
    await a.line(id, 'done')
    await until(() => a.prompts().includes('da fila'))
    await a.line(id, 'done')
    assert.deepEqual([a.store.retries(), a.prompts().filter(text => text === 'da fila').length, a.store.queue(id).length], [[], 1, 0])
    assert.deepEqual(a.store.page(id).filter(row => row.role === 'user').map(row => row.text), ['espera', 'da fila'], 'ninguém escreve no lugar da pessoa')
    assert.equal(a.store.page(id).filter(row => row.role === 'system' && row.resumed).length, 3)
  } finally { a.close() }
})

test('quarta queda na espera longa: outra queda não apaga a hora, e continuar agora não espera por ela', async () => {
  const a = hostApp({ timing: { retries: [60_000] } })
  try {
    const { id } = await a.start('espera')
    await until(() => a.store.get(id).providerId && a.prompts().length === 1)
    a.restart()
    await begun(a, 2)
    a.restart()
    const { next, attempts } = a.store.retries()[0]!
    const line = await a.line(id, 'queued')
    assert.match(line.situationText, /reiniciou mais de uma vez\. Continua sozinha (em .*)?às \d/)
    assert.deepEqual([line.status, line.state, line.retry.cause], ['em execução', 'running', 'restart'])
    // While it waits there is no turn to cut; the same hour stands.
    a.restart()
    assert.deepEqual([a.store.retries()[0]!.next, a.store.retries()[0]!.attempts], [next, attempts])
    await a.line(id, 'queued')
    writeFileSync(join(a.path, 'pode'), '')
    assert.equal((await a.call('POST', 'session', { session: id, action: 'continue' })).status, 200)
    await a.line(id, 'done')
    assert.equal(a.prompts().length, 3)
    assert.equal((await a.call('POST', 'session', { session: id, action: 'continue' })).status, 409)
  } finally { a.close() }
})

test('depois de muitas quedas sem avançar, a pessoa decide', async () => {
  const a = hostApp({ timing: { resume: 5, retries: [5], most: 2 } })
  try {
    const { id } = await a.start('espera')
    await until(() => a.store.get(id).providerId && a.prompts().length === 1)
    for (let fall = 1; fall <= 2; fall++) { a.restart(); await begun(a, fall + 1); await until(() => a.store.retries()[0]?.next === null) }
    a.restart()
    const line = await a.line(id, 'interrupted')
    assert.deepEqual([line.stoppedBy, a.store.retries()], ['restart', []])
    assert.match(a.store.page(id).at(-1)!.text, /parou 2 vezes seguidas.*Mande uma mensagem/s)
  } finally { a.close() }
})

test('turno que avança por um bom tempo zera a conta de quedas', async () => {
  const a = hostApp({ timing: { steady: 0 } })
  try {
    const { id } = await a.start('espera')
    await until(() => a.store.get(id).providerId && a.prompts().length === 1)
    a.restart()
    await begun(a, 2)
    await until(() => !a.store.retries().length)
  } finally { a.close() }
})

test('a frase de retomada diz que foi queda, desmente a interrupção e manda conferir o que saiu dos arquivos', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera um pedido só meu')
    await until(async () => (await a.call('GET', 'sessions/' + id, {}, { query: { full: '1' } })).body.draft)
    writeFileSync(join(a.path, 'pode'), '')
    a.restart()
    await begun(a, 2)
    const said = a.prompts()[1]!
    assert.match(said, /caiu e reiniciou no meio do turno anterior/)
    assert.match(said, /não um pedido da pessoa: ninguém interrompeu/)
    assert.match(said, /push, publicação, migração.*tarefas de fundo/s)
    assert.ok(!said.includes('um pedido só meu'), 'a IA já tinha começado a responder')
    await a.line(id, 'done')
  } finally { a.close() }
})

test('queda antes de a IA dizer qualquer coisa: o pedido volta junto; sem conversa aberta, volta igual', async () => {
  const a = hostApp()
  try {
    const cut = (provider: string | null, text: string) => {
      const session = a.store.create('otg', 'antigravity', 'Conversa', provider)
      a.store.append(session.id, 'user', text)
      a.store.update(session.id, 'em execução')
      return session.id
    }
    const opened = cut('s-1', 'pedido com conversa'), never = cut(null, 'pedido sem conversa')
    a.restart()
    for (const id of [opened, never]) await a.line(id, 'done')
    const said = a.prompts()
    assert.ok(said.includes('pedido sem conversa'), 'nada foi feito, então é a mesma mensagem')
    assert.ok(said.some(text => /reiniciou.*era este:\n\npedido com conversa$/s.test(text)))
    assert.deepEqual(a.store.page(never).map(row => row.role), ['user', 'assistant'], 'a mensagem não se repete na conversa')
  } finally { a.close() }
})

test('sem internet na volta: espera por ela sem gastar tentativa e termina o turno quando chega', async () => {
  let online: boolean | undefined = false
  const a = hostApp({ timing: { online: async () => online } })
  try {
    const { id } = await a.start('espera')
    await until(() => a.store.get(id).providerId && a.prompts().length === 1)
    a.restart()
    assert.equal((await a.line(id, 'queued')).situationText, 'Esperando a internet para continuar.')
    await wait(400)
    assert.deepEqual([a.prompts().length, a.store.retries()[0]!.attempts], [1, 1])
    a.restart()
    await a.line(id, 'queued')
    assert.equal(a.store.retries()[0]!.attempts, 1, 'a espera não conta como queda')
    writeFileSync(join(a.path, 'pode'), '')
    online = true
    await a.line(id, 'done')
    assert.equal(a.prompts().length, 2)
  } finally { a.close() }
})

test('rede que cai no meio do turno: espera, tenta de novo e segue com a fila; parar cancela', async () => {
  const a = hostApp({ timing: { resume: 60 } })
  try {
    writeFileSync(join(a.path, 'semrede'), '')
    const { id } = await a.start('faça metade')
    await until(() => a.prompts().length >= 2)
    a.store.enqueue(id, 'da fila', [])
    assert.ok(!a.told(id).includes('error') && !a.told(id).includes('done'), 'a pessoa não é chamada: ' + a.told(id))
    assert.match(a.prompts()[1]!, /conexão com o serviço da IA caiu/)
    rmSync(join(a.path, 'semrede'))
    await until(() => a.prompts().includes('da fila'))
    await a.line(id, 'done')
    assert.deepEqual([a.store.retries(), a.store.queue(id).length], [[], 0])

    const slow = hostApp({ timing: { resume: 60_000 } })
    try {
      writeFileSync(join(slow.path, 'semrede'), '')
      const other = await slow.start('faça')
      assert.match((await slow.line(other.id, 'queued')).situationText, /não respondeu\. Continua sozinha (em .*)?às/)
      assert.equal((await slow.call('POST', 'interrupt', { session: other.id })).status, 202)
      assert.equal((await slow.line(other.id, 'interrupted')).stoppedBy, 'user')
      assert.deepEqual(slow.store.retries(), [])
    } finally { slow.close() }
  } finally { a.close() }
})

test('limite de uso: diz a hora, continua impedida até lá e segue sozinha', async () => {
  const a = hostApp()
  try {
    writeFileSync(join(a.path, 'cota'), '')
    const { id } = await a.start('faça')
    const line = await a.line(id, 'blocked')
    assert.match(line.situationText, /^Limite de uso do Antigravity atingido\. A conversa continua sozinha (em .*)?às /)
    assert.ok(line.retry.at - Date.now() > 25 * 60_000, 'sem hora conhecida, meia hora')
    rmSync(join(a.path, 'cota'))
    // The half hour goes by while the machine is off.
    a.restart(() => {})
    a.store.keepRetry(id, 1, Date.now() - 1, 'limit')
    a.restart()
    await a.line(id, 'done')
    assert.match(a.prompts().at(-1)!, /limite de uso da IA acabou/)
  } finally { a.close() }
})

test('retomada desligada pela pessoa vale para tudo: nada continua sozinho', async () => {
  const a = hostApp()
  try {
    a.store.configure('autoResume', 'off')
    writeFileSync(join(a.path, 'semrede'), '')
    const { id } = await a.start('faça')
    await a.line(id, 'error')
    await wait(150)
    assert.deepEqual([a.prompts().length, a.store.retries()], [1, []])
  } finally { a.close() }
})

test('pergunta aberta antes da queda aparece depois dela, sem botões, até a IA perguntar de novo', async () => {
  const a = hostApp({ timing: { resume: 400 } })
  try {
    const { id } = await a.start('permissão')
    await a.line(id, 'permission')
    a.restart()
    const shown = async (): Promise<Data[]> => (await a.call('GET', 'sessions/' + id, {}, { query: { full: '1' } })).body.pending
    const [old] = await shown()
    assert.deepEqual([old!.again, old!.summary, old!.options], [true, 'Publicar o site', []])
    assert.equal((await a.call('GET', 'inventory')).body.pending[0].again, true)
    const answer = await a.call('POST', 'decision', { pending: old!.id, option: 'allow_once' })
    assert.deepEqual([answer.status, /perguntar de novo/.test(answer.body.error)], [409, true])
    // The request that was cut came back with the text of the person, so the AI asks again.
    const again = await until(async () => (await shown()).find(item => !item.again))
    assert.equal((await shown()).length, 1, 'a antiga sai quando chega a nova')
    await a.call('POST', 'decision', { pending: again.id, option: 'allow_once' })
    await a.line(id, 'done')
    assert.deepEqual([await shown(), a.store.asks()], [[], []])
  } finally { a.close() }
})

test('texto que a IA escrevia quando o serviço parou fica na conversa, com qualquer agente', async () => {
  const a = hostApp()
  try {
    a.store.configure('autoResume', 'off')
    const { id } = await a.start('espera')
    await until(async () => (await a.call('GET', 'sessions/' + id, {}, { query: { full: '1' } })).body.draft)
    a.restart()
    const kept = a.store.page(id).filter(row => row.role === 'assistant')
    assert.deepEqual(kept.map(row => [row.text, row.interrupted]), [['Feito: espera', true]], 'uma vez só')
  } finally { a.close() }
})

test('turno cortado pelo desligamento termina depois de o banco fechar, e o serviço não cai por isso', async () => {
  const a = hostApp(), { id } = await a.start('espera')
  await until(async () => (await a.call('GET', 'sessions/' + id, {}, { query: { full: '1' } })).body.draft)
  // Past the second in which the text is kept: what comes now is only the end of the turn.
  await wait(1200)
  a.close()
  // An error in a timer fails the test, as it would end the process.
  await wait(1200)
})

test('turno sem sinal de um card: o serviço só o encerra, porque quem continua é o motor dos cards', async () => {
  const a = hostApp({ timing: { silent: 250 } })
  try {
    const { id } = await a.start('espera')
    a.store.patch(id, { card: 'c1' })
    await until(async () => (await lineOf(a, id))?.silentSince)
    assert.equal((await a.call('POST', 'session', { session: id, action: 'continue' })).status, 200)
    assert.equal((await a.line(id, 'interrupted')).stoppedBy, 'agent')
    assert.equal(a.store.retries().length, 0, 'as mesmas palavras iriam duas vezes')
  } finally { a.close() }
})

test('turno sem sinal: diz há quanto tempo, não encerra sozinho e retoma quando a pessoa pede', async () => {
  const a = hostApp({ timing: { silent: 250 } })
  try {
    const { id } = await a.start('espera')
    await until(async () => (await lineOf(a, id))?.silentSince)
    const line = await lineOf(a, id)
    assert.deepEqual([line.situation, /^Sem sinal há 0 min\. /.test(line.situationText)], ['working', true])
    await wait(300)
    assert.equal(a.prompts().length, 1, 'ninguém encerrou')
    assert.equal((await a.call('POST', 'session', { session: id, action: 'continue' })).status, 200)
    await begun(a, 2)
    assert.match(a.prompts()[1]!, /sem dar sinal/)
    writeFileSync(join(a.path, 'pode'), '')
    await a.line(id, 'done')
    // The end that is told to the screens says the wait is over, or they would keep the old notice.
    const over = await lineOf(a, id)
    assert.deepEqual([over.retry, over.silentSince], [null, null])

    const fresh = hostApp()
    try {
      const other = await fresh.start('espera')
      await begun(fresh)
      assert.equal((await fresh.call('POST', 'session', { session: other.id, action: 'continue' })).status, 409, 'quem dá sinal não é cortado por engano')
    } finally { fresh.close() }
  } finally { a.close() }
})
