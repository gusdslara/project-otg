import { describe, expect, it } from 'vitest'
import { card, session } from '@/test/helpers'
import { cardSituation, needsYou, SITUATIONS } from '@/lib/situations'
import type { Card, Session, Situation } from '@/lib/types'
import type { PendingRow, Row } from '@/live/hooks'
import { buildInbox, cardCount, STUCK_WINDOW } from './model'

const NOW = new Date(2026, 11, 24, 15, 0).getTime()
const row = (change: Partial<Session> & { pc?: string } = {}): Row => ({ ...session({ status: 'pronta', updated: NOW - 60_000, ...change }), pc: change.pc ?? 'casa', pcName: 'Casa' })
const ask = (row: Row, kind = 'permission', id = 'pd-' + row.id): PendingRow => ({ id, session: row.id, kind, pc: row.pc, row })
const build = (input: { sessions?: Row[]; pending?: PendingRow[]; cards?: Card[]; offline?: string[] }) =>
  buildInbox({ sessions: input.sessions ?? [], pending: input.pending ?? [], cards: input.cards ?? [], offline: new Set(input.offline), now: NOW })
const keys = (items: { key: string }[]) => items.map(item => item.key)

describe('Entrada', () => {
  it('une o pedido e o card da mesma conversa em uma linha só', () => {
    const perm = row({ id: 's-perm', situation: 'permission', status: 'aguardando' })
    const linked = card({ id: 'c6', number: 6, flag: 'needs_you', hold: 'pending', situation: 'permission', session: { host: 'casa', id: 's-perm' } })
    const inbox = build({ sessions: [perm], pending: [ask(perm)], cards: [linked] })
    expect(keys(inbox.needs)).toEqual(['pcasa/pd-s-perm'])
    expect(inbox.needs[0]).toMatchObject({ kind: 'pending', situation: 'permission', card: { number: 6 } })
    expect(cardCount(inbox.needs)).toBe(1)
  })
  it('o pedido de antes de um reinício não chama a pessoa: vale o estado da conversa que continua', () => {
    const back = row({ id: 's-volta', situation: 'working', status: 'em execução' })
    const inbox = build({ sessions: [back], pending: [{ ...ask(back), again: true }] })
    expect([keys(inbox.needs), keys(inbox.working)]).toEqual([[], ['scasa/s-volta']])
  })
  it('a que espera a internet para continuar aparece entre as que pararam, e não some do Painel', () => {
    const waiting = row({ id: 's-rede', situation: 'queued', status: 'em execução', retry: { cause: 'network', at: NOW + 60_000, offline: true } })
    const inbox = build({ sessions: [waiting] })
    expect([keys(inbox.stuck), inbox.needs.length, inbox.working.length]).toEqual([['scasa/s-rede'], 0, 0])
    expect(build({ sessions: [waiting], offline: ['casa'] }).stuck[0]?.situation).toBe('offline')
  })
  it('liga pelo cardRef da conversa quando o card não traz a sessão', () => {
    const asking = row({ id: 's-q', situation: 'question', status: 'aguardando', cardRef: { id: 'c9', number: 9, title: 'Card' } })
    const inbox = build({ sessions: [asking], pending: [ask(asking, 'question')], cards: [card({ id: 'c9', number: 9, situation: 'question', flag: 'needs_you', hold: 'question' })] })
    expect(inbox.needs).toHaveLength(1)
    expect(inbox.needs[0]).toMatchObject({ situation: 'question', card: { id: 'c9' } })
  })
  it('lista os cards que esperam o dono: aprovar, revisar e publicar, do mais urgente para o menos', () => {
    const inbox = build({ cards: [
      card({ id: 'rev', situation: 'review', column: 'ready', stage: 'waiting_review' }), card({ id: 'pub', situation: 'publish', column: 'review', stage: 'waiting_publish' }),
      card({ id: 'blk', situation: 'blocked', flag: 'needs_you', hold: 'limit' }), card({ id: 'fila', situation: 'queued', stage: 'queued' }), card({ id: 'pausa', situation: 'paused', flag: 'paused' }),
    ] })
    expect(keys(inbox.needs)).toEqual(['cblk', 'cpub', 'crev'])
    expect([inbox.working, inbox.stuck, inbox.finished].flat()).toEqual([])
  })
  it('o card de uma conversa arquivada ou encerrada não pede atenção por ela; o do quadro, sim', () => {
    const open = (id: string, origin: Card['origin']) => card({ id: 'c-' + id, origin, situation: 'blocked', flag: 'needs_you', hold: 'other', session: { host: 'casa', id } })
    const sessions = [row({ id: 'arq', archived: true, situation: 'done' }), row({ id: 'fim', dismissed: true, situation: 'idle' }), row({ id: 'quadro', archived: true, situation: 'done' })]
    expect(keys(build({ sessions, cards: [open('arq', 'session'), open('fim', 'session'), open('quadro', 'board'), open('outra', 'session')] }).needs)).toEqual(['cc-quadro', 'cc-outra'])
  })
  it('a conversa de um card concluído não volta a pedir atenção quando para, nem com a máquina sem conexão; trabalhando, aparece', () => {
    const over = card({ id: 'c59', number: 59, origin: 'session', column: 'delivered', situation: 'delivered', session: { host: 'casa', id: 's-caiu' } })
    const all = (change: Partial<Session>, offline?: string[]) => { const inbox = build({ sessions: [row({ id: 's-caiu', ...change })], cards: [over], offline }); return [...inbox.needs, ...inbox.stuck, ...inbox.working].map(item => item.key) }
    for (const situation of ['blocked', 'error', 'interrupted'] as const) expect(all({ situation }), situation).toEqual([])
    expect(all({ situation: 'working', status: 'em execução' }, ['casa'])).toEqual([])
    expect(all({ situation: 'working', status: 'em execução' })).toEqual(['scasa/s-caiu'])
  })
  it('um card que espera review aparece mesmo com a conversa dele já concluída', () => {
    const done = row({ id: 's-relay', situation: 'done', finished: NOW - 120_000, situationAt: NOW - 120_000 })
    const inbox = build({ sessions: [done], cards: [card({ id: 'c7', situation: 'review', session: { host: 'casa', id: 's-relay' } })] })
    expect(keys(inbox.needs)).toEqual(['cc7'])
    expect(keys(inbox.finished)).toEqual(['scasa/s-relay'])
  })
  it('conversa impedida ou que falhou espera o dono, como a tabela única diz; interrompida só parou', () => {
    const inbox = build({ sessions: [
      row({ id: 'ok', situation: 'done', situationAt: NOW - 1000 }), row({ id: 'limite', situation: 'blocked', status: 'erro', situationAt: NOW - 2000 }),
      row({ id: 'erro', situation: 'error', status: 'erro', situationAt: NOW - 3000 }), row({ id: 'parada', situation: 'interrupted', status: 'interrompida', situationAt: NOW - 4000 }),
      row({ id: 'velha', situation: 'error', status: 'erro', situationAt: NOW - STUCK_WINDOW - 1 }), row({ id: 'arquivada', situation: 'error', status: 'erro', archived: true }),
    ], cards: [card({ id: 'falhou', situation: 'error', flag: 'failed', situationAt: NOW - 2500 })] })
    expect(keys(inbox.needs)).toEqual(['scasa/limite', 'cfalhou', 'scasa/erro'])
    expect(keys(inbox.stuck)).toEqual(['scasa/parada'])
    expect(keys(inbox.finished)).toEqual(['scasa/ok'])
    expect(inbox.finishedToday).toBe(1)
  })
  it('com o PC desligado o pedido não fica respondível: a conversa aparece como PC desligado', () => {
    const perm = row({ id: 's-perm', situation: 'permission', status: 'aguardando' }), busy = row({ id: 's-fila', situation: 'working', status: 'em execução' })
    const other = row({ id: 's-site', pc: 'notebook', situation: 'working', status: 'em execução' })
    const inbox = build({ sessions: [perm, busy, other], pending: [ask(perm)], offline: ['casa'] })
    expect(inbox.needs).toEqual([])
    expect(inbox.stuck.map(item => [item.key, item.situation])).toEqual([['scasa/s-perm', 'offline'], ['scasa/s-fila', 'offline']])
    expect(keys(inbox.working)).toEqual(['snotebook/s-site'])
  })
  it('com o PC desligado, o card da conversa não aparece trabalhando nem pedindo resposta em outra lista', () => {
    const perm = row({ id: 's-perm', situation: 'permission', status: 'aguardando' }), busy = row({ id: 's-fila', situation: 'working', status: 'em execução' })
    const cards = [card({ id: 'c5', number: 5, situation: 'working', session: { host: 'casa', id: 's-fila' } }), card({ id: 'c6', number: 6, flag: 'needs_you', hold: 'pending', situation: 'permission', session: { host: 'casa', id: 's-perm' } }),
      card({ id: 'c8', number: 8, situation: 'publish', session: { host: 'casa', id: 's-antiga' } })]
    const inbox = build({ sessions: [perm, busy], pending: [ask(perm)], cards, offline: ['casa'] })
    expect(inbox.working).toEqual([])
    expect(keys(inbox.needs)).toEqual(['cc8'])
    expect(inbox.stuck.map(item => [item.key, item.situation, item.kind !== 'card' && item.card?.number])).toEqual([['scasa/s-perm', 'offline', 6], ['scasa/s-fila', 'offline', 5]])
  })
  it('conversa que espera resposta sem pedido registrado (aberta no terminal) também precisa do dono', () => {
    const inbox = build({ sessions: [row({ id: 's-term', situation: 'question', status: 'aguardando', external: true })] })
    expect(inbox.needs[0]).toMatchObject({ kind: 'session', situation: 'question' })
  })
  it('o card em andamento aparece dentro da conversa que o desenvolve; sem conversa à vista, aparece sozinho', () => {
    const busy = row({ id: 's-fila', situation: 'working', status: 'em execução' })
    const inbox = build({ sessions: [busy], cards: [card({ id: 'c5', situation: 'working', stage: 'testing', column: 'coding', session: { host: 'casa', id: 's-fila' } }), card({ id: 'c17', situation: 'working', stage: 'reviewing', column: 'review' })] })
    expect(inbox.working.map(item => [item.key, item.kind === 'session' ? item.card?.id : undefined])).toEqual(expect.arrayContaining([['scasa/s-fila', 'c5'], ['cc17', undefined]]))
    expect(inbox.working).toHaveLength(2)
  })
  it('entregue conta em "terminou hoje" só no dia', () => {
    const inbox = build({ cards: [card({ id: 'hoje', situation: 'delivered', column: 'delivered', situationAt: NOW - 3_600_000 }), card({ id: 'ontem', situation: 'delivered', column: 'delivered', situationAt: NOW - 30 * 3_600_000 })] })
    expect(keys(inbox.finished)).toEqual(['choje'])
    expect(inbox.finishedToday).toBe(1)
  })
  it('conta como "precisa de você" exatamente o que a tabela única marca, em conversas e em cards (o mesmo número do Kanban)', () => {
    const all = Object.keys(SITUATIONS) as Situation[]
    const sessions = all.map(situation => row({ id: 's-' + situation, situation: situation as Session['situation'], situationAt: NOW - 1000 }))
    const cards = all.map(situation => card({ id: 'c-' + situation, situation, situationAt: NOW - 1000 }))
    const wanted = all.filter(needsYou)
    expect(wanted).toEqual(expect.arrayContaining(['blocked', 'error']))
    expect(build({ sessions }).needs.map(item => item.situation).sort()).toEqual([...wanted].sort())
    const inbox = build({ cards })
    expect(inbox.needs.map(item => item.situation).sort()).toEqual([...wanted].sort())
    expect(cardCount(inbox.needs)).toBe(cards.filter(item => needsYou(cardSituation(item))).length)
  })
})
