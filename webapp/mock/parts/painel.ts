// Painel: a lista de máquinas do relay e as medidas ao vivo.
import type { Machine } from '../../../shared/contract.ts'
import { isOld, world, type Part, type Pc } from '../core'
import type { Row } from '../data'
import { capsOn } from './contas'
import { alertsOf, infoOf, metricsOf } from './maquina'

/** Como o relay conta de uma máquina a quem pergunta. Sem machines.view vão só o nome, o papel, o estado e o que a pessoa pode. */
export function machineOf(pc: Pc, paired = false): Machine {
  const can = capsOn(pc.id, paired), info = infoOf(pc)
  const base = { id: pc.id, name: pc.data.machine.name as string, role: info.role, state: pc.online ? 'online' as const : 'offline' as const, seenAt: pc.online ? Date.now() : Date.now() - 3 * 3_600_000, can }
  if (!can.includes('machines.view')) return base
  // Do 0.3.1 o relay só sabe o cadastro: ele não manda medida nem usuário.
  return isOld(pc) ? base : { ...info, ...base, metrics: metricsOf(pc), alerts: alertsOf(pc) }
}
export const machinesFor = (paired = false): Machine[] => [
  ...[...world.pcs.values()].map(pc => machineOf(pc, paired)).filter(machine => machine.can.length),
  ...world.waiting.map(({ id, name, role, parent }) => ({ id, name, role, ...(parent ? { parent } : {}), state: 'waiting' as const, seenAt: null, can: capsOn(id, paired) })),
]
export const painel: Part = { relay: { 'GET machines': ({ token }) => ({ items: machinesFor(!world.tokens.get(token)!.account) as unknown as Row[] }) } }

/** A cada dois segundos, como o host manda: machine.live vai sem número e não fica guardado. */
export function beat() {
  for (const pc of world.pcs.values()) if (pc.online && !isOld(pc)) {
    const usage = Object.fromEntries((pc.data.infos ?? []).map((project: Row) => [project.id, { cpu: project.usage.cpu, ram: project.usage.ram, net: project.usage.net }]))
    pc.hub.pass('machine.live', { metrics: metricsOf(pc), projects: usage })
  }
}
