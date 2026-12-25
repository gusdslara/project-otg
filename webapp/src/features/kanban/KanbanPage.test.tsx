import { within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import type { Board } from '@/lib/types'
import { keys } from '@/live/live'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'
import KanbanPage from './KanbanPage'

beforeEach(() => {
  // O jsdom não mede nem rola nada: basta existir.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = () => {}
  access.set(current => ({ ...current, devices: [{ id: 'site', name: 'Site', prefix: '', token: 't' }] }))
})
afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(Element.prototype, 'scrollIntoView'); access.set(current => ({ ...current, devices: [] })) })

it('o quadro junta os cards de todos os repositórios, cada um na sua coluna; o filtro deixa só os de um projeto', () => {
  const loja = { id: 'loja', name: 'Loja' }, relay = { id: 'relay', name: 'Relay' }
  const board: Board = { projects: [loja, relay], controls: { paused: false }, cards: [
    card({ id: 'c1', number: 1, title: 'Página de preços', project: loja, column: 'todo' }), card({ id: 'c2', number: 2, title: 'Fila durável', project: relay, column: 'todo' }), card({ id: 'c3', number: 3, title: 'Reconectar sozinho', project: relay, column: 'coding' }),
  ] }
  const open = (route: string) => {
    const { container, unmount } = mount(<KanbanPage />, route, queries => { queries.setQueryData(keys.board, board) })
    const lane = (id: string) => within(container.querySelector<HTMLElement>('[data-column="' + id + '"]')!).queryAllByRole('article').map(item => item.getAttribute('data-card'))
    const shown = { todo: lane('todo'), coding: lane('coding') }
    unmount()
    return shown
  }
  expect(open('/kanban')).toEqual({ todo: ['1', '2'], coding: ['3'] })
  expect(open('/kanban?projeto=relay')).toEqual({ todo: ['2'], coding: ['3'] })
})
