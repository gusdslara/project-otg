import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import { keys } from '@/live/live'
import { enter, leave, pc, touchScreen } from '@/test/app'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'
import KanbanPage from './KanbanPage'

beforeEach(() => { touchScreen(); enter(pc()) })
afterEach(() => { leave(); vi.unstubAllGlobals() })

it('o quadro do celular junta os cards de todos os repositórios e move um deles pelo menu', async () => {
  const request = vi.spyOn(api, 'rootRequest').mockResolvedValue({} as never)
  const loja = { id: 'k1', name: 'Loja', enabled: true }, relay = { id: 'k2', name: 'Relay', enabled: true }
  mount(<KanbanPage />, '/kanban', queries => {
    queries.setQueryData(keys.board, { controls: { paused: false }, projects: [loja, relay], cards: [
      card({ id: 'c1', number: 1, title: 'Corrigir o frete', project: loja, version: 2 }), card({ id: 'c2', number: 2, title: 'Fila durável', project: relay, position: 2 }), card({ id: 'c3', number: 3, title: 'Tema escuro', project: loja, column: 'ideas' }),
    ] })
  })
  // A lista do celular é a única com abas: uma coluna por vez, no lugar das seis lado a lado.
  const phone = within(screen.getByRole('tablist', { name: 'Colunas' }).parentElement!)
  const shown = () => phone.getAllByRole('article').map(item => item.getAttribute('aria-label'))
  expect(shown()).toEqual(['#1 Corrigir o frete', '#2 Fila durável'])
  expect(phone.getByRole('article', { name: '#2 Fila durável' })).toHaveTextContent('Relay')
  await userEvent.click(phone.getByRole('tab', { name: /^Ideias/ }))
  expect(shown()).toEqual(['#3 Tema escuro'])
  await userEvent.click(phone.getByRole('tab', { name: /^A fazer/ }))
  await userEvent.click(within(phone.getByRole('article', { name: '#1 Corrigir o frete' })).getByRole('button', { name: /^Mover para/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: /^Ideias/ }))
  await waitFor(() => expect(request).toHaveBeenCalledWith(pc(), 'kanban/cards/c1/move', { column: 'ideas', before: null, version: 2 }, {}))
})
