import { useQueries } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { request } from '@/lib/api'
import type { HostReply, ProjectInfo } from '@/lib/contract'
import { commonNames } from '@/lib/sameProject'
import type { Inventory } from '@/lib/types'
import type { Fleet } from '@/live/hooks'
import { keys } from '@/live/live'
import type { MachineView } from '@/live/machines'
import { useProjectInfos } from '@/live/reads'
import type { ProjectView } from './ProjectRow'

const weight = { live: 0, running: 0, failed: 0, stopped: 1 } as const
type Listed = Inventory['projects'][number]
/** Só vale como o mesmo projeto o repositório que é dele: uma pasta com vários repositórios dentro não é o projeto de nenhum. */
const repoOf = (listed: Listed | undefined, info?: ProjectInfo) => listed?.root ? undefined : (info?.repo ?? (listed?.repos?.length === 1 ? listed.repos[0] : undefined))?.toLowerCase()

/** Os outros lugares do mesmo projeto: os ligados à mão, que a máquina guarda, e os de mesmo repositório nas outras máquinas. */
function linksOf(pc: string, repo: string | undefined, info: ProjectInfo | undefined, inventories: Fleet['inventories']): ProjectInfo['links'] {
  const links = [...info?.links ?? []]
  if (repo) for (const [machine, inventory] of inventories) for (const project of machine === pc ? [] : inventory.projects) {
    if (repoOf(project) === repo && !links.some(link => link.machine === machine && link.project === project.id)) links.push({ machine, project: project.id })
  }
  return links
}
/** Junta o que a máquina conta na v3 com a lista do inventário. Rodando primeiro, depois por nome. */
export function projectsOf(pc: string, listed: Listed[] | undefined, items: ProjectInfo[] | undefined, inventories: Fleet['inventories']): ProjectView[] {
  const known = new Map(items?.map(item => [item.id, item])), named = new Map(listed?.map(item => [item.id, item]))
  const names = commonNames(inventories)
  const view = (id: string): ProjectView => {
    const project = named.get(id), info = known.get(id)
    return { name: project?.name ?? id, repo: project?.repos?.length === 1 ? project.repos[0] : undefined, available: project?.available, reason: project?.reason, ...(project?.root ? { root: true } : {}), ...info, ...(names[pc + '|' + id] ? { name: names[pc + '|' + id]! } : {}), id, machine: pc, links: linksOf(pc, repoOf(project, info), info, inventories) }
  }
  return [...new Set([...named.keys(), ...known.keys()])].map(view).sort((a, b) => weight[a.state ?? 'stopped'] - weight[b.state ?? 'stopped'] || a.name.localeCompare(b.name))
}
/** Os projetos de uma máquina: o que ela conta deles na v3 ou, sem isso, a lista do inventário. */
export function useMachineProjects(pc: string, fleet: Fleet): { projects: ProjectView[]; loading: boolean } {
  const infos = useProjectInfos(pc)
  const items = infos.data?.items, { inventories } = fleet, listed = inventories.get(pc)?.projects
  return useMemo(() => ({ projects: projectsOf(pc, listed, items, inventories), loading: infos.isLoading && !listed }), [items, listed, infos.isLoading, pc, inventories])
}

/** Um projeto, com todos os lugares em que ele está. O primeiro é o que está no ar ou, sem isso, o que está rodando. */
export interface Entry { key: string; name: string; places: ProjectView[]; /** Uma pasta que guarda projetos, e não um projeto. */ root?: boolean }
export const placeKey = (place: Pick<ProjectView, 'machine' | 'id'>) => place.machine + '/' + place.id
const rank = { live: 0, failed: 1, running: 2, stopped: 3 } as const
export function joined(projects: ProjectView[]): Entry[] {
  const known = new Map(projects.map(project => [placeKey(project), project])), up = new Map<string, string>()
  const root = (key: string): string => { const next = up.get(key); return next === undefined ? key : root(next) }
  // O vínculo vale dos dois lados, mesmo que só uma das máquinas o conte.
  for (const project of projects) for (const link of project.links ?? []) {
    const a = root(placeKey(project)), b = root(link.machine + '/' + link.project)
    if (a !== b && known.has(link.machine + '/' + link.project)) up.set(b, a)
  }
  // O repositório é um projeto só, também quando a máquina tem duas cópias dele. Uma pasta sem repositório se junta à de mesmo nome de outra máquina.
  const together = (a: ProjectView, b: ProjectView) => { const from = root(placeKey(b)), to = root(placeKey(a)); if (from !== to) up.set(from, to) }
  const own = (project: ProjectView) => project.root ? undefined : project.repo?.toLowerCase(), repos = new Map<string, ProjectView>()
  for (const project of projects) { const repo = own(project), first = repo && repos.get(repo); if (first) together(first, project); else if (repo) repos.set(repo, project) }
  const loose = projects.filter(project => !own(project))
  for (const [at, project] of loose.entries()) {
    const same = loose.slice(0, at).find(item => item.name.toLowerCase() === project.name.toLowerCase() && Boolean(item.root) === Boolean(project.root))
    if (same && !projects.some(item => item.machine === project.machine && root(placeKey(item)) === root(placeKey(same)))) together(same, project)
  }
  const groups = new Map<string, ProjectView[]>()
  for (const project of projects) { const key = root(placeKey(project)); groups.set(key, [...groups.get(key) ?? [], project]) }
  return [...groups.values()].map(places => {
    // No mesmo estado, a cópia principal (a que só tem o nome do repositório) vem antes das outras.
    places.sort((a, b) => rank[a.state ?? 'stopped'] - rank[b.state ?? 'stopped'] || a.name.length - b.name.length)
    const named = places.filter(own).sort((a, b) => a.name.length - b.name.length)[0] ?? places[0]!
    // A chave não muda quando um lugar para ou volta: a linha aberta continua aberta.
    return { key: places.map(placeKey).sort()[0]!, name: named.name, places, ...(places.every(place => place.root) ? { root: true } : {}) }
  })
}
/** Os projetos de várias máquinas, já juntos, e as que não deram para ler. */
export function useEveryProject(machines: MachineView[], fleet: Fleet): { entries: Entry[]; loading: boolean; failed: { pc: string; error: unknown; retry(): unknown }[] } {
  const { devices, inventories } = fleet
  const ids = machines.map(machine => machine.id).join('\n')
  const combine = useCallback((results: { data?: HostReply['GET projects']; error: unknown; isLoading: boolean; refetch(): unknown }[]) => ({
    entries: joined(ids.split('\n').flatMap((pc, index) => pc ? projectsOf(pc, inventories.get(pc)?.projects, results[index]?.data?.items, inventories) : [])),
    // Só o que tem algo a mostrar tira o esqueleto da tela.
    loading: results.some((result, index) => result.isLoading && !inventories.has(ids.split('\n')[index]!)),
    failed: results.flatMap((result, index) => result.error && !result.data ? [{ pc: ids.split('\n')[index]!, error: result.error, retry: () => result.refetch() }] : []),
  }), [ids, inventories])
  return useQueries({ queries: machines.map(machine => {
    const device = devices.find(item => item.id === machine.id)
    return { queryKey: keys.machine(machine.id, 'projects'), enabled: Boolean(device) && machine.state === 'online' && !machine.outdated, staleTime: 15_000, retry: false,
      queryFn: ({ signal }: { signal: AbortSignal }) => request<HostReply['GET projects']>(device!, 'projects', undefined, { signal }) }
  }), combine })
}
