import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { liveFor } from '@/features/auth/access'
import { ApiError } from '@/lib/api'
import { ROLES } from '@/lib/contract'
import { createStore } from '@/lib/store'
import { keys } from '@/live/live'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { json, session } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { HomePage } from './HomePage'

const asked: string[] = []
const machines = [machine({ id: 'casa', name: 'Casa' }), machine({ id: 'vps', name: 'vps-deploy', role: 'deploy' })]
beforeEach(() => {
  asked.length = 0; localStorage.clear(); touchScreen(); enter(pc('casa'), pc('vps')); online()
  vi.stubGlobal('fetch', vi.fn((url: string) => { asked.push(url); return Promise.resolve(url.endsWith('/machines') ? json({ items: machines }) : url.endsWith('/v1/machine') ? json({ error: 'Sem medidas.' }, 500) : json({ items: [] })) }))
})
afterEach(() => { leave(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const open = () => mount(<HomePage />, '/', queries => { listMachines(queries, machines); for (const item of machines) queries.setQueryData(keys.inventory(item.id), inventory({ protocol: 3 }, item)) })
const from = (id: string) => asked.filter(url => new RegExp('^/pc/' + id + '/v1/(machine|tasks|projects)').test(url))

it('em tela estreita só a máquina escolhida é montada e lida; a outra, quando a aba dela é tocada', async () => {
  open()
  await waitFor(() => expect(from('casa').length).toBeGreaterThan(0))
  expect(screen.queryByRole('article', { name: 'vps-deploy' })).toBeNull()
  expect(from('vps')).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: /vps-deploy/ }))
  expect(screen.getByRole('article', { name: 'vps-deploy' })).toBeTruthy()
  await waitFor(() => expect(from('vps').length).toBeGreaterThan(0))
})
it('com lugar para as duas, as duas estão na tela', () => {
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: media.includes('min-width'), addEventListener() {}, removeEventListener() {} }))
  open()
  for (const name of ['Casa', 'vps-deploy']) expect(screen.getByRole('article', { name })).toBeTruthy()
})
it('aberto com as máquinas desligadas, o Painel mostra cada uma, em vez de ficar carregando e pedir a mesma leitura sem parar', async () => {
  const off = machines.map(item => ({ ...item, state: 'offline' as const, seenAt: Date.now() - 3 * 3_600_000 }))
  const read = vi.fn(async () => { throw new ApiError('Máquina sem conexão.', 503) })
  vi.mocked(liveFor).mockImplementation(id => ({ device: pc(id), skew: 0, status: createStore({ link: 'offline', lastSync: 0 }), on: () => () => {}, fetchInventory: read }) as never)
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith('/v1/machines') ? json({ items: off }) : json({ error: 'Máquina sem conexão.' }, 503))
  mount(<HomePage />, '/', queries => listMachines(queries, off))
  expect(await screen.findByRole('article', { name: 'Casa' })).toBeTruthy()
  await new Promise(done => setTimeout(done, 700))
  expect(screen.getByRole('article', { name: 'Casa' })).toBeTruthy()
  expect(screen.queryByText('Carregando…')).toBeNull()
  // Uma leitura por máquina; a próxima é a do intervalo de 5 s.
  expect(read.mock.calls.length).toBe(2)
})
it('o uso dos agentes aparece no Painel, no lugar, e abre sem sair dele', async () => {
  const before = vi.mocked(fetch).getMockImplementation()!
  const tokens = { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0, calls: 3 }
  const report = { at: Date.now(), whole: true, reading: null, agents: [], projects: [], rows: [{ agent: 'claude', model: 'claude-sonnet-5-6', label: 'Sonnet 5.6', project: 'p1', today: tokens, week: tokens, month: tokens }] }
  vi.mocked(fetch).mockImplementation((url, init) => String(url).includes('sessions/usage') ? Promise.resolve(json(report)) : before(url, init))
  open()
  const box = await screen.findByRole('region', { name: 'Uso dos agentes' })
  await userEvent.click(box.querySelector('button')!)
  expect(await within(box).findByText('Sonnet 5.6')).toBeTruthy()
})
it('a conversa que continua sozinha depois do limite segue agora pelo Painel, sem outra mensagem nela', async () => {
  const waiting = session({ id: 's-limite', title: 'Trocar o robô', status: 'erro', situation: 'blocked', situationText: 'Limite de uso. A conversa continua sozinha às 18:00.', situationAt: Date.now(), updated: Date.now(), retry: { cause: 'limit', at: Date.now() + 3_600_000, offline: false } })
  mount(<HomePage />, '/', queries => { listMachines(queries, machines); for (const item of machines) queries.setQueryData(keys.inventory(item.id), inventory({ protocol: 3, ...(item.id === 'casa' ? { sessions: [waiting] } : {}) }, item)) })
  await userEvent.click(await screen.findByRole('button', { name: 'Continuar agora' }))
  const sent = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'POST').map(([url, init]) => [String(url).split('/v1/')[1], JSON.parse(String(init!.body))])
  await waitFor(() => expect(sent()).toEqual([['session', { session: 's-limite', action: 'continue' }]]))
})
it('no computador, os atalhos Lista, Kanban e Escritório só aparecem para quem vê sessões; no celular estão na barra de baixo', () => {
  const computer = () => vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: media.includes('min-width'), addEventListener() {}, removeEventListener() {} }))
  const as = (role: 'admin' | 'sales') => mount(<HomePage />, '/', queries => { listMachines(queries, machines); queries.setQueryData(['me', 'casa'], { user: { id: 'u1', name: 'Ana', role, language: 'pt-BR' }, machines: [], can: ROLES[role].can }) })
  const phone = as('admin')
  expect(screen.queryByRole('navigation', { name: 'Ver sessões em' })).toBeNull()
  phone.unmount(); computer()
  const first = as('admin')
  expect(within(screen.getByRole('navigation', { name: 'Ver sessões em' })).getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([['Lista', '/sessoes'], ['Kanban', '/kanban'], ['Escritório', '/escritorio']])
  first.unmount(); as('sales')
  expect(screen.getByRole('heading', { name: 'Painel' })).toBeTruthy()
  expect(screen.queryByRole('navigation', { name: 'Ver sessões em' })).toBeNull()
})
