import { screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { card } from '@/test/helpers'
import { enter, leave, pc } from '@/test/app'
import { listMachines, machine, stopped } from '@/test/machines'
import { mount } from '@/test/render'
import { CardItem } from './CardItem'
import { CardSummary } from './CardSummary'
import { CardTile } from './CardTile'

beforeEach(() => { enter(pc()) })
afterEach(() => { leave(); vi.restoreAllMocks() })
const waiting = card({ title: 'Fila editável', project: { id: 'p1', name: 'Loja', host: 'casa' }, column: 'coding', stage: 'coding', situation: 'offline', situationText: 'A máquina não responde agora.' })
const places = { quadro: <CardTile card={waiting} onOpen={() => {}} onMove={() => {}} />, resumo: <CardSummary card={waiting} />, listas: <CardItem card={waiting} situation="offline" /> }

for (const [where, element] of Object.entries(places)) it('card de máquina parada espera por ela, e o de uma que caiu está sem conexão: ' + where, () => {
  const asleep = mount(element, '/', queries => listMachines(queries, [stopped()]))
  expect(asleep.container).toHaveTextContent('Esperando a máquina')
  expect(asleep.container).toHaveTextContent('Notebook de casa não está ligada agora.')
  expect(asleep.container).not.toHaveTextContent(/sem conexão/i)
  asleep.unmount()
  mount(element, '/', queries => listMachines(queries, [machine({ state: 'offline' })]))
  expect(document.body).toHaveTextContent('Notebook de casa está sem conexão.')
  expect(screen.queryByText('Esperando a máquina')).toBeNull()
})
it('na fila, o motivo também é o da máquina', () => {
  const queued = card({ ...waiting, column: 'todo', stage: 'waiting', situation: 'queued', situationText: 'Na fila. A máquina não responde agora.' } as never)
  mount(<CardTile card={queued} onOpen={() => {}} onMove={() => {}} />, '/', queries => listMachines(queries, [stopped()]))
  expect(document.body).toHaveTextContent('Na fila. Notebook de casa não está ligada agora.')
})
