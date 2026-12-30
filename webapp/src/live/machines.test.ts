import { describe, expect, it } from 'vitest'
import { CAPABILITIES, ROLES, type Me, type Role } from '@/lib/contract'
import type { Inventory } from '@/lib/types'
import { machine } from '@/test/machines'
import { GONE } from './live'
import { byReach, byRole, machineView, personOf } from './machines'

const inventory = (change: object = {}) => ({ machine: { id: 'casa', name: 'Notebook', user: 'devops', address: '203.0.113.20' }, projects: [], sessions: [], pending: [], protocol: 3, ...change }) as unknown as Inventory

describe('a máquina que a tela mostra', () => {
  it('sem a lista do relay (0.3.1), vale o inventário, com o dono podendo tudo e a oferta de atualizar', () => {
    const view = machineView('casa', { inventory: inventory({ protocol: undefined }) })
    expect(view).toMatchObject({ name: 'Notebook', role: 'other', state: 'online', outdated: true })
    expect(view.can).toEqual([...CAPABILITIES])
  })
  it('quem não tem machines.view não recebe usuário nem IP, venham de onde vierem', () => {
    const view = machineView('casa', { all: [machine({ can: ['sessions.view'] })], inventory: inventory() })
    expect([view.user, view.address]).toEqual([undefined, undefined])
    expect(view.name).toBe('Notebook de casa')
  })
  it('fora da lista que o relay v3 respondeu, a pessoa não pode nada ali; sem lista (0.3.1), pode tudo', () => {
    const view = machineView('casa', { all: [machine({ id: 'vps' })], inventory: inventory() })
    expect([view.can, view.user, view.address]).toEqual([[], undefined, undefined])
    expect(machineView('casa', { all: null }).can).toEqual([...CAPABILITIES])
    expect(machineView('casa', { all: [machine({ can: ['sessions.view'] })] }).can).toEqual(['sessions.view'])
  })
  it('a conexão daqui vale mais que o que o relay contou por último', () => {
    expect(machineView('casa', { all: [machine({ state: 'online' })], status: { link: 'offline', lastSync: 0 } }).state).toBe('offline')
    expect(machineView('casa', { all: [machine({ state: 'offline' })], status: { link: 'live', lastSync: 0 } }).state).toBe('online')
    expect(machineView('nova', { all: [machine({ id: 'nova', state: 'waiting' })] }).state).toBe('waiting')
  })
  it('o fluxo de eventos vai só até o relay: aberto, não esconde que a máquina caiu; uma falha de rede não a derruba', () => {
    const at = (error: string) => machineView('casa', { all: [machine({ state: 'online' })], inventory: inventory(), status: { link: 'live', lastSync: 0, error } }).state
    expect([at(GONE), at('Failed to fetch')]).toEqual(['offline', 'online'])
  })
  it('a ordem é Desenvolvimento, Deploy, Outras, Celular; no mesmo papel, o nome', () => {
    const items = [{ role: 'phone', name: 'A' }, { role: 'deploy', name: 'B' }, { role: 'dev', name: 'D' }, { role: 'other', name: 'E' }, { role: 'dev', name: 'C' }] as const
    expect([...items].sort(byRole).map(item => item.name)).toEqual(['C', 'D', 'B', 'E', 'A'])
  })
  it('as conectadas vêm primeiro e ficam juntas; entre elas e entre as outras, a ordem dos papéis', () => {
    const items = [{ name: 'casa', role: 'dev', state: 'offline' }, { name: 'casadevvps', role: 'dev', state: 'online' }, { name: 'termux', role: 'phone', state: 'offline' }, { name: 'vps prod', role: 'deploy', state: 'online' }] as const
    expect([...items].sort(byReach).map(item => item.name)).toEqual(['casadevvps', 'vps prod', 'casa', 'termux'])
  })
})
describe('o que a pessoa pode', () => {
  const me = (role: Role, can: Me['can'] = [], machines: Me['machines'] = []) => ({ user: { id: 'u', name: 'Ana', role, language: 'pt-BR' }, can, machines }) as unknown as Me
  it('sem conta (relay 0.3.1) é o dono', () => expect([personOf(null).can('users.manage'), personOf(undefined).may('terminal.open')]).toEqual([true, true]))
  it('vale o que o servidor calculou por máquina, não o nome do papel', () => {
    const person = personOf(me('admin', [], [machine({ id: 'casa', can: ['machines.view'] })]))
    expect([person.can('terminal.open', 'casa'), person.can('machines.view', 'casa'), person.can('machines.view', 'outra')]).toEqual([false, true, false])
  })
  it('o que o papel pode receber por concessão aparece desligado, não some; o que nunca terá some', () => {
    const grantable = ROLES.sales.grantable[0]
    const person = personOf(me('sales'))
    expect(person.may('terminal.open')).toBe(false)
    if (grantable) expect([person.may(grantable), person.can(grantable)]).toEqual([true, false])
  })
})
