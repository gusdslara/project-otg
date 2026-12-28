import { ROLES, type Machine } from '@/lib/contract'
import { machinesKey } from '@/live/machines'
import type { QueryClient } from '@tanstack/react-query'

/** Uma máquina v3 como o relay a lista para quem administra; change troca o que o teste precisa. */
export const machine = (change: Partial<Machine> = {}): Machine => ({
  id: 'casa', name: 'Notebook de casa', role: 'dev', state: 'online', seenAt: 1, user: 'devops', address: '203.0.113.20', can: ROLES.admin.can.slice(), limits: { load: [1, 2], ram: [80, 92], swap: [50, 80], disk: [80, 90] },
  os: { id: 'ubuntu', name: 'Ubuntu', version: '24.04', arch: 'x64' }, cores: 8, otg: { version: '1.0.0', protocol: 3 }, ...change,
})
/** A mesma máquina, parada pelo provedor e pronta para ligar. */
export const stopped = (change: Partial<Machine> = {}): Machine => machine({ state: 'offline', power: { state: 'stopped', at: 1, billing: 'partly', ip: 'unknown', can: { start: { ready: true }, stop: { ready: false, reason: null }, restart: { ready: false, reason: null }, log: { ready: false, reason: null } } }, ...change })
/** Põe no cache o que GET machines responde. ids: os aparelhos em uso, na ordem. */
export const listMachines = (queries: QueryClient, items: Machine[], ids = items.map(item => item.id)) => { queries.setQueryData([...machinesKey, ids.join()], items) }
