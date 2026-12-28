import { request } from '@/lib/api'
import { tr } from '@/lib/i18n'
import type { Inventory, Session, SessionDetail } from '@/lib/types'
import { liveFor, queryClient } from '@/features/auth/access'
import { cardPath } from '@/components/CardLink'
import { confirmLight } from '@/features/ops/confirm'
import { attempt, chooseDialog, textDialog, toast } from '@/features/shell/feedback'
import { chatPath, openHash } from '@/features/shell/nav'
import { sharedToChat } from '@/features/shell/share'
import type { HostReply } from '@/lib/contract'
import { keys } from '@/live/live'

type Change = 'rename' | 'archive' | 'unarchive' | 'pin' | 'unpin'
const effect: Record<Change, Partial<Session>> = { rename: {}, archive: { archived: true }, unarchive: { archived: false }, pin: { pinned: true }, unpin: { pinned: false } }

export const sessionAction = (pc: string, session: Pick<Session, 'id' | 'title'>, action: Change) => attempt(async () => {
  const device = liveFor(pc)?.device
  if (!device) return
  let title: string | undefined
  if (action === 'rename') {
    title = await textDialog({ title: tr('Renomear conversa'), label: tr('Título'), value: session.title, confirm: tr('Salvar') }) ?? undefined
    if (!title) return
  }
  await request(device, 'session', { session: session.id, action, title })
  const change = { ...effect[action], ...(title ? { title } : {}) }
  queryClient.setQueryData<Inventory>(keys.inventory(pc), inv => inv && { ...inv, sessions: inv.sessions.map(s => s.id === session.id ? { ...s, ...change } : s) })
  queryClient.setQueryData<SessionDetail>(keys.session(pc, session.id), d => d && { ...d, session: { ...d.session, ...change } })
  if (action === 'archive') toast(tr('Conversa arquivada.'), 'info', { label: tr('Desfazer'), run: () => void sessionAction(pc, session, 'unarchive') })
})

export const interrupt = (pc: string, id: string) => attempt(async () => {
  const device = liveFor(pc)?.device
  if (!device) return
  const name = queryClient.getQueryData<SessionDetail>(keys.session(pc, id))?.session.title ?? queryClient.getQueryData<Inventory>(keys.inventory(pc))?.sessions.find(item => item.id === id)?.title
  if (!await confirmLight({ title: name ? tr('Interromper {{title}}?', { title: name }) : tr('Interromper esta sessão?'), verb: tr('Interromper'), pc, message: tr('O agente para o que está fazendo agora. A conversa continua disponível.') })) return
  await request(device, 'interrupt', { session: id })
  await queryClient.invalidateQueries({ queryKey: keys.session(pc, id) })
})

/** A conversa que espera para continuar, ou o turno que parou de dar sinal, segue agora de onde estava. */
export const goOn = (pc: string, id: string) => attempt(async () => {
  const device = liveFor(pc)?.device
  if (!device) return
  await request(device, 'session', { session: id, action: 'continue' })
  await queryClient.invalidateQueries({ queryKey: keys.session(pc, id) })
})

/** Desiste de continuar sozinha. Nada está rodando, e uma mensagem retoma: não precisa de confirmação. */
export const stopWaiting = (pc: string, id: string) => attempt(async () => {
  const device = liveFor(pc)?.device
  if (!device) return
  await request(device, 'interrupt', { session: id })
  await queryClient.invalidateQueries({ queryKey: keys.session(pc, id) })
})

/** A pasta da conversa sumiu: ela continua na de outro projeto da máquina. */
export const moveFolder = (pc: string, id: string) => attempt(async () => {
  const device = liveFor(pc)?.device
  if (!device) return
  const projects = (queryClient.getQueryData<Inventory>(keys.inventory(pc))?.projects ?? []).filter(project => project.available !== false && project.id !== 'geral').sort((a, b) => a.name.localeCompare(b.name))
  if (!projects.length) throw new Error(tr('Esta máquina não tem outro projeto com a pasta no lugar.'))
  const project = await chooseDialog(tr('Em qual projeto a conversa continua?'), projects, item => item.name)
  if (!project) return
  await request(device, 'session', { session: id, action: 'folder', project: project.id })
  await Promise.all([queryClient.invalidateQueries({ queryKey: keys.session(pc, id) }), queryClient.invalidateQueries({ queryKey: keys.inventory(pc) })])
})

/** Põe no campo da conversa um pedido de documentação pronto. Quem lê, ajusta e envia é a pessoa. */
export const askForDocs = (pc: string, id: string) => {
  sharedToChat.set({ files: [], pc, session: id, text: tr('Documente o que foi feito nesta conversa, seguindo a organização que o projeto já usa: README e docs/ para pessoas, docs/ia/ para IA, docs/README.md como índice. Escreva só o que o código confirma; numa correção, registre a causa. Não escreva senha, token, dado pessoal, endereço IP nem conteúdo de .env, e não mude AGENTS.md, CLAUDE.md nem .claude/: se faltar uma linha neles, sugira aqui.') })
  openHash(chatPath(pc, id))
}

/** Cria um card a partir de uma conversa geral, no projeto escolhido. A conversa continua onde está. */
export const toCard = (pc: string, id: string) => attempt(async () => {
  const device = liveFor(pc)?.device
  if (!device) return
  const projects = (queryClient.getQueryData<Inventory>(keys.inventory(pc))?.projects ?? []).filter(project => project.available !== false).sort((a, b) => a.name.localeCompare(b.name))
  const project = await chooseDialog(tr('Em qual projeto o card entra?'), projects, item => item.name)
  if (!project) return
  const { card } = await request<HostReply['POST session']>(device, 'session', { session: id, action: 'to-card', project: project.id })
  await queryClient.invalidateQueries({ queryKey: ['kanban'] })
  toast(tr('Card #{{number}} criado.', { number: card.number }), 'info', { label: tr('Abrir'), run: () => openHash(cardPath(card.id)) })
})
