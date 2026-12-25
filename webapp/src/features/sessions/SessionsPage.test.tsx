import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { access } from '@/features/auth/access'
import type { Inventory, Session } from '@/lib/types'
import { keys } from '@/live/live'
import { session } from '@/test/helpers'
import { mount } from '@/test/render'
import { SessionsPage } from './SessionsPage'

const inventory = (id: string, name: string, sessions: Session[]): Inventory => ({ machine: { id, name }, projects: [{ id: 'p1', name: 'Loja' }], pending: [], sessions })
beforeEach(() => { access.set(current => ({ ...current, devices: ['casa', 'notebook'].map(id => ({ id, name: id, prefix: '/pc/' + id, token: 't' })) })) })
afterEach(() => { access.set(current => ({ ...current, devices: [] })) })
const open = () => mount(<SessionsPage />, '/sessoes', queries => {
  queries.setQueryData(keys.inventory('casa'), inventory('casa', 'Desktop de casa', [
    session({ id: 's1', title: 'Corrigir a fila', agent: 'claude', updated: 5 }),
    session({ id: 's2', title: 'Trocar a galeria', agent: 'antigravity', status: 'pronta', updated: 4 }),
    // Abertas direto no PC: uma ainda no terminal e outra só no histórico.
    session({ id: 's3', title: 'Aberta no terminal', agent: 'claude', external: true, status: 'ativa fora do OTG', updated: 3 }),
    session({ id: 's4', title: 'Feita na IDE', agent: 'codex', external: true, status: 'histórico', updated: 2 }),
  ]))
  queries.setQueryData(keys.inventory('notebook'), inventory('notebook', 'Notebook', [session({ id: 's5', title: 'Revisar o relay', agent: 'codex', status: 'pronta', updated: 1 })]))
})

it('a lista traz as conversas de Claude, Antigravity e Codex de todos os PCs, abertas pelo OTG ou direto no PC', () => {
  open()
  for (const [title, pc, id] of [['Corrigir a fila', 'casa', 's1'], ['Trocar a galeria', 'casa', 's2'], ['Aberta no terminal', 'casa', 's3'], ['Feita na IDE', 'casa', 's4'], ['Revisar o relay', 'notebook', 's5']])
    expect(screen.getByText(title!).closest('a')).toHaveAttribute('href', '/s/' + pc + '/' + id)
  expect(screen.getByText('5 conversas em 2 PCs online')).toBeVisible()
  expect(within(screen.getByRole('tablist', { name: 'Agente' })).getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Todas', 'Claude', 'Antigravity', 'Codex'])
})
it('escolher um agente mostra só as conversas dele', async () => {
  open()
  await userEvent.click(screen.getByRole('tab', { name: 'Codex' }))
  expect(screen.getByText('Feita na IDE')).toBeVisible()
  expect(screen.getByText('Revisar o relay')).toBeVisible()
  expect(screen.queryByText('Corrigir a fila')).toBeNull()
})
