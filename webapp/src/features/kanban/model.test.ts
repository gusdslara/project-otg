import { describe, expect, it } from 'vitest'
import { card } from '@/test/helpers'
import type { Column } from '@/lib/types'
import { canMove, cardUrl, domainOk, moveBlocked, moveTargets, nameOk, placeCard, sortCards } from './model'

const targets = (change: Parameters<typeof card>[0]) => moveTargets(card(change)).map(c => c.id)
describe('movimentos permitidos a pessoas', () => {
  it.each<[Column, Column[]]>([['ideas', ['todo']], ['todo', ['ideas']], ['ready', ['ideas', 'todo', 'review']], ['review', ['ideas', 'todo']], ['delivered', ['ideas']]])('de %s', (column, expected) => {
    expect(targets({ column })).toEqual(expected)
  })
  it('um card em execução precisa ser pausado antes de voltar para Ideias', () => {
    expect(targets({ column: 'coding', stage: 'coding' })).toEqual([])
    expect(targets({ column: 'coding', stage: 'coding', flag: 'paused' })).toEqual(['ideas'])
    expect(moveBlocked(card({ column: 'coding', stage: 'coding' }), 'ideas')).toMatch(/Pause/)
  })
  it('só a automação põe cards em Programando, Pronto e Entregue', () => {
    for (const to of ['coding', 'ready', 'delivered'] as const) for (const column of ['ideas', 'todo', 'review'] as const) expect(canMove(card({ column }), to)).toBe(false)
  })
  it('com pendência não vai para Review, e mesclado não volta para A fazer', () => {
    expect(canMove(card({ column: 'ready', flag: 'needs_you' }), 'review')).toBe(false)
    expect(canMove(card({ column: 'review', pr: { number: 1, url: 'https://x.y', state: 'merged' } }), 'todo')).toBe(false)
  })
})
it('coloca o card antes do alvo ou no fim', () => {
  const cards = [card({ id: 'a', position: 1 }), card({ id: 'b', position: 2 }), card({ id: 'c', column: 'ideas', position: 1 })]
  const order = (before?: string) => sortCards(placeCard(cards, 'c', 'todo', before)).filter(c => c.column === 'todo').map(c => c.id)
  expect(order('b')).toEqual(['a', 'c', 'b'])
  expect(order('a')).toEqual(['c', 'a', 'b'])
  expect(order()).toEqual(['a', 'b', 'c'])
})
it('o endereço da publicação vem antes do endereço do projeto', () => {
  expect(cardUrl(card({ url: 'https://projeto.com', deployment: { state: 'published', url: 'https://no-ar.com' } }))).toBe('https://no-ar.com')
})
it('valida domínio e nome', () => {
  expect(domainOk('exemplo.com.br')).toBe(true); expect(domainOk('sem-ponto')).toBe(false); expect(domainOk('https://x.com')).toBe(false)
  expect(nameOk('@')).toBe(true); expect(nameOk('meu-app')).toBe(true); expect(nameOk('-x')).toBe(false); expect(nameOk('a b')).toBe(false)
})
