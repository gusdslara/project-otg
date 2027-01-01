import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import { forgetUploads } from '@/features/uploads/uploads'
import * as api from '@/lib/api'
import type { Machine } from '@/lib/contract'
import { createStore } from '@/lib/store'
import type { Inventory } from '@/lib/types'
import { keys } from '@/live/live'
import { enter, inventory, leave, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import type { ResourcesBrief } from '../../../../shared/resources'
import { StartComposer } from './StartComposer'

const casa = pc('casa', 'VPS (Dev)'), prod = pc('prod', 'VPS (Prod)'), all = [casa, prod]
const agents = [{ id: 'claude', name: 'Claude Code', available: true, capabilities: { ready: true, reason: null, modes: ['default'], attachments: ['image'], questions: true } }] as unknown as Inventory['agents']
const able = { cloneStart: { ready: true, reason: null } } as Inventory['capabilities']
/** A VPS (Dev) está fora do ar; power, quando o painel guarda pedidos para ela. */
let down = false, power: Machine['power']
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); enter(...all)
  down = false; power = undefined
  const up = createStore<object>({ link: 'live', lastSync: 1 }), out = createStore<object>({ link: 'offline', lastSync: 0, error: 'sem conexão' })
  vi.spyOn(access, 'liveFor').mockImplementation(id => ({ device: all.find(item => item.id === id), skew: 0, on: () => () => {}, status: down && id === 'casa' ? out : up }) as never)
})
afterEach(() => { leave(); forgetUploads() })
const seed = (capabilities: Inventory['capabilities'] = able, resources?: { casa: ResourcesBrief; prod: ResourcesBrief }) => (queries: QueryClient) => {
  listMachines(queries, [machine({ id: 'casa', name: 'VPS (Dev)', ...(down ? { state: 'offline' as const, power } : {}) }), machine({ id: 'prod', name: 'VPS (Prod)' })], ['casa', 'prod'])
  queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3, agents, capabilities, ...(resources ? { resources: resources.casa } : {}), projects: [{ id: 'otg', name: 'Project OTG', repos: ['exemplo/project-otg'] }, { id: 'naval', name: 'batalha-naval', repos: ['exemplo/batalha-naval'] }, { id: 'solto', name: 'Rascunhos', repos: [] }] }, casa))
  queries.setQueryData(keys.inventory('prod'), inventory({ protocol: 3, agents, capabilities, ...(resources ? { resources: resources.prod } : {}), projects: [{ id: 'otg-1', name: 'project-otg', repos: ['Exemplo/project-otg'] }] }, prod))
}
const field = (name: string) => screen.getByRole('combobox', { name })
const choose = async (name: 'Projeto' | 'Máquina', option: string) => { await userEvent.click(field(name)); await userEvent.click(within(screen.getByRole('listbox', { name })).getByRole('option', { name: option })) }
const send = async () => { await userEvent.type(screen.getByRole('textbox', { name: 'O que você quer fazer?' }), 'Corrija o som'); await userEvent.click(screen.getByRole('button', { name: 'Iniciar conversa' })) }

it('o mesmo repositório em duas máquinas é um projeto só, com um nome só, e a máquina se escolhe à parte', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ session: { id: 'nova' } } as never), onStarted = vi.fn()
  mount(<StartComposer onStarted={onStarted} />, '/', seed())
  await userEvent.click(field('Projeto'))
  expect(screen.getAllByRole('option').map(item => item.getAttribute('aria-label'))).toEqual(['batalha-naval', 'project-otg', 'Rascunhos'])
  await userEvent.click(screen.getByRole('option', { name: 'project-otg' }))
  await choose('Máquina', 'VPS (Prod)')
  expect([field('Projeto'), field('Máquina')].map(item => (item as HTMLInputElement).value)).toEqual(['project-otg', 'VPS (Prod)'])
  expect(screen.queryByText(/ainda não está em/)).toBeNull()
  await send()
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('prod', 'nova'))
  expect(request).toHaveBeenCalledWith(prod, 'start', expect.objectContaining({ project: 'otg-1' }), { patience: 120_000 })
})
it('na máquina que não tem o projeto, ele é baixado e a conversa abre quando a máquina a começa', async () => {
  const steps = [{ what: { text: 'Baixar o repositório' }, state: 'running' }], task = { id: 't-1', op: 'project.clone', machine: 'prod', owner: null, title: { text: 'Preparar {{name}} e começar', params: { name: 'batalha-naval' } }, state: 'running', steps, startedAt: 1 }
  let begun = false
  const request = vi.spyOn(api, 'request').mockImplementation((async (_device: unknown, path: string) => path === 'projects' ? { task } : path === 'tasks/t-1' ? { ...task, output: '', ...(begun ? { state: 'done', session: 'nova' } : {}) } : {}) as never), onStarted = vi.fn()
  mount(<StartComposer onStarted={onStarted} />, '/', seed())
  // Escolher o projeto leva para onde ele já está, mesmo com outra máquina em uso. Só escolhendo a máquina ele é baixado nela.
  await choose('Projeto', 'project-otg'); await choose('Máquina', 'VPS (Prod)'); await choose('Projeto', 'batalha-naval')
  expect(field('Máquina')).toHaveDisplayValue('VPS (Dev)')
  await choose('Máquina', 'VPS (Prod)')
  expect(field('Máquina')).toHaveDisplayValue('VPS (Prod)')
  expect(screen.getByText(/^batalha-naval ainda não está em VPS \(Prod\)\./)).toBeVisible()
  await send()
  expect(await screen.findByText('Baixar o repositório')).toBeVisible()
  const [, , body] = request.mock.calls.find(call => call[1] === 'projects')!
  expect(body).toMatchObject({ action: 'clone', repo: 'exemplo/batalha-naval', start: { agent: 'claude', text: 'Corrija o som' } })
  expect(request.mock.calls.some(call => call[1] === 'start')).toBe(false)
  expect(onStarted).not.toHaveBeenCalled()
  begun = true
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('prod', 'nova'), { timeout: 5000 })
})
it('se não deu para baixar, o motivo aparece e o texto volta para o campo', async () => {
  const task = { id: 't-2', op: 'project.clone', machine: 'prod', owner: null, title: { text: 'Preparar {{name}} e começar', params: { name: 'batalha-naval' } }, state: 'failed', steps: [], startedAt: 1, error: { text: 'Sem acesso ao repositório.' } }
  vi.spyOn(api, 'request').mockImplementation((async (_device: unknown, path: string) => path === 'projects' ? { task } : path === 'tasks/t-2' ? { ...task, output: '' } : {}) as never)
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed())
  await choose('Projeto', 'batalha-naval'); await choose('Máquina', 'VPS (Prod)')
  await send()
  expect(await screen.findByRole('alert')).toHaveTextContent('Sem acesso ao repositório.')
  await userEvent.click(screen.getByRole('button', { name: 'Voltar o texto para o campo' }))
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'O que você quer fazer?' })).toHaveValue('Corrija o som'))
})
it.each([
  ['sem repositório', 'Rascunhos', able, 'O projeto não está aqui e não tem repositório no GitHub nem no GitLab para baixar.'],
  ['com o OTG antigo nela', 'batalha-naval', {} as Inventory['capabilities'], 'Atualize o OTG desta máquina para usar.'],
])('%s, a outra máquina aparece desligada, com o motivo', async (_why, project, capabilities, reason) => {
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed(capabilities))
  await choose('Projeto', project)
  await userEvent.click(field('Máquina'))
  const option = screen.getByRole('option', { name: 'VPS (Prod)' })
  expect(option).toHaveAttribute('aria-disabled', 'true')
  expect(option).toHaveTextContent(reason)
})

const full: ResourcesBrief = { level: 'tight', why: ['ram'], held: 2, full: true, move: true }, free: ResourcesBrief = { level: 'ok', why: [], held: 0, full: false, move: true }
it('com a máquina cheia e o projeto só nela, o pedido vai para a que tem folga e pode baixá-lo, a tela avisa, e dá para ficar', async () => {
  const task = { id: 't-3', op: 'project.clone', machine: 'prod', owner: null, title: { text: 'Preparar {{name}} e começar', params: { name: 'batalha-naval' } }, state: 'running', steps: [{ what: { text: 'Baixar o repositório' }, state: 'running' }], startedAt: 1 }
  const request = vi.spyOn(api, 'request').mockImplementation((async (_device: unknown, path: string) => path === 'projects' ? { task } : path === 'tasks/t-3' ? { ...task, output: '' } : path === 'git' ? { branch: 'main', ahead: 0, behind: 0, files: [] } : { session: { id: 'nova' } }) as never)
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed(able, { casa: full, prod: free }))
  await choose('Projeto', 'batalha-naval')
  expect(screen.getByText(/VPS \(Dev\) está cheia: este pedido vai para VPS \(Prod\)\./)).toBeVisible()
  expect(screen.getByText(/^batalha-naval ainda não está em VPS \(Prod\)\./)).toBeVisible()
  expect(field('Máquina')).toHaveDisplayValue('VPS (Prod)')
  // Ficar mantém o pedido onde o projeto já está.
  await userEvent.click(screen.getByRole('button', { name: 'Ficar em VPS (Dev)' }))
  expect(screen.queryByText(/ainda não está em/)).toBeNull()
  expect(field('Máquina')).toHaveDisplayValue('VPS (Dev)')
  await send()
  await waitFor(() => expect(request.mock.calls.some(call => call[1] === 'start' && call[0] === casa)).toBe(true))
  expect(request.mock.calls.some(call => call[1] === 'projects')).toBe(false)
})
it('levado sozinho, o envio baixa o projeto na outra máquina; sem poder baixar lá, o pedido fica onde está', async () => {
  const task = { id: 't-4', op: 'project.clone', machine: 'prod', owner: null, title: { text: 'Preparar {{name}} e começar', params: { name: 'batalha-naval' } }, state: 'running', steps: [{ what: { text: 'Baixar o repositório' }, state: 'running' }], startedAt: 1 }
  const request = vi.spyOn(api, 'request').mockImplementation((async (_device: unknown, path: string) => path === 'projects' ? { task } : path === 'tasks/t-4' ? { ...task, output: '' } : path === 'git' ? { branch: 'main', ahead: 0, behind: 0, files: [] } : { session: { id: 'nova' } }) as never)
  const first = mount(<StartComposer onStarted={vi.fn()} />, '/', seed(able, { casa: full, prod: free }))
  await choose('Projeto', 'batalha-naval')
  await send()
  expect(await screen.findByText('Baixar o repositório')).toBeVisible()
  const [device, , body] = request.mock.calls.find(call => call[1] === 'projects')!
  expect(device).toBe(prod)
  expect(body).toMatchObject({ action: 'clone', repo: 'exemplo/batalha-naval', start: { text: 'Corrija o som' } })
  first.unmount(); request.mockClear()
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed({ cloneStart: { ready: false, reason: 'Sem git nesta máquina.' } } as Inventory['capabilities'], { casa: full, prod: free }))
  await choose('Projeto', 'batalha-naval')
  expect(screen.queryByText(/está cheia: este pedido vai para/)).toBeNull()
  expect(field('Máquina')).toHaveDisplayValue('VPS (Dev)')
})

it('com a máquina do projeto fora do ar, abre em outra que o tem; sem nenhuma, outra o baixa antes de começar', async () => {
  const task = { id: 't-5', op: 'project.clone', machine: 'prod', owner: null, title: { text: 'Preparar {{name}} e começar', params: { name: 'batalha-naval' } }, state: 'running', steps: [{ what: { text: 'Baixar o repositório' }, state: 'running' }], startedAt: 1 }
  const request = vi.spyOn(api, 'request').mockImplementation((async (_device: unknown, path: string) => path === 'projects' ? { task } : path === 'tasks/t-5' ? { ...task, output: '' } : { session: { id: 'nova' } }) as never)
  down = true
  localStorage.setItem('otg-last-project', 'casa|otg')
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed())
  // O último usado era o da máquina que caiu: o mesmo repositório continua escolhido, na outra.
  expect([field('Projeto'), field('Máquina')].map(item => (item as HTMLInputElement).value)).toEqual(['project-otg', 'VPS (Prod)'])
  await choose('Projeto', 'batalha-naval')
  expect(screen.getByText(/VPS \(Dev\) não abre este projeto agora: o pedido vai para VPS \(Prod\)\./)).toBeVisible()
  expect(screen.getByText(/que ainda não foram enviadas ao repositório não vão junto/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /^Ficar em/ })).toBeNull()
  await send()
  expect(await screen.findByText('Baixar o repositório')).toBeVisible()
  const [device, , body] = request.mock.calls.find(call => call[1] === 'projects')!
  expect(device).toBe(prod)
  expect(body).toMatchObject({ action: 'clone', repo: 'exemplo/batalha-naval', start: { text: 'Corrija o som' } })
})
it('quem abriu pelo projeto de uma máquina fora do ar é levado para a que também o tem', async () => {
  down = true
  const request = vi.spyOn(api, 'request').mockResolvedValue({ session: { id: 'nova' } } as never), onStarted = vi.fn()
  mount(<StartComposer pc="casa" project="otg" onStarted={onStarted} />, '/', seed())
  expect(field('Máquina')).toHaveDisplayValue('VPS (Prod)')
  await send()
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('prod', 'nova'))
  expect(request).toHaveBeenCalledWith(prod, 'start', expect.objectContaining({ project: 'otg-1' }), { patience: 120_000 })
})
it('a máquina que voltaria só depois não segura o pedido: ele vai para outra, a não ser que a pessoa queira esperar', async () => {
  const no = { ready: false, reason: 'Sem conta do provedor.' }
  down = true; power = { state: 'unknown', at: 1, billing: 'unknown', ip: 'unknown', can: { start: no, stop: no, restart: no, log: no } } as Machine['power']
  vi.spyOn(api, 'request').mockResolvedValue({} as never)
  mount(<StartComposer onStarted={vi.fn()} />, '/', seed())
  await choose('Projeto', 'batalha-naval')
  expect(field('Máquina')).toHaveDisplayValue('VPS (Prod)')
  await userEvent.click(screen.getByRole('button', { name: 'Ficar em VPS (Dev)' }))
  expect(field('Máquina')).toHaveDisplayValue('VPS (Dev)')
})
