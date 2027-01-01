import { heard } from '@/lib/heard'
import { msg, tr } from '@/lib/i18n'
import { cardSituation, needsYou } from '@/lib/situations'
import { changeOf } from '../../../../shared/forge'
import { holdsNext, waitText } from '../../../../shared/sequence'
import type { Card, CardEvent, Column, CommentReply, KanbanProject, Situation, Stage } from '@/lib/types'

export const columns: { id: Column; label: string; hint: string }[] = [
  { id: 'ideas', label: msg('Ideias'), hint: msg('Rascunhos. Nada roda aqui.') },
  { id: 'todo', label: msg('A fazer'), hint: msg('Bem descritos, prontos para a IA pegar.') },
  { id: 'coding', label: msg('Em andamento'), hint: msg('A IA traz os cards para cá quando começa.') },
  { id: 'ready', label: msg('Pronto'), hint: msg('Programado e com PR aberto.') },
  { id: 'review', label: msg('Review'), hint: msg('A revisora avalia e faz o merge se aprovar.') },
  { id: 'delivered', label: msg('Concluído'), hint: msg('Merge feito e publicado.') },
]
/**
 * As colunas na tela. "Espera você" separa, do que está em andamento, o que parou e só segue com a pessoa: pergunta, falha, algo em aberto.
 * Ela existe só aqui; para o servidor esses cards continuam na coluna de trabalho.
 */
export type BoardColumn = Column | 'waiting'
export const boardColumns: { id: BoardColumn; label: string; hint: string }[] = columns.flatMap(column => column.id === 'coding'
  ? [column, { id: 'waiting' as const, label: msg('Espera você'), hint: msg('O que parou e precisa de você para seguir aparece aqui.') }] : [column])
export function placeOf(card: Card): BoardColumn {
  if (card.column !== 'coding') return card.column
  const situation = cardSituation(card)
  return needsYou(situation) || situation === 'error' || situation === 'interrupted' || situation === 'paused' ? 'waiting' : 'coding'
}
/** Soltar um card: na própria coluna muda só a ordem, e ninguém põe à mão um card no que está em andamento ou esperando. */
export const canDrop = (card: Card, to: BoardColumn) => to === placeOf(card) || (to !== 'waiting' && to !== card.column && canMove(card, to))
export const dropBlocked = (card: Card, to: BoardColumn) => to === 'waiting' ? tr('{{column}} só recebe cards pela automação.', { column: columnLabel(to) }) : moveBlocked(card, to)
/** O nome da coluna no idioma da tela. */
export const columnLabel = (id: BoardColumn) => tr(boardColumns.find(c => c.id === id)?.label ?? id)
export const stageLabel: Record<Stage, string> = {
  idle: msg('Parado'), queued: msg('Na fila'), preparing: msg('Preparando'), coding: msg('Em andamento'), testing: msg('Testando'), opening_pr: msg('Abrindo PR'), waiting_review: msg('Aguardando review'),
  reviewing: msg('Revisando'), merging: msg('Fazendo merge'), waiting_publish: msg('Aguardando publicar'), publishing: msg('Publicando'), checking: msg('Conferindo publicação'), done: msg('Concluído'),
}
const working = new Set<Stage>(['preparing', 'coding', 'testing', 'opening_pr', 'reviewing', 'merging', 'publishing', 'checking'])
export const isWorking = (card: Pick<Card, 'stage' | 'flag'>) => !card.flag && working.has(card.stage)
export const priorityLabel = { low: msg('Baixa'), normal: msg('Normal'), high: msg('Alta') }

/** Movimentos permitidos a pessoas; coding, ready e delivered só recebem cards pelo motor. */
export function canMove(card: Pick<Card, 'column' | 'stage' | 'flag' | 'pr'>, to: Column): boolean {
  const from = card.column
  if (from === to) return true
  if (from === 'ideas') return to === 'todo'
  if (to === 'ideas') return from === 'todo' || !isWorking(card)
  if (from === 'ready' && to === 'review') return !card.flag
  return to === 'todo' && card.pr?.state !== 'merged' && (from === 'ready' || from === 'review')
}
export const moveTargets = (card: Pick<Card, 'column' | 'stage' | 'flag' | 'pr'>) => columns.filter(c => c.id !== card.column && canMove(card, c.id))
export const moveHint = (from: Column, to: Column) =>
  to === 'review' ? tr('Autoriza a revisão e o merge') : to === 'todo' && from !== 'ideas' ? tr('Refazer a tarefa') : to === 'todo' ? tr('A IA começa quando chegar a vez') : tr('Volta a ser rascunho')
/** No GitLab o pedido de mudança é um MR. */
const isMr = (card: Pick<Card, 'pr'>) => Boolean(card.pr && changeOf(card.pr).kind === 'MR')
export function moveBlocked(card: Pick<Card, 'column' | 'stage' | 'flag' | 'pr'>, to: Column): string {
  if (to === 'coding' || to === 'ready' || to === 'delivered') return tr('{{column}} só recebe cards pela automação.', { column: columnLabel(to) })
  if (to === 'ideas') return tr('Pause o card antes de voltar para Ideias.')
  if (to === 'review' && card.flag) return tr('Resolva a pendência do card antes de mandar para Review.')
  if (to === 'todo' && card.pr?.state === 'merged') return isMr(card) ? tr('O MR deste card já foi mesclado. Crie outro card para continuar.') : tr('O PR deste card já foi mesclado. Crie outro card para continuar.')
  return tr('Este card não pode ir de {{from}} para {{to}}.', { from: columnLabel(card.column), to: columnLabel(to) })
}

/** Mudar a ordem sem arrastar, para o celular: para onde o card pode ir na própria coluna. before vazio é o fim dela. */
export function orderMoves(column: Pick<Card, 'id'>[], id: string): { to: 'top' | 'up' | 'down'; label: string; before?: string }[] {
  const at = column.findIndex(c => c.id === id)
  return [
    ...(at > 1 ? [{ to: 'top' as const, label: tr('Primeiro da coluna'), before: column[0]!.id }] : []),
    ...(at > 0 ? [{ to: 'up' as const, label: tr('Subir'), before: column[at - 1]!.id }] : []),
    ...(at >= 0 && at < column.length - 1 ? [{ to: 'down' as const, label: tr('Descer'), before: column[at + 2]?.id }] : []),
  ]
}
export const sortCards = (cards: Card[]) => [...cards].sort((a, b) => a.position - b.position || a.number - b.number)
/** Resultado imediato na tela; o servidor confirma com a versão e a posição definitivas. */
export function placeCard(cards: Card[], id: string, column: Column, before?: string): Card[] {
  const card = cards.find(c => c.id === id)
  if (!card) return cards
  const target = sortCards(cards.filter(c => c.column === column && c.id !== id))
  const index = before ? target.findIndex(c => c.id === before) : -1
  const at = index < 0 ? target.length : index
  const previous = target[at - 1]?.position
  const next = target[at]?.position
  const position = previous === undefined ? (next ?? 1) - 1 : next === undefined ? previous + 1 : (previous + next) / 2
  return cards.map(c => c.id === id ? { ...c, column, position } : c)
}
/** O endereço que é do card (o que ele publicou). O do projeto fica no modal, com outro nome. */
export const ownUrl = (card: Card) => card.deployment?.url ?? undefined
export const domainOk = (value: string) => /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(value)
export const nameOk = (value: string) => value === '@' || /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(value)

// ---------- o que precisa do dono ----------
export const attention = (card: Card) => needsYou(cardSituation(card))
/** Coluna em que o quadro abre no celular e no tablet: a que precisa do dono; senão a que tem a IA trabalhando. */
/** O resumo de um grupo de cards: quantos seguem abertos, quantos esperam o dono e em quantos a IA trabalha. */
export function tally(cards: Card[]): { open: number; you: number; working: number } {
  const open = cards.filter(card => card.column !== 'delivered')
  return { open: open.length, you: open.filter(attention).length, working: open.filter(card => cardSituation(card) === 'working').length }
}
export function firstColumn(cards: Card[]): BoardColumn {
  const has = (test: (card: Card) => boolean) => boardColumns.find(c => cards.some(card => placeOf(card) === c.id && test(card)))?.id
  return has(attention) ?? has(card => cardSituation(card) === 'working') ?? 'todo'
}

// ---------- sequência ----------
/** O card que segura este, enquanto ele ainda não começou. */
export const holding = (card: Card) => (card.column === 'ideas' || card.column === 'todo') && holdsNext(card.after) ? card.after! : undefined
/** Por qual card se espera e por que ele não terminou, no idioma da tela. */
export const waitLine = (before: NonNullable<Card['after']>) => tr(waitText(before), { number: before.number })
/** Os cards que podem vir antes: nem ele, nem os concluídos, nem os que já vêm depois dele (a volta que o relay recusa). */
export function afterChoices(cards: Card[], card?: Pick<Card, 'id'>): Card[] {
  const out = new Set(card ? [card.id] : [])
  for (let size = -1; size !== out.size;) { size = out.size; for (const item of cards) if (item.after && out.has(item.after.id)) out.add(item.id) }
  return cards.filter(item => !out.has(item.id) && !item.archivedAt && item.column !== 'delivered').sort((a, b) => a.number - b.number)
}

// ---------- filtros ----------
/** Toda situação cai em exatamente um grupo (o teste confere). */
export const situationGroups: { id: string; label: string; has(situation: Situation): boolean }[] = [
  { id: 'voce', label: msg('Espera você'), has: needsYou },
  { id: 'andando', label: msg('Em andamento ou na fila'), has: s => s === 'working' || s === 'queued' },
  { id: 'parado', label: msg('Parados'), has: s => s === 'interrupted' || s === 'paused' || s === 'offline' || s === 'idle' },
  { id: 'feito', label: msg('Concluído'), has: s => s === 'done' || s === 'delivered' },
]
export const origins = [{ id: 'board', label: msg('Criados no Kanban') }, { id: 'session', label: msg('De conversas') }] as const
export interface CardFilter { /** Um projeto, ou todos os lugares dele: o quadro guarda um por máquina. */ project?: string | readonly string[]; situation?: string; origin?: string }
export function filterCards(cards: Card[], { project, situation, origin }: CardFilter): Card[] {
  const group = situationGroups.find(g => g.id === situation)
  return cards.filter(card => (!project?.length || (typeof project === 'string' ? card.project.id === project : project.includes(card.project.id))) && (!group || group.has(cardSituation(card)))
    && (!origin || (origin === 'session') === (card.origin === 'session')))
}

// ---------- ações ----------
export type ActionId = 'conclude' | 'reopen' | 'start' | 'answer' | 'approve' | 'retry' | 'resume' | 'pause' | 'review' | 'publish' | 'take_over' | 'cancel' | 'archive'
/**
 * O que o dono pode fazer agora; a primeira de main é a ação principal. Card de conversa só conclui, reabre e arquiva:
 * o relay recusa o resto, porque quem conduz é a conversa.
 */
export function actionsFor(card: Card, project?: Pick<KanbanProject, 'enabled'>): { main: ActionId[]; more: ActionId[] } {
  const situation = cardSituation(card)
  if (card.origin === 'session') return { main: card.column === 'delivered' ? ['reopen'] : situation === 'working' ? [] : ['conclude'], more: situation === 'working' ? ['conclude', 'archive'] : ['archive'] }
  const main: ActionId[] = []
  const inWork = card.column === 'coding' || card.column === 'ready' || card.column === 'review'
  const merged = card.pr?.state === 'merged'
  if (card.flag === 'failed') main.push('retry')
  else if (card.flag === 'needs_you') {
    // Um pedido aberto (pending) se responde no próprio pedido, mostrado no modal.
    if (card.hold === 'question') main.push('answer', 'retry')
    else if (card.hold === 'limit' || card.hold === 'quota') main.push('resume')
    else if (card.hold !== 'pending') main.push('approve', 'retry')
  } else if (card.flag === 'paused') main.push('resume')
  else {
    if (card.stage === 'waiting_publish') main.push('publish')
    if (situation === 'review' && canMove(card, 'review')) main.push('review')
    // Quem já começa sozinho na vez dele não tem como passar à frente do card que vem antes: o relay espera do mesmo jeito.
    if (card.column === 'todo' && card.stage !== 'queued' && project?.enabled !== false && !(holding(card) && card.release)) main.push('start')
    if (isWorking(card) || card.stage === 'queued') main.push('pause')
  }
  if ((card.session || card.worktree) && inWork && !merged && card.hold !== 'taken_over') main.push('take_over')
  return { main, more: [...((inWork || card.column === 'todo') && !merged ? ['cancel' as const] : []), 'archive'] }
}

/** A conversa do card ainda espera o dono (pergunta ou permissão): concluir agora deixaria o pedido sem resposta. */
export const awaitsAnswer = (card: Card) => { const situation = cardSituation(card); return situation === 'question' || situation === 'permission' }

/** A IA parou: o que se sabe sobre ter terminado mesmo. undefined enquanto ela trabalha, espera resposta ou foi interrompida, e depois de concluído. */
export function proofOf(card: Card): 'checking' | 'complete' | 'pending' | 'unsure' | undefined {
  if (card.origin !== 'session' || card.column === 'delivered' || !(card.check || cardSituation(card) === 'done')) return
  return card.check?.state ?? 'unsure'
}
/** O que dizer antes de concluir sem prova; undefined quando dá para concluir direto. */
export function doubtOf(card: Card): string | undefined {
  if (awaitsAnswer(card)) return tr('A IA ainda espera sua resposta nesta conversa. Concluir o card não responde o pedido.')
  const proof = proofOf(card), items = (card.check?.items ?? []).map(heard).join(' ')
  if (proof === 'complete') return
  if (proof === 'checking') return tr('O OTG ainda confere se a IA terminou tudo. Espere alguns segundos.')
  if (proof === 'pending') return tr('Ainda falta: {{text}}', { text: items })
  if (!proof && cardSituation(card) === 'offline') return tr('A máquina está sem conexão, e não dá para saber como a conversa terminou.')
  if (!proof && cardSituation(card) === 'working') return tr('A IA ainda trabalha nesta conversa. Concluir agora interrompe o trabalho dela.')
  if (proof === 'unsure') return items ? tr('Não dá para garantir que terminou: {{text}}', { text: items }) : tr('Esta máquina não conferiu se a IA terminou tudo.')
  return tr('A conversa parou antes do fim. Olhe o que ficou pronto antes de concluir.')
}

// ---------- progresso ----------
/** De onde vem o percentual: etapa, tarefas da IA, critérios e tentativa. */
export function progressFacts(card: Card): string[] {
  const criteria = card.acceptance ?? []
  const checked = criteria.filter(item => item.done).length
  const { done = 0, total = 0 } = card.progress ?? {}
  // Sem lista de tarefas o relay conta os critérios em done e total: aí não há tarefas da IA para mostrar.
  const tasks = total > 0 && !(total === criteria.length && done === checked)
  return [
    card.origin === 'session' ? '' : tr('Etapa: {{stage}}', { stage: tr(stageLabel[card.stage] ?? card.stage) }),
    tasks ? tr('Tarefas da IA: {{done}} de {{total}}', { done, total }) : '',
    criteria.length ? tr('Critérios: {{done}} de {{total}}', { done: checked, total: criteria.length }) : '',
    card.origin !== 'session' && (card.attempt ?? 0) > 1 ? card.maxAttempts ? tr('Tentativa {{done}} de {{total}}', { done: card.attempt, total: card.maxAttempts }) : tr('Tentativa {{number}}', { number: card.attempt }) : '',
  ].filter(Boolean)
}

// ---------- falar com a IA ----------
/** Por que uma mensagem não pode ir para a IA deste card; vazio quando pode. */
export const messageBlocked = (card: Card) =>
  card.origin !== 'session' && (card.column === 'delivered' || card.pr?.state === 'merged') ? isMr(card) ? tr('O MR deste card já foi mesclado: para pedir mudanças, crie outro card.') : tr('O PR deste card já foi mesclado: para pedir mudanças, crie outro card.') : ''
/** A resposta do relay sobre quando a IA vai ler o comentário. */
export function deliveryText(reply: CommentReply, card: Card): string {
  if (reply.delivered === 'now') return card.origin === 'session' ? tr('Enviado para a conversa. A IA lê agora.') : tr('A IA recebeu agora.')
  if (reply.delivered === 'reopened') return tr('O card voltou para a IA com a sua mensagem.')
  // Com um pedido aberto a conversa guarda a mensagem na fila dela: comentar não responde o pedido.
  if (reply.delivered === 'next_round' && card.origin === 'session') return awaitsAnswer(card) ? tr('Guardado na fila da conversa. A IA lê depois que você responder o pedido dela.') : tr('Guardado. A conversa recebe quando a máquina voltar.')
  if (reply.delivered === 'next_round') return tr('Guardado. A IA lê quando voltar a trabalhar neste card.')
  return tr('Comentário guardado no card. A IA não foi avisada.')
}
/** Um print enviado junto com um comentário aparece só no comentário, não também como registro solto. */
export function mergeEvidence(events: CardEvent[]): CardEvent[] {
  const inComments = new Set(events.filter(e => e.kind === 'comment').flatMap(e => e.images?.map(image => image.id) ?? []))
  return events.filter(e => !(e.kind === 'evidence' && e.author === 'user' && e.images?.length && e.images.every(image => inComments.has(image.id))))
}

// ---------- ambiente de dev ----------
const host = (url: string) => { try { return new URL(url).host } catch { return url.trim() } }
/** O que falta para ligar o ambiente de dev. As mesmas regras do relay: os três campos, e nada igual à produção. */
export function devProblems(project: Pick<KanbanProject, 'targetBranch' | 'deployCommand' | 'url' | 'dev'>): string[] {
  const dev = project.dev
  const branch = dev?.branch?.trim() ?? '', command = dev?.deployCommand?.trim() ?? '', url = dev?.url?.trim() ?? ''
  return [
    !branch ? tr('Informe a branch de dev.') : branch === (project.targetBranch?.trim() || 'main') ? tr('A branch de dev precisa ser diferente da branch de destino.') : '',
    !command ? tr('Informe o comando de publicação em dev.') : command === project.deployCommand?.trim() ? tr('O comando de dev precisa ser diferente do de produção.') : '',
    !url ? tr('Informe o endereço de dev.') : !/^https?:\/\/[^\s/]+/i.test(url) ? tr('O endereço de dev precisa começar com https://.') : project.url && host(url) === host(project.url) ? tr('O endereço de dev precisa ser diferente do de produção.') : '',
  ].filter(Boolean)
}
