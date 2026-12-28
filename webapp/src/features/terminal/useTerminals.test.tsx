import { act, waitFor } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import * as api from '@/lib/api'
import type { TerminalLayout } from '@/lib/contract'
import { createStore } from '@/lib/store'
import { keys } from '@/live/live'
import { enter, leave, pc } from '@/test/app'
import { mount } from '@/test/render'
import { areaOf, setGrid } from './model'
import { useTerminals, type Terminals } from './useTerminals'

const area = (id: string, terminals: string[], grid: unknown = null, name = id) => ({ id, name, terminals, grid })
/** Uma máquina e o que está gravado nela; os aparelhos desta pessoa leem e gravam aqui. */
const machine = { items: [] as string[], layout: { version: 0, areas: [] } as TerminalLayout, saves: [] as TerminalLayout[], calls: [] as string[] }
let screen: Terminals
let again: () => Promise<void> = async () => {}
const device = pc()
const Probe = () => { const all = useTerminals('casa', device, true); useLayoutEffect(() => { screen = all }); return null }
vi.mock('@/live/machines', async original => ({ ...await original<object>(), usePerson: () => ({}) }))
beforeEach(() => {
  enter(device)
  Object.assign(machine, { items: ['t1', 't2'], layout: { version: 35, active: 'a', areas: [area('a', ['t1', 't2'], { x: 2 })] }, saves: [], calls: [] })
  vi.spyOn(access, 'liveFor').mockImplementation(() => ({ device, skew: 0, status: createStore({ link: 'live', lastSync: 0 }), on: () => () => {} }) as never)
  vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => {
    const ask = body as { action: string; layout?: TerminalLayout }
    machine.calls.push(ask.action)
    if (ask.action === 'list') return { items: machine.items.map(id => ({ id })) } as never
    if (ask.action === 'open') { machine.items = [...machine.items, 't9']; return { id: 't9' } as never }
    if (ask.action === 'save-layout') {
      machine.saves.push(ask.layout!)
      if (ask.layout!.version !== machine.layout.version) throw new api.ApiError('O arranjo mudou em outro aparelho.', 409, { layout: machine.layout })
      machine.layout = { ...ask.layout!, version: ask.layout!.version + 1 }
    }
    return { layout: machine.layout } as never
  })
})
afterEach(() => { leave(); vi.useRealTimers() })
const show = async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  mount(<Probe />, '/', queries => { again = async () => { await act(async () => { await queries.invalidateQueries({ queryKey: keys.machine('casa', 'layout') }) }) } })
  await waitFor(() => expect(screen.ready).toBe(true))
}
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

it('outra tela dividiu: o terminal novo entra onde ela disse, e esta não grava nada por cima', async () => {
  await show()
  // A outra tela abriu o t3 e ainda não gravou onde ele fica.
  machine.items = ['t1', 't2', 't3']
  await again()
  await later(1000)
  expect([areaOf(screen.layout, 't3'), machine.saves]).toEqual([undefined, []])
  machine.layout = { version: 36, active: 'a', areas: [area('a', ['t1', 't3', 't2'], { x: 3 })] }
  await again()
  await later(8000)
  expect(screen.layout.areas).toEqual([area('a', ['t1', 't3', 't2'], { x: 3 })])
  expect(machine.saves).toEqual([])
  // Encerrado em outra tela: some daqui, sem outra gravação.
  machine.items = ['t1', 't2']
  await again()
  await later(1000)
  expect([screen.layout.areas[0]!.terminals, machine.saves]).toEqual([['t1', 't2'], []])
})

it('terminal que ninguém pôs em lugar nenhum entra na área em uso depois do prazo; o aberto aqui, na hora', async () => {
  await show()
  machine.items = ['t1', 't2', 't3']
  await again()
  await later(6000)
  await waitFor(() => expect(machine.saves.map(item => item.areas[0]!.terminals)).toEqual([['t1', 't2', 't3']]))
  await act(async () => { await screen.open({ machine: true }) })
  await waitFor(() => expect(areaOf(screen.layout, 't9')?.id).toBe('a'))
  await later(500)
  expect(machine.saves.at(-1)?.areas[0]!.terminals).toEqual(['t1', 't2', 't3', 't9'])
})

it('409: a divisão feita aqui fica quando lá só mudou outra coisa, e o terminal que lá é novo não se perde', async () => {
  await show()
  machine.items = ['t1', 't2', 't4']
  machine.layout = { version: 36, active: 'b', areas: [area('a', ['t1', 't2'], { x: 2 }), area('b', ['t4'])] }
  act(() => { screen.update(now => setGrid(now, 'a', { x: 7 }, ['t2', 't1'])) })
  await later(500)
  expect(machine.saves.map(item => item.version)).toEqual([35])
  expect(screen.layout.areas).toEqual([area('a', ['t2', 't1'], { x: 7 }), area('b', ['t4'])])
  await later(500)
  expect(machine.saves.at(-1)).toEqual({ version: 36, active: 'b', areas: [area('a', ['t2', 't1'], { x: 7 }), area('b', ['t4'])] })
  expect(machine.layout.version).toBe(37)
})
