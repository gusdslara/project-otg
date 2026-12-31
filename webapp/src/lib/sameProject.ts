import type { Inventory, KanbanProject, Project } from './types'

/** O repositório que é do projeto. Uma pasta que guarda outros projetos não é o de nenhum deles. */
export const repoOf = (project: Pick<Project, 'repos' | 'root'>) => !project.root && project.repos?.length === 1 ? project.repos[0]!.toLowerCase() : undefined
const shortOf = (repo: string) => repo.split('/').at(-1)!

/** O projeto é o repositório, e tem o nome dele; com dois donos de repositórios de mesmo nome, dono/nome. Por repositório, em minúsculas. */
function repoNames(repos: Iterable<string>): Map<string, string> {
  const all = new Map<string, string>(), times = new Map<string, number>()
  for (const repo of repos) if (!all.has(repo.toLowerCase())) { all.set(repo.toLowerCase(), repo); const name = shortOf(repo).toLowerCase(); times.set(name, (times.get(name) ?? 0) + 1) }
  return new Map([...all].map(([id, repo]) => [id, times.get(shortOf(id))! > 1 ? repo : shortOf(repo)]))
}

/**
 * O nome de cada projeto é o mesmo em todas as máquinas: o do repositório. Uma segunda cópia na mesma máquina diz também a pasta dela.
 * Só entra aqui o que muda, por "máquina|projeto".
 */
export function commonNames(inventories: Iterable<readonly [string, Pick<Inventory, 'projects'>]>): Record<string, string> {
  const found: Record<string, string> = {}, all = [...inventories].map(([pc, { projects }]) => ({ pc, projects: projects.filter(project => repoOf(project)) }))
  const names = repoNames(all.flatMap(({ projects }) => projects.map(project => project.repos![0]!)))
  for (const { pc, projects } of all) for (const project of projects) {
    const repo = repoOf(project)!, short = shortOf(repo), copies = projects.filter(item => repoOf(item) === repo), first = copies.find(item => item.name.toLowerCase() === short) ?? copies[0]
    const folder = project.name.toLowerCase().startsWith(short + ' (') ? project.name.slice(short.length + 1) : '(' + project.name + ')'
    const name = names.get(repo)! + (project === first ? '' : ' ' + folder)
    if (project.name !== name) found[pc + '|' + project.id] = name
  }
  return found
}

/** Um projeto, com todos os lugares em que ele está. Na mesma máquina, a cópia principal vem antes das outras. */
export interface Same<T> { key: string; name: string; repo?: string; root?: boolean; places: T[] }
/**
 * Cada repositório aparece uma vez só, esteja em quantas máquinas estiver. Uma pasta sem repositório se junta à de mesmo nome das outras
 * máquinas; duas na mesma máquina são pastas diferentes. As que guardam outros projetos ficam no fim: não são um projeto.
 */
export function onlyOnce<T>(items: T[], about: (item: T) => { key: string; pc: string; name: string; repo?: string; root?: boolean; available?: boolean }): Same<T>[] {
  const all = items.map(item => ({ item, ...about(item) })), names = repoNames(all.flatMap(({ repo }) => repo ?? [])), found: { places: typeof all; repo?: string; root?: boolean }[] = []
  for (const one of all) {
    const id = one.repo?.toLowerCase(), name = one.name.toLowerCase()
    const same = found.find(group => id ? group.repo?.toLowerCase() === id : !group.repo && Boolean(group.root) === Boolean(one.root) && group.places[0]!.name.toLowerCase() === name && !group.places.some(place => place.pc === one.pc))
    if (same) same.places.push(one)
    else found.push({ places: [one], ...(one.repo ? { repo: one.repo } : {}), ...(one.root ? { root: true } : {}) })
  }
  return found.map(({ places, repo, root }) => {
    const name = repo ? names.get(repo.toLowerCase())! : places[0]!.name, short = repo && shortOf(repo).toLowerCase()
    const rank = (one: typeof all[number]) => (one.available === false ? 2 : 0) + (short && one.name.toLowerCase() !== short && one.name !== name ? 1 : 0)
    // A chave é a do repositório: não muda quando uma máquina entra ou sai.
    return { key: repo?.toLowerCase() ?? places.map(one => one.key).sort()[0]!, name, ...(repo ? { repo } : {}), ...(root ? { root } : {}), places: [...places].sort((a, b) => rank(a) - rank(b)).map(one => one.item) }
  }).sort((a, b) => Number(Boolean(a.root)) - Number(Boolean(b.root)) || a.name.localeCompare(b.name))
}

/** Os projetos do Kanban: o quadro guarda um por máquina. O primeiro lugar é o que tem a automação ligada. */
export const boardOnce = (projects: KanbanProject[]): Same<KanbanProject>[] =>
  onlyOnce([...projects].sort((a, b) => Number(b.enabled ?? false) - Number(a.enabled ?? false)), project => ({ key: project.id, pc: project.host ?? '', name: project.name, repo: project.repo ?? undefined, available: project.available }))
