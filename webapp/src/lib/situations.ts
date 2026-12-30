import {
  CircleCheck, CircleDashed, CirclePause, CircleStop, CircleX, Clock, GitPullRequestArrow, LoaderCircle, MessageCircleQuestionMark,
  OctagonAlert, PackageCheck, Rocket, SearchCheck, ShieldAlert, Unplug, type LucideIcon,
} from 'lucide-react'
import table from '../../../shared/situations.json'
import { msg, tr } from './i18n'
import type { Card, Check, Pending, Progress, Session, Situation, TestReport } from './types'

/**
 * A tabela única de estados (shared/situations.json) pronta para a tela: rótulo, tom, ícone e urgência.
 * Nenhum texto ou cor de estado é repetido no console; a cor chega por data-tone (ver index.css).
 */
export type ToneName = keyof typeof table.tones
export type TestState = keyof typeof table.tests
export interface SituationInfo { id: Situation; label: string; short: string; tone: ToneName; icon: LucideIcon; needsYou: boolean; rank: number; sound: boolean; spin: boolean }
export interface TestsInfo { label: string; tone: ToneName; icon: LucideIcon; spin: boolean }

// Importar por nome mantém fora do pacote os ícones que não são usados. O teste confere que nenhum nome da tabela ficou sem ícone.
const icons: Record<string, LucideIcon> = {
  'shield-alert': ShieldAlert, 'message-circle-question-mark': MessageCircleQuestionMark, 'octagon-alert': OctagonAlert, 'circle-x': CircleX, rocket: Rocket,
  'git-pull-request-arrow': GitPullRequestArrow, 'circle-stop': CircleStop, unplug: Unplug, 'loader-circle': LoaderCircle, clock: Clock, 'circle-pause': CirclePause,
  'circle-check': CircleCheck, 'package-check': PackageCheck, 'circle-dashed': CircleDashed,
}
export const iconByName = (name: string): LucideIcon | undefined => icons[name]

type Row = { label: string; short: string; tone: string; icon: string; needsYou: boolean; rank: number; sound: boolean; spin?: boolean }
export const SITUATIONS = Object.fromEntries(Object.entries(table.situations as Record<string, Row>).map(([id, row]) =>
  [id, { id, label: row.label, short: row.short, tone: row.tone, icon: icons[row.icon] ?? CircleDashed, needsYou: row.needsYou, rank: row.rank, sound: row.sound, spin: row.spin === true }],
)) as Record<Situation, SituationInfo>
export const TESTS = Object.fromEntries(Object.entries(table.tests).map(([id, row]) =>
  [id, { label: row.label, tone: row.tone, icon: icons[row.icon] ?? CircleDashed, spin: id === 'running' }],
)) as Record<TestState, TestsInfo>

export const isSituation = (value: unknown): value is Situation => typeof value === 'string' && Object.hasOwn(SITUATIONS, value)
/** Um valor que este console ainda não conhece aparece como parado, em vez de quebrar a tela. */
export const situationInfo = (value: unknown): SituationInfo => SITUATIONS[isSituation(value) ? value : 'idle']
export const needsYou = (value: unknown) => situationInfo(value).needsYou
/** Para ordenar listas: primeiro o que precisa do dono. */
export const byUrgency = (a: unknown, b: unknown) => situationInfo(a).rank - situationInfo(b).rank

/** Parou sem prova de que terminou: não é "Impedida" nem "Em andamento", e o nome diz o que fazer. O mesmo nome vale para a conversa e para o card dela. */
const UNPROVEN: Record<'checking' | 'pending' | 'unsure' | 'owner', SituationInfo> = {
  checking: { ...SITUATIONS.working, label: msg('Conferindo se terminou mesmo'), short: msg('Conferindo') },
  pending: { ...SITUATIONS.blocked, label: msg('Falta terminar'), short: msg('Falta terminar') },
  owner: { ...SITUATIONS.blocked, label: msg('Depende de você'), short: msg('Depende de você') },
  unsure: { ...SITUATIONS.blocked, label: msg('Confira antes de concluir'), short: msg('Conferir'), tone: 'warn', icon: SearchCheck },
}
/** O estado com o nome certo: o que a conferência do fim achou vale mais que "Impedida" e "Em andamento". */
export function provenInfo(situation: Situation, check: Check | null | undefined): SituationInfo {
  if (!check || check.state === 'complete' || (situation !== 'blocked' && situation !== 'working')) return SITUATIONS[situation]
  return UNPROVEN[check.state === 'pending' && check.owner ? 'owner' : check.state]
}

/**
 * Estado de uma sessão. Máquinas que ainda não mandam situation são lidas pelos campos antigos.
 * "Concluída" só depois da conferência: enquanto ela confere, ou com algo em aberto, a lista diz o mesmo que o Kanban.
 */
export function sessionSituation(session: Session, pending: Pick<Pending, 'kind'>[] = []): Situation {
  const own = ownSituation(session, pending), check = own === 'done' && !session.dismissed ? session.check?.state : undefined
  return !check || check === 'complete' ? own : check === 'checking' ? 'working' : 'blocked'
}
function ownSituation(session: Session, pending: Pick<Pending, 'kind'>[]): Situation {
  if (isSituation(session.situation)) return session.situation
  if (pending.length || session.status === 'aguardando' || session.live === 'waiting') return pending.some(item => item.kind === 'permission') ? 'permission' : 'question'
  if (session.activity || session.status === 'em execução' || session.live === 'busy') return 'working'
  if (session.status === 'erro') return 'error'
  if (session.status === 'interrompida') return 'interrupted'
  return session.status === 'pronta' ? 'done' : 'idle'
}

/** Estado de um card. Um relay que ainda não manda situation é lido por coluna, etapa e selo. */
export function cardSituation(card: Card): Situation {
  if (isSituation(card.situation)) return card.situation
  if (card.flag === 'failed') return 'error'
  if (card.flag === 'paused') return 'paused'
  if (card.flag === 'needs_you') return card.hold === 'question' ? 'question' : card.hold === 'pending' ? 'permission' : 'blocked'
  if (card.column === 'delivered' || card.stage === 'done') return 'delivered'
  if (card.stage === 'waiting_review') return 'review'
  if (card.stage === 'waiting_publish') return 'publish'
  if (card.stage === 'queued') return 'queued'
  return card.stage === 'idle' ? 'idle' : 'working'
}

/** 0 a 100, ou null quando ainda não há o que medir. */
export function percentOf(progress: Progress | null | undefined): number | null {
  const value = progress?.percent
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : null
}
/**
 * A lista de tarefas da IA em palavras: "1 de 3 tarefas"; com doing, "1 de 3 tarefas, 1 em andamento". Vazio sem lista.
 * Vai ao lado do percentual, nunca no lugar da conta dele: o percentual de um card também conta etapa, testes e review.
 */
export function tasksText(progress: Pick<Progress, 'done' | 'total'> | null | undefined, doing = 0): string {
  if (!progress || progress.total <= 0) return ''
  const said = tr('{{done}} de {{count}} tarefas', { done: progress.done, count: progress.total })
  return doing > 0 ? said + ', ' + tr('{{count}} em andamento', { count: doing }) : said
}

export const isTestReport = (tests: Card['tests']): tests is TestReport => Boolean(tests) && Array.isArray((tests as TestReport).failures)
export const testsInfo = (state: unknown): TestsInfo => TESTS[typeof state === 'string' && Object.hasOwn(TESTS, state) ? state as TestState : 'running']
/** "128 passaram", "4 de 131 falharam" (short: "4 falharam") ou o rótulo da tabela quando o agente não informou a contagem. */
export function testsText(tests: NonNullable<Card['tests']>, short = false): string {
  const info = testsInfo(tests.state)
  if (!isTestReport(tests)) return tr(info.label)
  if (tests.state === 'failed' && tests.failed !== null) return short || tests.total === null ? tr('{{count}} falharam', { count: tests.failed }) : tr('{{count}} de {{total}} falharam', { count: tests.failed, total: tests.total })
  const passed = tests.passed ?? tests.total
  if (tests.state === 'passed' && passed !== null) return tr('{{count}} passaram', { count: passed })
  return tr(info.label)
}
