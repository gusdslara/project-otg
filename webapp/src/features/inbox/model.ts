import { pendingBySession, sessionView, whileAway, type SessionView } from '@/features/sessions/view'
import { cardSituation, needsYou, situationInfo } from '@/lib/situations'
import { dayKey } from '@/lib/time'
import type { Card, Situation } from '@/lib/types'
import type { PendingRow, Row } from '@/live/hooks'

/** Uma linha do Painel: um pedido aberto, uma conversa ou um card. O card ligado à conversa vem junto, nunca em outra linha. */
export type InboxItem =
  | { kind: 'pending'; key: string; situation: Situation; at: number; pending: PendingRow; card?: Card }
  | { kind: 'session'; key: string; situation: Situation; at: number; row: Row; view: SessionView; card?: Card }
  | { kind: 'card'; key: string; situation: Situation; at: number; card: Card }
export interface Inbox {
  /** Espera o dono: tudo o que a tabela única marca com needsYou (pedido, pergunta, impedida, falhou, publicar, revisar). */
  needs: InboxItem[]
  working: InboxItem[]
  /** Parou sem terminar e não depende de uma decisão: interrompida pelo dono, máquina sem conexão ou a que espera para continuar sozinha. */
  stuck: InboxItem[]
  /** Terminou, do mais recente para o mais antigo. */
  finished: InboxItem[]
  finishedToday: number
}
type Group = 'needs' | 'working' | 'stuck' | 'finished'

/** Uma conversa que parou há mais tempo que isto já foi vista; ela continua em Sessões. */
export const STUCK_WINDOW = 72 * 3_600_000
/**
 * O grupo sai da tabela única (shared/situations.json), para o Painel, o selo do menu e o filtro "Precisa de você"
 * do Kanban contarem igual: uma conversa impedida ou que falhou espera o dono tanto quanto uma pergunta.
 */
const groupOf = (situation: Situation): Group | undefined => needsYou(situation) ? 'needs' : situation === 'working' ? 'working'
  : situation === 'interrupted' || situation === 'offline' ? 'stuck' : situation === 'done' || situation === 'delivered' ? 'finished' : undefined
/** Conversa parada (impedida, falhou ou interrompida) que envelhece e sai do Painel. */
const stops = (situation: Situation) => situation === 'blocked' || situation === 'error' || situation === 'interrupted'

export function buildInbox({ sessions, pending, cards, offline, now }: { sessions: Row[]; pending: PendingRow[]; cards: Card[]; offline: ReadonlySet<string>; now: number }): Inbox {
  const groups: Record<Group, InboxItem[]> = { needs: [], working: [], stuck: [], finished: [] }
  const byId = new Map(cards.map(card => [card.id, card]))
  const bySession = new Map(cards.flatMap(card => card.session ? [[card.session.host + '/' + card.session.id, card] as const] : []))
  const cardOf = (row: Row | undefined) => row && (bySession.get(row.pc + '/' + row.id) ?? byId.get(row.cardRef?.id ?? row.card ?? ''))
  /** Cards que já aparecem dentro de uma linha de conversa do mesmo grupo. */
  const shown = new Set<string>()
  /** Conversas que a pessoa guardou ou deu por terminadas: o card que só as acompanha não volta a pedir atenção por elas. */
  const away = new Set(sessions.filter(row => row.archived || row.dismissed).map(row => row.pc + '/' + row.id))
  const put = (group: Group, item: InboxItem) => { groups[group].push(item); if (item.kind !== 'card' && item.card) shown.add(group + item.card.id) }

  // O pedido de antes de um reinício não tem mais quem o ouça: a IA o faz de novo, e aí ele espera a pessoa.
  const open = pending.filter(item => !item.again), asked = pendingBySession(open)
  // Com a máquina sem conexão não há como responder: o pedido some daqui e a conversa aparece em "Parou sem terminar" como sem conexão.
  for (const item of open) if (!offline.has(item.pc)) put('needs', { kind: 'pending', key: 'p' + item.pc + '/' + item.id, situation: item.kind === 'permission' ? 'permission' : 'question', at: item.row?.situationAt ?? item.row?.updated ?? now, pending: item, card: cardOf(item.row) })
  for (const row of sessions) {
    if (row.archived) continue
    const key = row.pc + '/' + row.id, away = offline.has(row.pc)
    if (asked.has(key) && !away) continue
    const view = sessionView(row, { pending: asked.get(key), offline: away })
    const group = view.situation === 'queued' && row.retry ? 'stuck' : groupOf(view.situation)
    const at = view.since ?? view.at ?? row.updated ?? 0
    if (!group || (stops(view.situation) && now - at > STUCK_WINDOW)) continue
    const card = cardOf(row)
    // O card que a pessoa concluiu já disse que acabou, mesmo que a máquina, sem conexão, ainda não saiba.
    if (card?.origin === 'session' && card.column === 'delivered' && (stops(view.situation) || view.situation === 'offline')) continue
    put(group, { kind: 'session', key: 's' + key, situation: view.situation, at, row, view, card })
  }
  for (const card of cards) {
    if (card.origin === 'session' && card.session && away.has(card.session.host + '/' + card.session.id) && card.situation !== 'working') continue
    // O quadro pode ainda dizer "trabalhando" de um card cuja conversa está numa máquina sem conexão: vale o que a conversa mostra.
    const own = cardSituation(card), situation = card.session && offline.has(card.session.host) ? whileAway(own) : own, group = groupOf(situation)
    const at = card.situationAt ?? card.updatedAt
    if (!group || shown.has(group + card.id) || (group === 'finished' && dayKey(at) !== dayKey(now))) continue
    put(group, { kind: 'card', key: 'c' + card.id, situation, at, card })
  }
  const urgent = (a: InboxItem, b: InboxItem) => situationInfo(a.situation).rank - situationInfo(b.situation).rank || b.at - a.at
  groups.needs.sort(urgent)
  groups.stuck.sort(urgent)
  groups.working.sort((a, b) => b.at - a.at)
  groups.finished.sort((a, b) => b.at - a.at)
  return { ...groups, finishedToday: groups.finished.filter(item => dayKey(item.at) === dayKey(now)).length }
}

/** Quantos cards da lista são do quadro (para o selo do Kanban): os que vêm sozinhos ou junto de um pedido. */
export const cardCount = (items: InboxItem[]) => items.filter(item => item.kind === 'card' || item.card).length
