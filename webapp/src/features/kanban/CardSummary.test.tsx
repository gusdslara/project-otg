import { screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import * as hooks from '@/live/hooks'
import type { Fleet, PendingRow } from '@/live/hooks'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'
import { CardRequests } from './CardSummary'

const request: PendingRow = { id: 'pd-1', session: 's-perm', pc: 'casa', kind: 'permission', title: 'Executar comando', summary: 'bun run migrate', options: [{ id: 'allow', label: 'Permitir', kind: 'once' }, { id: 'deny', label: 'Negar', kind: 'deny' }] }
const fleet = (offline: string[]): Fleet => ({ devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }], inventories: new Map(), offline: new Set(offline), sessions: [], pending: [request], projects: [], loading: false, hidden: 0 })
const asking = card({ id: 'c6', situation: 'permission', flag: 'needs_you', hold: 'pending', session: { host: 'casa', id: 's-perm' } })

it('no card, com o PC desligado, o pedido fica sem botões ativos e diz quando dá para responder', () => {
  vi.spyOn(hooks, 'useFleet').mockReturnValue(fleet(['casa']))
  mount(<CardRequests card={asking} />)
  expect(screen.getByRole('button', { name: 'Permitir' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Negar' })).toBeDisabled()
  expect(screen.getByRole('status')).toHaveTextContent('O PC está desligado. Dá para responder quando ele ligar.')
  // Nada promete que a resposta dada agora chega depois: ela não seria nem enviada.
  expect(screen.queryByText(/a resposta só chega quando ele voltar/)).toBeNull()
})
it('com o PC ligado o pedido do card continua respondível ali mesmo', () => {
  vi.spyOn(hooks, 'useFleet').mockReturnValue(fleet([]))
  mount(<CardRequests card={asking} />)
  expect(screen.getByRole('button', { name: 'Permitir' })).toBeEnabled()
  expect(screen.queryByRole('status')).toBeNull()
})
