import { heard } from '@/lib/heard'
import type { useT } from '@/lib/i18n'
import { repoOf } from '@/lib/sameProject'
import type { Inventory } from '@/lib/types'
import type { ProjectRow } from '@/live/hooks'
import type { MachineView } from '@/live/machines'

/** Um projeto, com todas as máquinas em que ele está. */
export interface Choice { key: string; name: string; root?: boolean; /** Dono/repositório, como a máquina o escreve: é de onde outra máquina baixa. */ repo?: string; places: ProjectRow[] }
export const keyOf = (project: Pick<ProjectRow, 'pc' | 'id'>) => project.pc + '|' + project.id

/** O mesmo repositório em várias máquinas é um projeto só. A segunda cópia dele na mesma máquina é outra escolha: juntá-la a esconderia. */
export function choicesOf(projects: ProjectRow[]): Choice[] {
  const found: Choice[] = []
  for (const project of projects) {
    const repo = repoOf(project), same = repo && found.find(item => item.repo?.toLowerCase() === repo && !item.places.some(place => place.pc === project.pc))
    if (same) same.places.push(project)
    else found.push({ key: keyOf(project), name: project.name, places: [project], ...(project.root ? { root: true } : {}), ...(repo ? { repo: project.repos![0]! } : {}) })
  }
  return found.sort((a, b) => a.name.localeCompare(b.name))
}

/** Por que esta máquina não pode baixar o projeto e começar nele agora. Nada: pode. */
export function whyNotHere(t: ReturnType<typeof useT>, choice: Choice, machine: MachineView, inventory: Inventory | undefined): string | undefined {
  if (!choice.repo) return choice.root ? t('Esta pasta só existe na máquina dela.') : t('O projeto não está aqui e não tem repositório no GitHub para baixar.')
  if (machine.state !== 'online' || !inventory) return t('Ligue a máquina para baixar o projeto nela.')
  const able = inventory.capabilities?.cloneStart
  if (machine.outdated || !able) return t('Atualize o OTG desta máquina para usar.')
  if (!machine.can.includes('projects.manage')) return t('Você não pode pôr projetos nesta máquina.')
  return able.ready ? undefined : heard(able.reason ?? '') || t('Esta máquina não baixa projetos.')
}
