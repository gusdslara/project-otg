import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import type { Card } from '@/lib/types'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'
import { afterChoices } from './model'
import { Sequence, TurnOn } from './Sequence'

const person = vi.hoisted(() => ({ may: true }))
vi.mock('@/live/machines', async load => ({ ...await load<object>(), usePerson: () => ({ can: () => person.may }) }))
afterEach(() => { person.may = true; vi.restoreAllMocks() })

const here = { id: 'p1', name: 'Loja' }, before = { id: 'c82', number: 82, title: 'Login', column: 'coding' as const, situation: 'working' as const, project: null }
const of = (number: number, change: Partial<Card> = {}) => card({ id: 'c' + number, number, title: 'Card ' + number, project: here, column: 'todo', after: null, ...change })
const region = () => screen.getByRole('region', { name: 'Sequência' })
const answers = () => vi.spyOn(api, 'rootRequest').mockResolvedValue({ card: of(83) } as never)

it('as opções deixam de fora ele mesmo, os concluídos, os arquivados e quem já vem depois dele, direto ou não', () => {
  const link = (number: number) => ({ ...before, id: 'c' + number, number })
  const cards = [of(86, { after: link(85) }), of(85, { after: link(84) }), of(84), of(83), of(82, { column: 'delivered' }), of(81, { archivedAt: 1 })]
  expect(afterChoices(cards, cards[2]).map(item => item.number)).toEqual([83])
  expect(afterChoices(cards).map(item => item.number)).toEqual([83, 84, 85, 86])
})
it('põe depois de outro e desfaz, com a versão do card; os do mesmo projeto vêm primeiro', async () => {
  const request = answers(), cards = [of(82, { title: 'Login' }), of(83), of(90, { project: { id: 'p2', name: 'Site' } })]
  const { unmount } = mount(<Sequence card={of(83, { version: 4 })} cards={cards} />)
  const select = within(region()).getByRole('combobox', { name: 'Vem depois de' })
  expect([...select.querySelectorAll('optgroup')].map(group => [group.label, group.textContent])).toEqual([['Neste projeto', '#82 Login'], ['Em outros projetos', '#90 Card 90']])
  await userEvent.selectOptions(select, 'c82')
  expect(request).toHaveBeenLastCalledWith(undefined, 'kanban/cards/c83', expect.objectContaining({ after: 'c82', version: 4 }), expect.objectContaining({ method: 'PATCH' }))
  unmount()
  mount(<Sequence card={of(83, { version: 5, after: before })} cards={cards} />)
  expect(region()).toHaveTextContent('Espera o card #82, que está em andamento.')
  expect(within(region()).getByRole('link', { name: 'Abrir o card 82: Login' })).toHaveAttribute('href', '/kanban/c82')
  await userEvent.click(within(region()).getByRole('button', { name: 'Tirar da sequência' }))
  expect(request).toHaveBeenLastCalledWith(undefined, 'kanban/cards/c83', expect.objectContaining({ after: null, version: 5 }), expect.objectContaining({ method: 'PATCH' }))
})
it('quem só vê lê o motivo e não tem o que mudar; de outro projeto sem acesso vem só o número', () => {
  person.may = false
  mount(<Sequence card={of(83, { after: { ...before, title: null } })} cards={[of(82)]} />)
  expect(region()).toHaveTextContent('Espera o card #82')
  for (const role of ['combobox', 'button', 'link']) expect(within(region()).queryByRole(role)).toBeNull()
})
it('não aparece com um relay antigo, no card de conversa nem depois que a IA começa', () => {
  const nothing = (item: Card) => { const { container, unmount } = mount(<Sequence card={item} cards={[of(82)]} />); expect(container.querySelector('section')).toBeNull(); unmount() }
  nothing(of(83, { after: undefined })); nothing(of(83, { origin: 'session' })); nothing(of(83, { column: 'coding' }))
})
it('ligar a automação é de quem cuida dos cards', async () => {
  const request = answers(), { unmount } = mount(<TurnOn project={here} />)
  await userEvent.click(screen.getByRole('button', { name: 'Ligar automação' }))
  expect(request).toHaveBeenCalledWith(undefined, 'kanban/projects/p1', { enabled: true }, expect.objectContaining({ method: 'PATCH' }))
  unmount(); person.may = false
  mount(<TurnOn project={here} />)
  expect(screen.queryByRole('button')).toBeNull()
})
