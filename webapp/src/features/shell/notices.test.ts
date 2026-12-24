import { describe, expect, it } from 'vitest'
import { cardNews, onScreen, sessionNews } from './notices'

describe('avisos por situação', () => {
  it('avisa quando a conversa passa a precisar do dono, termina, falha ou para sozinha', () => {
    for (const next of ['question', 'permission', 'blocked', 'error', 'done'] as const) expect(sessionNews('working', next, {})).toBe(true)
    expect(sessionNews('working', 'interrupted', { stoppedBy: 'restart' })).toBe(true)
  })
  it('não avisa o que o próprio dono fez, nem o que não é notícia', () => {
    expect(sessionNews('working', 'interrupted', { stoppedBy: 'user' })).toBe(false)
    expect(sessionNews('done', 'working', {})).toBe(false)
    expect(sessionNews('done', 'idle', {})).toBe(false)
  })
  it('não repete o mesmo estado', () => {
    expect(sessionNews('permission', 'permission', {})).toBe(false)
    expect(cardNews('review', 'review', {})).toBe(false)
  })
  it('conversa vista pela primeira vez só avisa se já espera resposta', () => {
    expect(sessionNews(undefined, 'question', {})).toBe(true)
    expect(sessionNews(undefined, 'done', {})).toBe(false)
    expect(sessionNews(undefined, 'error', {})).toBe(false)
  })
  it('conversa com card: o pedido aberto avisa pela conversa e o resto pelo card, uma vez só', () => {
    const carded = { cardRef: { id: 'c1', number: 1, title: 'Card' } }
    expect(sessionNews('working', 'permission', carded)).toBe(true)
    expect(cardNews('working', 'permission', {})).toBe(false)
    expect(sessionNews('working', 'done', carded)).toBe(false)
    expect(cardNews('working', 'done', {})).toBe(true)
    expect(sessionNews('working', 'blocked', carded)).toBe(false)
    expect(cardNews('working', 'blocked', {})).toBe(true)
  })
  it('não avisa do card quando a conversa dele já está aberta', () => {
    expect(onScreen('#/s/casa/s1', 'c1', 's1', undefined)).toBe(true)
    expect(onScreen('#/kanban/c1', 'c1', undefined)).toBe(true)
    expect(onScreen('#/s/casa/s2', 'c1', 's1', undefined, null)).toBe(false)
  })
  it('card avisa quando espera revisão ou publicação, é entregue ou falha; pausa e fila não', () => {
    for (const next of ['review', 'publish', 'delivered', 'error'] as const) expect(cardNews('working', next, {})).toBe(true)
    for (const next of ['queued', 'paused', 'working', 'offline'] as const) expect(cardNews('review', next, {})).toBe(false)
    expect(cardNews('working', 'interrupted', { stoppedBy: 'user' })).toBe(false)
    expect(cardNews(undefined, 'review', {})).toBe(true)
    expect(cardNews(undefined, 'delivered', {})).toBe(false)
  })
})
