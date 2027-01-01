import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { access } from '@/features/auth/access'
import { CardTile } from '@/features/kanban/CardTile'
import { SessionCard } from '@/features/sessions/SessionCard'
import { sessionView } from '@/features/sessions/view'
import type { Session } from '@/lib/types'
import { keys } from '@/live/live'
import type { Row } from '@/live/hooks'
import { card, session } from '@/test/helpers'
import { mount } from '@/test/render'
import type { FrontView, TeamView } from '../../../../shared/team'
import { inOrder, moveTo, teamLine, waitLine } from './look'

const dev = { id: 'casa', name: 'Dev', here: true }, prod = { id: 'vps', name: 'Produção', here: false }
const front = (id: string, change: Partial<FrontView> = {}): FrontView => ({ id, title: id, role: 'work', state: 'running', machine: dev, session: 's-' + id, project: 'p', agent: 'claude', model: null, effort: null, waits: [], blocked: [], why: null, text: null, situation: 'working', progress: null, paused: false, branch: null, started: 1, ended: null, result: null, ...change })
const fresh = { state: 'waiting', session: null, started: null, situation: null } as const
const team = (fronts: FrontView[]): TeamView => ({ id: 't', title: 'Loja', created: 1, ended: null, most: 3, fronts })
const loja = team([front('Pix', { machine: prod }), front('Busca', { machine: prod }), front('App'), front('Junção', { ...fresh, role: 'coordinator', waits: ['Pix', 'Busca', 'App'] })])
const row = (change: Partial<Session>): Row => ({ ...session({ title: 'Loja nova', ...change }), pc: 'casa', pcName: 'Casa' })

it('quem espera diz quantas frentes em cada máquina, e só as que faltam', () => {
  expect(waitLine(loja, loja.fronts[3]!)).toBe('Espera 2 em Produção e 1 em Dev')
  const later = team(loja.fronts.map(item => item.id === 'Pix' ? { ...item, state: 'done' as const } : item))
  expect(waitLine(later, later.fronts[3]!)).toBe('Espera 1 em Produção e 1 em Dev')
  expect(teamLine(later)).toBe('1 de 4 frentes prontas · 2 trabalhando · 1 esperando')
  const nowhere = team([front('a', { ...fresh, machine: null, state: 'ready' }), front('b', { ...fresh, waits: ['a'] })])
  expect(waitLine(nowhere, nowhere.fronts[1]!)).toBe('Espera 1 ainda sem máquina')
})
it('o que precisa de alguém vem antes, e a ordem de começar muda um lugar por vez', () => {
  const all = [front('pronta', { state: 'done' }), front('a', fresh), front('b', fresh), front('c', fresh), front('roda'), front('caiu', { state: 'failed' })]
  expect(inOrder(all).map(item => item.id)).toEqual(['caiu', 'roda', 'a', 'b', 'c', 'pronta'])
  expect([moveTo(all, 'a', 'up'), moveTo(all, 'c', 'up'), moveTo(all, 'a', 'down'), moveTo(all, 'b', 'down'), moveTo(all, 'c', 'down'), moveTo(all, 'roda', 'up')]).toEqual([null, { before: 'b' }, { before: 'c' }, {}, null, null])
})
it('no cartão, a equipe abre com cada frente, a máquina, o estado e por quem ela espera', async () => {
  mount(<SessionCard row={row({ team: loja })} />)
  await userEvent.click(screen.getByRole('button', { name: 'Frentes de Loja nova: 0 de 4 frentes prontas · 3 trabalhando · 1 esperando' }))
  const waiting = screen.getByText('Junção').closest('li')!
  expect(waiting).toHaveTextContent('Junta o trabalho das outras')
  expect(waiting).toHaveTextContent('Espera 2 em Produção e 1 em Dev')
  expect(within(within(waiting).getByRole('list', { name: 'Por quem Junção espera' })).getAllByRole('listitem').map(item => item.textContent)).toEqual(['PixEm andamento · Produção', 'BuscaEm andamento · Produção', 'AppEm andamento · Dev'])
})
it('a frente parada que segura outra pede decisão e diz o nome dela', async () => {
  const held = team([front('Pix', { state: 'failed', why: 'A IA parou com erro.', ended: 2 }), front('Junção', { ...fresh, waits: ['Pix'], blocked: ['Pix'] })])
  mount(<SessionCard row={row({ team: held })} />)
  await userEvent.click(screen.getByRole('button', { name: /^Frentes de Loja nova/ }))
  expect(screen.getByText('Pix parou sem entregar. Ela só começa depois que você decidir.')).toBeVisible()
  expect(screen.getByText('A IA parou com erro.')).toBeVisible()
})
it('quem dividiu não aparece como concluída enquanto as frentes andam', () => {
  const view = (change: Partial<Session>) => sessionView(session({ status: 'pronta', situation: 'done', ...change }))
  expect([view({ team: loja }).situation, view({ team: loja }).info.label, view({ team: loja }).text]).toEqual(['queued', 'Espera as frentes', '0 de 4 frentes prontas · 3 trabalhando · 1 esperando'])
  expect(view({ team: { ...loja, ended: 5 } }).situation).toBe('done')
  expect(view({ team: loja, situation: 'working' }).situation).toBe('working')
})
it('a conversa de uma frente diz de qual trabalho ela é, também quando ele foi dividido em outra máquina', () => {
  const origin = { machine: 'dev', machineName: 'Dev', session: 's9', title: 'Loja nova' }
  mount(<SessionCard row={row({ title: 'Pix', front: { id: 'f', team: 't', title: 'Pix', branch: null, origin } })} />)
  expect(screen.getByText('Frente de Loja nova, em Dev')).toBeVisible()
})
it('no Kanban, o card de quem dividiu mostra o andamento das frentes', () => {
  access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }] }))
  mount(<CardTile card={card({ number: 3, title: 'Loja nova', origin: 'session', session: { host: 'casa', id: 's1' } })} onOpen={() => {}} onMove={() => {}} />, '/', queries => queries.setQueryData(keys.inventory('casa'), { sessions: [session({ id: 's1', title: 'Loja nova', team: loja })], projects: [], pending: [], agents: [] } as never))
  expect(screen.getByRole('button', { name: /^Frentes de Loja nova: 0 de 4/ })).toBeVisible()
  access.set(current => ({ ...current, devices: [] }))
})
