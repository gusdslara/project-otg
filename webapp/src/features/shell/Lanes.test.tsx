import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { STUCK_WINDOW } from '@/features/inbox/model'
import { sessionView } from '@/features/sessions/view'
import { SITUATIONS } from '@/lib/situations'
import type { Session, Situation } from '@/lib/types'
import { keys } from '@/live/live'
import { enter, leave, pc } from '@/test/app'
import { session } from '@/test/helpers'
import { mount } from '@/test/render'
import { Lanes, lanes, type Seen } from './Lanes'

const NOW = Date.now()
const talk = (id: string, situation: Situation | NonNullable<Session['situation']>, age = 60_000, change: Partial<Session> = {}): Seen => {
  const row = { ...session({ id, title: id, situation: situation as Session['situation'], situationAt: NOW - age, updated: NOW - age, ...change }), pc: 'casa', pcName: 'Casa' }
  return { row, view: sessionView(row, {}) }
}
const ids = (items: Seen[]) => items.map(item => item.row.id)
beforeEach(() => localStorage.clear())
afterEach(() => leave())

it('toda conversa fica em um grupo, em qualquer estado: a que terminou não some', () => {
  const every = (Object.keys(SITUATIONS) as Situation[]).map(id => talk(id, id))
  const { espera, andamento, concluido } = lanes(every)
  expect(espera.length + andamento.length + concluido.length).toBe(every.length)
  expect(ids(concluido).sort()).toEqual(['delivered', 'done', 'idle'])
  expect(ids(andamento).sort()).toEqual(['offline', 'paused', 'queued', 'working'])
})
it('a que falhou ou parou não passa por concluída enquanto é recente; antiga, continua esperando', () => {
  const found = lanes([talk('nova', 'interrupted'), talk('falha', 'error'), talk('velha', 'error', STUCK_WINDOW + 60_000), talk('guardada', 'done', 0, { archived: true })])
  expect(ids(found.espera)).toEqual(['falha', 'velha', 'nova'])
  expect(ids(found.concluido)).toEqual([])
})
it('"Concluído" só depois da conferência: enquanto ela confere ou com algo em aberto, a barra diz o mesmo que o Kanban', () => {
  const check = (state: 'checking' | 'complete' | 'pending' | 'unsure', owner?: true) => ({ check: { state, items: ['Falta o push.'], at: NOW, ...(owner && { owner }) } })
  const found = lanes([talk('provada', 'done', 1, check('complete')), talk('conferindo', 'done', 2, check('checking')), talk('falta', 'done', 3, check('pending')), talk('dono', 'done', 4, check('pending', true)), talk('dispensada', 'done', 5, { ...check('pending'), dismissed: true })])
  expect(ids(found.concluido)).toEqual(['provada', 'dispensada'])
  expect(found.andamento.map(item => item.view.info.short)).toEqual(['Conferindo'])
  expect(found.espera.map(item => [item.view.info.short, item.view.text])).toEqual([['Falta terminar', 'Falta o push.'], ['Depende de você', 'Falta o push.']])
})
it('mostra as 8 mais recentes, com as fixadas antes, e o resto a pedido; fechar um grupo fica guardado', async () => {
  const items = Array.from({ length: 11 }, (_, i) => talk('c' + i, 'done', (i + 1) * 3_600_000, { pinned: i === 10 }))
  const first = mount(<Lanes items={items} loading={false} />)
  const done = () => within(screen.getByRole('group', { name: 'Concluído' }))
  const titles = () => done().queryAllByRole('link').map(item => item.getAttribute('href')!.split('/').at(-1)).filter(id => id!.startsWith('c'))
  expect(titles()).toEqual(['c10', 'c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6'])
  expect(done().getByText('há 2 h')).toBeVisible()
  await userEvent.click(done().getByRole('button', { name: 'Mostrar mais 3' }))
  expect(titles()).toHaveLength(11)
  await userEvent.click(done().getByRole('button', { name: /^Concluído/ }))
  expect(titles()).toEqual([])
  first.unmount()
  mount(<Lanes items={items} loading={false} />)
  expect(done().getByRole('button', { name: /^Concluído/ })).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByRole('button', { name: /^Espera você/ })).toHaveAttribute('aria-expanded', 'true')
})

it('cada conversa diz o projeto antes da máquina; a subagente vem logo abaixo da líder, leva até ela, e a líder lista a equipe', async () => {
  const items = [talk('mae', 'working', 50_000), talk('outra', 'working', 20_000), talk('filha', 'working', 10_000, { parent: 'mae' }), talk('orfa', 'working', 5_000, { parent: 'sumiu' })]
  expect(ids(lanes(items).andamento)).toEqual(['orfa', 'outra', 'mae', 'filha'])
  enter(pc())
  mount(<Lanes items={items} loading={false} />, '/', queries => {
    queries.setQueryData(keys.inventory('casa'), { machine: { id: 'casa', name: 'Casa' }, projects: [{ id: 'p1', name: 'Loja' }], pending: [], sessions: items.map(item => item.row) })
  })
  const line = (id: string) => screen.getAllByRole('link').find(item => item.getAttribute('href')!.endsWith('/' + id))!
  const rowOf = (id: string) => within(document.querySelector<HTMLElement>(`[data-row="${id}"]`)!)
  expect(rowOf('filha').getByRole('link', { name: 'Subagente de mae' })).toHaveAttribute('href', expect.stringMatching(/\/mae$/))
  expect(rowOf('orfa').getByText('Subagente')).toBeVisible()
  expect(rowOf('orfa').queryByRole('link', { name: /Subagente/ })).toBeNull()
  expect(rowOf('outra').queryByText(/Subagente/)).toBeNull()
  expect(line('mae').textContent).toMatch(/Loja.*Casa/)
  // A líder diz quantos são; um toque lista cada um, a um toque de abrir.
  expect(rowOf('outra').queryByRole('button', { name: /Subagentes de/ })).toBeNull()
  const team = rowOf('mae').getByRole('button', { name: 'Subagentes de mae: 1' })
  expect(team).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(team)
  expect(within(rowOf('mae').getByRole('list', { name: 'Subagentes de mae' })).getByRole('link', { name: /filha/ })).toHaveAttribute('href', expect.stringMatching(/\/filha$/))
})
it('um parentesco em círculo não esconde nenhuma conversa', () => {
  expect(ids(lanes([talk('a', 'done', 1, { parent: 'b' }), talk('b', 'done', 2, { parent: 'a' })]).concluido).sort()).toEqual(['a', 'b'])
})
