import type { Tone } from '@/components/ui/basics'
import type { Card, Column, Stage } from '@/lib/types'

export const columns: { id: Column; label: string; hint: string }[] = [
  { id: 'ideas', label: 'Ideias', hint: 'Rascunhos. Nada roda aqui.' },
  { id: 'todo', label: 'A fazer', hint: 'Bem descritos, prontos para a IA pegar.' },
  { id: 'coding', label: 'Programando', hint: 'A IA traz os cards para cá quando começa.' },
  { id: 'ready', label: 'Pronto', hint: 'Programado e com PR aberto.' },
  { id: 'review', label: 'Review', hint: 'A revisora avalia e faz o merge se aprovar.' },
  { id: 'delivered', label: 'Entregue', hint: 'Merge feito e publicado.' },
]
export const columnLabel = (id: Column) => columns.find(c => c.id === id)?.label ?? id
export const stageLabel: Record<Stage, string> = {
  idle: 'Parado', queued: 'Na fila', preparing: 'Preparando', coding: 'Programando', testing: 'Testando', opening_pr: 'Abrindo PR', waiting_review: 'Aguardando review',
  reviewing: 'Revisando', merging: 'Fazendo merge', waiting_publish: 'Aguardando publicar', publishing: 'Publicando', checking: 'Conferindo publicação', done: 'Concluído',
}
const working = new Set<Stage>(['preparing', 'coding', 'testing', 'opening_pr', 'reviewing', 'merging', 'publishing', 'checking'])
export const isWorking = (card: Pick<Card, 'stage' | 'flag'>) => !card.flag && working.has(card.stage)
export function stageTone(card: Pick<Card, 'stage' | 'flag'>): Tone {
  if (card.flag === 'failed') return 'error'
  if (card.flag === 'needs_you') return 'warn'
  if (card.flag === 'paused') return 'idle'
  return working.has(card.stage) ? 'busy' : card.stage === 'done' ? 'done' : 'idle'
}
/** Retomar aprova o que flagReason descreve, menos quando a IA fez uma pergunta ou espera resposta na conversa. */
export const canApprove = (card: Pick<Card, 'flag' | 'hold'>) => card.flag === 'needs_you' && card.hold !== 'question' && card.hold !== 'pending'
export const flagLabel = { needs_you: 'Precisa de você', paused: 'Pausado', failed: 'Falhou' } as const
export const priorityLabel = { low: 'Baixa', normal: 'Normal', high: 'Alta' } as const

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
  to === 'review' ? 'Autoriza a revisão e o merge' : to === 'todo' && from !== 'ideas' ? 'Refazer a tarefa' : to === 'todo' ? 'Pronto para a IA programar' : 'Volta a ser rascunho'
export function moveBlocked(card: Pick<Card, 'column' | 'stage' | 'flag' | 'pr'>, to: Column): string {
  if (to === 'coding' || to === 'ready' || to === 'delivered') return columnLabel(to) + ' só recebe cards pela automação.'
  if (to === 'ideas') return 'Pause o card antes de voltar para Ideias.'
  if (to === 'review' && card.flag) return 'Resolva a pendência do card antes de mandar para Review.'
  if (to === 'todo' && card.pr?.state === 'merged') return 'O PR deste card já foi mesclado. Crie outro card para continuar.'
  return 'Este card não pode ir de ' + columnLabel(card.column) + ' para ' + columnLabel(to) + '.'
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
export const cardUrl = (card: Card) => card.deployment?.url ?? card.url ?? undefined
export const domainOk = (value: string) => /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(value)
export const nameOk = (value: string) => value === '@' || /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(value)
