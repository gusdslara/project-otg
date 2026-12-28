import { useQuery } from '@tanstack/react-query'
import { tr } from '@/lib/i18n'
import { percentOf, tasksText } from '@/lib/situations'
import type { Board, Card, Progress, Session } from '@/lib/types'
import { keys } from '@/live/live'

/**
 * O único número de uma conversa, igual no Painel, em Sessões e na conversa aberta.
 * Conversa de card do motor: o percentual é o do card (etapas, testes e review entram na conta dele) e as tarefas da IA
 * vão ao lado, em palavras. Conversa sem card do motor: o percentual sai das tarefas, e o texto diz a conta.
 * Quem calcula é sempre o servidor; aqui só se escolhe qual dos dois mostrar.
 */
export interface ShownProgress {
  /** De onde vem o percentual; null quando não há número a mostrar. */
  from: 'card' | 'tasks' | null
  percent: number | null
  /** O que a barra desenha: o percentual escolhido, com as tarefas e a tarefa atual da conversa. */
  progress: Progress | null
  /** "1 de 3 tarefas" ou, quando o percentual sai delas, "1 de 3 tarefas, 1 em andamento". */
  tasks: string
}
type Linked = Pick<Session, 'id' | 'progress' | 'cardRef' | 'card'>

/**
 * Quantas tarefas estão em andamento, tiradas do percentual: o servidor conta cada uma como meia tarefa feita
 * (progressOf em src/situation.ts). Zero quando a conta não fecha, para o texto nunca afirmar o que não sabe.
 */
export function doingOf(progress: Progress | null | undefined): number {
  if (!progress || progress.total <= 0 || progress.percent === null) return 0
  const doing = Math.round((progress.percent / 100 * progress.total - progress.done) * 2)
  return doing > 0 && doing <= progress.total - progress.done && Math.round((progress.done + doing / 2) / progress.total * 100) === progress.percent ? doing : 0
}

/** known: o quadro já chegou. Sem ele, conversa com card fica sem número até se saber de quem é a conta. */
export function sessionProgress(session: Linked, card: Card | undefined, known: boolean): ShownProgress {
  const own = session.progress ?? null
  if (card && card.origin !== 'session') {
    const percent = percentOf(card.progress)
    // Do card vem só o número; as tarefas e a tarefa atual continuam as da conversa.
    return { from: percent === null ? null : 'card', percent, progress: { percent, done: own?.done ?? 0, total: own?.total ?? 0, label: own?.label || card.progress?.label || '' }, tasks: tasksText(own) }
  }
  if (!card && !known && (session.cardRef || session.card)) return { from: null, percent: null, progress: own && { ...own, percent: null }, tasks: tasksText(own) }
  const percent = percentOf(own)
  return { from: percent === null ? null : 'tasks', percent, progress: own, tasks: tasksText(own, doingOf(own)) }
}

/** O texto ao lado da barra. long, na conversa aberta, diz de quem é o percentual. */
export function progressSaid(shown: ShownProgress, long = false): string {
  const percent = shown.percent === null ? '' : long && shown.from === 'card' ? tr('{{percent}}% do card', { percent: shown.percent }) : shown.percent + '%'
  return [percent, shown.tasks].filter(Boolean).join(' · ')
}

const indexes = new WeakMap<Card[], Map<string, Card>>()
/** O card de uma conversa: o que aponta para ela ou, sem isso, o que ela cita. */
export function sessionCard(cards: Card[] | undefined, pc: string, session: Linked): Card | undefined {
  if (!cards) return undefined
  let index = indexes.get(cards)
  if (!index) {
    index = new Map()
    for (const card of cards) { index.set(card.id, card); if (card.session) index.set(card.session.host + '/' + card.session.id, card) }
    indexes.set(cards, index)
  }
  return index.get(pc + '/' + session.id) ?? index.get(session.cardRef?.id ?? session.card ?? '')
}

/** Para as linhas das listas: lê o quadro que a tela já mantém, sem buscar de novo nem ligar relógio por linha. */
export function useSessionProgress(pc: string, session: Linked): ShownProgress {
  const { data } = useQuery<Board, Error, ShownProgress>({
    queryKey: keys.board, enabled: false,
    select: board => sessionProgress(session, sessionCard(board.cards, pc, session), true),
  })
  return data ?? sessionProgress(session, undefined, false)
}
