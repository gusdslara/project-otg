import { CircleDashed, CirclePause, Hourglass, ListOrdered } from 'lucide-react'
import { heard } from '@/lib/heard'
import { language, msg, tr } from '@/lib/i18n'
import { situationInfo, type SituationInfo } from '@/lib/situations'
import { countOf, lookOf, waitsByMachine, type FrontLook, type FrontView, type TeamView } from '../../../../shared/team'

const as = (id: Parameters<typeof situationInfo>[0], change: Partial<SituationInfo>): SituationInfo => ({ ...situationInfo(id), ...change })
/** O ícone e a cor são os da tabela única de estados; só o que uma frente tem de próprio ganha outro nome. */
const LOOKS: Record<FrontLook, SituationInfo> = {
  waiting: as('queued', { label: msg('Espera outras frentes'), short: msg('Espera'), icon: Hourglass }),
  blocked: as('blocked', { label: msg('Espera a sua decisão'), short: msg('Decidir') }),
  ready: as('queued', { label: msg('Vai começar'), short: msg('Vai começar'), icon: ListOrdered }),
  starting: as('working', { label: msg('Começando'), short: msg('Começando') }),
  running: as('working', {}),
  asking: as('question', { label: msg('Precisa de você'), short: msg('Precisa de você') }),
  paused: as('queued', { label: msg('Pausada'), short: msg('Pausada'), icon: CirclePause }),
  done: as('done', {}),
  failed: as('error', { label: msg('Parou sem entregar'), short: msg('Parou') }),
  stopped: as('interrupted', { label: msg('Parada por você'), short: msg('Parada') }),
  cancelled: as('idle', { label: msg('Dispensada'), short: msg('Dispensada'), icon: CircleDashed }),
}
/** Um estado que este console ainda não conhece aparece como espera, em vez de quebrar a tela. */
export const frontInfo = (front: Parameters<typeof lookOf>[0]): SituationInfo => LOOKS[lookOf(front)] ?? LOOKS.ready

const join = (parts: string[]) => new Intl.ListFormat(language(), { type: 'conjunction' }).format(parts)

/** "2 de 5 frentes prontas · 2 trabalhando · 1 esperando". */
export function teamLine(team: Pick<TeamView, 'fronts'>): string {
  const count = countOf(team)
  return [tr('{{done}} de {{total}} frentes prontas', { done: count.over, total: count.total }),
    count.running ? tr('{{count}} trabalhando', { count: count.running }) : '', count.asking ? tr('{{count}} precisando de você', { count: count.asking }) : '',
    count.stuck ? tr('{{count}} sem entregar', { count: count.stuck }) : '', count.waiting ? tr('{{count}} esperando', { count: count.waiting }) : ''].filter(Boolean).join(' · ')
}
/** "Espera 2 em VPS de produção e 1 em Desktop de casa". Vazio para quem não espera mais ninguém. */
export function waitLine(team: Pick<TeamView, 'fronts'>, front: FrontView): string {
  if (!['waiting', 'ready'].includes(front.state)) return ''
  const groups = waitsByMachine(team, front)
  return groups.length ? tr('Espera {{who}}', { who: join(groups.map(({ machine, fronts }) => machine ? tr('{{count}} em {{machine}}', { count: fronts.length, machine: machine.name }) : tr('{{count}} ainda sem máquina', { count: fronts.length }))) }) : ''
}
/** O que ela faz agora, por que ainda não começou, por que parou ou o que entregou. */
export const saidOf = (front: FrontView) => heard((front.state === 'running' ? front.text ?? front.why : front.why ?? front.result)?.trim() ?? '')

/** As que trabalham primeiro, depois as que precisam de alguém, as que esperam, na ordem em que começam, e por fim as que acabaram. */
export function inOrder(fronts: FrontView[]): FrontView[] {
  const rank = (front: FrontView) => { const look = lookOf(front); return ['asking', 'blocked', 'failed', 'stopped'].includes(look) ? 0 : ['running', 'starting', 'paused'].includes(look) ? 1 : look === 'done' || look === 'cancelled' ? 3 : 2 }
  return fronts.map((front, at) => ({ front, at })).sort((a, b) => rank(a.front) - rank(b.front) || a.at - b.at).map(({ front }) => front)
}
/** Antes de quem ela passa a começar, para subir ou descer um lugar entre as que ainda não começaram. null: não dá. */
export function moveTo(fronts: FrontView[], id: string, way: 'up' | 'down'): { before?: string } | null {
  const line = fronts.filter(front => ['waiting', 'ready'].includes(front.state)), at = line.findIndex(front => front.id === id)
  if (at < 0) return null
  if (way === 'up') return at ? { before: line[at - 1]!.id } : null
  return at === line.length - 1 ? null : line[at + 2] ? { before: line[at + 2]!.id } : {}
}
