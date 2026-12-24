import { request } from '@/lib/api'
import type { Inventory, Session, SessionDetail } from '@/lib/types'
import { liveFor, queryClient } from '@/features/auth/access'
import { attempt, confirmDialog, textDialog, toast } from '@/features/shell/feedback'
import { keys } from '@/live/live'

type Change = 'rename' | 'archive' | 'unarchive' | 'pin' | 'unpin'
const effect: Record<Change, Partial<Session>> = { rename: {}, archive: { archived: true }, unarchive: { archived: false }, pin: { pinned: true }, unpin: { pinned: false } }

export const sessionAction = (pc: string, session: Pick<Session, 'id' | 'title'>, action: Change) => attempt(async () => {
  const device = liveFor(pc)?.device
  if (!device) return
  let title: string | undefined
  if (action === 'rename') {
    title = await textDialog({ title: 'Renomear conversa', label: 'Título', value: session.title, confirm: 'Salvar' }) ?? undefined
    if (!title) return
  }
  await request(device, 'session', { session: session.id, action, title })
  const change = { ...effect[action], ...(title ? { title } : {}) }
  queryClient.setQueryData<Inventory>(keys.inventory(pc), inv => inv && { ...inv, sessions: inv.sessions.map(s => s.id === session.id ? { ...s, ...change } : s) })
  queryClient.setQueryData<SessionDetail>(keys.session(pc, session.id), d => d && { ...d, session: { ...d.session, ...change } })
  if (action === 'archive') toast('Conversa arquivada.', 'info', { label: 'Desfazer', run: () => void sessionAction(pc, session, 'unarchive') })
})

export const interrupt = (pc: string, id: string) => attempt(async () => {
  const device = liveFor(pc)?.device
  if (!device || !await confirmDialog('Interromper esta sessão?', 'O agente para o que está fazendo agora. A conversa continua disponível.', 'Interromper', true)) return
  await request(device, 'interrupt', { session: id })
  await queryClient.invalidateQueries({ queryKey: keys.session(pc, id) })
})
