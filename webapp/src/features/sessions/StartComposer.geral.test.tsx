import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import { ROLES } from '@/lib/contract'
import type { Inventory, Session } from '@/lib/types'
import { forgetUploads } from '@/features/uploads/uploads'
import { keys } from '@/live/live'
import { enter, inventory, leave, pc } from '@/test/app'
import { session } from '@/test/helpers'
import { listMachines, machine, stopped } from '@/test/machines'
import { mount } from '@/test/render'
import * as access from '@/features/auth/access'
import { createStore, type Store } from '@/lib/store'
import { StartComposer } from './StartComposer'

const vps = pc('vps', 'vps-dev'), casa = pc(), fora = pc('fora', 'Antiga')
const agents = (claude = true): Inventory['agents'] => [{ id: 'claude', name: 'Claude Code', available: true, capabilities: { ready: claude, reason: claude ? null : 'Entre no Claude Code nesta máquina para usar.', modes: ['default'], attachments: ['image', 'video', 'audio', 'file'], questions: true, plan: true, cards: { coder: true, reviewer: true } } }]
const up = { link: 'live', lastSync: 1 }, down = { link: 'offline', lastSync: 0, error: 'sem conexão' }
const links = new Map<string, Store<object>>()
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear()
  enter(casa, vps, fora)
  for (const id of ['casa', 'vps', 'fora']) links.set(id, createStore<object>(id === 'fora' ? down : up))
  vi.spyOn(access, 'liveFor').mockImplementation(id => ({ device: [casa, vps, fora].find(item => item.id === id), skew: 0, on: () => () => {}, status: links.get(id) }) as never)
})
afterEach(() => { leave(); forgetUploads() })
const seed = (change: { sessions?: Session[]; claude?: boolean; can?: typeof ROLES.admin.can } = {}) => (queries: QueryClient) => {
  const can = (change.can ?? ROLES.admin.can).slice()
  listMachines(queries, [machine({ id: 'casa', name: 'Casa', can }), machine({ id: 'vps', name: 'vps-dev', can }), machine({ id: 'fora', name: 'Antiga', state: 'offline', can })], ['casa', 'vps', 'fora'])
  queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3, agents: agents(change.claude), projects: [{ id: 'p1', name: 'Loja' }, { id: 'p2', name: 'Relay' }], sessions: change.sessions ?? [] }))
  queries.setQueryData(keys.inventory('vps'), inventory({ protocol: 3, agents: agents(), projects: [{ id: 'p3', name: 'Site' }] }, vps))
}
const where = () => screen.getByRole('combobox', { name: 'Onde' })
const choose = async (name: string | RegExp, group?: RegExp) => { await userEvent.click(where()); await userEvent.click(within(group ? screen.getByRole('group', { name: group }) : screen.getByRole('listbox', { name: 'Onde' })).getByRole('option', { name })) }

it('conversa geral vai para a máquina escolhida, sem projeto, e a tela diz que não vira card', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ session: { id: 'nova' } } as never)
  const onStarted = vi.fn()
  mount(<StartComposer general onStarted={onStarted} />, '/', seed())
  await choose('Conversa geral', /vps-dev/)
  expect(where()).toHaveDisplayValue('Conversa geral em vps-dev')
  expect(screen.getByText('Conversa geral: não vira card. Fica em Sessões, em Gerais.')).toBeVisible()
  await userEvent.type(screen.getByRole('textbox', { name: 'O que você quer fazer?' }), 'Confira o swap')
  await userEvent.click(screen.getByRole('button', { name: 'Iniciar conversa' }))
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('vps', 'nova'))
  expect(request).toHaveBeenCalledWith(vps, 'start', expect.objectContaining({ kind: 'general', text: 'Confira o swap' }), { patience: 120_000 })
  expect(request.mock.calls.find(call => call[1] === 'start')![2]).not.toHaveProperty('project')
})
it('o último destino é lembrado separado para geral e para projeto', async () => {
  const first = mount(<StartComposer onStarted={vi.fn()} />, '/', seed())
  await choose('Site')
  await userEvent.click(screen.getByRole('tab', { name: 'Geral' }))
  await choose('Conversa geral', /Casa/)
  first.unmount()
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed())
  expect(where()).toHaveDisplayValue('Site · vps-dev')
  await userEvent.click(screen.getByRole('tab', { name: 'Geral' }))
  expect(where()).toHaveDisplayValue('Conversa geral em Casa')
  await userEvent.click(screen.getByRole('tab', { name: 'Projeto' }))
  expect(where()).toHaveDisplayValue('Site · vps-dev')
})
it('a máquina sem conexão aparece desligada, com o motivo', async () => {
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed())
  await userEvent.click(where())
  const off = within(screen.getByRole('group', { name: /Antiga/ })).getByRole('option')
  expect(off).toHaveAttribute('aria-disabled', 'true')
  expect(off).toHaveTextContent('Sem conexão com esta máquina agora.')
  // As setas passam só pelo que dá para escolher, e o Esc fecha a lista.
  await userEvent.keyboard('{ArrowUp}{ArrowUp}{Enter}')
  expect(where()).toHaveDisplayValue('Site · vps-dev')
  await userEvent.click(where())
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('listbox', { name: 'Onde' })).toBeNull()
})
it('a máquina parada pelo provedor não é chamada de sem conexão', () => {
  mount(<StartComposer pc="fora" general onStarted={vi.fn()} />, '/', queries => { seed()(queries); listMachines(queries, [machine({ id: 'casa', name: 'Casa' }), machine({ id: 'vps', name: 'vps-dev' }), stopped({ id: 'fora', name: 'Antiga' })], ['casa', 'vps', 'fora']) })
  expect(screen.getByText('Antiga: Esta máquina não está ligada agora.')).toBeVisible()
})
it('pedida numa máquina sem conexão, a conversa não vai calada para outra', () => {
  mount(<StartComposer pc="fora" general onStarted={vi.fn()} />, '/', seed())
  expect(screen.getByText('Antiga: Sem conexão com esta máquina agora.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Iniciar conversa' })).toBeDisabled()
})
it('sem conversa geral ainda há três sugestões, que só preenchem o campo', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({} as never)
  const first = mount(<StartComposer general onStarted={vi.fn()} />, '/', seed())
  await userEvent.click(within(screen.getByRole('group', { name: 'Sugestões' })).getByRole('button', { name: 'Configurar swap' }))
  expect(screen.getByRole('textbox', { name: 'O que você quer fazer?' })).toHaveValue('Configurar swap')
  expect(request).not.toHaveBeenCalledWith(expect.anything(), 'start', expect.anything(), expect.anything())
  first.unmount()
  mount(<StartComposer general onStarted={vi.fn()} />, '/', seed({ sessions: [session({ id: 'g', kind: 'general' })] }))
  expect(screen.queryByRole('group', { name: 'Sugestões' })).toBeNull()
})
it('agente sem login aparece desligado, com o motivo e o caminho para conectar', async () => {
  const onLeave = vi.fn()
  mount(<StartComposer pc="casa" onStarted={vi.fn()} onLeave={onLeave} />, '/', seed({ claude: false }))
  await userEvent.click(screen.getByRole('button', { name: /^Agente: / }))
  const claude = await screen.findByRole('menuitemcheckbox', { name: /Claude Code/ })
  expect(claude).toHaveAttribute('aria-disabled', 'true')
  expect(claude).toHaveTextContent('Entre no Claude Code nesta máquina para usar.')
  await userEvent.click(screen.getByRole('menuitem', { name: 'Conectar Claude' }))
  expect(onLeave).toHaveBeenCalled()
})
it('quem não pode abrir conversa geral não vê essa escolha', async () => {
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed({ can: ROLES.admin.can.filter(item => item !== 'sessions.general') }))
  expect(screen.queryByRole('tablist', { name: 'Tipo de conversa' })).toBeNull()
  await userEvent.click(where())
  expect(screen.queryByRole('option', { name: 'Conversa geral' })).toBeNull()
})

const field = () => screen.getByRole('textbox', { name: 'O que você quer fazer?' })
const send = () => screen.getByRole('button', { name: 'Iniciar conversa' })
/** A conexão de uma máquina cai ou volta com a Nova aberta. */
const link = (id: string, state: object) => act(async () => { links.get(id)!.set(state) })
it.each<[string, () => Promise<void>]>([
  ['escolhido', async () => { await choose('Loja'); await userEvent.type(field(), 'apague o banco de testes') }],
  ['automático, com texto', async () => { await userEvent.type(field(), 'apague o banco de testes') }],
])('a máquina do projeto %s cai no meio da digitação: o destino fica, com o motivo, e nada vai para outra', async (_name, write) => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ session: { id: 'nova' } } as never)
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed())
  await write()
  expect(where()).toHaveDisplayValue('Loja · Casa')
  await link('casa', down)
  expect(where()).toHaveDisplayValue('Loja · Casa')
  expect(screen.getByText('Casa: Sem conexão com esta máquina agora.')).toBeVisible()
  expect(send()).toBeDisabled()
  await userEvent.type(field(), ' e recrie{Control>}{Enter}{/Control}')
  expect(request).not.toHaveBeenCalledWith(expect.anything(), 'start', expect.anything(), expect.anything())
  // Voltou: segue para onde ia, com o texto inteiro.
  await link('casa', up)
  await userEvent.click(send())
  await waitFor(() => expect(request).toHaveBeenCalledWith(casa, 'start', expect.objectContaining({ project: 'p1', text: 'apague o banco de testes e recrie' }), { patience: 120_000 }))
})
it('a máquina da conversa geral automática cai no meio da digitação: o destino fica, e outra só por escolha', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ session: { id: 'nova' } } as never)
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed())
  await userEvent.click(screen.getByRole('tab', { name: 'Geral' }))
  await userEvent.type(field(), 'limpe o disco')
  expect(where()).toHaveDisplayValue('Conversa geral em Casa')
  await link('casa', down)
  expect(where()).toHaveDisplayValue('Conversa geral em Casa')
  expect(send()).toBeDisabled()
  await choose('Conversa geral', /vps-dev/)
  await userEvent.click(send())
  await waitFor(() => expect(request).toHaveBeenCalledWith(vps, 'start', expect.objectContaining({ kind: 'general', text: 'limpe o disco' }), { patience: 120_000 }))
})
it('sem nenhum outro projeto no ar, a queda não troca o projeto por conversa geral', async () => {
  mount(<StartComposer onStarted={vi.fn()} />, '/', queries => { seed()(queries); queries.setQueryData(keys.inventory('vps'), inventory({ protocol: 3, agents: agents(), projects: [] }, vps)) })
  await userEvent.type(field(), 'rode os testes')
  await link('casa', down)
  expect(screen.getByRole('tab', { name: 'Projeto' })).toHaveAttribute('aria-selected', 'true')
  expect(where()).toHaveDisplayValue('Loja · Casa')
  expect(send()).toBeDisabled()
})
it('só com um anexo o destino também fica; com o campo vazio, a escolha automática segue as máquinas no ar', async () => {
  vi.spyOn(api, 'request').mockImplementation(() => new Promise(() => {}))
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed())
  await link('casa', down)
  expect(where()).toHaveDisplayValue('Site · vps-dev')
  await userEvent.upload(screen.getByLabelText('Escolher arquivos'), new File(['x'], 'log.txt', { type: 'text/plain' }))
  await link('vps', down)
  expect(where()).toHaveDisplayValue('Site · vps-dev')
  expect(send()).toBeDisabled()
})
it('pedido um projeto de máquina sem conexão, ou que sumiu dela, a conversa espera em vez de ir para outro', async () => {
  const first = mount(<StartComposer pc="fora" project="p9" text="oi" onStarted={vi.fn()} />, '/', seed())
  expect(screen.getByText('Antiga: Sem conexão com esta máquina agora.')).toBeVisible()
  expect(send()).toBeDisabled()
  first.unmount()
  const { queries } = mount(<StartComposer onStarted={vi.fn()} />, '/', seed())
  await choose('Relay')
  await act(async () => { queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3, agents: agents(), projects: [{ id: 'p1', name: 'Loja' }] })); await new Promise(resolve => setTimeout(resolve, 5)) })
  expect(where()).toHaveDisplayValue('Relay · Casa')
  expect(screen.getByText('Relay: este projeto não está mais nesta máquina.')).toBeVisible()
  expect(send()).toBeDisabled()
})
