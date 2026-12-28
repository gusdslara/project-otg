import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MachineActions } from '@/features/machines/MachineBlock'
import { Dialogs, Toasts } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { TerminalLayout } from '@/lib/contract'
import { keys } from '@/live/live'
import { useMachine } from '@/live/machines'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { mount } from '@/test/render'
import { term } from './call'
import type { DockHandle } from './Dock'
import TerminalPage, { Expiry } from './TerminalPage'

// O terminal em si tem o teste dele (TerminalPanel.test.tsx); aqui é quem cuida das áreas, das abas e do arranjo.
vi.mock('./Screen', () => ({ ExitHint: () => null, Screen: ({ id, keys, onFocus }: { id: string; keys?: unknown; onFocus?(): void }) => <button type="button" data-testid="tela" data-keys={String(Boolean(keys))} onClick={onFocus}>{id}</button> }))
const dock = vi.hoisted(() => ({ next: [] as unknown[], change: (_grid: unknown, _terminals: string[]) => {} }))
vi.mock('./Dock', () => ({ default: ({ area, onChange, ref }: { area: { terminals: string[] }; onChange(grid: unknown, terminals: string[]): void; ref: { current: DockHandle | null } }) => {
  dock.change = onChange
  ref.current = { put: (id, where) => { dock.next.push([id, where]) }, move() {}, search() {}, active: () => area.terminals[0] }
  return <div data-testid="divisoes">{area.terminals.join(' ')}</div>
} }))
const elevate = vi.hoisted(() => ({ asked: 0 }))
vi.mock('@/features/auth/elevate', () => ({ elevate: async () => { elevate.asked++; return true } }))

const T1 = 'otg-000000000001', T2 = 'otg-000000000002', T3 = 'otg-000000000003'
const row = (id: string, name: string | null, owner: string | null = null) => ({ id, name, owner, created: 1, cwd: '/home/ana/loja', command: 'bash', target: { project: 'p1' } })
/** A máquina de mentira: o que está aberto, o arranjo guardado e o que foi pedido a ela. */
const machine = { items: [row(T1, 'testes'), row(T2, null)], layout: { version: 0, areas: [] } as TerminalLayout, saves: [] as TerminalLayout[], conflict: undefined as TerminalLayout | undefined, refuse: undefined as api.ApiError | undefined, opened: [] as object[] }
function serve() {
  return vi.spyOn(api, 'request').mockImplementation(async (_device, path, body) => {
    if (path !== 'terminal') return { items: [] } as never
    const ask = body as { action: string; layout?: TerminalLayout; target?: object; id?: string; name?: string }
    if (machine.refuse) throw machine.refuse
    if (ask.action === 'list') return { items: machine.items } as never
    if (ask.action === 'layout') return { layout: machine.layout } as never
    if (ask.action === 'open') { machine.opened.push(ask.target!); machine.items = [...machine.items, row(T3, ask.name ?? null)]; return { id: T3 } as never }
    if (ask.action === 'rename') { machine.items = machine.items.map(item => item.id === ask.id ? { ...item, name: ask.name! } : item); return { ok: true } as never }
    if (ask.action === 'close') { machine.items = machine.items.filter(item => item.id !== ask.id); return { ok: true } as never }
    if (ask.action === 'save-layout') {
      machine.saves.push(ask.layout!)
      // Outro aparelho gravou antes: quem chega com a versão antiga recebe o arranjo de lá.
      if (machine.conflict && ask.layout!.version !== machine.conflict.version) throw new api.ApiError('O arranjo mudou em outro aparelho.', 409, { layout: machine.conflict })
      machine.layout = { ...ask.layout!, version: ask.layout!.version + 1 }
      return { layout: machine.layout } as never
    }
    return {} as never
  })
}
beforeEach(() => {
  touchScreen(); enter(pc()); online()
  Object.assign(machine, { items: [row(T1, 'testes'), row(T2, null)], layout: { version: 0, areas: [] }, saves: [], conflict: undefined, refuse: undefined, opened: [] })
  dock.next = []; elevate.asked = 0
})
afterEach(() => { leave(); vi.unstubAllGlobals(); vi.useRealTimers() })
const Actions = () => <MachineActions machine={useMachine('casa')} />
const show = (protocol?: number, me?: object) => mount(<><Actions /><Routes><Route path="/terminal/:pc" element={<TerminalPage />} /></Routes><Dialogs /><Toasts /></>, '/terminal/casa', queries => {
  queries.setQueryData(keys.inventory('casa'), inventory({ protocol }))
  if (me) queries.setQueryData(['me', 'casa'], me)
})
const wide = () => vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: true, addEventListener() {}, removeEventListener() {} }))
const area = (id: string, name: string, terminals: string[]) => ({ id, name, terminals, grid: null })

it('a máquina 0.3.1 não abre terminal fora de um projeto: a tela diz para atualizar, em vez de um botão que responde "Projeto inválido."', async () => {
  machine.items = []
  const request = serve()
  const old = show()
  expect(await screen.findByRole('button', { name: 'Como atualizar' })).toBeTruthy()
  expect([screen.queryByRole('link', { name: 'Terminal' }), screen.queryByRole('button', { name: 'Abrir terminal' })]).toEqual([null, null])
  expect(request.mock.calls.filter(call => call[1] === 'terminal')).toEqual([])
  old.unmount()
  show(3)
  expect(await screen.findByRole('button', { name: 'Abrir terminal' })).toBeTruthy()
  await waitFor(() => expect(screen.getByRole('link', { name: 'Terminal' })).toBeTruthy())
})

it('no celular: um terminal por vez, a lista por área, e o que estava aberto sem lugar ganha um e é gravado', async () => {
  machine.layout = { version: 4, active: 'loja', areas: [area('loja', 'Loja', [T1, 'otg-00000000dead']), area('servidor', 'Servidor', [])] }
  serve()
  show(3)
  expect((await screen.findByTestId('tela')).textContent).toBe(T1)
  await userEvent.click(screen.getByRole('button', { name: 'Terminal 1 de 2' }))
  const list = await screen.findByRole('dialog', { name: 'Terminais' })
  expect(list.textContent).toContain('Seus terminais continuam abertos em Casa.')
  expect(within(within(list).getByRole('region', { name: 'Servidor' })).getByText('Nenhum terminal nesta área.')).toBeTruthy()
  // O que foi encerrado sai do arranjo, e o segundo terminal, aberto antes de haver arranjo, entra na área em uso.
  await waitFor(() => expect(machine.saves.at(-1)).toEqual({ version: 4, active: 'loja', areas: [area('loja', 'Loja', [T1, T2]), area('servidor', 'Servidor', [])] }))
  for (const button of within(list).getAllByRole('button')) if (button.textContent !== 'Fechar') expect(button.className).toMatch(/min-h-11|size-11/)
  await userEvent.click(within(list).getByRole('button', { name: 'loja' }))
  expect(screen.getByTestId('tela').textContent).toBe(T2)
  expect(screen.getByRole('button', { name: 'Terminal 2 de 2' })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Terminal 2 de 2' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Terminais' })).getByRole('button', { name: 'Renomear loja' }))
  const ask = await screen.findByRole('dialog', { name: 'Nome do terminal' })
  await userEvent.clear(within(ask).getByRole('textbox')); await userEvent.type(within(ask).getByRole('textbox'), 'logs da api')
  await userEvent.click(within(ask).getByRole('button', { name: 'Salvar' }))
  expect(await screen.findByRole('button', { name: 'Encerrar logs da api' })).toBeTruthy()
})

it('dois aparelhos gravando o arranjo: este recebe o de lá, passa a usá-lo e não perde o terminal que só ele mostrava', async () => {
  machine.layout = { version: 1, active: 'a', areas: [area('a', 'Loja', [T1])] }
  // Enquanto esta tela abria, o outro aparelho gravou a versão 2, com outro nome e sem o segundo terminal.
  machine.conflict = { version: 2, active: 'a', areas: [area('a', 'Loja nova', [T1])] }
  serve()
  show(3)
  expect(await screen.findByText('O arranjo mudou em outro aparelho. Esta tela passou a usar o de lá.')).toBeTruthy()
  await waitFor(() => expect(machine.saves).toEqual([
    { version: 1, active: 'a', areas: [area('a', 'Loja', [T1, T2])] },
    { version: 2, active: 'a', areas: [area('a', 'Loja nova', [T1, T2])] },
  ]))
  expect(screen.getByText('Loja nova')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Terminal 1 de 2' })).toBeTruthy()
})

it('no celular a área vazia pode ser escolhida, e a área se renomeia e se fecha pela lista', async () => {
  machine.layout = { version: 4, active: 'loja', areas: [area('loja', 'Loja', [T1, T2]), area('vazia', 'Vazia', [])] }
  serve()
  show(3)
  await userEvent.click(await screen.findByRole('button', { name: 'Terminal 1 de 2' }))
  const list = await screen.findByRole('dialog', { name: 'Terminais' })
  await userEvent.click(within(list).getByRole('button', { name: 'Vazia' }))
  expect(await screen.findByText('Nenhum terminal aberto nesta área')).toBeTruthy()
  await waitFor(() => expect(machine.saves.at(-1)?.active).toBe('vazia'))
  await userEvent.click(screen.getByRole('button', { name: 'Terminais' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Terminais' })).getByRole('button', { name: 'Ações da área Vazia' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Fechar área' }))
  await waitFor(() => expect(machine.saves.at(-1)?.areas.map(item => item.id)).toEqual(['loja']))
})

it('Ver dois: uma barra de teclas só, a do terminal em uso, e com o teclado aberto só ele aparece', async () => {
  const view = Object.assign(new EventTarget(), { width: 390, height: 844 })
  vi.stubGlobal('visualViewport', view)
  const height = (value: number) => act(async () => { view.height = value; view.dispatchEvent(new Event('resize')) })
  machine.layout = { version: 4, active: 'loja', areas: [area('loja', 'Loja', [T1, T2])] }
  serve()
  show(3)
  await userEvent.click(await screen.findByRole('button', { name: 'Terminal 1 de 2' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Terminais' })).getByRole('button', { name: 'Ver dois' }))
  const shown = () => screen.getAllByTestId('tela').map(node => [node.textContent, node.dataset.keys])
  await waitFor(() => expect(shown()).toEqual([[T1, 'true'], [T2, 'false']]))
  await userEvent.click(screen.getAllByTestId('tela')[1]!)
  expect(shown()).toEqual([[T1, 'false'], [T2, 'true']])
  await height(480)
  expect(shown()).toEqual([[T2, 'true']])
  await height(844)
  expect(shown()).toEqual([[T1, 'false'], [T2, 'true']])
  // Deitado, a altura também é pouca, mas é outra largura: os dois continuam.
  view.width = 844
  await height(390)
  expect(shown()).toHaveLength(2)
})

it('na tela larga: áreas no topo, dividir diz onde o terminal novo entra, e o desenho das divisões é gravado', async () => {
  wide()
  machine.layout = { version: 1, active: 'a', areas: [area('a', 'Loja', [T1, T2]), area('b', 'Servidor', [])] }
  serve()
  show(3)
  expect((await screen.findByTestId('divisoes')).textContent).toBe(T1 + ' ' + T2)
  const tabs = within(screen.getByRole('tablist', { name: 'Áreas' })).getAllByRole('tab')
  expect(tabs.map(tab => [tab.textContent, tab.getAttribute('aria-selected')])).toEqual([['Loja', 'true'], ['Servidor', 'false']])
  await userEvent.click(screen.getByRole('button', { name: 'Dividir abaixo' }))
  await waitFor(() => expect(screen.getByTestId('divisoes').textContent).toBe([T1, T2, T3].join(' ')))
  expect([dock.next, machine.opened]).toEqual([[[T3, 'below']], [{ machine: true }]])
  const grid = { grid: { root: { type: 'branch', data: [] }, orientation: 'VERTICAL' }, panels: {} }
  await act(async () => { dock.change(grid, [T2, T1, T3]) })
  await waitFor(() => expect(machine.saves.at(-1)?.areas[0]).toEqual({ id: 'a', name: 'Loja', terminals: [T2, T1, T3], grid }))
  // A outra área não tem terminal: a tela oferece abrir um nela.
  await userEvent.click(tabs[1]!)
  expect(await screen.findByText('Nenhum terminal aberto nesta área')).toBeTruthy()
  await waitFor(() => expect(machine.saves.at(-1)?.active).toBe('b'))
})

it('o administrador vê os terminais dos outros só para encerrar, e a trava da máquina aparece com o motivo', async () => {
  machine.items = [row(T1, 'meu'), row(T2, 'do caio', 'u-caio')]
  const request = serve()
  const first = show(3, { user: { id: 'u-ana', name: 'Ana', role: 'admin', language: 'pt-BR' }, machines: [{ id: 'casa', name: 'Casa', role: 'dev', state: 'online', seenAt: 1, can: ['terminal.open', 'machines.view'] }], can: [] })
  await userEvent.click(await screen.findByRole('button', { name: 'Terminal 1 de 1' }))
  const list = await screen.findByRole('dialog', { name: 'Terminais' })
  expect(list.textContent).toContain('Pelo painel, você só pode encerrar.')
  // A separação é do painel: quem roda programas na máquina alcança todos, e a tela não promete o contrário.
  expect(list.textContent).toContain('na máquina todos rodam com o mesmo usuário Linux')
  await userEvent.click(within(list).getByRole('button', { name: 'Encerrar do caio' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Encerrar este terminal?' })).getByRole('button', { name: 'Encerrar' }))
  await waitFor(() => expect(request.mock.calls.map(call => call[2])).toContainEqual({ action: 'close', id: T2 }))
  expect(request.mock.calls.map(call => call[2] as { action: string; id?: string }).filter(body => body?.id === T2).map(body => body.action)).toEqual(['close'])
  first.unmount()
  machine.refuse = new api.ApiError('O terminal desta máquina está travado. Só se destrava no host.json dela.', 403, { lock: 'terminal' })
  show(3)
  expect(await screen.findByText('Travado nesta máquina. Só se libera no terminal dela.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Confirmar senha' })).toBeNull()
})

it('avisa 5 minutos antes de a senha vencer, e renovar pede a senha de novo', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
  serve()
  await term(pc(), { action: 'list' })
  const view = mount(<Expiry device={pc()} />)
  expect(screen.queryByRole('status')).toBeNull()
  view.unmount()
  vi.setSystemTime(new Date('2026-12-26T12:56:10Z'))
  mount(<Expiry device={pc()} />)
  expect(screen.getByRole('status').textContent).toContain('O acesso ao terminal vence em 4 min')
  vi.useRealTimers()
  await userEvent.click(screen.getByRole('button', { name: 'Renovar' }))
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  expect(elevate.asked).toBe(1)
})
it('antes de abrir o primeiro terminal, a tela já diz quem mais o alcança', async () => {
  machine.items = []
  serve()
  show(3)
  expect(await screen.findByText(/Um programa desse usuário.*consegue ler e digitar aqui/)).toBeVisible()
})
