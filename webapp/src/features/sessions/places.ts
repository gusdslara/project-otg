import { heard } from '@/lib/heard'
import type { useT } from '@/lib/i18n'
import { onlyOnce, repoOf, type Same } from '@/lib/sameProject'
import type { Inventory } from '@/lib/types'
import type { ProjectRow } from '@/live/hooks'
import type { MachineView } from '@/live/machines'

/** Um projeto, com todas as máquinas em que ele está. repo: dono/repositório, como a máquina o escreve; é de onde outra máquina baixa. */
export type Choice = Same<ProjectRow>
export const keyOf = (project: Pick<ProjectRow, 'pc' | 'id'>) => project.pc + '|' + project.id

/** Cada repositório é um projeto só, esteja em quantas máquinas e pastas estiver. */
export const choicesOf = (projects: ProjectRow[]): Choice[] =>
  onlyOnce(projects, project => ({ key: keyOf(project), pc: project.pc, name: project.name, repo: repoOf(project) && project.repos![0], root: project.root, available: project.available }))
/** O projeto que esta chave quer dizer: a dele, ou a de qualquer um dos lugares em que ele está (com | ou /). */
export const choiceAt = (choices: Choice[], key: string) => choices.find(item => item.key === key || item.places.some(place => keyOf(place) === key.replace('/', '|')))
/** Onde começar nele: numa máquina ligada em que a pasta abre e, de preferência, na que não serve os sites. */
export function bestPlace(choice: Choice, machines: Pick<MachineView, 'id' | 'state' | 'role'>[]): ProjectRow {
  const score = (place: ProjectRow) => { const machine = machines.find(item => item.id === place.pc); return (machine?.state === 'online' ? 0 : 4) + (place.available === false ? 2 : 0) + (machine?.role === 'deploy' ? 1 : 0) }
  return [...choice.places].sort((a, b) => score(a) - score(b))[0]!
}

/** Por que esta máquina não pode baixar o projeto e começar nele agora. Nada: pode. */
export function whyNotHere(t: ReturnType<typeof useT>, choice: Choice, machine: MachineView, inventory: Inventory | undefined): string | undefined {
  if (!choice.repo) return choice.root ? t('Esta pasta só existe na máquina dela.') : t('O projeto não está aqui e não tem repositório no GitHub nem no GitLab para baixar.')
  if (machine.state !== 'online' || !inventory) return t('Ligue a máquina para baixar o projeto nela.')
  const able = inventory.capabilities?.cloneStart
  if (machine.outdated || !able) return t('Atualize o OTG desta máquina para usar.')
  if (!machine.can.includes('projects.manage')) return t('Você não pode pôr projetos nesta máquina.')
  return able.ready ? undefined : heard(able.reason ?? '') || t('Esta máquina não baixa projetos.')
}
