import { msg } from '@/lib/i18n'
import type { KanbanProject } from '@/lib/types'
import { safeUrl } from '@/lib/utils'
import type { ProjectKind, Published, PublishedPlace, SiteCheck } from '../../../../shared/published'
import { isNewer } from '../../../../shared/version'
import type { Entry } from './useProjects'

/** O projeto inteiro: o que cada máquina conta dele, junto, e o endereço escrito no quadro. */
export interface Publication extends Published { /** Alguma máquina já contou: sem isso não se sabe o que ele é. */ told: boolean }

export const kindOrder: ProjectKind[] = ['web', 'phone', 'watch', 'tv', 'desktop', 'game', 'library']
export const kindNames: Record<ProjectKind, string> = { web: msg('Web'), phone: msg('Celular'), watch: msg('Relógio'), tv: msg('TV'), desktop: msg('Computador'), game: msg('Jogo'), library: msg('Biblioteca') }

/** Quem sabe mais vale: uma máquina sem a conta do dono vê o projeto dele como de outra pessoa. */
const owners = ['fork', 'own', 'third'] as const
/** Conferências com menos que isto entre elas são do mesmo momento. */
const SAME_MS = 15 * 60_000
/** Duas máquinas conferem o mesmo endereço. O que não deu para conferir não diz nada, e basta uma ter chegado lá para ele estar no ar. */
export function bestCheck(checks: (SiteCheck | undefined)[]): SiteCheck | undefined {
  const all = checks.filter(check => check !== undefined).sort((a, b) => b.at - a.at), sure = all.filter(check => check.ok !== null)
  return sure.find(check => check.ok && sure[0]!.at - check.at < SAME_MS) ?? sure[0] ?? all[0]
}
export const isSite = (place: PublishedPlace) => place.kind === 'site' || place.kind === 'pages'
export const hostOf = (url: string | undefined) => { try { return new URL(url ?? '').host.toLowerCase() } catch { return '' } }

function together(a: PublishedPlace, b: PublishedPlace): PublishedPlace {
  const [first, other] = isNewer(b.version, a.version) ? [b, a] : [a, b], check = bestCheck([a.check, b.check])
  // A cópia mais nova do código é que diz se o publicado ficou para trás.
  const code = [a.behind, b.behind].filter(item => item !== undefined).sort((x, y) => isNewer(x, y) ? -1 : 1)[0]
  const merged: PublishedPlace = { ...first, ...(first.at ?? other.at ? { at: first.at ?? other.at } : {}), ...(check ? { check } : {}) }
  delete merged.behind
  return code && (!first.version || isNewer(code, first.version)) ? { ...merged, behind: code } : merged
}

export function publicationOf(entry: Entry, board: KanbanProject[]): Publication {
  const said = entry.places.flatMap(place => place.published ?? []), owner = owners.find(item => said.some(one => one.owner === item))
  const places = new Map<string, PublishedPlace>(), kinds = new Set(said.flatMap(one => one.kinds))
  const add = (place: PublishedPlace) => {
    const url = safeUrl(place.url), key = isSite(place) ? 'site ' + hostOf(place.url) : [place.kind, place.name, place.for?.join(), place.locked].join(' '), before = places.get(key)
    if (url) places.set(key, before ? together(before, { ...place, url }) : { ...place, url })
  }
  for (const one of said) if (one.owner !== 'third' || owner === 'third') for (const place of one.places) add(place)
  for (const project of board) {
    const url = safeUrl(project.url), known = places.has('site ' + hostOf(url))
    // O que foi descoberto, e não escrito, pode ser o site de quem fez o original. Quando a máquina já sabe de quem é o projeto, ela decide.
    if (url && (known || !project.urlDetected || owner === undefined || owner === 'own')) add({ kind: 'site', name: hostOf(url), url, ...(project.check ? { check: project.check } : {}) })
  }
  const list = [...places.values()], version = said.map(one => one.version).filter(item => item !== undefined).sort((x, y) => isNewer(x, y) ? -1 : 1)[0], of = said.find(one => one.owner === owner)?.of
  if (list.some(isSite)) kinds.add('web')
  return { told: said.length > 0, ...(owner ? { owner } : {}), ...(of ? { of } : {}), kinds: kindOrder.filter(kind => kinds.has(kind)), ...(version ? { version } : {}), places: list }
}
/** Está em algum lugar de onde se baixa, mesmo sem site. */
export const isOut = (publication: Publication | undefined) => Boolean(publication?.places.some(place => !isSite(place)))
