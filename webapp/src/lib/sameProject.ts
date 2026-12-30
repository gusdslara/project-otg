import type { Inventory, Project } from './types'

/** O repositório que é do projeto. Uma pasta que guarda outros projetos não é o de nenhum deles. */
export const repoOf = (project: Pick<Project, 'repos' | 'root'>) => !project.root && project.repos?.length === 1 ? project.repos[0]!.toLowerCase() : undefined

/**
 * O mesmo projeto tem um nome só em todas as máquinas. Cada máquina dá o seu, e a que só achou a pasta usa o nome dela: vale o nome que alguém
 * escreveu. Só entra aqui o que muda, por "máquina|projeto".
 */
export function commonNames(inventories: Iterable<readonly [string, Pick<Inventory, 'projects'>]>): Record<string, string> {
  const groups = new Map<string, { pc: string; project: Project }[]>(), found: Record<string, string> = {}
  for (const [pc, { projects }] of inventories) for (const project of projects) { const repo = repoOf(project); if (repo) groups.set(repo, [...groups.get(repo) ?? [], { pc, project }]) }
  for (const [repo, places] of groups) {
    // Duas cópias na mesma máquina são lugares diferentes: o nome é o que as separa.
    if (places.length < 2 || new Set(places.map(({ pc }) => pc)).size < places.length) continue
    const folder = repo.split('/').at(-1), names = places.map(({ project }) => project.name)
    const written = names.filter(name => name !== folder && name !== places[0]!.project.repos![0]!.split('/').at(-1)), among = written.length ? written : names
    const times = (name: string) => among.filter(item => item === name).length
    const name = [...among].sort((a, b) => times(b) - times(a) || a.localeCompare(b))[0]!
    for (const { pc, project } of places) if (project.name !== name) found[pc + '|' + project.id] = name
  }
  return found
}
