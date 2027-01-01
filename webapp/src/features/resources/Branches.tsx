import { Crown } from 'lucide-react'
import { Link } from 'react-router'
import { chatPath } from '@/features/shell/nav'
import { useT } from '@/lib/i18n'
import { OriginLink } from '@/features/team/TeamBoard'
import type { Session } from '@/lib/types'
import { useInventory } from '@/live/hooks'

/** Quem abriu esta conversa (a líder), a um toque. A equipe dela fica no botão de subagentes do andamento. */
export function Branches({ pc, parent, front }: { pc: string; parent?: string | null; front?: Session['front'] }) {
  const t = useT(), sessions = useInventory(pc).data?.sessions, from = parent ? sessions?.find(item => item.id === parent) : undefined
  if (front) return <nav aria-label={t('Líder')} className="short:hidden flex items-center border-b px-4 py-1.5 text-xs font-medium"><OriginLink pc={pc} origin={front.origin} lone className="min-h-8 pointer-coarse:min-h-11" /></nav>
  if (!from) return null
  return (
    <nav aria-label={t('Líder')} className="short:hidden flex items-center border-b px-4 py-1.5">
      <Link to={chatPath(pc, from.id)} className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg border border-accent bg-surface px-2.5 text-xs font-medium hover:bg-surface-2 pointer-coarse:min-h-11"><Crown className="size-3.5 shrink-0 text-accent" aria-hidden /><span className="truncate">{t('Subagente de {{title}}', { title: from.title })}</span></Link>
    </nav>
  )
}
