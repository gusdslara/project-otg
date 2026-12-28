import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { UnitRow } from '@/features/machines/UnitRow'
import { runOp } from '@/features/ops/run'
import type { HostReply, Machine, Unit } from '@/lib/contract'
import { keys } from '@/live/live'
import { useMachine } from '@/live/machines'
import { enter, inventory, leave, online, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { AlwaysSection } from './AlwaysSection'
import { ReturnLine } from './ReturnLine'

vi.mock('@/features/ops/run', () => ({ runOp: vi.fn(() => Promise.resolve(undefined)) }))
type Report = HostReply['GET machine/always']
const text = (value: string) => ({ text: value }), fix = (id: string) => ({ op: 'always.fix' as const, params: { items: [id] } })
const at = Date.now() - 30 * 60_000, by = { by: 'Ana', at }
const boot = (change: Partial<NonNullable<Report['boot']>> = {}): NonNullable<Report['boot']> => ({ machineAt: at, otgAt: at + 40_000, checkedAt: at + 100_000, ...change })
const checks: Report['checks'] = [
  { id: 'systemd', state: 'ok', what: text('O systemd o liga de novo.') }, { id: 'suspend', state: 'warn', what: text('Ela suspende.'), fix: fix('suspend') as never },
  { id: 'battery', state: 'ask', what: text('A bateria pode cortar a rede.') }, { id: 'linger', state: 'danger', what: text('Só liga com alguém dentro.'), fix: fix('linger') as never }, { id: 'memory', state: 'warn', what: text('Cai junto.'), fix: fix('memory') as never },
]
const unit = (id: string, change: Partial<Unit> = {}): Unit => ({ id, kind: 'container', name: id.replace(/^\w+:/, ''), ports: [], urls: [], state: 'running', actions: ['logs', 'stop', 'restart'], ...change })
function show(node: 'section' | 'line' | Unit, report: Partial<Report> = {}, change: Partial<Machine> = {}, units: Unit[] = []) {
  const Node = () => { const view = useMachine('casa'); return node === 'section' ? <AlwaysSection machine={view} /> : node === 'line' ? <ReturnLine machine={view} /> : <ul><UnitRow unit={node} pc="casa" /></ul> }
  return mount(<Node />, '/', queries => { listMachines(queries, [machine({ bootedAt: at, ...change })]); queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3 })); queries.setQueryData(keys.machine('casa', 'units'), { items: units }); queries.setQueryData(keys.machine('casa', 'always'), { at, checks, boot: null, units: [], ...report }) })
}
beforeEach(() => { enter(pc()); online(); localStorage.clear(); vi.mocked(runOp).mockClear(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))) })
afterEach(() => { leave(); vi.unstubAllGlobals() })
const row = (id: string) => within(document.querySelector<HTMLElement>('[data-always="' + id + '"]')!)
const asked = () => vi.mocked(runOp).mock.lastCall?.slice(1)

it('o que impede a volta vem primeiro, com um botão por linha; o que está certo fica recolhido', async () => {
  show('section')
  expect([...document.querySelectorAll('[data-always]')].map(item => item.getAttribute('data-always'))).toEqual(['linger', 'suspend', 'memory', 'battery', 'systemd'])
  expect(row('systemd').getByText('O systemd o liga de novo.')).not.toBeVisible()
  expect(row('battery').queryByRole('button')).toBeNull()
  expect(row('battery').getByRole('img', { name: 'Confira na máquina' })).toBeInTheDocument()
  await userEvent.click(row('linger').getByRole('button', { name: 'Corrigir: Só liga com alguém dentro.' }))
  expect(asked()).toEqual(['always.fix', { items: ['linger'] }])
  await userEvent.click(screen.getByRole('button', { name: 'Corrigir tudo' }))
  expect(asked()).toEqual(['always.fix', { items: ['linger', 'suspend', 'memory'] }])
})
it('sem o ajudante com root, "Corrigir tudo" deixa de fora o que só ele faz', async () => {
  const ready = { ready: true }, features = Object.fromEntries(['metrics', 'docker', 'services', 'caddy', 'updates', 'ops', 'inspect', 'terminal', 'desktop', 'dependencies'].map(id => [id, ready]))
  show('section', {}, { features: { ...features, admin: { ready: false } } as Machine['features'] })
  await userEvent.click(screen.getByRole('button', { name: 'Corrigir tudo' }))
  expect(asked()).toEqual(['always.fix', { items: ['linger', 'memory'] }])
  expect(row('suspend').getByRole('button', { name: /^Corrigir/ })).toBeEnabled()
})
it('só diz "Comprovado" depois de uma partida em que o OTG subiu sozinho', () => {
  const { unmount } = show('section', { checks: [checks[0]!] })
  expect(screen.getByText('Ainda não comprovado')).toBeInTheDocument()
  unmount()
  const second = show('section', { boot: boot({ alone: true, units: { total: 2, back: 1, missing: [{ unit: 'docker:web', name: 'web', why: text('A porta dele não responde.') }] } }) })
  expect(screen.getByText(/^Comprovado no reinício de .+: o OTG subiu sozinho, em 40 s\.$/)).toBeInTheDocument()
  expect(screen.getByText('web: A porta dele não responde.')).toBeInTheDocument()
  second.unmount()
  show('section', { boot: boot() })
  expect(screen.getByText('Ainda não comprovado')).toBeInTheDocument()
  expect(screen.getByText(/^O OTG voltou no reinício de .+, em 40 s\. Não dá para saber/)).toBeInTheDocument()
  expect(screen.queryByText(/^Comprovado/)).toBeNull()
})
it('quem não administra a máquina lê a conferência sem os botões', () => {
  show('section', { units: [{ unit: 'docker:web', name: 'web', on: by }] }, { can: ['machines.view'] }, [unit('docker:web')])
  expect(row('linger').getByText('Só liga com alguém dentro.')).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
})
it('cada serviço marcado diz como está e tem o botão que resolve aquilo', async () => {
  const on = by
  show('section', { units: [{ unit: 'docker:web', name: 'web', on }, { unit: 'docker:db', name: 'db', on, stopped: by }, { unit: 'docker:fila', name: 'fila', on, lost: true }, { unit: 'docker:velho', name: 'velho', on, stopped: by, absent: 'gone' }, { unit: 'docker:mudo', name: 'mudo', on, absent: 'unknown' }, { unit: 'user:fora.service', name: 'fora', on }] }, {}, [unit('docker:web'), unit('docker:db', { state: 'stopped' }), unit('docker:fila')])
  const marked = (id: string) => within(document.querySelector<HTMLElement>('[data-marked="' + id + '"]')!)
  expect(marked('docker:db').getByText(/^parado por Ana, /)).toBeInTheDocument()
  for (const [id, name, call] of [['docker:web', 'Tirar: web', ['unit.always', { unit: 'docker:web', on: false }]], ['docker:db', 'Iniciar: db', ['unit.start', { unit: 'docker:db' }]], ['docker:fila', 'Marcar de novo: fila', ['unit.always', { unit: 'docker:fila', on: true }]], ['docker:velho', 'Tirar: velho', ['unit.always', { unit: 'docker:velho', on: false }]], ['user:fora.service', 'Tirar: fora', ['unit.always', { unit: 'user:fora.service', on: false }]]] as const) {
    await userEvent.click(marked(id).getByRole('button', { name }))
    expect(asked()).toEqual(call)
  }
  expect(marked('docker:velho').getByText('Não está mais nesta máquina.')).toBeInTheDocument()
  // Sem resposta do Docker, não se diz que ele sumiu nem se oferece tirar a marca.
  expect(marked('docker:mudo').getByText(/^Não deu para conferir/)).toBeInTheDocument()
  expect(marked('docker:mudo').queryByRole('button')).toBeNull()
})

it('a linha da volta conta o que voltou e some, no bloco e na Visão geral, quando a pessoa fecha', async () => {
  const report = { boot: boot({ units: { total: 6, back: 6, missing: [] }, sessions: 3, cards: { back: 0, asking: 1 } }) }
  const { unmount } = show('line', report)
  expect(screen.getByRole('status')).toHaveTextContent(/^Voltou .+\. OTG em 40 s · 6 de 6 serviços · 3 conversas retomadas · 1 card espera você$/)
  await userEvent.click(screen.getByRole('button', { name: 'Fechar o aviso da volta' }))
  expect(screen.queryByRole('status')).toBeNull()
  unmount()
  show('line', report)
  expect(screen.queryByRole('status')).toBeNull()
})
it('a linha da volta diz quem não voltou, e não aparece sem prova nem depois de 24 h', () => {
  const missing = show('line', { boot: boot({ machineAt: at - 1000, checkedAt: undefined, units: { total: 2, back: 1, missing: [{ unit: 'docker:fila', name: 'fila' }] } }) })
  expect(screen.getByRole('status')).toHaveTextContent('Não voltou: fila')
  expect(screen.getByRole('status')).toHaveAttribute('data-tone', 'danger')
  missing.unmount()
  const dark = show('line', { boot: boot({ machineAt: at - 2000, units: { total: 2, back: 1, missing: [{ unit: 'docker:fila', name: 'fila', unsure: true }] } }) })
  expect(screen.getByRole('status')).toHaveTextContent('Não deu para conferir: fila')
  expect(screen.getByRole('status')).not.toHaveTextContent('Não voltou')
  expect(screen.getByRole('status')).toHaveAttribute('data-tone', 'warn')
  dark.unmount()
  const none = show('line')
  expect(screen.queryByRole('status')).toBeNull()
  none.unmount()
  const old = Date.now() - 25 * 3_600_000
  show('line', { boot: boot({ machineAt: old, otgAt: old + 40_000 }) }, { bootedAt: old })
  expect(screen.queryByRole('status')).toBeNull()
})
it('uma máquina ligada há dias não pergunta nada por causa da linha da volta', () => {
  mount(<Old />, '/', queries => { listMachines(queries, [machine({ bootedAt: at - 5 * 86_400_000 })]); queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3 })) })
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('machine/always'))).toEqual([])
})
const Old = () => <ReturnLine machine={useMachine('casa')} />

it('a linha do serviço mostra a marca e o menu a põe e tira; processo solto diz por que não dá', async () => {
  const web = unit('docker:web'), first = show(web)
  await userEvent.click(screen.getByRole('button', { name: 'Ações de web' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Deixar sempre no ar' }))
  expect(asked()).toEqual(['unit.always', { unit: 'docker:web', on: true }])
  first.unmount()
  const second = show(web, { units: [{ unit: 'docker:web', name: 'web', on: by }] })
  expect(screen.getByText('sempre no ar')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Ações de web' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Tirar do sempre no ar' }))
  expect(asked()).toEqual(['unit.always', { unit: 'docker:web', on: false }])
  second.unmount()
  const third = show({ ...web, state: 'stopped', actions: ['start'] }, { units: [{ unit: 'docker:web', name: 'web', on: by, stopped: { by: null, at } }] })
  expect(screen.getByText(/^parado fora do painel, /)).toBeInTheDocument()
  third.unmount()
  show(unit('pid:42', { kind: 'process', name: 'bun run dev', actions: [], locked: 'Foi aberto por um terminal.' }))
  await userEvent.click(screen.getByRole('button', { name: 'Ações de bun run dev' }))
  const item = screen.getByRole('menuitem', { name: /Deixar sempre no ar/ })
  expect(item).toHaveTextContent('Foi aberto à mão: nada o liga de novo.')
  // A prévia é da máquina, e é ela que diz o que fazer no lugar.
  await userEvent.click(item)
  expect(asked()).toEqual(['unit.always', { unit: 'pid:42', on: true }])
})
it('quando a máquina não responde a conferência, a seção diz e deixa tentar de novo', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: 'Falhou aqui.' }), { status: 500, headers: { 'Content-Type': 'application/json' } }))))
  const Node = () => <AlwaysSection machine={useMachine('casa')} />
  mount(<Node />, '/', queries => { listMachines(queries, [machine({})]); queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3 })) })
  await waitFor(() => expect(screen.getByText(/Não deu para conferir o que volta sozinho\./)).toBeInTheDocument())
  expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeEnabled()
})
