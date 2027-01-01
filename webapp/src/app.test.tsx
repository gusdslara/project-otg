import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import { keepMachine } from '@/features/shell/nav'
import { openSheet, parseSheet, sheetKinds } from '@/features/shell/sheets'
import { ROLES, type Machine, type Me, type Role } from '@/lib/contract'
import { LANGUAGES, setLanguage } from '@/lib/i18n'
import { setPref } from '@/lib/prefs'
import { createStore } from '@/lib/store'
import { GONE, keys } from '@/live/live'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { card, session } from '@/test/helpers'
import { listMachines, machine, stopped } from '@/test/machines'
import { routes } from './app'

/** O nome em inglês de cada coluna do quadro. */
const columnLabels = { ideas: 'Ideas', todo: 'To do', coding: 'Coding', ready: 'Ready', review: 'Review', delivered: 'Delivered' }
/** A tela como ela é, com o relay e as máquinas já respondidos e a rede parada. */
function open(path: string, { role = 'admin' as Role, wide = true, machines = [machine(), machine({ id: 'vps-dev', name: 'VPS de testes', role: 'deploy', address: '203.0.113.10' })] as Machine[], seed = (_queries: QueryClient) => {}, protocol = 3, language = 'pt-BR' } = {}) {
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: wide && /min-width/.test(media), addEventListener() {}, removeEventListener() {} }))
  const can = ROLES[role].can.slice()
  const listed = machines.map(item => ({ ...item, can }))
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  listMachines(queries, listed)
  queries.setQueryData(['me', 'casa'], { user: { id: 'u1', name: 'Ana Souza', role, language }, machines: listed, can } as unknown as Me)
  queries.setQueryData(keys.inventory('casa'), { ...inventory({ sessions: [session({ id: 's1', title: 'Corrigir o frete' })] }), protocol })
  queries.setQueryData(keys.inventory('vps-dev'), { ...inventory({}, pc('vps-dev', 'VPS de testes')), protocol: 3 })
  queries.setQueryData(keys.board, { controls: { paused: false }, projects: [], cards: [card({ id: 'c1', number: 1, title: 'Tema escuro' })] })
  queries.setQueryData(keys.card('c1'), { card: card({ id: 'c1', number: 1, title: 'Tema escuro' }), events: [] })
  seed(queries)
  const router = createMemoryRouter(routes, { initialEntries: ['/', path], initialIndex: 1 })
  render(<QueryClientProvider client={queries}><RouterProvider router={router} /></QueryClientProvider>)
  return { router, at: () => router.state.location.pathname + router.state.location.search }
}
beforeEach(() => { touchScreen(); enter(pc('casa', 'Notebook de casa'), pc('vps-dev', 'VPS de testes')); online(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))) })
afterEach(async () => { leave(); vi.unstubAllGlobals(); vi.restoreAllMocks(); setPref('letters', true); await setLanguage('pt-BR', false) })

describe('endereços', () => {
  /** O que foi aberto, onde a tela para e o que prova que é ela. */
  it.each<[string, string, string | RegExp]>([
    ['/', '/', 'Home'],
    ['/sessoes', '/sessoes', 'Sessões'],
    ['/sessoes?situacao=working&maquina=casa&agente=claude&tipo=geral', '/sessoes?situacao=working&maquina=casa&agente=claude&tipo=geral', 'Sessões'],
    ['/kanban', '/kanban', 'Kanban'],
    ['/projetos', '/projetos', 'Projetos'],
    ['/projetos/casa/p1', '/projetos?lado=projeto%3Acasa%2Fp1', 'Projetos'],
    ['/maquinas', '/maquinas', 'Máquinas'],
    ['/maquinas?lado=nova-maquina', '/maquinas?lado=nova-maquina', 'Máquinas'],
    ['/maquinas/vps-dev?aba=seguranca', '/maquinas/vps-dev?aba=seguranca', /VPS de testes/],
    ['/ajustes', '/ajustes', 'Ajustes'],
    ['/ajustes/maquinas', '/ajustes/maquinas', 'Ajustes'],
    // O aviso de aparelho pareado, que o relay manda.
    ['/ajustes/maquinas?maquina=vps-dev', '/ajustes/maquinas?maquina=vps-dev', 'Ajustes'],
    ['/ajustes/usuarios', '/ajustes/usuarios', 'Ajustes'],
    ['/quadro', '/quadro', /GitHub/],
    // De antes da v3.
    ['/pcs/casa', '/maquinas/casa?lado=conectar%3Acasa', /Notebook de casa/],
    ['/servidores', '/maquinas', 'Máquinas'],
    ['/mais', '/ajustes', 'Ajustes'],
    ['/inexistente', '/', 'Home'],
  ])('#%s abre %s', async (path, end, title) => {
    const { at } = open(path)
    await waitFor(() => expect(at()).toBe(end))
    expect(await screen.findByRole('heading', { level: 1, name: title }, { timeout: 5000 })).toBeInTheDocument()
  })
  it('o aviso de aparelho que espera aprovação cai na lista de aparelhos, já na máquina dele', async () => {
    open('/ajustes/maquinas?maquina=vps-dev')
    expect(await screen.findByRole('combobox', { name: /^Ajustes da máquina/ }, { timeout: 5000 })).toHaveValue('vps-dev')
    expect(screen.getByRole('heading', { name: 'Aparelhos' })).toBeInTheDocument()
  })
  it('#/kanban/:card, dos avisos do Android e do relógio, abre o card por cima do quadro', async () => {
    const { at } = open('/kanban/c1')
    expect(await screen.findByRole('dialog', { name: /Tema escuro/ }, { timeout: 5000 })).toBeInTheDocument()
    expect(at()).toBe('/kanban/c1')
  })
  it.each([['/s/casa/s1', 'como o app abre'], ['/s/s1?pc=casa', 'o link da notificação'], ['/s/s1', 'sem dizer a máquina']])('#%s (%s) abre a conversa', async path => {
    const { at } = open(path)
    await waitFor(() => expect(at()).toBe('/s/casa/s1'))
  })
  it('#/issues/:pc/:projeto continua abrindo as issues', async () => {
    const { at } = open('/issues/casa/p1')
    expect(await screen.findByRole('heading', { level: 1, name: /Issues/ }, { timeout: 5000 })).toBeInTheDocument()
    expect(at()).toBe('/issues/casa/p1')
  })
  it.each([['/terminal/casa', 'Terminal'], ['/maquinas/casa/tela', 'Área de trabalho']])('#%s é a tela inteira, sem a barra de baixo', async (path, title) => {
    open(path)
    expect(await screen.findByRole('heading', { level: 1, name: new RegExp(title) }, { timeout: 5000 })).toBeInTheDocument()
    expect(bar()).toBeUndefined()
  })
  it.each<[string, string, Partial<Machine>, number, string]>([
    ['sem conexão', '/maquinas/casa/tela', { state: 'offline' }, 3, 'Como reconectar'],
    ['com OTG antigo', '/maquinas/casa/tela', {}, 1, 'Como atualizar'],
    ['sem conexão', '/maquinas/casa?lado=ferramenta:casa/claude', { state: 'offline' }, 3, 'Como reconectar'],
    ['sem conexão', '/maquinas/casa?lado=logs:casa/container:web', { state: 'offline' }, 3, 'Como reconectar'],
    ['com OTG antigo', '/maquinas/casa?lado=medida:casa/ram', {}, 1, 'Como atualizar'],
  ])('máquina %s em #%s diz o motivo e o que fazer', async (_state, path, change, protocol, action) => {
    if (change.state === 'offline') vi.spyOn(access, 'liveFor').mockImplementation(id => ({ device: pc(id), skew: 0, status: createStore({ link: 'offline', lastSync: 0, error: 'Máquina sem conexão.' }), on: () => () => {} }) as never)
    open(path, { machines: [machine(change)], protocol })
    const place = path.includes('lado=') ? await waitFor(() => { const panel = document.querySelector<HTMLElement>('[data-sheet]'); expect(panel).not.toBeNull(); return panel! }, { timeout: 5000 }) : await screen.findByRole('main')
    expect(await within(place).findByRole('button', { name: action }, { timeout: 5000 })).toBeVisible()
    expect(place).not.toHaveTextContent('Falha inesperada')
  })
  it('#/nova abre o diálogo Nova sobre o Painel, com a máquina e o projeto do endereço', async () => {
    const { at } = open('/nova?pc=casa&projeto=p1')
    const dialog = await screen.findByRole('dialog', { name: 'Nova sessão' })
    expect(at()).toBe('/')
    expect(within(dialog).getByRole('combobox', { name: 'Projeto' })).toHaveDisplayValue('Loja')
    await userEvent.keyboard('{Escape}')
  })
  it('#/nova?tipo=geral começa uma conversa geral', async () => {
    open('/nova?pc=casa&tipo=geral')
    const dialog = await screen.findByRole('dialog', { name: 'Pedir algo' })
    expect(within(dialog).getByRole('combobox', { name: 'Máquina' })).toHaveDisplayValue('Notebook de casa')
    await userEvent.keyboard('{Escape}')
  })
  it('#/maquinas lista todas, as ligadas primeiro, com Adicionar só para quem administra', async () => {
    const all = [machine({ role: 'deploy' }), stopped({ id: 'vps-dev', name: 'VPS de testes' })]
    vi.spyOn(access, 'liveFor').mockImplementation(id => ({ device: pc(id), skew: 0, status: createStore({ link: id === 'casa' ? 'live' : 'offline', lastSync: 0, ...(id === 'casa' ? {} : { error: GONE }) }), on: () => () => {} }) as never)
    open('/maquinas', { machines: all })
    const main = await screen.findByRole('main')
    expect(await within(main).findByRole('button', { name: 'Adicionar máquina' }, { timeout: 5000 })).toBeVisible()
    expect([...main.querySelectorAll<HTMLElement>('[data-machine]')].map(item => item.dataset.machine)).toEqual(['casa', 'vps-dev'])
    const off = within(main).getByRole('article', { name: 'VPS de testes' })
    expect(within(off).getByRole('button', { name: 'Ligar a máquina' })).toBeVisible()
    expect(within(off).getByRole('link', { name: 'VPS de testes' })).toHaveAttribute('href', '/maquinas/vps-dev')
  })
  it('#/maquinas sem machines.manage não oferece Adicionar', async () => {
    open('/maquinas', { role: 'dev' })
    expect(await screen.findByRole('article', { name: 'Notebook de casa' }, { timeout: 5000 })).toBeInTheDocument()
    expect(within(screen.getByRole('main')).queryByRole('button', { name: 'Adicionar máquina' })).toBeNull()
  })
  it('#/maquinas com uma máquina só abre ela', async () => {
    enter(pc('casa', 'Notebook de casa'))
    const { at } = open('/maquinas', { machines: [machine()] })
    await waitFor(() => expect(at()).toBe('/maquinas/casa'))
  })
  it('#/maquinas?aba=ferramentas, dos links antigos, volta à última máquina vista', async () => {
    keepMachine('vps-dev')
    const { at } = open('/maquinas?aba=ferramentas')
    await waitFor(() => expect(at()).toBe('/maquinas/vps-dev?aba=ferramentas'))
  })
})

/** A barra lateral e a de baixo; o CSS mostra uma de cada vez, conforme a largura. */
const side = () => screen.getAllByRole('complementary')[0]!.querySelector('nav')!
const bar = () => screen.getAllByRole('navigation').find(nav => !nav.closest('aside, main'))!
/** O topo do celular, e os três pontinhos dele. */
const top = () => document.querySelector<HTMLElement>('main > header')!
const more = () => within(top()).getByRole('button', { name: /^Mais opções/ })
const names = (nav: HTMLElement) => [...nav.children].map(item => item.textContent?.replace(/\d.*$/, ''))

describe('menu', () => {
  it('no computador são seis itens, na ordem do desenho, com Agentes depois do Kanban', () => {
    open('/')
    expect(names(side())).toEqual(['Home', 'Sessões', 'Kanban', 'Agentes', 'Projetos', 'Máquinas'])
    expect(within(side()).getByRole('link', { name: /^Home/ })).toHaveAttribute('aria-current', 'page')
  })
  it('no celular a barra tem Home, Sessões, Kanban e Agentes, o topo não tem a Home, e o resto fica nos três pontinhos ao lado de Nova', async () => {
    const { at } = open('/', { wide: false })
    expect(names(bar())).toEqual(['Home', 'Sessões', 'Kanban', 'Agentes'])
    expect(within(bar()).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['/', '/sessoes', '/kanban', '/escritorio'])
    expect(within(bar()).getByRole('link', { name: /^Home/ })).toHaveAttribute('aria-current', 'page')
    expect(within(top()).queryByRole('link')).toBeNull()
    expect([...top().querySelectorAll('button')].slice(-2).map(button => button.textContent || button.ariaLabel || button.getAttribute('aria-label'))).toEqual([expect.stringMatching(/^Mais opções/), 'Nova'])
    await userEvent.click(more())
    expect((await screen.findAllByRole('menuitem')).map(item => item.firstElementChild!.nextElementSibling!.firstElementChild?.textContent ?? item.textContent).slice(0, 3)).toEqual(['Todas as máquinas', 'Projetos', 'Buscar'])
    expect(screen.getByRole('menuitem', { name: 'Ajustes' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('menuitem', { name: /^Todas as máquinas/ }))
    await waitFor(() => expect(at()).toMatch(/^\/maquinas/))
    await waitFor(() => expect(more()).toHaveAttribute('aria-current', 'page'))
    expect(within(bar()).getByRole('link', { name: /^Home/ })).not.toHaveAttribute('aria-current')
  })
  it('Vendas não vê o que nunca vai ter: nem Sessões, nem Projetos, nem Máquinas, nem Nova', async () => {
    open('/', { role: 'sales', wide: false })
    expect(names(bar())).toEqual(['Home', 'Kanban'])
    expect(names(side())).toEqual(['Home', 'Kanban'])
    await userEvent.click(more())
    expect(await screen.findByRole('menuitem', { name: 'Ajustes' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /máquinas|Projetos/ })).toBeNull()
    await userEvent.keyboard('{Escape}')
  })
  it.each(LANGUAGES.map(item => item.id))('trocar para %s muda o menu na hora, sem recarregar', async id => {
    open('/')
    const wanted = { 'pt-BR': ['Home', 'Sessões', 'Kanban', 'Agentes', 'Projetos', 'Máquinas'], es: ['Inicio', 'Sesiones', 'Kanban', 'Agentes', 'Proyectos', 'Máquinas'], en: ['Home', 'Sessions', 'Kanban', 'Agents', 'Projects', 'Machines'], fr: ['Accueil', 'Sessions', 'Kanban', 'Agents', 'Projets', 'Machines'] }[id]
    const nav = side()
    await act(() => setLanguage(id, false))
    expect(names(nav)).toEqual(wanted)
    expect(document.documentElement.lang).toBe(id)
  })
})

describe('topo do celular', () => {
  it('fica fora do que rola, com o título e o resumo da página à esquerda e Nova no canto direito', async () => {
    const { router } = open('/sessoes', { wide: false })
    await waitFor(() => expect(within(top()).getByRole('heading', { level: 1 })).toHaveTextContent('Sessões'))
    expect(document.querySelectorAll('main h1')).toHaveLength(1)
    expect(top().closest('[data-scroll]')).toBeNull()
    expect([...top().querySelectorAll('button')].at(-1)).toHaveAccessibleName('Nova')
    await act(() => router.navigate('/kanban'))
    await waitFor(() => expect(within(top()).getByRole('heading', { level: 1 })).toHaveTextContent('Kanban'))
    expect(top()).toHaveTextContent('Ninguém trabalhando agora')
    await userEvent.click(within(top()).getByRole('button', { name: 'Nova' }))
    expect(await screen.findByRole('dialog', { name: 'Nova sessão' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
  })
  it('ao voltar da conversa o título não passa pela página, que perderia o lugar da rolagem', async () => {
    const { router } = open('/sessoes', { wide: false })
    await waitFor(() => expect(within(top()).getByRole('heading', { level: 1 })).toHaveTextContent('Sessões'))
    await act(() => router.navigate('/s/casa/s1'))
    await waitFor(() => expect(document.querySelector('main > header')).toBeNull())
    const strays: string[] = []
    const watch = new MutationObserver(list => { for (const { addedNodes, removedNodes } of list) for (const node of [...addedNodes, ...removedNodes]) if (node instanceof Element) for (const title of [...node.matches('h1') ? [node] : [], ...node.querySelectorAll('h1')]) if (title.textContent === 'Sessões' && !title.closest('main > header')) strays.push(title.outerHTML) })
    watch.observe(document.body, { childList: true, subtree: true })
    await act(() => router.navigate(-1))
    await waitFor(() => expect(within(top()).getByRole('heading', { level: 1 })).toHaveTextContent('Sessões'))
    watch.disconnect()
    expect(strays).toEqual([])
  })
  it('quem não abre sessão não vê Nova', async () => {
    open('/', { role: 'sales', wide: false })
    await waitFor(() => expect(within(top()).getByRole('heading', { level: 1 })).toHaveTextContent('Home'))
    expect(within(top()).queryByRole('button', { name: 'Nova' })).toBeNull()
  })
  it('no computador o título segue na página', async () => {
    open('/sessoes')
    const title = await screen.findByRole('heading', { level: 1, name: 'Sessões' })
    expect(title.closest('header')?.parentElement).not.toBe(document.querySelector('main'))
  })
})

describe('em outro idioma', () => {
  it('os controles do diálogo Nova também estão traduzidos', async () => {
    open('/nova?pc=casa&projeto=p1', { language: 'en' })
    const dialog = await screen.findByRole('dialog', { name: 'New session' })
    for (const name of [/^Attach$/, /^Agent: Claude Code$/, /^Model: Default, effort High$/, /^Mode: Ask permission$/]) expect(within(dialog).getByRole('button', { name })).toBeInTheDocument()
    expect(dialog.textContent + [...dialog.querySelectorAll('[aria-label]')].map(node => node.getAttribute('aria-label')).join()).not.toMatch(/[ãõç]|Anexar|Padrão|Modo|Escolher/)
    await userEvent.keyboard('{Escape}')
  })
  it('na busca, a coluna do card e o nome da lista também', async () => {
    open('/', { language: 'en' })
    await screen.findByRole('heading', { level: 1, name: 'Dashboard' })
    await userEvent.keyboard('{Control>}k{/Control}')
    const list = await screen.findByRole('listbox', { name: 'Results' })
    expect(within(list).getByRole('option', { name: /Tema escuro/ })).toHaveTextContent(columnLabels[card({}).column])
    await userEvent.keyboard('{Control>}k{/Control}')
  })
})

describe('painel lateral', () => {
  it('todo tipo do registro tem um arquivo que abre', async () => {
    const load = Object.entries(sheetKinds).map(async ([name, { view }]) => { const lazy = view as unknown as { _payload: { _result: unknown }; _init(payload: unknown): unknown }; try { lazy._init(lazy._payload) } catch (pending) { await pending } expect(typeof lazy._init(lazy._payload), name).toBe('function') })
    await Promise.all(load)
  }, 20_000)
  it('lê o endereço: máquina e item, só o id, ou nada; as conversas lado a lado não são painel', () => {
    expect(parseSheet('medida:vps-dev/ram')).toEqual({ kind: 'medida', pc: 'vps-dev', item: 'ram' })
    expect(parseSheet('avisos:vps-dev')).toEqual({ kind: 'avisos', pc: 'vps-dev', item: '' })
    expect(parseSheet('nuvem:vps-dev')).toEqual({ kind: 'nuvem', pc: 'vps-dev', item: '' })
    expect(parseSheet('tarefa:t-1')).toEqual({ kind: 'tarefa', pc: '', item: 't-1' })
    expect(parseSheet('nova-maquina')).toEqual({ kind: 'nova-maquina', pc: '', item: '' })
    for (const value of ['casa~s1', 'medida', 'constructor:x', '', null]) expect(parseSheet(value)).toBeUndefined()
  })
  it('abre pelo endereço com o foco no título, e o Esc fecha sem sair da tela', async () => {
    const { at } = open('/sessoes?lado=avisos:casa')
    const panel = await screen.findByRole('complementary', { name: 'Avisos' }, { timeout: 4000 })
    await waitFor(() => expect(within(panel).getByRole('heading', { level: 2 })).toHaveFocus())
    expect(panel).toHaveTextContent('Notebook de casa')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(document.querySelector('[data-sheet]')).toBeNull())
    expect(at()).toBe('/sessoes')
  })
  it('aberto por um botão, o voltar fecha e o foco volta ao botão', async () => {
    const { router, at } = open('/sessoes')
    const button = await screen.findByRole('searchbox')
    button.focus()
    act(() => openSheet('avisos', 'casa'))
    await screen.findByRole('complementary', { name: 'Avisos' }, { timeout: 4000 })
    expect(at()).toBe('/sessoes?lado=avisos%3Acasa')
    // Trocar de painel não empilha outro.
    act(() => openSheet('medida', 'casa/ram'))
    await waitFor(() => expect(at()).toBe('/sessoes?lado=medida%3Acasa%2Fram'))
    await act(() => router.navigate(-1))
    await waitFor(() => expect(document.querySelector('[data-sheet]')).toBeNull())
    expect(at()).toBe('/sessoes')
    expect(button).toHaveFocus()
  })
  const person = (id: string, name: string) => ({ id, name, role: 'dev', state: 'active', groups: [], grants: [] })
  const tool = (id: string, name: string) => ({ id, name, group: 'agents', installed: true, usedBy: [], actions: [] })
  it.each<[string, string, RegExp, RegExp, (queries: QueryClient) => void]>([
    ['projeto', '/projetos', /^Loja$/, /^Site$/, queries => queries.setQueryData(keys.inventory('casa'), { ...inventory({ projects: [{ id: 'p1', name: 'Loja' }, { id: 'p2', name: 'Site' }] }), protocol: 3 })],
    ['ferramenta', '/maquinas/casa?aba=ferramentas', /^Claude Code$/, /^Codex$/, queries => queries.setQueryData(keys.machine('casa', 'tools'), { items: [tool('claude', 'Claude Code'), tool('codex', 'Codex')] })],
    ['usuário', '/ajustes/usuarios', /^Bia$/, /^Caio$/, queries => queries.setQueryData(['users'], { items: [person('u-bia', 'Bia'), person('u-caio', 'Caio')] })],
  ])('com o painel aberto, tocar em outro %s troca o que ele mostra; um Esc fecha e o foco vai ao último', async (_kind, path, first, second, seed) => {
    const { at } = open(path, { seed })
    await userEvent.click((await screen.findAllByRole('link', { name: first }, { timeout: 5000 }))[0]!)
    await waitFor(() => expect(document.querySelector('[data-sheet]')).not.toBeNull())
    const one = at()
    await userEvent.click(screen.getAllByRole('link', { name: second })[0]!)
    await waitFor(() => expect(at()).not.toBe(one))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(document.querySelector('[data-sheet]')).toBeNull())
    expect(at()).toBe(path)
    expect(screen.getAllByRole('link', { name: second })[0]).toHaveFocus()
  })
  it('no celular é a tela inteira, por cima, e o Esc também fecha', async () => {
    const { at } = open('/sessoes?lado=avisos:casa', { wide: false })
    const panel = await screen.findByRole('dialog', {}, { timeout: 5000 })
    expect(await within(panel).findByRole('button', { name: 'Voltar' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(at()).toBe('/sessoes')
  })
})

describe('atalhos', () => {
  it('N abre a nova sessão, / vai para a busca e Ctrl K abre a geral', async () => {
    open('/sessoes')
    await screen.findByRole('searchbox')
    await userEvent.keyboard('/')
    expect(screen.getByRole('searchbox')).toHaveFocus()
    // Dentro de um campo, uma letra é só uma letra.
    await userEvent.keyboard('n')
    expect(screen.getByRole('searchbox')).toHaveValue('n')
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => (document.activeElement as HTMLElement).blur())
    await userEvent.keyboard('n')
    expect(await screen.findByRole('dialog', { name: 'Nova sessão' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(await screen.findByRole('dialog', { name: 'Buscar e executar' })).toBeVisible()
    await userEvent.keyboard('{Control>}k{/Control}')
  })
  it('desligados em Ajustes, os de uma letra não fazem nada; Ctrl K continua', async () => {
    setPref('letters', false)
    open('/')
    await userEvent.keyboard('n?')
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(await screen.findByRole('dialog', { name: 'Buscar e executar' })).toBeVisible()
    await userEvent.keyboard('{Control>}k{/Control}')
  })
})
