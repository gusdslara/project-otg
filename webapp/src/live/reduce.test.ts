import { describe, expect, it } from 'vitest'
import { card, detail, session } from '@/test/helpers'
import type { Board, HostEvent, Inventory, Message, Pending } from '@/lib/types'
import { fold } from './live'
import { addCardEvent, mergeSnapshot, normalizeDetail, prependOlder, reduceBoard, reduceInventory, reduceSession } from './reduce'

const message = (sequence: number, change: Partial<Message> = {}): Message => ({ sequence, role: 'assistant', text: 'm' + sequence, ...change })
const draft = (offset: number, text: string): HostEvent => ({ seq: 1, type: 'draft', session: 's1', offset, text })

describe('rascunho por offset', () => {
  it('acrescenta, reescreve a partir do offset e limpa', () => {
    let current = fold(detail(), [draft(0, 'Olá'), draft(3, ' mundo')])
    expect(current).toMatchObject({ draft: 'Olá mundo' })
    current = fold(current as ReturnType<typeof detail>, [draft(4, 'você')])
    expect(current).toMatchObject({ draft: 'Olá você' })
    expect(fold(current as ReturnType<typeof detail>, [draft(0, '')])).toMatchObject({ draft: null })
  })
  it('pede leitura nova quando falta um pedaço', () => { expect(fold(detail({ draft: 'abc' }), [draft(9, 'x')])).toBe('gap') })
  it('ignora o rascunho de outra conversa', () => { const d = detail({ draft: 'abc' }); expect(reduceSession(d, { ...draft(0, 'x'), session: 'outra' } as HostEvent)).toBe(d) })
  it('a mensagem pronta substitui o rascunho', () => {
    expect(reduceSession(detail({ draft: 'par' }), { seq: 2, type: 'message', session: 's1', message: message(1, { text: 'parcial e fim' }) })).toMatchObject({ draft: null, messages: [{ sequence: 1 }] })
  })
})

describe('mensagens', () => {
  it('atualiza a ferramenta na mesma sequence, sem duplicar', () => {
    const running = message(2, { role: 'tool', text: '', tool: { id: 't', name: 'Bash', kind: 'command', title: 'ls', state: 'running' } })
    const next = reduceSession(detail({ messages: [message(1), running] }), { seq: 3, type: 'message.update', session: 's1', message: { ...running, tool: { ...running.tool!, state: 'done', output: 'ok' } } })
    expect(next).toMatchObject({ messages: [{ sequence: 1 }, { sequence: 2, tool: { state: 'done', output: 'ok' } }] })
  })
  it('mantém a ordem quando chegam fora de ordem', () => {
    const next = reduceSession(detail({ messages: [message(1), message(3)] }), { seq: 1, type: 'message', session: 's1', message: message(2) })
    expect(next !== 'gap' && next.messages.map(m => m.sequence)).toEqual([1, 2, 3])
  })
  it('não cria um buraco com a atualização de uma página ainda fechada', () => {
    const d = detail({ before: 10, messages: [message(10)] })
    expect(reduceSession(d, { seq: 1, type: 'message.update', session: 's1', message: message(4) })).toBe(d)
  })
  it('a leitura nova mantém as páginas antigas abertas', () => {
    const merged = mergeSnapshot(detail({ before: null, messages: [message(1), message(2), message(3)] }), detail({ before: 3, messages: [message(3), message(4)] }))
    expect(merged.messages.map(m => m.sequence)).toEqual([1, 2, 3, 4])
    expect(merged.before).toBeNull()
  })
  it('uma lacuna descarta o que ficou velho', () => {
    expect(mergeSnapshot(detail({ messages: [message(1)] }), detail({ before: 50, messages: [message(50)] })).messages).toHaveLength(1)
  })
  it('junta a página anterior sem repetir', () => {
    expect(prependOlder(detail({ before: 3, messages: [message(3)] }), detail({ before: null, messages: [message(1), message(2), message(3)] }))).toMatchObject({ before: null, messages: [{ sequence: 1 }, { sequence: 2 }, { sequence: 3 }] })
  })
  it('aceita respostas sem os campos novos', () => { expect(normalizeDetail({ session: session(), messages: [] })).toMatchObject({ queue: [], pending: [], before: null, draft: null }) })
})

describe('estado, fila e pendências', () => {
  it('terminar limpa atividade e rascunho', () => {
    expect(reduceSession(detail({ draft: 'x', activity: { phase: 'writing', since: 1 } }), { seq: 1, type: 'session', session: session({ status: 'pronta' }) })).toMatchObject({ running: false, draft: null, activity: null })
  })
  it('o fim sem o campo activity também para o indicador', () => {
    const busy = detail({ session: session({ activity: { phase: 'starting', since: 1 } }) })
    expect(reduceSession(busy, { seq: 1, type: 'session', session: session({ status: 'erro' }) })).toMatchObject({ running: false, activity: null })
  })
  it('troca a fila inteira', () => { expect(reduceSession(detail(), { seq: 1, type: 'queue', session: 's1', queue: [{ id: 'q', text: 'depois' }] })).toMatchObject({ queue: [{ id: 'q' }] }) })
  it('põe e tira pendências do inventário', () => {
    const pending: Pending = { id: 'p', session: 's1', kind: 'permission' }
    const inventory: Inventory = { machine: { id: 'casa', name: 'Casa' }, projects: [], sessions: [session()], pending: [] }
    const waiting = reduceInventory(inventory, { seq: 1, type: 'pending', pending })
    expect(waiting.pending).toHaveLength(1)
    expect(reduceInventory(waiting, { seq: 2, type: 'pending.done', id: 'p', session: 's1' }).pending).toHaveLength(0)
    expect(reduceInventory(waiting, { seq: 3, type: 'session.removed', id: 's1' })).toMatchObject({ sessions: [], pending: [] })
  })
})

describe('quadro', () => {
  const board: Board = { cards: [card({ version: 3, spec: 'texto' })], projects: [], controls: { paused: false } }
  it('ignora uma versão mais velha e mantém a descrição', () => {
    expect(reduceBoard(board, { seq: 1, type: 'card', card: card({ version: 2, column: 'ideas' }) })).toBe(board)
    expect(reduceBoard(board, { seq: 2, type: 'card', card: card({ version: 4, column: 'coding' }) }).cards[0]).toMatchObject({ column: 'coding', spec: 'texto' })
  })
  it('tira o card arquivado e aplica a parada geral', () => {
    expect(reduceBoard(board, { seq: 1, type: 'card', card: card({ version: 4, archivedAt: 5 }) }).cards).toHaveLength(0)
    expect(reduceBoard(board, { seq: 1, type: 'controls', controls: { paused: true, reason: 'x' } }).controls).toMatchObject({ paused: true, reason: 'x' })
  })
  it('não repete um comentário', () => {
    const event = { seq: 5, card: 'c1', author: 'user', kind: 'comment', text: 'oi', at: 1, important: false } as const
    expect(addCardEvent([event], event)).toHaveLength(1)
  })
})
