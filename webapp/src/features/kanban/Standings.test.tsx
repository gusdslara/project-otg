import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import type { Board, Card, KanbanProject } from '@/lib/types'
import { keys } from '@/live/live'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'
import { BoardStanding, HomeStandings } from './Standings'

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))); access.set(current => ({ ...current, devices: [{ id: 'site', name: 'Site', prefix: '', token: 't' }] })) })
afterEach(() => { vi.unstubAllGlobals(); access.set(current => ({ ...current, devices: [] })) })
const project = (id: string, change: Partial<KanbanProject> = {}): KanbanProject => ({ id, name: id, host: 'casa', enabled: true, ...change })
const on = (id: string, change: Partial<Card>) => card({ id: 'c-' + id, project: { id, name: id }, ...change })
const board: Board = { controls: { paused: false }, projects: [project('Loja'), project('Relay', { host: 'vps' }), project('Site', { enabled: false })], cards: [on('Loja', { column: 'coding', situation: 'working' })] }

it('no quadro, vários projetos viram um resumo que abre a lista; com um só, a linha dele direto', async () => {
  const { unmount } = mount(<BoardStanding board={board} />)
  const area = screen.getByRole('region', { name: 'Andamento dos projetos' }), toggle = within(area).getByRole('button', { name: /Andamento dos projetos/ })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).toHaveTextContent('Andando1Fila vazia1')
  await userEvent.click(toggle)
  expect(within(area).getAllByRole('listitem').map(item => item.getAttribute('data-pace'))).toEqual(['moving', 'over'])
  unmount()
  mount(<BoardStanding board={board} project="Site" />)
  expect(screen.getByRole('status')).toHaveTextContent('A automação deste projeto está desligada: a IA não pega cards dele.')
  expect(screen.getByRole('button', { name: 'Configurar' })).toBeTruthy()
})
it('com a parada geral, ou sem nenhum projeto ligado, a faixa que já existe basta', () => {
  const { container, rerender } = mount(<BoardStanding board={{ ...board, controls: { paused: true } }} />)
  expect(container).toBeEmptyDOMElement()
  rerender(<></>)
  expect(mount(<BoardStanding board={{ ...board, projects: [project('Site', { enabled: false })] }} />).container).toBeEmptyDOMElement()
})
it('no Painel, só os projetos da máquina escolhida, e nada quando a automação não toca nenhum', () => {
  const seed = (data: Board) => (queries: { setQueryData(key: readonly unknown[], data: unknown): unknown }) => { queries.setQueryData(keys.board, data) }
  const { unmount } = mount(<HomeStandings pc="vps" />, '/', seed(board))
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByRole('listitem')).toHaveTextContent('RelayFila vaziaA fila acabou: não há card em A fazer.Novo card')
  unmount()
  expect(mount(<HomeStandings />, '/', seed({ ...board, projects: [project('Site', { enabled: false })], cards: [] })).container).toBeEmptyDOMElement()
})
