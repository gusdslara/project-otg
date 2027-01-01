import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { liveFor } from '@/features/auth/access'
import { ApiError } from '@/lib/api'
import { ROLES, type Machine } from '@/lib/contract'
import { createStore } from '@/lib/store'
import { pcFilter } from '@/live/hooks'
import { keys } from '@/live/live'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { json, session } from '@/test/helpers'
import { listMachines, machine, stopped } from '@/test/machines'
import { mount } from '@/test/render'
import { HomePage } from './HomePage'

const asked: string[] = []
const machines = [machine({ id: 'casa', name: 'Casa' }), machine({ id: 'vps', name: 'vps-deploy', role: 'deploy' })]
beforeEach(() => {
  asked.length = 0; localStorage.clear(); touchScreen(); enter(pc('casa'), pc('vps')); online()
  vi.stubGlobal('fetch', vi.fn((url: string) => { asked.push(url); return Promise.resolve(url.endsWith('/machines') ? json({ items: machines }) : url.endsWith('/v1/machine') ? json({ error: 'Sem medidas.' }, 500) : json({ items: [] })) }))
})
afterEach(() => { pcFilter.set(''); leave(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const open = () => mount(<HomePage />, '/', queries => { listMachines(queries, machines); for (const item of machines) queries.setQueryData(keys.inventory(item.id), inventory({ protocol: 3 }, item)) })
const from = (id: string) => asked.filter(url => new RegExp('^/pc/' + id + '/v1/(machine|tasks|projects)').test(url))

it('as ligadas aparecem juntas, montadas e lidas sem nenhum toque, também em tela estreita', async () => {
  open()
  for (const name of ['Casa', 'vps-deploy']) { expect(screen.getByRole('article', { name })).toBeTruthy(); expect(screen.getByRole('region', { name })).toBeTruthy() }
  await waitFor(() => { expect(from('casa').length).toBeGreaterThan(0); expect(from('vps').length).toBeGreaterThan(0) })
  expect(screen.queryByRole('group', { name: 'Máquinas' })).toBeNull()
  expect(screen.queryByRole('link', { name: /desligada/ })).toBeNull()
})
/** O Painel com estas máquinas; a conexão daqui segue o que cada uma diz ser. */
const list = (items: Machine[]) => {
  vi.mocked(liveFor).mockImplementation(id => ({ device: pc(id), skew: 0, status: createStore({ link: items.find(item => item.id === id)?.state === 'online' ? 'live' : 'offline', lastSync: 0 }), on: () => () => {}, fetchInventory: async () => { throw new ApiError('Máquina sem conexão.', 503) } }) as never)
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith('/v1/machines') ? json({ items }) : json({ error: 'Máquina sem conexão.' }, 503))
  return mount(<HomePage />, '/', queries => { listMachines(queries, items); for (const item of items) if (item.state === 'online') queries.setQueryData(keys.inventory(item.id), inventory({ protocol: 3 }, item)) })
}
const cards = () => [...document.querySelectorAll<HTMLElement>('[data-machine]')].map(item => item.dataset.machine)
it('a desligada não ocupa o Painel: vira um link para a página de máquinas, com o aviso só quando uma caiu de verdade', () => {
  const first = list([machines[0]!, stopped({ id: 'vps', name: 'vps-deploy', role: 'deploy' })])
  expect(cards()).toEqual(['casa'])
  expect(screen.queryByRole('region', { name: 'vps-deploy' })).toBeNull()
  expect(screen.getByRole('link', { name: '1 desligada' })).toHaveAttribute('href', '/maquinas')
  first.unmount()
  list([machines[0]!, machine({ id: 'vps', name: 'vps-deploy', role: 'deploy', state: 'offline' })])
  expect(cards()).toEqual(['casa'])
  expect(screen.getByRole('link', { name: /^Atenção em vps-deploy ?1 desligada$/ })).toHaveAttribute('href', '/maquinas')
})
it('a que está ligando agora aparece; a que o provedor recusou, não', () => {
  const flow = (step: 'machine' | 'refused') => { const item = stopped({ id: 'vps', name: 'vps-deploy' }); return { ...item, power: { ...item.power!, flow: { action: 'start' as const, step, since: Date.now() } } } as Machine }
  const first = list([machines[0]!, flow('machine')])
  expect(cards()).toEqual(['casa', 'vps'])
  first.unmount(); list([machines[0]!, flow('refused')])
  expect(cards()).toEqual(['casa'])
})
it('a escolhida no filtro aparece mesmo desligada, e no celular dá para voltar a ver todas', async () => {
  pcFilter.set('vps')
  list([machines[0]!, stopped({ id: 'vps', name: 'vps-deploy', role: 'deploy' })])
  expect(cards()).toEqual(['vps'])
  await userEvent.click(screen.getByRole('button', { name: 'Ver todas as máquinas' }))
  expect(cards()).toEqual(['casa'])
})
it('aberto com todas as máquinas desligadas, o Painel diz isso e leva à página delas, em vez de ficar carregando e pedir a mesma leitura sem parar', async () => {
  const off = machines.map(item => ({ ...item, state: 'offline' as const, seenAt: Date.now() - 3 * 3_600_000 }))
  const read = vi.fn(async () => { throw new ApiError('Máquina sem conexão.', 503) })
  vi.mocked(liveFor).mockImplementation(id => ({ device: pc(id), skew: 0, status: createStore({ link: 'offline', lastSync: 0 }), on: () => () => {}, fetchInventory: read }) as never)
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith('/v1/machines') ? json({ items: off }) : json({ error: 'Máquina sem conexão.' }, 503))
  mount(<HomePage />, '/', queries => listMachines(queries, off))
  expect(await screen.findByText('Nenhuma máquina ligada agora')).toBeTruthy()
  await new Promise(done => setTimeout(done, 700))
  expect(screen.getByRole('link', { name: 'Ver as máquinas' })).toHaveAttribute('href', '#/maquinas')
  expect(screen.getByText(/Atenção em Casa, vps-deploy\.$/)).toBeTruthy()
  expect(cards()).toEqual([])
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
it('o Painel não repete os atalhos Lista, Kanban e Escritório, e segue funcionando para Vendas, que não vê sessões', () => {
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: media.includes('min-width'), addEventListener() {}, removeEventListener() {} }))
  for (const role of ['admin', 'sales'] as const) {
    const can = ROLES[role].can.slice(), items = machines.map(item => ({ ...item, can }))
    const { unmount } = mount(<HomePage />, '/', queries => { listMachines(queries, items); for (const item of items) queries.setQueryData(keys.inventory(item.id), inventory({ protocol: 3 }, item)); queries.setQueryData(['me', 'casa'], { user: { id: 'u1', name: 'Ana', role, language: 'pt-BR' }, machines: [], can }) })
    expect(screen.getByRole('heading', { name: 'Painel' })).toBeTruthy()
    expect(cards()).toEqual(['casa', 'vps'])
    expect(screen.queryByRole('navigation', { name: 'Ver sessões em' })).toBeNull()
    unmount()
  }
})
it('o Painel conta o que está em produção e o que roda: fora do ar primeiro, o endereço de cada um, e o botão leva à lista inteira', async () => {
  const unknown = { unknown: 'pending' as const }
  const project = (id: string, name: string, pc: string, state: 'live' | 'running' | 'stopped' | 'failed', urls: string[] = []) => ({ id, name, machine: pc, repo: 'exemplo/' + name, state, urls, stack: [], usage: { cpu: unknown, ram: unknown, disk: unknown, net: unknown }, deps: unknown, units: [], canTest: false, links: [] })
  const lists: Record<string, ReturnType<typeof project>[]> = { casa: [project('p1', 'loja', 'casa', 'running'), project('p2', 'velho', 'casa', 'stopped'), project('p3', 'rascunho', 'casa', 'stopped')], vps: [project('p8', 'site', 'vps', 'live', ['https://site.exemplo.com']), project('p9', 'api', 'vps', 'failed', ['https://api.exemplo.com'])] }
  vi.mocked(fetch).mockImplementation(url => { const pc = /\/pc\/([^/]+)\/v1\/projects$/.exec(String(url))?.[1]; return Promise.resolve(String(url).endsWith('/machines') ? json({ items: machines }) : pc ? json({ items: lists[pc] }) : String(url).endsWith('/v1/machine') ? json({ error: 'Sem medidas.' }, 500) : json({ items: [] })) })
  mount(<HomePage />, '/', queries => {
    listMachines(queries, machines)
    for (const item of machines) { queries.setQueryData(keys.inventory(item.id), inventory({ protocol: 3, projects: lists[item.id]!.map(({ id, name, repo }) => ({ id, name, repos: [repo], available: true, reason: null })) }, item)); queries.setQueryData(keys.machine(item.id, 'projects'), { items: lists[item.id] }) }
    queries.setQueryData(keys.board, { controls: { paused: false }, cards: [], projects: [{ id: 'k2', name: 'velho', repo: 'exemplo/velho', host: 'casa', url: 'https://velho.exemplo.com/' }] })
  })
  const summary = await screen.findByRole('region', { name: 'Resumo dos projetos' })
  expect([...summary.querySelector('[data-counts]')!.children].map(item => item.textContent)).toEqual(['1 fora do ar', '1 sem conferência', '1 no ar', '1 rodando em desenvolvimento', '1 parado'])
  const rows = (part: string) => [...summary.querySelectorAll<HTMLElement>('[data-part=' + part + '] [data-project]')].map(row => row.textContent)
  expect(rows('air')).toEqual([expect.stringMatching(/^apifora do arapi\.exemplo\.com/), expect.stringMatching(/^velhosem conferênciavelho\.exemplo\.com.*ninguém conferiu se responde$/), expect.stringMatching(/^siteno arsite\.exemplo\.com/)])
  expect(rows('work')).toEqual([expect.stringMatching(/^lojarodando/)])
  expect(within(summary).getByRole('link', { name: /Abrir velho$/ })).toHaveAttribute('href', 'https://velho.exemplo.com/')
  expect(within(summary).getByRole('link', { name: 'Ver todos os projetos' })).toHaveAttribute('href', '#/projetos')
  const tile = within(screen.getByRole('navigation', { name: 'Resumo do Painel' })).getByRole('link', { name: /Em produção/ })
  expect(tile).toHaveAttribute('href', '/projetos')
  expect(tile.textContent).toBe('31 fora do arEm produção')
  expect(screen.getByText(/1 fora do ar$/, { selector: 'p' })).toBeTruthy()
})
