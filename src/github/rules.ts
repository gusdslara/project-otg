import { COLUMN_NAMES, targetOf, type BoardColumn, type HubOption, type Mapping } from '../../shared/github.ts'
import { move, type Card, type Change, type Entry } from '../kanban/domain.ts'

// Pure rules of the two sides: no clock, database or network, like the ones of the board.

/** What each side had the last time they agreed, or the last time the OTG looked and left them apart. */
export type Seen = { option: string | null; column: BoardColumn }
export type Step =
  | { kind: 'none' }
  /** They are the same again, or the difference is known: only what was seen changes. */
  | { kind: 'agree' }
  | { kind: 'push'; option: string; conflict: boolean }
  | { kind: 'apply'; column: BoardColumn }
  | { kind: 'apart'; why: string }

/**
 * One item, one look. Only a change of a side moves the other, so what the OTG wrote there is not news when it comes back, and there is no
 * circle. When both changed, here wins: an AI may be at work here. What could not be sent stays as a change of here, and goes the next time.
 */
export function reconcile({ mapping, options, seen, there, here }: { mapping: Mapping; options: HubOption[]; seen: Seen; there: string | null; here: BoardColumn }): Step {
  const meant = there === null ? undefined : mapping[there], changedThere = there !== seen.option, changedHere = here !== seen.column
  if (!changedThere && !changedHere) return { kind: 'none' }
  if (meant === here) return { kind: 'agree' }
  if (changedHere) {
    const option = targetOf(mapping, options, here)
    return option ? { kind: 'push', option, conflict: changedThere } : { kind: 'apart', why: 'Nenhuma coluna do GitHub corresponde a “' + COLUMN_NAMES[here] + '”.' }
  }
  if (!meant) return { kind: 'apart', why: there === null ? 'No GitHub este item ficou sem coluna.' : 'No GitHub está em “' + (options.find(({ id }) => id === there)?.name ?? '?') + '”, que não tem correspondência aqui.' }
  return { kind: 'apply', column: meant }
}

const HELD = 'Veio do GitHub e espera você liberar.'
/** Stopped in A fazer whatever the project does by itself: a flag holds it also where "autoStart" is on, and also in an older version. */
export const hold = <T extends Partial<Card>>(card: T): T => ({ ...card, released: false, queued: false, flag: 'paused', flagReason: HELD, hold: 'paused', holdKey: null })
export const begun = (card: Pick<Card, 'column' | 'leaseUntil' | 'branch' | 'round'>) => !['ideas', 'todo'].includes(card.column) || card.leaseUntil !== null || card.branch !== null || card.round > 0

const told = (text: string): Entry => ({ author: 'system', kind: 'state', text })
/**
 * What a change there does to a card here, or why it does nothing. It never takes a card from an AI, never starts one unless the board was told
 * to, and never lets go of the cards that wait for this one.
 */
export function follow(card: Card, to: BoardColumn, { name, starts, holds, now }: { name: string; starts: boolean; /** Another card of the sequence waits for this one. */ holds: boolean; now: number }): Change | { refused: string } {
  const where = 'No GitHub está em “' + name + '”. '
  if (card.archivedAt) return { refused: where + 'Aqui o card está arquivado.' }
  if (card.column === to) return { card, events: [] }
  if (['coding', 'ready', 'review'].includes(card.column) || card.leaseUntil !== null) return { refused: where + 'Aqui a IA já começou, e vale a coluna daqui.' }
  if (['coding', 'ready', 'review'].includes(to)) return { refused: where + 'Aqui só a IA leva um card até essa coluna.' }
  const event = told('Movido no GitHub para “' + name + '”.')
  if (to === 'delivered') {
    if (holds) return { refused: where + 'Outro card espera este, e concluir aqui o liberaria.' }
    return { card: { ...card, column: 'delivered', stage: 'done', released: false, queued: false, flag: null, flagReason: null, hold: null, holdKey: null, retryAt: null, version: card.version + 1 }, events: [told('Concluído no GitHub, na coluna “' + name + '”.')] }
  }
  const back = card.column === 'delivered' || to === 'ideas' ? move(card, 'ideas', now).card : card
  if (to === 'ideas') return { card: back, events: [event] }
  const next = move(back, 'todo', now).card
  // Work that was already done once is never repeated because of a click there.
  return { card: starts && card.round === 0 && card.column === 'ideas' ? next : hold(next), events: [event] }
}

/** An issue closed there ends the card that did not begin. Closed without being done is not "Concluído". */
export function closed(card: Card, reason: 'completed' | 'not_planned' | null, holds: boolean, now: number): Change | undefined {
  if (card.archivedAt || begun(card) || holds) return
  if (reason !== 'not_planned') {
    const change = follow(card, 'delivered', { name: 'Concluído', starts: false, holds, now })
    return 'refused' in change ? undefined : { ...change, events: [told('A issue foi fechada no GitHub como concluída.')] }
  }
  return { card: { ...card, archivedAt: now, archivedBy: 'auto', version: card.version + 1 }, events: [told('A issue foi fechada no GitHub sem ser feita. O card foi arquivado.')] }
}
/** The opposite, only for what the closing did here. It comes back stopped. */
export function reopened(card: Card, now: number): Change | undefined {
  if (card.pr || card.round > 0) return
  const event = told('A issue foi reaberta no GitHub. O card voltou para Ideias.')
  if (card.archivedAt && card.archivedBy === 'auto') return { card: { ...card, archivedAt: null, archivedBy: null, column: 'ideas', stage: 'idle', released: false, queued: false, flag: null, flagReason: null, hold: null, version: card.version + 1 }, events: [event] }
  if (!card.archivedAt && card.column === 'delivered') return { card: move(card, 'ideas', now).card, events: [event] }
}
