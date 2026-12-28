import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as auth from '@/features/auth/access'
import { createStore } from '@/lib/store'
import type { Inventory, Pending, Session } from '@/lib/types'
import { GONE, keys } from '@/live/live'
import { session } from '@/test/helpers'
import { listMachines, machine, stopped } from '@/test/machines'
import { mount } from '@/test/render'
import { SessionsPage } from './SessionsPage'

const { access } = auth

const inventory = (id: string, name: string, sessions: Session[], pending: Pending[] = []): Inventory => ({ machine: { id, name }, projects: [{ id: 'p1', name: 'Loja' }], pending, sessions })
beforeEach(() => { localStorage.clear(); access.set(current => ({ ...current, devices: ['casa', 'notebook'].map(id => ({ id, name: id, prefix: '/pc/' + id, token: 't' })) })) })
afterEach(() => { access.set(current => ({ ...current, devices: [] })) })
const open = (route = '/sessoes', extra: Session[] = [], pending: Pending[] = []) => mount(<SessionsPage />, route, queries => {
  queries.setQueryData(keys.inventory('casa'), inventory('casa', 'Desktop de casa', [
    session({ id: 's1', title: 'Corrigir a fila', agent: 'claude', updated: 5 }),
    session({ id: 's2', title: 'Trocar a galeria', agent: 'antigravity', status: 'pronta', updated: 4 }),
    // Abertas direto na máquina: uma ainda no terminal e outra só no histórico.
    session({ id: 's3', title: 'Aberta no terminal', agent: 'claude', external: true, status: 'ativa fora do OTG', updated: 3 }),
    session({ id: 's4', title: 'Feita na IDE', agent: 'codex', external: true, status: 'histórico', updated: 2 }),
    ...extra,
  ], pending))
  queries.setQueryData(keys.inventory('notebook'), inventory('notebook', 'Notebook', [session({ id: 's5', title: 'Revisar o relay', agent: 'codex', status: 'pronta', updated: 1 })]))
})
const titles = (area: HTMLElement) => within(area).getAllByRole('article').map(item => item.getAttribute('aria-label'))

it('a lista traz as conversas de Claude, Antigravity e Codex de todas as máquinas, abertas pelo OTG ou direto nela', async () => {
  open()
  for (const [title, pc, id] of [['Corrigir a fila', 'casa', 's1'], ['Trocar a galeria', 'casa', 's2'], ['Aberta no terminal', 'casa', 's3'], ['Feita na IDE', 'casa', 's4'], ['Revisar o relay', 'notebook', 's5']])
    expect(screen.getByText(title!).closest('a')).toHaveAttribute('href', '/s/' + pc + '/' + id)
  expect(screen.getByText('5 conversas · 2 máquinas conectadas')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Agente: Todos os agentes' }))
  expect((await screen.findAllByRole('menuitemcheckbox')).map(item => item.textContent)).toEqual(['Todos os agentes', 'Claude', 'Antigravity', 'Codex'])
})
it('escolher um agente mostra só as conversas dele', async () => {
  open()
  await userEvent.click(screen.getByRole('button', { name: 'Agente: Todos os agentes' }))
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Codex' }))
  expect(screen.getByText('Feita na IDE')).toBeVisible()
  expect(screen.getByText('Revisar o relay')).toBeVisible()
  expect(screen.queryByText('Corrigir a fila')).toBeNull()
})
it('os grupos vêm na ordem do que pede atenção, com o pedido curto e os botões no primeiro', () => {
  open('/sessoes', [
    session({ id: 'p', title: 'Migrar o cadastro', status: 'aguardando', situation: 'permission' }), session({ id: 'x', title: 'Parada no meio', status: 'interrompida', situation: 'interrupted', situationAt: Date.now() }),
  ], [{ id: 'd1', session: 'p', kind: 'permission', title: 'Executar comando', summary: 'bun run migrate', options: [{ id: 'allow', label: 'Permitir', kind: 'once' }, { id: 'deny', label: 'Negar', kind: 'deny' }] } as Pending])
  const groups = screen.getAllByRole('region').map(item => item.getAttribute('aria-label'))
  expect(groups).toEqual(['Precisa de você', 'Rodando agora', 'Pararam sem terminar', 'Terminaram'])
  const needs = screen.getByRole('region', { name: 'Precisa de você' })
  expect(titles(needs)).toEqual(['Migrar o cadastro'])
  expect(within(needs).getByRole('button', { name: 'Permitir' })).toBeVisible()
  expect(titles(screen.getByRole('region', { name: 'Rodando agora' }))).toEqual(['Corrigir a fila'])
  expect(titles(screen.getByRole('region', { name: 'Pararam sem terminar' }))).toEqual(['Parada no meio'])
})
it('muitas terminadas começam recolhidas e abrem de 30 em 30, com a fixada no topo', async () => {
  open('/sessoes', Array.from({ length: 40 }, (_, at) => session({ id: 'v' + at, title: 'Antiga ' + at, status: 'pronta', updated: 100 - at, pinned: at === 39 })))
  const done = screen.getByRole('region', { name: 'Terminaram' })
  expect(within(done).queryAllByRole('article')).toHaveLength(0)
  await userEvent.click(within(done).getByRole('button', { name: /^Terminaram/ }))
  expect(titles(done)).toHaveLength(30)
  expect(titles(done)[0]).toBe('Antiga 39')
  await userEvent.click(within(done).getByRole('button', { name: /^Mostrar mais/ }))
  expect(titles(done)).toHaveLength(44)
})
it('Projetos e Gerais separam as conversas; as gerais não aparecem como projeto', async () => {
  open('/sessoes', [session({ id: 'g', title: 'Configurar o swap', kind: 'general', project: 'geral', status: 'pronta' })])
  await userEvent.click(screen.getByRole('tab', { name: 'Gerais' }))
  expect(screen.getAllByRole('article').map(item => item.getAttribute('aria-label'))).toEqual(['Configurar o swap'])
  expect(screen.queryByRole('button', { name: /^Projeto: / })).toBeNull()
  await userEvent.click(screen.getByRole('tab', { name: 'Projetos' }))
  expect(screen.queryByText('Configurar o swap')).toBeNull()
  expect(screen.getByText('Corrigir a fila')).toBeVisible()
})
it('agrupar por projeto fica lembrado', async () => {
  const first = open()
  await userEvent.click(screen.getByRole('button', { name: 'Agrupar: Por situação' }))
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Por projeto' }))
  expect(screen.getAllByRole('region').map(item => item.getAttribute('aria-label'))).toEqual(['Loja', 'Loja'])
  first.unmount()
  open()
  expect(screen.getByRole('button', { name: 'Agrupar: Por projeto' })).toBeVisible()
})
it('filtro sem nada diz isso e oferece limpar', async () => {
  open('/sessoes?ver=arquivadas')
  expect(screen.getByText('Nada com esses filtros')).toBeVisible()
  await userEvent.click(screen.getAllByRole('button', { name: 'Limpar filtros' })[0]!)
  expect(screen.getByText('Corrigir a fila')).toBeVisible()
})
it('as conversas de uma máquina parada não sumiram: a lista diz que elas voltam quando ela ligar', async () => {
  vi.spyOn(auth, 'liveFor').mockImplementation(id => ({ device: { id, name: id, prefix: '/pc/' + id, token: 't' }, skew: 0, status: createStore(id === 'casa' ? { link: 'offline', lastSync: 1, error: GONE } : { link: 'live', lastSync: 1 }), on: () => () => {}, fetchInventory: async () => { throw new Error(GONE) } }) as never)
  const said = 'vps-dev não está ligada agora. As conversas dela aparecem quando ela ligar.', off = stopped({ id: 'casa', name: 'vps-dev' })
  const none = mount(<SessionsPage />, '/sessoes', queries => { access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'vps-dev', prefix: '/pc/casa', token: 't' }] })); listMachines(queries, [off]) })
  expect(await screen.findByText('Nenhuma conversa ao alcance agora')).toBeVisible()
  expect(screen.getByText(said)).toBeVisible()
  expect(screen.queryByText('Nenhuma conversa ainda')).toBeNull()
  none.unmount()
  // Com a outra máquina no ar, a lista dela aparece e a falta é dita embaixo.
  access.set(current => ({ ...current, devices: ['casa', 'notebook'].map(id => ({ id, name: id, prefix: '/pc/' + id, token: 't' })) }))
  mount(<SessionsPage />, '/sessoes', queries => {
    listMachines(queries, [off, machine({ id: 'notebook', name: 'Notebook' })], ['casa', 'notebook'])
    queries.setQueryData(keys.inventory('notebook'), inventory('notebook', 'Notebook', [session({ id: 's5', title: 'Revisar o relay', agent: 'codex', status: 'pronta', updated: 1 })]))
  })
  expect(screen.getByText('Revisar o relay')).toBeVisible()
  expect(await screen.findByText(said)).toBeVisible()
  vi.restoreAllMocks()
})
