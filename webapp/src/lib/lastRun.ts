import { saved } from './store'
import type { Session } from './types'

/**
 * O último agente, modelo e esforço desta pessoa. O que ela escolhe fica neste navegador; o que ela usou de outro aparelho está nas
 * próprias conversas, que as máquinas já guardam. Vale o mais recente dos dois, separado por agente.
 */
const AGENT = 'otg-agent', model = (agent: string) => 'otg-model/' + agent, effort = (agent: string) => 'otg-effort/' + agent, at = (key: string) => 'otg-run-at/' + key
const stamp = (key: string) => saved.set(at(key), String(Date.now()))
const timeOf = (key: string) => Number(saved.get(at(key))) || 0

export function rememberAgent(agent: string) { saved.set(AGENT, agent); stamp('') }
/** Esforço vazio, de um modelo sem esse ajuste, não apaga o último: ele volta a valer no próximo modelo que o aceite. */
export function rememberRun(agent: string, pick: { model: string; effort: string }) {
  saved.set(model(agent), pick.model)
  if (pick.effort) saved.set(effort(agent), pick.effort)
  stamp(agent)
}

const usedAt = (row: Session) => row.askedAt ?? row.started ?? row.updated ?? 0
/** As conversas que contam: abertas por esta pessoa, pelo OTG, com um modelo escolhido. A de um card segue o card, e não a pessoa. */
const own = (rows: Session[], me: string | undefined) => rows.filter(row => !row.external && !row.card && (!row.owner || !me || row.owner === me))
const newest = (rows: Session[]) => rows.reduce<Session | undefined>((a, b) => !a || usedAt(b) > usedAt(a) ? b : a, undefined)

export function lastAgent(rows: Session[], me?: string): string {
  const kept = saved.get(AGENT), last = newest(own(rows, me))
  return last && (!kept || usedAt(last) > timeOf('')) ? last.agent : kept ?? 'claude'
}
export function lastRun(agent: string, rows: Session[], me?: string): { model?: string; effort?: string } {
  const last = newest(own(rows, me).filter(row => row.agent === agent && row.model))
  if (last && usedAt(last) > timeOf(agent)) return { model: last.model!, effort: last.effort ?? saved.get(effort(agent)) ?? undefined }
  return { model: saved.get(model(agent)) ?? undefined, effort: saved.get(effort(agent)) ?? undefined }
}
