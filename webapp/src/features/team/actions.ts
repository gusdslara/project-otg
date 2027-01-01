import { confirmLight } from '@/features/ops/confirm'
import { liveFor, queryClient } from '@/features/auth/access'
import { attempt } from '@/features/shell/feedback'
import { request } from '@/lib/api'
import { tr } from '@/lib/i18n'
import type { Inventory, SessionDetail } from '@/lib/types'
import { keys } from '@/live/live'
import type { FrontView, TeamInput, TeamView } from '../../../../shared/team'

type Change = TeamInput extends infer Each ? Each extends TeamInput ? Omit<Each, 'session'> : never : never

/** Muda o trabalho dividido de uma conversa. O pedido vai para a máquina dela, que alcança as frentes das outras pelo painel. */
export const changeTeam = (pc: string, session: string, change: Change) => attempt(async () => {
  const device = liveFor(pc)?.device
  if (!device) return
  const { team } = await request<{ team: TeamView }>(device, 'team', { session, ...change })
  queryClient.setQueryData<Inventory>(keys.inventory(pc), all => all && { ...all, sessions: all.sessions.map(item => item.id === session ? { ...item, team } : item) })
  queryClient.setQueryData<SessionDetail>(keys.session(pc, session), all => all && { ...all, session: { ...all.session, team } })
})

/** Parar não tem volta: a frente só recomeça do início. */
export async function stopFronts(pc: string, session: string, front?: FrontView) {
  if (!await confirmLight({ pc, title: front ? tr('Parar a frente {{title}}?', { title: front.title }) : tr('Parar todas as frentes?'), verb: tr('Parar'),
    message: front ? tr('A IA dela para agora, e quem a espera não começa até você decidir. A conversa e a branch continuam disponíveis.') : tr('As que trabalham param agora e as que esperam não começam mais. As conversas e as branches continuam disponíveis.') })) return
  await changeTeam(pc, session, { action: 'stop', ...(front ? { front: front.id } : {}) })
}
export async function dropFront(pc: string, session: string, front: FrontView) {
  if (!await confirmLight({ pc, title: tr('Dispensar a frente {{title}}?', { title: front.title }), verb: tr('Dispensar'), message: tr('Ela não começa mais, e quem a esperava segue sem ela.') })) return
  await changeTeam(pc, session, { action: 'cancel', front: front.id })
}
