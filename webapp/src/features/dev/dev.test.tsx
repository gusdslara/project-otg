import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import type { ProjectView } from '@/features/projects/ProjectRow'
import * as operations from '@/features/ops/run'
import { Dialogs } from '@/features/shell/feedback'
import { ROLES, type Machine } from '@/lib/contract'
import { keys } from '@/live/live'
import { useMachine } from '@/live/machines'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { json } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { CardSummary } from '@/features/kanban/CardSummary'
import { card } from '@/test/helpers'
import { AddressSection } from './AddressSection'
import { fullName, serverFor, serversOf, words, written, zoneOf, type DevReport, type DevServer, type NamesPlan, type NamesReport } from './data'
import { DevSection } from './DevSection'
import { GateVisit } from './GateVisit'
import { AccessDialog } from './ServerDialogs'

const server = (change: Partial<DevServer> = {}): DevServer => ({ id: 'dev-1', project: 'p1', name: 'web', policy: 'manual', wanted: true, state: 'running', url: 'https://loja.dev.exemplo.com', port: 42001, access: 'team', cwd: '/x', command: ['bun', 'run', 'dev'], ...change })
const project = { id: 'p1', name: 'Loja', machine: 'casa', state: 'live', urls: [], stack: [], units: [], links: [], canTest: false } as unknown as ProjectView
const zone = { name: 'dev.exemplo.com', ready: true as const }
const book = (change: Partial<NamesReport> = {}): NamesReport => ({ zones: [{ name: 'exemplo.com', provider: 'hostinger', ready: true }], records: [], requests: [], places: [], projects: [], ...change })
const plan = (change: Partial<NamesPlan> = {}): NamesPlan => ({ id: 'previa-1', expiresAt: Date.now() + 300_000, title: { text: 'Apagar {{name}}', params: { name: 'loja.exemplo.com' } }, changes: [{ do: 'remove', name: 'loja.exemplo.com', type: 'A', value: '203.0.113.20' }], notes: [], confirm: 'loja.exemplo.com', ...change })

let dev: DevReport, names: NamesReport, me: object, entry: string, run: (body: Record<string, unknown>) => Response
const sent: { path: string; body: Record<string, unknown> }[] = []
beforeEach(() => {
  sent.length = 0; dev = { items: [], zone }; names = book(); me = { items: [] }; entry = 'https://loja.dev.exemplo.com/?otg-entrada=x'; run = () => json(book()); touchScreen(); enter(pc()); online()
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const path = url.replace(/^.*?\/v1\//, '').split('?')[0]!
    if (init?.body) {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      sent.push({ path, body })
      return Promise.resolve(path === 'names/plan' ? json(plan()) : path === 'names/run' ? run(body) : body.action === 'ticket' ? json({ url: entry, expiresAt: 1 }) : json({ server: server() }))
    }
    return Promise.resolve(path === 'dev' ? json(dev) : path === 'names' ? json(names) : path === 'me' ? json(me) : json({ items: [] }))
  }))
})
afterEach(async () => {
  for (const button of screen.queryAllByRole('button', { name: /^(Cancelar|Fechar)$/ })) if (button.closest('[role=dialog]')) await userEvent.click(button)
  leave(); vi.restoreAllMocks(); vi.unstubAllGlobals()
})
const show = (ui: React.ReactElement, change: Partial<Machine> = {}, route = '/') => mount(<>{ui}<Dialogs /></>, route, queries => { listMachines(queries, [machine(change)]); queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3 })) })
const Book = () => <AddressSection machine={useMachine('casa')} />
const posted = (path: string) => sent.filter(item => item.path === path).map(item => item.body)

it('o comando vai e volta sem passar por um shell', () => {
  for (const command of [['bun', 'run', 'dev'], ['node', '-e', 'console.log("oi")'], ['x', '', 'a b', "d'água"]]) expect(words(written(command))).toEqual(command)
  expect(words('  FOO=1 bun  run "meu script" $(x) ; y')).toEqual(['FOO=1', 'bun', 'run', 'meu script', '$(x)', ';', 'y'])
})
it('da conversa e do card abre o servidor deles; sem um, o principal do projeto, e só o que está ligado e tem endereço', () => {
  const items = [server({ id: 'api', name: 'api' }), server(), server({ id: 'card', card: 'c1' }), server({ id: 'conversa', session: 's1', card: 'c2' }), server({ id: 'parado', project: 'p2', state: 'stopped' })]
  expect([serverFor(items, { project: 'p1' }), serverFor(items, { project: 'p1', card: 'c1' }), serverFor(items, { project: 'p1', session: 's1' }), serverFor(items, { project: 'p2' }), serverFor(items, {})].map(item => item?.id)).toEqual(['dev-1', 'card', 'conversa', undefined, undefined])
  expect(serversOf(items, 'p1').map(item => item.id)).toEqual(['dev-1', 'api', 'card', 'conversa'])
  expect([zoneOf('a.dev.exemplo.com', [{ name: 'exemplo.com', provider: 'x', ready: true }, { name: 'dev.exemplo.com', provider: 'x', ready: true }]), zoneOf('meu' + 'exemplo.com', book().zones), fullName({ name: '@', zone: 'exemplo.com' })]).toEqual(['dev.exemplo.com', undefined, 'exemplo.com'])
})

it('ligado: estado, endereço para copiar, abrir e parar; aberto a qualquer um fica escrito na linha', async () => {
  dev.items = [server({ access: 'public' })]
  show(<DevSection project={project} />)
  const row = (await screen.findByText('Ligado')).closest<HTMLElement>('[data-server]')!
  expect(within(row).getByText('Aberto para qualquer pessoa')).toBeTruthy()
  expect(within(row).getByText('loja.dev.exemplo.com').closest('button')).toBeTruthy()
  expect(within(row).getByRole('link', { name: 'Abrir loja.dev.exemplo.com' }).getAttribute('rel')).toBe('noopener noreferrer')
  await userEvent.click(within(row).getByRole('button', { name: 'Parar o servidor web' }))
  expect(posted('dev')).toEqual([{ action: 'down', id: 'dev-1' }])
})
it('parado não oferece abrir, e quem só lê não vê botão de ligar nem de ajustar', async () => {
  dev.items = [server({ state: 'failed', error: { text: 'O programa terminou: {{line}}', params: { line: 'Falta a tabela' } } })]
  show(<DevSection project={project} />, { can: ['machines.view', 'published.view'] })
  expect(await screen.findByText('O programa terminou: Falta a tabela')).toBeTruthy()
  expect(screen.queryByRole('link', { name: /^Abrir/ })).toBeNull()
  expect(screen.queryAllByRole('button').map(item => item.getAttribute('aria-label') ?? item.textContent)).toEqual(['Copiar https://loja.dev.exemplo.com'])
})
it('o comando achado é mostrado antes de rodar, e liga com um toque', async () => {
  dev.found = [{ project: 'p1', name: 'web', command: ['bun', 'run', 'dev'] }]
  show(<DevSection project={project} />)
  expect(await screen.findByText('bun run dev')).toBeTruthy()
  expect(sent).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Ligar' }))
  expect(posted('dev')).toEqual([{ action: 'up', project: 'p1', name: 'web' }])
})
it('com as operações travadas na máquina, ligar fica apagado e diz por quê', async () => {
  dev.items = [server({ state: 'stopped' })]
  show(<DevSection project={project} />, { features: { ops: { ready: false, reason: 'Travado no host.json desta máquina.' } } as Machine['features'] })
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Ligar o servidor web' })
  expect([button.disabled, button.title]).toEqual([true, 'Travado no host.json desta máquina.'])
})

it('o caderno separa o que é do OTG do que não é: o alheio não tem ação', async () => {
  names = book({ places: [{ machine: 'casa', address: '203.0.113.20' }], records: [
    { id: 'n1', zone: 'exemplo.com', name: 'loja', type: 'A', value: '203.0.113.20', owned: true, machine: 'casa', by: 'Ana', at: 1 }, { id: 'x', zone: 'exemplo.com', name: 'mail', type: 'A', value: '198.51.100.9', owned: false },
    { id: 'n2', zone: 'exemplo.com', name: 'blog', type: 'A', value: '203.0.113.20', owned: false, found: '198.51.100.8', machine: 'casa', at: 1 }] })
  show(<Book />)
  const mine = (await screen.findByText('loja.exemplo.com')).closest('li')!, foreign = screen.getByText('mail.exemplo.com').closest('li')!, changed = screen.getByText('blog.exemplo.com').closest('li')!
  expect(within(foreign).getAllByRole('button')).toHaveLength(1)
  expect(within(mine).getAllByRole('button').length).toBeGreaterThan(1)
  expect(within(changed).getByText('Mudou por fora')).toBeTruthy()
  expect(within(changed).getByText(/agora está 198\.51\.100\.8/)).toBeTruthy()
})
it('apagar pede o nome digitado, e uma prévia vencida é refeita antes de qualquer gravação', async () => {
  names = book({ places: [{ machine: 'casa', address: '203.0.113.20' }], records: [{ id: 'n1', zone: 'exemplo.com', name: 'loja', type: 'A', value: '203.0.113.20', owned: true, machine: 'casa', at: 1 }] })
  let turns = 0
  run = () => ++turns === 1 ? json({ error: 'O DNS mudou.', expired: true }, 409) : json(book())
  show(<Book />)
  await userEvent.click(within((await screen.findByText('loja.exemplo.com')).closest('li')!).getByRole('button', { name: /^Ações/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Apagar' }))
  const dialog = await screen.findByRole('dialog', { name: 'Apagar loja.exemplo.com?' })
  const go = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Apagar' }), field = within(dialog).getByRole('textbox')
  expect(go.disabled).toBe(true)
  await userEvent.type(field, 'loja.exemplo.com')
  await userEvent.click(go)
  expect((await within(dialog).findByRole('alert')).textContent).toMatch(/Confira de novo/)
  expect([posted('names/plan').length, go.disabled]).toEqual([2, true])
  await userEvent.type(within(dialog).getByRole('textbox'), 'loja.exemplo.com')
  await userEvent.click(go)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(posted('names/run')).toEqual([{ plan: 'previa-1', confirm: 'loja.exemplo.com' }, { plan: 'previa-1', confirm: 'loja.exemplo.com' }])
})
it('quando o Next recusa o endereço, a tela dá a linha que falta e o jeito de não mexer no projeto', async () => {
  dev = { items: [server({ needs: "allowedDevOrigins: ['loja.dev.exemplo.com']," })], zone }
  show(<DevSection project={project} />)
  expect((await screen.findByText(/^allowedDevOrigins/)).textContent).toBe("allowedDevOrigins: ['loja.dev.exemplo.com'],")
  await userEvent.click(screen.getByRole('button', { name: 'Apresentar como localhost' }))
  await waitFor(() => expect(posted('dev')).toEqual([{ action: 'configure', id: 'dev-1', project: 'p1', name: 'web', local: true }]))
})
it('quem não administra a organização não pede o caderno', async () => {
  const user = { id: 'u2', name: 'Bruno', role: 'dev' as const, language: 'pt-BR' as const }
  me = { user, machines: [], can: ROLES.dev.can }
  access.set({ ...access.get(), user })
  show(<><Book /><DevSection project={project} /></>, { can: ROLES.dev.can.slice() })
  await screen.findByText(/Nenhum comando de desenvolvimento/)
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => /\/v1\/me$/.test(String(url)))).toBe(true))
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => /\/v1\/names/.test(String(url)))).toEqual([])
})

it('preparar os endereços não pede o segundo passo a uma máquina que já responde por eles, e uma 0.3.1 não o oferece', async () => {
  const op = vi.spyOn(operations, 'runOp').mockResolvedValue(undefined)
  const prepare = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Preparar endereços de dev' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Preparar endereços de dev' })).getByRole('button', { name: 'Ver o que muda' }))
    const ask = await screen.findByRole('dialog', { name: /Apagar/ })
    await userEvent.type(within(ask).getByRole('textbox'), 'loja.exemplo.com')
    await userEvent.click(within(ask).getByRole('button', { name: 'Preparar' }))
    await waitFor(() => expect(posted('names/run')).not.toEqual([]))
  }
  names = book({ places: [{ machine: 'casa', address: '203.0.113.20' }] })
  const ready = show(<Book />)
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/dev'))).toBe(true))
  await prepare()
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(op).not.toHaveBeenCalled()
  ready.unmount(); sent.length = 0
  dev = { items: [] }
  const missing = show(<Book />)
  await prepare()
  await waitFor(() => expect(op).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'dev.site', { zone: 'dev.exemplo.com', on: true }))
  missing.unmount()
  mount(<Book />, '/', queries => { listMachines(queries, [machine()]); queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 2 })) })
  expect(await screen.findByText('Endereços de dev')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Preparar endereços de dev' })).toBeNull()
})
it('quem veio do porteiro volta uma vez, com uma entrada nova, e nunca para um endereço que não é http', async () => {
  const replace = vi.fn()
  vi.stubGlobal('location', { ...location, replace })
  const { unmount } = show(<GateVisit pc="casa" />, {}, '/projetos?lado=projeto:casa/p1&abrir=dev-1')
  await waitFor(() => expect(replace).toHaveBeenCalledWith(entry))
  expect(posted('dev')).toEqual([{ action: 'ticket', id: 'dev-1' }])
  unmount()
  entry = 'javascript:alert(1)'
  show(<GateVisit pc="casa" />, {}, '/projetos?lado=projeto:casa/p1&abrir=dev-1')
  expect((await screen.findByRole('alert')).textContent).toContain('Não deu para abrir o servidor de dev.')
  expect(replace).toHaveBeenCalledTimes(1)
})

it('o topo do card que espera um endereço diz isso na língua da tela, e não manda responder em um comentário', async () => {
  const asking = card({ id: 'c5', column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'question', flagReason: 'A IA pediu o endereço loja-card.exemplo.com. Quem administra os endereços aprova em “Precisa de você”; ou retome o card para ela seguir sem ele.' })
  names = book({ requests: [{ id: 'r1', card: 'c5', project: 'p1', machine: 'casa', name: 'loja-card.exemplo.com', reason: 'Mostrar', at: Date.now() }] })
  show(<CardSummary card={asking} />)
  await screen.findByText('A IA pediu o endereço loja-card.exemplo.com. Aprove, ou deixe o card seguir sem ele.')
  expect(screen.queryByText(/Responda no comentário|aprova em/)).toBeNull()
})
it('fechar o acesso avisa que o servidor é aberto de novo; abrir para mais gente, não', async () => {
  dev.items = [server({ access: 'public' })]
  show(<AccessDialog pc="casa" server={server({ access: 'public' })} onClose={() => {}} />)
  const told = () => screen.queryByText(/O servidor é aberto de novo/)
  expect(told()).toBeNull()
  await userEvent.click(screen.getByRole('radio', { name: /Quem entra no OTG/ }))
  expect(told()).not.toBeNull()
})
