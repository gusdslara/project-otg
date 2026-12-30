import { liveFor, queryClient } from '@/features/auth/access'
import { kanban, needsForce } from '@/features/kanban/api'
import { awaitsAnswer, doubtOf, proofOf } from '@/features/kanban/model'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { chatPath, openHash } from '@/features/shell/nav'
import { sendMode } from '@/lib/agents'
import { ApiError, errorText, request } from '@/lib/api'
import { heard } from '@/lib/heard'
import { tr } from '@/lib/i18n'
import type { Board, Card, Inventory, Session, SessionDetail, Situation } from '@/lib/types'
import { keys } from '@/live/live'
import { goOn } from './actions'

/** Parou sem terminar: dá para seguir de onde estava ou dizer que já acabou. */
export const isStopped = (situation: Situation | undefined) => situation === 'blocked' || situation === 'error' || situation === 'interrupted'

const tell = async (pc: string, id: string, action: 'dismiss' | 'restore', interrupt = false) => {
  const device = liveFor(pc)?.device
  if (!device) throw new Error(tr('A máquina está sem conexão.'))
  const { session } = await request<{ session?: Session }>(device, 'session', { session: id, action, ...(interrupt ? { interrupt } : {}) })
  if (!session) return
  queryClient.setQueryData<Inventory>(keys.inventory(pc), inv => inv && { ...inv, sessions: inv.sessions.map(item => item.id === id ? { ...item, ...session } : item) })
  queryClient.setQueryData<SessionDetail>(keys.session(pc, id), detail => detail && { ...detail, session: { ...detail.session, ...session } })
}
/** Card concluído: a conversa dele não volta a pedir atenção no Painel. A máquina pode estar desligada, ou ser de uma versão que não sabe disso, e o card vale do mesmo jeito. */
export const quiet = (card: Pick<Card, 'session' | 'origin'>, interrupt = false) => { if (card.session && card.origin === 'session') void tell(card.session.host, card.session.id, 'dismiss', interrupt).catch(() => {}) }

/** Traz para cá uma conversa que outro programa tem aberta. Quando isso corta o que a IA faz lá, a pessoa decide antes. */
export async function bring<T>(send: (extra: { interrupt?: true }) => Promise<T>): Promise<T> {
  try { return await send({}) } catch (error) {
    if (!needsForce(error)) throw error
    if (!await confirmDialog(tr('Continuar aqui?'), heard(errorText(error)), tr('Continuar aqui'))) throw new Error(tr('Envio cancelado.'), { cause: error })
    return send({ interrupt: true })
  }
}

/** O card que acompanha a conversa, do quadro que a tela já tem. O do motor segue o caminho dele. */
export const followerOf = (pc: string, id: string): Card | undefined => queryClient.getQueryData<Board>(keys.board)?.cards.find(card => card.origin === 'session' && card.session?.host === pc && card.session.id === id)

/** Recusado pelo quadro: a tela podia estar atrasada, e o que a conferência achou depois a pessoa ainda não leu. */
class Unseen extends Error {}
async function close(pc: string, id: string, card: Card | undefined, sure?: (doubt: string) => Promise<boolean>) {
  try { await tell(pc, id, 'dismiss') } catch (error) {
    if (needsForce(error)) {
      if (!await sure?.(heard(errorText(error)))) throw new Unseen()
      await tell(pc, id, 'dismiss', true)
    // Uma conversa que não existe mais já terminou. E o card é do painel: a máquina sem conexão, ou de versão anterior, não impede de concluir.
    } else if (!card && !(error instanceof ApiError && error.status === 404)) throw error
  }
  if (!card || card.column === 'delivered') return false
  const send = (force: boolean) => kanban('cards/' + card.id + '/action', { action: 'conclude', ...(force ? { force } : {}) })
  try { await send(false) } catch (error) {
    if (!needsForce(error)) throw error
    const { card: now } = await kanban<{ card: Card }>('cards/' + card.id)
    const doubt = proofOf(now) || awaitsAnswer(now) ? doubtOf(now) : undefined
    if (doubt && doubt !== doubtOf(card) && !await sure?.(doubt)) {
      await tell(pc, id, 'restore').catch(() => {})
      throw new Unseen()
    }
    await send(true)
  }
  return true
}
const refresh = () => void queryClient.invalidateQueries({ queryKey: ['kanban'] })

/** "Já terminou": a conversa deixa de pedir atenção e o card dela é concluído. Volta sozinha se a IA trabalhar de novo, e dá para desfazer. */
export const finish = (pc: string, id: string, card = followerOf(pc, id)) => attempt(async () => {
  // A conferência achou algo em aberto: a pessoa lê o que é antes de dar por terminado.
  const sure = (reason: string) => confirmDialog(tr('Já terminou mesmo?'), reason, tr('Já terminou'))
  const doubt = card && proofOf(card) ? doubtOf(card) : undefined
  if (doubt && !await sure(doubt)) return
  let concluded: boolean
  try { concluded = await close(pc, id, card, sure) } catch (error) { if (error instanceof Unseen) return; throw error } finally { refresh() }
  toast(tr('Certo, não aviso mais desta conversa.'), 'info', { label: tr('Desfazer'), run: () => void restore(pc, id, concluded ? card : undefined) })
})
export const restore = (pc: string, id: string, card?: Card) => attempt(async () => {
  await tell(pc, id, 'restore').catch(error => { if (!card) throw error })
  if (card) await kanban('cards/' + card.id + '/action', { action: 'reopen' })
  refresh()
})

/** Várias de uma vez. O que a conferência diz que ainda falta fica de fora: cada um desses pede um olhar. */
export const finishAll = (rows: { pc: string; id: string }[]) => attempt(async () => {
  const all = rows.map(row => ({ ...row, card: followerOf(row.pc, row.id) })).filter(row => !row.card || !proofOf(row.card))
  if (!all.length || !await confirmDialog(tr('Dar {{count}} conversas por terminadas?', { count: all.length }), tr('Elas saem do que precisa de você, e os cards delas são concluídos. As conversas continuam existindo, e uma que voltar a trabalhar aparece de novo.'), tr('Já terminaram'))) return
  const done = await Promise.allSettled(all.map(row => close(row.pc, row.id, row.card)))
  refresh()
  const left = done.filter(item => item.status === 'rejected' && item.reason instanceof Unseen).length, failed = done.filter(item => item.status === 'rejected').length - left
  if (failed) throw new Error(tr('{{count}} não puderam ser encerradas. Confira se a máquina está ligada.', { count: failed }))
  if (all.length > left) toast(tr('{{count}} conversas encerradas.', { count: all.length - left }))
  if (left) toast(tr('{{count}} ficaram de fora, porque ainda há algo em aberto nelas.', { count: left }), 'info')
})

/** O pedido que faz a IA seguir: com o que a conferência achou em aberto, quando há. */
export function goOnText(card?: Pick<Card, 'check'>): string {
  const items = (card?.check?.state === 'pending' || card?.check?.state === 'unsure') ? card.check.items.map(heard) : []
  return items.length ? tr('Continue e termine o que falta: {{items}} Só encerre quando tudo estiver feito e conferido.', { items: items.join(' ') }) : tr('Continue de onde parou.')
}

/** A conversa segue de onde parou, onde quer que tenha começado e onde quer que esteja aberta. */
export const carryOn = (pc: string, id: string, text: string) => attempt(async () => {
  const device = liveFor(pc)?.device
  if (!device) throw new Error(tr('A máquina está sem conexão.'))
  const session = queryClient.getQueryData<Inventory>(keys.inventory(pc))?.sessions.find(item => item.id === id)
    ?? (await request<SessionDetail>(device, 'sessions/' + encodeURIComponent(id) + '?full=1')).session
  if (session.retry) return void await goOn(pc, id)
  if (!session.external) return void await bring(extra => request(device, 'message', { session: id, text, ...(sendMode(session) === 'take' ? { take: true } : {}), ...extra }))
  const { session: next } = await bring(extra => request<{ session: Session }>(device, 'resume', { session: id, text, closedOnPc: true, take: true, ...extra }))
  void queryClient.invalidateQueries({ queryKey: keys.inventory(pc) })
  openHash(chatPath(pc, next.id))
})
