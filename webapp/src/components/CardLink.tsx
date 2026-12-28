import { MessagesSquare, SquareKanban } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { chatPath } from '@/features/shell/nav'
import { useT } from '@/lib/i18n'
import type { CardRef } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * Ida e volta entre o card e a conversa da IA que o desenvolve, em um toque e em qualquer largura.
 *
 *   <CardLink card={session.cardRef} />                                 // na conversa: "#12 Fila editável" abre o card
 *   <CardLink card={session.cardRef} compact />                         // no cabeçalho do celular: só o ícone e "#12"
 *   <SessionLink pc={card.session.host} session={card.session.id} />    // no card: "Abrir conversa"
 *
 * Sem card (cardRef null) o CardLink não desenha nada.
 */
const link = 'inline-flex min-h-8 min-w-0 max-w-full items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-ink hover:bg-surface-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted'
export const cardPath = (id: string) => '/kanban/' + encodeURIComponent(id)

export function CardLink({ card, compact, className }: { card: CardRef | null | undefined; compact?: boolean; className?: string }) {
  const t = useT()
  if (!card) return null
  return (
    <Link to={cardPath(card.id)} aria-label={t('Abrir o card {{number}}: {{title}}', { number: card.number, title: card.title })} title={compact ? card.title : undefined} className={cn(link, className)}>
      <SquareKanban aria-hidden /><span className="shrink-0 font-mono text-[0.8rem] text-muted">#{card.number}</span>
      {compact ? null : <span className="truncate">{card.title}</span>}
    </Link>
  )
}

export function SessionLink({ pc, session, children, className }: { pc: string; session: string; children?: ReactNode; className?: string }) {
  const t = useT()
  return <Link to={chatPath(pc, session)} className={cn(link, className)}><MessagesSquare aria-hidden /><span className="truncate">{children ?? t('Abrir conversa')}</span></Link>
}
