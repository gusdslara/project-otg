import { access, kanbanDevice, queryClient } from '@/features/auth/access'
import { kanban } from '@/features/kanban/api'
import { isPicture, pictureBody } from '@/features/kanban/pictures'
import { newSession } from '@/features/sessions/NewSession'
import { cardPath } from '@/components/CardLink'
import { sendMode } from '@/lib/agents'
import { tr } from '@/lib/i18n'
import { cardSituation } from '@/lib/situations'
import { createStore } from '@/lib/store'
import type { Board, Card, EvidenceImage, Inventory, Session } from '@/lib/types'
import { keys } from '@/live/live'
import { chooseDialog, toast } from './feedback'
import { chatPath, openHash } from './nav'

export interface Shared { files: File[]; text: string }
export type ShareTarget =
  | { kind: 'session'; pc: string; session: string; label: string }
  | { kind: 'card'; label: string }
  | { kind: 'new'; label: string }

/** O que foi compartilhado e espera o campo de mensagem da conversa escolhida aparecer na tela. */
export const sharedToChat = createStore<(Shared & { pc: string; session: string }) | null>(null)

const RECENT = 4
/**
 * Para onde pode ir o que chegou de outro app: a conversa que está aberta, as mais recentes de máquinas ligadas, um card ou
 * uma conversa nova. Só entram conversas que aceitam mensagem por aqui. Card só quando tudo o que veio cabe nele (texto e imagens).
 */
export function shareTargets({ hash, sessions, cards, files }: { hash: string; sessions: (Session & { pc: string })[]; cards: number; files: Pick<File, 'type'>[] }): ShareTarget[] {
  const open = /^#\/s\/([^/?]+)\/([^/?]+)/.exec(hash)
  const here = open ? { pc: decodeURIComponent(open[1]!), session: decodeURIComponent(open[2]!) } : undefined
  const writable = sessions.filter(row => !row.archived && sendMode(row) === 'message')
  const current = writable.find(row => row.pc === here?.pc && row.id === here.session)
  const recent = writable.filter(row => row !== current).sort((a, b) => Number(b.updated ?? 0) - Number(a.updated ?? 0)).slice(0, RECENT)
  return [
    ...(current ? [{ kind: 'session' as const, pc: current.pc, session: current.id, label: tr('Conversa aberta: {{title}}', { title: current.title }) }] : []),
    ...recent.map(row => ({ kind: 'session' as const, pc: row.pc, session: row.id, label: tr('Conversa: {{title}}', { title: row.title }) })),
    ...(cards && files.every(isPicture) ? [{ kind: 'card' as const, label: tr('Um card do Kanban…') }] : []),
    { kind: 'new', label: tr('Nova conversa') },
  ]
}

async function toCard({ files, text }: Shared, cards: Card[]) {
  const card = await chooseDialog(tr('Em qual card?'), cards.slice(0, 30), item => '#' + item.number + ' ' + item.title)
  if (!card) return
  const images: string[] = []
  for (const file of files) images.push((await kanban<{ image: EvidenceImage }>('cards/' + card.id + '/evidence', await pictureBody(file))).image.id)
  if (text) await kanban('cards/' + card.id + '/comment', { text, toSession: false, ...(images.length ? { images } : {}) })
  void queryClient.invalidateQueries({ queryKey: keys.card(card.id) })
  toast(tr('Guardado no card #{{number}}.', { number: card.number }))
  openHash(cardPath(card.id))
}

/** As máquinas e o quadro já responderam, com dados ou com erro? */
function loaded(): boolean {
  const { ready, devices } = access.get()
  const answered = (key: readonly unknown[]) => { const query = queryClient.getQueryState(key); return Boolean(query && query.status !== 'pending') }
  return devices.length ? devices.every(device => answered(keys.inventory(device.id))) && (!kanbanDevice() || answered(keys.board)) : ready
}
const LOADING = 10_000
/** O compartilhar pode ter acabado de abrir o app: sem esperar, só restaria "Nova conversa" como destino. */
async function untilLoaded() {
  if (loaded()) return
  toast(tr('Carregando suas conversas para você escolher o destino…'))
  for (const limit = Date.now() + LOADING; !loaded() && Date.now() < limit;) await new Promise(resolve => setTimeout(resolve, 100))
}

/** Chega do app Android (Compartilhar com o OTG): pergunta o destino e leva texto e arquivos para lá, sem enviar nada sozinho. */
export async function receiveShare(shared: Shared) {
  if (!shared.files.length && !shared.text) return
  await untilLoaded()
  const online = access.get().devices.flatMap(device => { const inventory = queryClient.getQueryData<Inventory>(keys.inventory(device.id)); return inventory && !queryClient.getQueryState(keys.inventory(device.id))?.error ? [{ device, inventory }] : [] })
  const sessions = online.flatMap(({ device, inventory }) => inventory.sessions.map(row => ({ ...row, pc: device.id })))
  // Card parado em Entregue ou arquivado não recebe mais nada.
  const cards = (queryClient.getQueryData<Board>(keys.board)?.cards ?? []).filter(card => cardSituation(card) !== 'delivered').sort((a, b) => b.updatedAt - a.updatedAt)
  const targets = shareTargets({ hash: location.hash, sessions, cards: cards.length, files: shared.files })
  const target = targets.length === 1 ? targets[0]! : await chooseDialog(tr('Onde colocar o que você compartilhou?'), targets, item => item.label)
  if (!target) return
  if (target.kind === 'new') return newSession(shared)
  if (target.kind === 'card') return toCard(shared, cards)
  sharedToChat.set({ ...shared, pc: target.pc, session: target.session })
  openHash(chatPath(target.pc, target.session))
}
