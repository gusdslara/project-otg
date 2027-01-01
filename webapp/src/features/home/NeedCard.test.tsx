import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InboxItem } from '@/features/inbox/model'
import { sessionView } from '@/features/sessions/view'
import type { Card, Session } from '@/lib/types'
import { enter, leave, online, pc } from '@/test/app'
import { card, session } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { NeedCard } from './NeedCard'

beforeEach(() => { enter(pc('casa')); online(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))) })
afterEach(() => { cleanup(); leave(); vi.unstubAllGlobals() })

/** As respostas do cartão, na ordem, com a que está em destaque marcada. */
const answers = (item: InboxItem) => {
  cleanup()
  const { container } = mount(<NeedCard item={item} />, '/', queries => listMachines(queries, [machine({ id: 'casa' })]))
  const box = within(container.querySelector<HTMLElement>('[data-need] > div:last-child')!)
  return [...box.queryAllByRole('link'), ...box.queryAllByRole('button')]
    .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    .map(item => (item.classList.contains('bg-accent') ? '*' : '') + item.textContent)
}
const talk = (change: Partial<Session>): InboxItem => {
  const row = { ...session(change), pc: 'casa', pcName: 'Casa' }, view = sessionView(row, {})
  return { kind: 'session', key: 's', situation: view.situation, at: 1, row, view }
}
const tile = (situation: Card['situation'], change: Partial<Card>): InboxItem => ({ kind: 'card', key: 'c', situation: situation!, at: 1, card: card({ situation, session: { host: 'casa', id: 's1' }, ...change }) })

it('a conversa que parou só pergunta se terminou: abrir vem em destaque, concluir ao lado, e nada de tentar de novo', () => {
  for (const item of [
    talk({ status: 'erro', situation: 'error' }), talk({ status: 'erro', situation: 'blocked' }),
    talk({ status: 'pronta', situation: 'done', check: { state: 'pending', items: ['Falta o push.'], at: 1 } }),
  ]) expect(answers(item)).toEqual(['*Abrir conversa', 'Concluir'])
  expect(answers(tile('error', { origin: 'session' }))).toEqual(['*Abrir conversa', 'Concluir', 'Abrir o card'])
  expect(screen.getByRole('link', { name: 'Abrir conversa' })).toHaveAttribute('href', '#/s/casa/s1')
})
it('pergunta e card que falhou no quadro levam à conversa; sem conversa, ao card', () => {
  expect(answers(tile('question', { origin: 'session' }))).toEqual(['*Abrir conversa', 'Abrir o card'])
  expect(answers(tile('error', { origin: 'board', flag: 'failed' }))).toEqual(['*Abrir conversa', 'Abrir o card'])
  expect(answers(tile('error', { origin: 'board', flag: 'failed', session: undefined }))).toEqual(['*Abrir o card'])
  expect(answers(tile('review', { origin: 'board' }))).toEqual(['*Abrir o card', 'Abrir conversa'])
})
it('o pedido de mudança tem o nome de onde está', () => {
  const at = (url: string) => answers(tile('review', { origin: 'board', pr: { number: 7, url, state: 'open' } }))
  expect(at('https://github.com/x/y/pull/7')).toEqual(['*Abrir o card', 'Abrir o PR', 'Abrir conversa'])
  expect(at('https://gitlab.com/x/y/-/merge_requests/7')).toEqual(['*Abrir o card', 'Abrir o MR', 'Abrir conversa'])
})
