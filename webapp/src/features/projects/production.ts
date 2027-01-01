import { msg } from '@/lib/i18n'
import type { Board, Card, KanbanProject } from '@/lib/types'
import { safeUrl } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import type { Entry } from './useProjects'

/**
 * O que se sabe da publicação de um projeto. Há duas fontes, e nenhuma é inventada:
 * - a máquina que o serve, quando ela enxerga os serviços dele (no ar, caiu, parado);
 * - o quadro, que guarda o endereço de produção e o resultado da conferência feita depois de cada publicação.
 * Sem nenhuma das duas dizer como está, o endereço aparece e o estado fica "sem conferência".
 */
export type Air = 'up' | 'down' | 'stopped' | 'unknown'
export interface Production {
  air: Air
  /** Quem disse o estado: a máquina, agora; ou a conferência da última publicação, em `at`. */
  by: 'machine' | 'check' | null
  url?: string
  /** A máquina que serve o projeto, quando é ela que conta. */
  machine?: string
  /** Quando a publicação foi conferida. */
  at?: number
}
type Place = Pick<MachineView, 'id' | 'role' | 'state'>

export const airs: Record<Air, { label: string; tone: string }> = {
  up: { label: msg('no ar'), tone: 'ok' }, down: { label: msg('fora do ar'), tone: 'danger' }, stopped: { label: msg('parado'), tone: 'muted' }, unknown: { label: msg('sem conferência'), tone: 'muted' },
}

/** Os projetos do quadro que são este: pelo repositório ou, sem ele, pela pasta na mesma máquina. */
export function boardProjects(entry: Entry, projects: KanbanProject[]): KanbanProject[] {
  const repos = new Set(entry.places.flatMap(place => place.repo ? [place.repo.toLowerCase()] : []))
  return projects.filter(project => (project.repo && repos.has(project.repo.toLowerCase())) || entry.places.some(place => place.machine === project.host && (place.id === project.id || (Boolean(place.path) && place.path === project.path))))
}
const checked = (card: Card) => card.environment !== 'dev' && card.deployment?.state === 'published' && typeof card.deployment.healthy === 'boolean' && Boolean(card.deployment.checkedAt)

export function productionOf(entry: Entry, board: Pick<Board, 'projects' | 'cards'> | undefined, machines: Place[]): Production | undefined {
  if (entry.root) return undefined
  const machine = (id: string) => machines.find(item => item.id === id)
  // No ar para a máquina é o que ela publica; na que serve os sites, o que caiu ou foi parado também é de produção.
  const served = entry.places.filter(place => place.state === 'live' || (machine(place.machine)?.role === 'deploy' && (place.state === 'failed' || (place.state === 'stopped' && place.units?.some(unit => unit.kind !== 'process')))))
  const mine = boardProjects(entry, board?.projects ?? []), ids = new Set(mine.map(project => project.id))
  const address = served.flatMap(place => place.urls ?? []).map(url => safeUrl(url)).find(Boolean) ?? mine.map(project => safeUrl(project.url)).find(Boolean)
  const last = (board?.cards ?? []).filter(card => ids.has(card.project.id) && checked(card)).sort((a, b) => b.deployment!.checkedAt! - a.deployment!.checkedAt!)[0]
  const url = address ?? safeUrl(last?.deployment?.url)
  const known = served.filter(place => machine(place.machine)?.state === 'online')
  if (known.length) {
    const first = known.find(place => place.state === 'failed') ?? known.find(place => place.state === 'live') ?? known[0]!
    return { air: first.state === 'failed' ? 'down' : first.state === 'live' ? 'up' : 'stopped', by: 'machine', machine: first.machine, ...(url ? { url } : {}) }
  }
  if (last) return { air: last.deployment!.healthy ? 'up' : 'down', by: 'check', at: last.deployment!.checkedAt!, ...(url ? { url } : {}) }
  // A máquina que o serve está fora: o que ela disse já não vale.
  if (served.length) return { air: 'unknown', by: null, machine: served[0]!.machine, ...(url ? { url } : {}) }
  return url ? { air: 'unknown', by: null, url } : undefined
}

export interface Tally { production: number; up: number; down: number; stopped: number; unknown: number; working: number; idle: number }
/** Quantos estão em produção e como, quantos rodam só em desenvolvimento e quantos estão parados. Pastas que guardam projetos e projetos de que a máquina não conta o estado não entram. */
export function tallyOf(rows: { entry: Entry; production?: Production }[]): Tally {
  const sum: Tally = { production: 0, up: 0, down: 0, stopped: 0, unknown: 0, working: 0, idle: 0 }
  for (const { entry, production } of rows) {
    if (entry.root) continue
    if (production) { sum.production++; sum[production.air]++ }
    else if (entry.places.some(place => place.state === 'running' || place.state === 'failed')) sum.working++
    else if (entry.places.some(place => place.state === 'stopped')) sum.idle++
  }
  return sum
}
/** O que pede atenção vem primeiro: fora do ar, depois sem conferência, depois no ar. */
export const airOrder: Record<Air, number> = { down: 0, stopped: 1, unknown: 2, up: 3 }
