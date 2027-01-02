import type { Text } from '@/lib/contract'
import { msg } from '@/lib/i18n'
import type { Board, Card, KanbanProject } from '@/lib/types'
import { safeUrl } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import { bestCheck, hostOf, isOut, isSite, publicationOf, type Publication } from './published'
import type { Entry } from './useProjects'

/**
 * O que se sabe da publicação de um projeto na web. Nada é inventado, e vale nesta ordem:
 * - o próprio endereço, que as máquinas e o painel conferem de tempos em tempos: respondeu ou não respondeu;
 * - a máquina que o serve, quando ela enxerga os serviços dele (no ar, caiu, parado);
 * - a conferência feita depois da última publicação pelo quadro.
 * Sem nada disso, o endereço aparece e o estado fica "sem conferência".
 */
export type Air = 'up' | 'down' | 'stopped' | 'unknown'
export interface Production {
  air: Air
  /** Quem disse o estado: o endereço, a máquina agora, ou a conferência da última publicação. Em 'site' e 'check', quando está em `at`. */
  by: 'site' | 'machine' | 'check' | null
  url?: string
  /** A máquina que serve o projeto, quando é ela que conta. */
  machine?: string
  /** Quando foi conferido. */
  at?: number
  /** Por que não respondeu, ou por que não deu para conferir. */
  why?: Text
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

export function productionOf(entry: Entry, board: Pick<Board, 'projects' | 'cards'> | undefined, machines: Place[], publication = publicationOf(entry, boardProjects(entry, board?.projects ?? []))): Production | undefined {
  if (entry.root) return undefined
  const machine = (id: string) => machines.find(item => item.id === id)
  // No ar para a máquina é o que ela publica; na que serve os sites, o que caiu ou foi parado também é de produção.
  const served = entry.places.filter(place => place.state === 'live' || (machine(place.machine)?.role === 'deploy' && (place.state === 'failed' || (place.state === 'stopped' && place.units?.some(unit => unit.kind !== 'process')))))
  const mine = boardProjects(entry, board?.projects ?? []), ids = new Set(mine.map(project => project.id))
  const sites = publication.places.filter(isSite), said = (found: string | undefined) => sites.find(place => hostOf(place.url) === hostOf(found))?.url
  const last = (board?.cards ?? []).filter(card => ids.has(card.project.id) && checked(card)).sort((a, b) => b.deployment!.checkedAt! - a.deployment!.checkedAt!)[0]
  // O endereço do quadro só conta se for deste projeto: publicationOf já tirou o do original de uma cópia.
  const url = served.flatMap(place => place.urls ?? []).map(item => safeUrl(item)).find(Boolean) ?? mine.map(project => said(safeUrl(project.url))).find(Boolean) ?? sites[0]?.url ?? safeUrl(last?.deployment?.url)
  const at = url ? { url } : {}, check = url ? bestCheck(sites.filter(place => hostOf(place.url) === hostOf(url)).map(place => place.check)) : undefined
  if (check && check.ok !== null) return { air: check.ok ? 'up' : 'down', by: 'site', at: check.at, ...(check.why ? { why: check.why } : {}), ...at }
  const known = served.filter(place => machine(place.machine)?.state === 'online')
  if (known.length) {
    const first = known.find(place => place.state === 'failed') ?? known.find(place => place.state === 'live') ?? known[0]!
    return { air: first.state === 'failed' ? 'down' : first.state === 'live' ? 'up' : 'stopped', by: 'machine', machine: first.machine, ...at }
  }
  if (last) return { air: last.deployment!.healthy ? 'up' : 'down', by: 'check', at: last.deployment!.checkedAt!, ...at }
  const why = check?.why ? { why: check.why } : {}
  // A máquina que o serve está fora: o que ela disse já não vale.
  if (served.length) return { air: 'unknown', by: null, machine: served[0]!.machine, ...why, ...at }
  return url ? { air: 'unknown', by: null, ...why, ...at } : undefined
}

export interface Tally { production: number; up: number; down: number; stopped: number; unknown: number; /** Só para baixar, sem site. */ published: number; /** De outra pessoa, e sem nada no ar por aqui. */ third: number; working: number; idle: number }
/** Quantos estão em produção e como, quantos só se baixam, quantos são de terceiros, quantos rodam só em desenvolvimento e quantos estão parados. Pastas que guardam projetos e projetos de que a máquina não conta o estado não entram. */
export function tallyOf(rows: { entry: Entry; production?: Production; publication?: Publication }[]): Tally {
  const sum: Tally = { production: 0, up: 0, down: 0, stopped: 0, unknown: 0, published: 0, third: 0, working: 0, idle: 0 }
  for (const { entry, production, publication } of rows) {
    if (entry.root) continue
    if (production) { sum.production++; sum[production.air]++ }
    else if (publication?.owner === 'third') sum.third++
    else if (isOut(publication)) sum.published++
    else if (entry.places.some(place => place.state === 'running' || place.state === 'failed')) sum.working++
    else if (entry.places.some(place => place.state === 'stopped')) sum.idle++
  }
  return sum
}
/** O que pede atenção vem primeiro: fora do ar, depois sem conferência, depois no ar. */
export const airOrder: Record<Air, number> = { down: 0, stopped: 1, unknown: 2, up: 3 }
