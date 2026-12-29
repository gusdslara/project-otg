import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import type { Inbox } from '@/features/inbox/model'
import { Dialogs } from '@/features/shell/feedback'
import type { Consumer, Machine, MachineAlert, Metrics, ProjectInfo, Task, Unit } from '@/lib/contract'
import { createStore } from '@/lib/store'
import { useFleet } from '@/live/hooks'
import { GONE, keys, type PcStatus } from '@/live/live'
import { useMachine, type MachineView, type LiveMetrics } from '@/live/machines'
import { enter, inventory, leave, pc, touchScreen } from '@/test/app'
import { json } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { AlertItem } from './AlertItem'
import { Consumers } from './Consumers'
import { MachineStrip, MachineWork } from './MachineBlock'
import { Overview } from './Overview'
import AlertsSheet from './sheets/AlertsSheet'
import LogsSheet from './sheets/LogsSheet'
import { SwapGap } from './SwapGap'
import SecurityTab from './tabs/Security'
import { UnitRow } from './UnitRow'

const GB = 1024 ** 3
const say = (text: string) => ({ text })
const metrics = (change: Partial<Metrics> = {}): Metrics => { const at = Date.now(); return { at, load: { value: { one: 5.2, five: 4, cores: 8 }, at }, cpu: { value: 61, at }, ram: { value: { used: 16.1 * GB, total: 32 * GB }, at }, swap: { value: { used: 0, total: 0 }, at }, disks: { value: [{ mount: '/', used: 142 * GB, total: 194 * GB }], at }, net: { value: { down: 2 * 1024 ** 2, up: 0.4 * 1024 ** 2, last: [[1, 1], [2, 2]] }, at }, ...change } }
const unit = (change: Partial<Unit> = {}): Unit => ({ id: 'docker:web', kind: 'container', name: 'web', image: 'web:42', project: 'p1', ports: [{ port: '3000/tcp', address: '127.0.0.1', public: false }], urls: ['https://loja.exemplo.com'], state: 'running', cpu: 3, ram: 4e8, actions: ['logs', 'stop', 'restart'], ...change })
const project = (change: Partial<ProjectInfo> = {}): ProjectInfo => ({ id: 'p1', name: 'Loja', machine: 'casa', state: 'live', urls: ['https://loja.exemplo.com'], stack: [], usage: { cpu: { value: 3, at: 1 }, ram: { value: { used: 4e8 }, at: 1 }, disk: { unknown: 'pending' }, net: { unknown: 'unsupported' } }, deps: { unknown: 'pending' }, units: [unit()], canTest: false, links: [], ...change })

let answers: Record<string, () => Response>
const asked: string[] = [], sent: Record<string, unknown>[] = []
beforeEach(() => {
  asked.length = 0; sent.length = 0; touchScreen(); enter(pc())
  answers = {
    'machine/units': () => json({ items: [unit(), unit({ id: 'system:caddy', kind: 'service', name: 'caddy', image: undefined, project: null, urls: [], ports: [{ port: '443/tcp', address: '0.0.0.0', public: true }] })] }),
    'machine/consumers': () => json({ items: [] }), 'machine/space': () => json({ items: [], measuredAt: null }), projects: () => json({ items: [project()] }), tasks: () => json({ items: [] }),
    machine: () => json({ machine: {}, metrics: metrics(), alerts: [] }),
  }
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const path = url.replace(/^.*?\/v1\//, '').split('?')[0]!
    if (init?.body) { sent.push(JSON.parse(String(init.body)) as Record<string, unknown>); return Promise.resolve(json(sent.at(-1)!.action === 'plan' ? { id: 'pl-1', op: 'unit.restart', params: {}, machine: 'casa', expiresAt: Date.now() + 300_000, title: say('Reiniciar web'), steps: [], commands: [], effects: { down: [], sessions: [], total: { projects: 0, sessions: 0 }, notes: [] } } : { ok: true })) }
    asked.push(url.replace(/^.*?\/v1\//, ''))
    return Promise.resolve(answers[path]?.() ?? json({ items: [] }))
  }))
})
afterEach(async () => {
  // Os diálogos moram fora do componente: o que um teste abriu apareceria no seguinte.
  vi.useRealTimers(); for (const button of screen.queryAllByRole('button', { name: /^(Cancelar|Fechar)$/ })) if (button.closest('[role=dialog]')) await userEvent.click(button)
  leave(); vi.restoreAllMocks(); vi.unstubAllGlobals()
})

const link = (state: 'live' | 'offline') => vi.spyOn(access, 'liveFor').mockImplementation(id => { const device = access.access.get().devices.find(item => item.id === id); return device && ({ device, skew: 0, status: createStore({ link: state, lastSync: 0 }), live: createStore(undefined), on: () => () => {}, fetchInventory: async () => inventory({ protocol: 3 }) }) as never })
const none = { needs: [], working: [], stuck: [], finished: [], waiting: [] } as unknown as Inbox
const Block = () => { const own = useMachine('casa'), fleet = useFleet(true); return <><MachineStrip machine={own} known={fleet.inventories.has('casa')} /><MachineWork machine={own} fleet={fleet} inbox={none} /></> }
const Whole = () => <Overview machine={useMachine('casa')} />
const Where = () => <output data-testid="where">{useLocation().pathname + useLocation().search}</output>
/** protocol: o que a máquina disse ser; null, ainda não se apresentou. */
const show = (ui: React.ReactElement, change: Partial<Machine> = {}, protocol: number | null = 3) => {
  if (!vi.isMockFunction(access.liveFor)) link(change.state === 'offline' || change.state === 'waiting' ? 'offline' : 'live')
  return mount(<>{ui}<Dialogs /><Where /></>, '/', queries => { listMachines(queries, [machine(change)]); if (protocol !== null && change.state !== 'waiting') queries.setQueryData(keys.inventory('casa'), inventory({ protocol })) })
}
const features = (change: object) => ({ metrics: { ready: true }, docker: { ready: true }, ops: { ready: true }, terminal: { ready: true }, ...change }) as never

it('carregando: o cabeçalho é o de verdade, com o endereço, e nada é pedido antes de saber que ela é v3', async () => {
  show(<Block />, {}, null)
  const block = screen.getByRole('article', { name: 'Notebook de casa' })
  expect(within(block).getByText('devops')).toBeTruthy()
  expect(block.querySelectorAll('[aria-busy=true]').length).toBeGreaterThan(0)
  // O desenho do que ainda vem só aparece depois de 300 ms.
  expect(block.querySelector('[aria-busy=true]')!.className).toBe('invisible')
  expect(asked.filter(path => /^(projects|tasks|machine)/.test(path))).toEqual([])
})
it('as seis medidas na ordem de sempre, e a sem swap diz que falta', async () => {
  show(<Block />)
  await waitFor(() => expect(document.querySelectorAll('[data-machine] [data-measure]').length).toBe(6))
  expect([...document.querySelectorAll<HTMLElement>('[data-machine] [data-measure]')].map(item => item.dataset.measure)).toEqual(['load', 'cpu', 'ram', 'swap', 'disk', 'net'])
  expect(screen.getByText('Sem swap')).toBeTruthy()
})
it('vazio: uma linha cinza por lista', async () => {
  answers.projects = () => json({ items: [] })
  link('live')
  mount(<Block />, '/', queries => { listMachines(queries, [machine()]); queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3, projects: [] })) })
  expect(await screen.findByText('Nenhuma sessão rodando aqui.')).toBeTruthy()
  expect(await screen.findByText('Nenhum projeto cadastrado nesta máquina.')).toBeTruthy()
})
it('erro numa parte não derruba o bloco: diz o que falhou, tenta de novo e o resto fica', async () => {
  answers.projects = () => json({ error: 'A leitura demorou demais.' }, 500)
  show(<Block />)
  expect(await screen.findByText(/Não deu para ler os projetos\./)).toBeTruthy()
  await waitFor(() => expect(document.querySelectorAll('[data-measure]').length).toBe(6))
  answers.projects = () => json({ items: [project({ name: 'Voltou', id: 'p9' })] })
  await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
  expect(await screen.findByText('Voltou')).toBeTruthy()
})
it('uma v3 que não faz aquilo não manda atualizar o OTG', async () => {
  answers['machine/units'] = () => json({ error: 'não existe', outdated: true }, 501)
  show(<Whole />)
  expect(await screen.findByText('Esta parte do OTG não está ativa nesta máquina.')).toBeTruthy()
  expect(screen.queryByText(/Atualize o OTG/)).toBeNull()
})
it('sem ver máquinas: só o nome e o que está no ar, sem medida, sem aviso e sem endereço', async () => {
  show(<Block />, { can: ['published.view'], alerts: [{ id: 'a', level: 'danger', what: say('O ssh aceita senha.') }] })
  expect(await screen.findByRole('region', { name: 'No ar' })).toBeTruthy()
  expect(await screen.findByText('Loja')).toBeTruthy()
  expect(screen.queryByText('203.0.113.20')).toBeNull()
  expect(document.querySelector('[data-machine] [data-measure]')).toBeNull()
  expect(screen.queryByText('O ssh aceita senha.')).toBeNull()
  expect(screen.queryByText('Nenhuma sessão rodando aqui.')).toBeNull()
  expect(screen.queryByRole('button', { name: /^(Sessão|Pedir algo|Terminal)$/ })).toBeNull()
  expect(asked.filter(path => path === 'machine' || path === 'tasks')).toEqual([])
})
it('sem conexão: os últimos valores, desde quando, como reconectar, e nenhuma ação que não chega', () => {
  show(<Block />, { state: 'offline', seenAt: Date.now() - 3 * 3_600_000, metrics: metrics() }, null)
  expect(screen.getByText('Sem conexão. Vista pela última vez há 3 h.')).toBeTruthy()
  expect(screen.getByText(/^Últimos valores, medidos agora: Carga 5,2 de 8 núcleos · CPU 61%/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Como reconectar' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Sessão' })).toBeNull()
  // O endereço continua copiável: é com ele que se vai até a máquina.
  expect(screen.getByText('devops')).toBeTruthy()
})
it('os últimos valores têm a hora deles, que não é a de quando a máquina foi vista', () => {
  const first = show(<Block />, { state: 'offline', // 80 s: o relógio desta linha anda de 30 em 30 s, e com 60 s ela às vezes ainda dizia "agora".
    seenAt: Date.now() - 80_000, metrics: metrics({ at: Date.now() - 5 * 3_600_000 }) }, null)
  expect(screen.getByText('Sem conexão. Vista pela última vez há 1 min.')).toBeTruthy()
  expect(screen.getByText(/^Últimos valores, medidos há 5 h: Carga/)).toBeTruthy()
  first.unmount()
  show(<Block />, { state: 'offline', seenAt: null, metrics: metrics({ at: Date.now() - 5 * 3_600_000 }) }, null)
  expect(screen.getByText('Sem conexão.')).toBeTruthy()
  expect(screen.getByText(/^Últimos valores, medidos há 5 h/)).toBeTruthy()
})
/** A conexão desta máquina na mão do teste: o relógio dela, as medidas e a queda. */
function wired(skew = 0, live?: LiveMetrics) {
  const status = createStore<PcStatus>({ link: 'live', lastSync: 0 }), device = access.access.get().devices[0]
  vi.spyOn(access, 'liveFor').mockImplementation(id => id === 'casa' ? { device, skew, status, live: createStore(live), on: () => () => {}, fetchInventory: async () => inventory({ protocol: 3 }) } as never : undefined)
  return status
}
it('o atraso da medida sai do relógio da máquina, adiantado ou atrasado', async () => {
  const MIN = 60_000
  answers.machine = () => json({}, 500)
  // 10 min adiantada, medida parada há 9 min: pelo relógio daqui ela ainda estaria no futuro.
  wired(10 * MIN, { metrics: metrics({ at: Date.now() + MIN }) })
  const first = show(<Block />)
  expect(await screen.findByText('Medido há 9 min')).toBeTruthy()
  first.unmount()
  // 10 min atrasada, medida de agora.
  wired(-10 * MIN, { metrics: metrics({ at: Date.now() - 10 * MIN }) })
  show(<Block />)
  await waitFor(() => expect(document.querySelectorAll('[data-measure]').length).toBe(6))
  expect(screen.queryByText(/^Medido/)).toBeNull()
})
it('o uso de cada serviço é relido enquanto a lista está à vista', async () => {
  let cpu = 10
  answers['machine/units'] = () => json({ items: [unit({ cpu: cpu++ })] })
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const { unmount } = show(<Whole />)
  expect(await screen.findByText(/CPU 10%/)).toBeTruthy()
  await act(() => vi.advanceTimersByTimeAsync(21_000))
  expect(await screen.findByText(/CPU 11%/)).toBeTruthy()
  const reads = () => asked.filter(path => path === 'machine/units').length
  unmount()
  const before = reads()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(reads()).toBe(before)
})
it('a máquina que cai com a página aberta: a lista fica em cinza, com a hora, sem estado, sem uso e sem ação, e copiar funciona', async () => {
  const status = wired()
  show(<Whole />)
  await screen.findByText('Sem projeto')
  expect(screen.getAllByRole('button', { name: 'Reiniciar' }).length).toBeGreaterThan(0)
  act(() => status.set({ link: 'live', lastSync: 0, error: GONE }))
  expect(await screen.findByText('Sem conexão. Lista lida agora: as ações voltam quando ela conectar.')).toBeTruthy()
  const list = screen.getByRole('region', { name: 'No ar e rodando' }), row = list.querySelector<HTMLElement>('[data-unit="docker:web"]')!
  expect(list.querySelectorAll('[data-unit]').length).toBe(2)
  expect(row.textContent).toContain('web:42')
  expect(row.textContent).not.toMatch(/no ar|CPU|MB/)
  expect(within(row).getByRole('button', { name: 'Copiar https://loja.exemplo.com/' })).toBeTruthy()
  expect(within(list).queryByRole('button', { name: /^(Reiniciar|Logs)$/ })).toBeNull()
  expect(within(list).queryByText(/Não deu para ler/)).toBeNull()
})
it('sem OTG e com OTG antigo: diz o que falta e o próximo passo, sem medida nem pergunta à máquina', () => {
  const first = show(<Block />, { state: 'waiting' })
  expect(screen.getByText('Esta máquina ainda não tem o OTG instalado.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Ver como instalar' })).toBeTruthy()
  first.unmount(); link('live')
  show(<Block />, {}, 2)
  expect(screen.getByText(/anterior à versão 3/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Como atualizar' })).toBeTruthy()
  expect(document.querySelector('[data-measure]')).toBeNull()
  expect(asked.filter(path => /^(projects|tasks|machine)/.test(path) && path !== 'machines')).toEqual([])
})
it('o sistema que não informa: traço na medida e o motivo embaixo, uma vez só', async () => {
  const why = say('O Android não deixa ler.')
  answers.machine = () => json({ machine: {}, metrics: metrics({ load: { unknown: 'unsupported', why }, net: { unknown: 'denied', why } }), alerts: [] })
  show(<Block />)
  expect(await screen.findByText('Carga, Rede: O Android não deixa ler.')).toBeTruthy()
  expect(document.querySelector('[data-measure=load]')!.textContent).toContain('–')
  expect(document.querySelector('[data-measure=cpu]')!.textContent).toContain('61%')
})
it('sistema sem suporte: diz que só há terminal, e o terminal continua', async () => {
  answers.machine = () => json({ error: 'sem medidas', outdated: true }, 501)
  show(<Block />, { features: features({ metrics: { ready: false } }) })
  expect(await screen.findByText(/^Só terminal nesta máquina/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Terminal' })).toBeTruthy()
})
it('sem Docker não é erro; sem acesso ao Docker, o aviso traz o motivo', async () => {
  const first = show(<Block />, { features: features({ docker: { ready: false } }) })
  expect(await screen.findByText('Loja')).toBeTruthy()
  expect(screen.queryByText(/contêineres\./)).toBeNull()
  first.unmount()
  show(<Block />, { features: features({ docker: { ready: false, reason: 'O usuário devops não está no grupo docker.' } }) })
  expect(await screen.findByText('O OTG não pode ver os contêineres. O usuário devops não está no grupo docker.')).toBeTruthy()
})
it('só leitura: vê e lê os logs, não reinicia, e o motivo está à vista', async () => {
  show(<ul><UnitRow unit={unit()} pc="casa" /></ul>, { features: features({ ops: { ready: false, reason: 'Travado no host.json.' } }) })
  expect((screen.getByRole('button', { name: 'Reiniciar' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: 'Logs' }) as HTMLButtonElement).disabled).toBe(false)
  expect(screen.getByText('Travado no host.json.')).toBeTruthy()
})
it('a unidade travada mostra o cadeado e o motivo; sem permissão não há botão nenhum além de ler', () => {
  const first = show(<ul><UnitRow unit={unit({ id: 'system:ssh', name: 'ssh', actions: ['logs'], locked: 'Parar o ssh trancaria você do lado de fora.' })} pc="casa" /></ul>)
  expect(screen.getByText('Parar o ssh trancaria você do lado de fora.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Reiniciar' })).toBeNull()
  first.unmount()
  show(<ul><UnitRow unit={unit()} pc="casa" /></ul>, { can: ['published.view', 'machines.view'] })
  expect(screen.queryByRole('button', { name: 'Reiniciar' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Logs' })).toBeTruthy()
})
it('quem não muda o sistema lê avisos, medidas e segurança sem botão que terminaria em recusa', async () => {
  const swap = { op: 'swap.create', params: { sizeMb: 2048 } } as const
  answers['machine/security'] = () => json({ checkedAt: Date.now(), ports: [], checks: [{ id: 'swap', state: 'warn', what: say('Sem swap: programas fecham.'), fix: swap }] })
  const alert: MachineAlert = { id: 'no-swap', level: 'warn', what: say('Sem swap: se a RAM acabar, programas fecham.'), fix: swap }
  const Screens = () => { const own = useMachine('casa'); return <><ul><AlertItem machine={own} alert={alert} /></ul><SwapGap machine={{ ...own, metrics: metrics() }} /><SecurityTab machine={own} /></> }
  const buttons = () => [...document.querySelectorAll('a, button')].map(node => node.textContent).filter(text => text === 'Configurar').length
  const first = show(<Screens />)
  expect(await screen.findByText('Sem swap: programas fecham.')).toBeTruthy()
  const full = buttons()
  first.unmount()
  show(<Screens />, { can: ['machines.view', 'published.view'] })
  expect(await screen.findByText('Sem swap: programas fecham.')).toBeTruthy()
  expect([full >= 2, buttons()]).toEqual([true, 0])
})
it('com a máquina fora do ar, o aviso fica e a operação que o resolve não é oferecida; a tela que explica, sim', () => {
  const alerts: MachineAlert[] = [{ id: 'no-swap', level: 'warn', what: say('Sem swap.'), fix: { op: 'swap.create', params: { sizeMb: 2048 } } }, { id: 'ssh', level: 'danger', what: say('O ssh aceita senha.'), fix: { open: 'security' } }]
  const List = () => { const own = useMachine('casa'); return <ul>{alerts.map(alert => <AlertItem key={alert.id} machine={own} alert={alert} />)}</ul> }
  show(<List />, { state: 'offline' }, null)
  expect(screen.getByText('Sem swap.').closest('li')!.querySelector('a, button')).toBeNull()
  expect(screen.getByText('O ssh aceita senha.').closest('li')!.querySelector('a')).toBeTruthy()
})
it('"Configurar" o swap só aparece quando dá para criar agora: não com a máquina parada, nem travada, nem sem permissão', () => {
  const Gap = ({ more = {} }: { more?: Partial<MachineView> }) => { const own = useMachine('casa'); return <SwapGap machine={{ ...own, metrics: metrics(), ...more }} /> }
  const link = (more: Partial<MachineView>) => { const view = show(<Gap more={more} />); const found = [screen.getByText('Sem swap') !== null, screen.queryByRole('link', { name: 'Configurar' }) !== null]; view.unmount(); return found }
  expect(link({ state: 'online' })).toEqual([true, true])
  expect(link({ state: 'offline' })).toEqual([true, false])
  expect(link({ state: 'online', features: features({ ops: { ready: false, reason: 'Travado no host.json.' } }) })).toEqual([true, false])
  expect(link({ state: 'online', can: ['machines.view'] })).toEqual([true, false])
})
it('reiniciar uma unidade passa pela prévia: nada roda no primeiro toque', async () => {
  show(<ul><UnitRow unit={unit()} pc="casa" /></ul>)
  await userEvent.click(screen.getByRole('button', { name: 'Reiniciar' }))
  expect(await screen.findByRole('dialog', { name: 'Reiniciar web?' })).toBeTruthy()
  expect(sent).toEqual([{ action: 'plan', op: 'unit.restart', params: { unit: 'docker:web' } }])
})
it('tarefa em andamento aparece no bloco e abre os passos ao lado', async () => {
  const task: Task = { id: 't-1', op: 'agent.install', machine: 'casa', owner: null, title: say('Instalar o Codex'), state: 'running', steps: [], startedAt: Date.now() - 40_000 } as unknown as Task
  answers.tasks = () => json({ items: [task, { ...task, id: 't-0', title: say('Já acabou'), state: 'done' }] })
  show(<Block />)
  await userEvent.click(await screen.findByRole('link', { name: /Instalar o Codex/ }))
  expect(screen.getByTestId('where').textContent).toContain('lado=tarefa')
  expect(screen.queryByText('Já acabou')).toBeNull()
})
it('em Deploy, o que não é de projeto também está no ar; processo solto, não', async () => {
  show(<Block />, { role: 'deploy' })
  expect(await screen.findByText('caddy')).toBeTruthy()
  expect(screen.getByRole('region', { name: 'No ar' }).textContent).toContain('Loja')
})
it('a Visão geral separa por projeto e mostra as portas que respondem de fora', async () => {
  show(<Whole />)
  expect(await screen.findByText('Sem projeto')).toBeTruthy()
  await userEvent.click(screen.getByRole('tab', { name: 'Portas' }))
  expect(screen.getByText('443/tcp').closest('li')!.textContent).toContain('responde de fora')
  expect(screen.getByText('3000/tcp').closest('li')!.textContent).toContain('só dentro da máquina')
})
it('quem usa agora: até cinco e o resto em "Outros", que não tem menu nem link', async () => {
  const item = (id: string, ram: number, kind: Consumer['kind'] = 'process'): Consumer => ({ id, kind, name: id, ram, cpu: 1 })
  answers['machine/consumers'] = () => json({ items: [item('others', 9e9, 'others'), item('agent:claude', 2e9, 'agent'), ...[1, 2, 3, 4, 5].map(n => item('project:p' + n, n * 1e8, 'project'))] })
  const View = () => <Consumers machine={useMachine('casa')} />
  show(<View />)
  const list = (await screen.findByText('Outros')).closest('ul')!
  const lines = within(list).getAllByRole('listitem')
  expect(lines).toHaveLength(6)
  const others = lines.at(-1)!
  expect(others.textContent).toContain('Outros')
  expect(within(others).queryAllByRole('button')).toEqual([])
  expect(within(others).queryAllByRole('link')).toEqual([])
  expect(within(lines[0]!).getByRole('button')).toBeTruthy()
  await userEvent.click(screen.getByRole('tab', { name: 'Rede' }))
  await waitFor(() => expect(asked).toContain('machine/consumers?of=net'))
})
it('os avisos: o mais grave primeiro, com a ação; "Está certo assim" some na hora e só vai para a máquina depois do tempo de desfazer', async () => {
  const alerts: MachineAlert[] = [{ id: 'ram', level: 'warn', what: say('A memória está em 88%.') }, { id: 'ssh', level: 'danger', what: say('O ssh aceita senha.'), fix: { open: 'security' } }]
  answers.machine = () => json({ machine: {}, metrics: metrics(), alerts })
  show(<AlertsSheet pc="casa" item="" onClose={() => {}} />, { alerts })
  const lines = await screen.findAllByRole('listitem')
  expect(lines[0]!.textContent).toContain('O ssh aceita senha.')
  vi.useFakeTimers()
  act(() => { within(lines[1]!).getByRole('button', { name: 'Está certo assim' }).click() })
  expect(screen.queryByText('A memória está em 88%.')).toBeNull()
  expect(sent).toEqual([])
  // Os 8 s do desenho.
  await act(() => vi.advanceTimersByTimeAsync(7800))
  expect(sent).toEqual([])
  await act(() => vi.advanceTimersByTimeAsync(300))
  expect(sent).toEqual([{ action: 'dismiss-alert', id: 'ram' }])
})
it('a correção automática diz em cada aviso o que faz e por quê; com a máquina fora ela não promete nada', async () => {
  const alerts: MachineAlert[] = [
    { id: 'down:x', level: 'danger', what: say('fila caiu.'), care: { state: 'person', why: { text: 'A segunda IA não aprovou a correção: {{why}}', params: { why: 'falta uma variável.' } } } },
    { id: 'no-swap', level: 'warn', what: say('Sem swap.'), care: { state: 'working' } }]
  answers.machine = () => json({ machine: {}, metrics: metrics(), alerts })
  const first = show(<AlertsSheet pc="casa" item="" onClose={() => {}} />, { alerts })
  const lines = await screen.findAllByRole('listitem')
  expect(lines[0]!.textContent).toContain('Precisa de você. A segunda IA não aprovou a correção: falta uma variável.')
  expect(lines[1]!.textContent).toContain('O OTG está corrigindo.')
  first.unmount(); link('offline')
  show(<AlertsSheet pc="casa" item="" onClose={() => {}} />, { state: 'offline', seenAt: Date.now(), alerts }, null)
  expect(await screen.findByText('Sem swap.')).toBeTruthy()
  expect(screen.queryByText('O OTG está corrigindo.')).toBeNull()
})
it('avisos de um OTG antigo ou de uma máquina fora do ar: nunca "nenhum aviso", que seria uma segurança falsa', async () => {
  const sheet = <AlertsSheet pc="casa" item="" onClose={() => {}} />
  const first = show(sheet, {}, 2)
  expect(await screen.findByText('Atualize o OTG desta máquina')).toBeTruthy()
  expect(screen.queryByText('Nenhum aviso nesta máquina.')).toBeNull()
  first.unmount(); link('offline')
  const second = show(sheet, { state: 'offline' }, null)
  expect(await screen.findByText('Sem conexão')).toBeTruthy()
  expect(screen.queryByText('Nenhum aviso nesta máquina.')).toBeNull()
  second.unmount()
  show(sheet, { state: 'offline', seenAt: Date.now() - 2 * 3_600_000, alerts: [{ id: 'swap', level: 'warn', what: say('O swap está em 60%.') }] }, null)
  expect(await screen.findByText('O swap está em 60%.')).toBeTruthy()
  expect(screen.getByText('Sem conexão. Avisos de quando ela foi vista pela última vez, há 2 h.')).toBeTruthy()
})
it('avisos ainda chegando não dizem que não há nenhum', async () => {
  let answer = (_: Response) => {}
  vi.mocked(fetch).mockImplementation(() => new Promise(resolve => { answer = resolve }))
  show(<AlertsSheet pc="casa" item="" onClose={() => {}} />)
  expect(screen.queryByText('Nenhum aviso nesta máquina.')).toBeNull()
  act(() => answer(json({ machine: {}, metrics: metrics(), alerts: [] })))
  expect(await screen.findByText('Nenhum aviso nesta máquina.')).toBeTruthy()
})
it('os logs: busca, conta o que achou e pede só o que é novo', async () => {
  answers['machine/logs'] = () => json({ unit: 'docker:web', lines: [{ at: 1, text: 'GET / 200' }, { at: 2, text: 'WARN lento' }], cursor: 'c-1' })
  show(<LogsSheet pc="casa" item="docker:web" onClose={() => {}} />)
  expect(await screen.findByText('2 linhas')).toBeTruthy()
  await userEvent.type(screen.getByLabelText('Buscar nos logs'), 'warn')
  expect(await screen.findByText('1 de 2 linhas')).toBeTruthy()
  expect(screen.queryByText('GET / 200')).toBeNull()
  answers['machine/logs'] = () => json({ unit: 'docker:web', lines: [], cursor: 'c-1' })
  await waitFor(() => expect(asked.filter(path => path.startsWith('machine/logs')).at(-1)).toContain('c-1'), { timeout: 4000 })
})
it('logs que não deu para ler: a mensagem e o botão, sem fechar o painel', async () => {
  answers['machine/logs'] = () => json({ error: 'O contêiner não existe mais.' }, 500)
  show(<LogsSheet pc="casa" item="docker:web" onClose={() => {}} />)
  expect(await screen.findByText(/Não deu para ler os logs\./)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy()
})
