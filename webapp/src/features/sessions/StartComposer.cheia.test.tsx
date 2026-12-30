import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import { forgetUploads } from '@/features/uploads/uploads'
import * as api from '@/lib/api'
import { createStore } from '@/lib/store'
import type { Inventory } from '@/lib/types'
import { keys } from '@/live/live'
import { enter, inventory, leave, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import type { ResourcesBrief } from '../../../../shared/resources'
import { StartComposer } from './StartComposer'

const vps = pc('vps', 'vps-dev'), casa = pc(), all = [casa, vps]
const agents = (ready = true): Inventory['agents'] => [{ id: 'claude', name: 'Claude Code', available: true, capabilities: { ready, reason: ready ? null : 'Entre no Claude Code nesta máquina para usar.', modes: ['default'], attachments: ['image'], questions: true } }] as never
const free: ResourcesBrief = { level: 'ok', why: [], held: 0, full: false, move: true }, full: ResourcesBrief = { level: 'tight', why: ['ram'], held: 1, full: true, move: true }
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); enter(...all)
  localStorage.setItem('otg-last-project', 'casa|p1')
  const up = createStore<object>({ link: 'live', lastSync: 1 })
  vi.spyOn(access, 'liveFor').mockImplementation(id => ({ device: all.find(item => item.id === id), skew: 0, on: () => () => {}, status: up }) as never)
})
afterEach(() => { leave(); forgetUploads() })
const seed = (change: { here?: ResourcesBrief; there?: ResourcesBrief; ready?: boolean; repo?: string } = {}) => (queries: QueryClient) => {
  listMachines(queries, [machine({ id: 'casa', name: 'Casa' }), machine({ id: 'vps', name: 'vps-dev' })], ['casa', 'vps'])
  queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3, agents: agents(), resources: change.here ?? full, projects: [{ id: 'p1', name: 'Loja', repos: ['exemplo/loja'] }] }))
  queries.setQueryData(keys.inventory('vps'), inventory({ protocol: 3, agents: agents(change.ready), resources: change.there ?? free, projects: [{ id: 'p9', name: 'loja-web', repos: [change.repo ?? 'Exemplo/Loja'] }] }, vps))
}
const answer = (files: object[] = []) => vi.spyOn(api, 'request').mockImplementation((async (_device: unknown, path: string) => path === 'git' ? { branch: 'main', ahead: 0, behind: 0, files } : { session: { id: 'nova' } }) as never)
const send = async () => { await userEvent.type(screen.getByRole('textbox', { name: 'O que você quer fazer?' }), 'Corrija o frete'); await userEvent.click(screen.getByRole('button', { name: 'Iniciar conversa' })) }
const notice = () => screen.queryByText(/está cheia: este pedido vai para/)

it('com a máquina cheia, o pedido vai sozinho para outra que tem o mesmo projeto, e a tela avisa antes', async () => {
  const request = answer([{ path: 'a.ts' }]), onStarted = vi.fn()
  mount(<StartComposer onStarted={onStarted} />, '/', seed())
  expect(notice()).toHaveTextContent(/ vai para .*vps-dev/)
  expect(await screen.findByText(/ainda não foram enviadas ao repositório não vão junto/)).toBeVisible()
  await send()
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('vps', 'nova'))
  expect(request).toHaveBeenCalledWith(vps, 'start', expect.objectContaining({ project: 'p9', text: 'Corrija o frete', moved: expect.any(String) }), { patience: 120_000 })
  // O lugar de costume continua sendo o de antes.
  expect(localStorage.getItem('otg-last-project')).toBe('casa|p1')
})
it('a pessoa pode ficar na máquina cheia, e o pedido espera a vez nela', async () => {
  const request = answer(), onStarted = vi.fn()
  mount(<StartComposer onStarted={onStarted} />, '/', seed())
  await userEvent.click(screen.getByRole('button', { name: /^Ficar em / }))
  expect(notice()).toBeNull()
  await send()
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('casa', 'nova'))
  expect(request.mock.calls.find(call => call[1] === 'start')![2]).not.toHaveProperty('moved')
})
it.each([
  ['a máquina tem folga', { here: free }], ['ela não deixa mandar para outra', { here: { ...full, move: false } }], ['a outra também está cheia', { there: full }],
  ['o agente não está pronto na outra', { ready: false }], ['a outra não tem o projeto', { repo: 'exemplo/outro' }],
])('o pedido fica onde está quando %s', async (_why, change) => {
  answer()
  const onStarted = vi.fn()
  mount(<StartComposer onStarted={onStarted} />, '/', seed(change))
  expect(notice()).toBeNull()
  await send()
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('casa', 'nova'))
})
