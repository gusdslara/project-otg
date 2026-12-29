import { CornerDownRight, GitFork } from 'lucide-react'
import { Link } from 'react-router'
import { SituationIcon } from '@/components/Situation'
import { sessionView } from '@/features/sessions/view'
import { chatPath } from '@/features/shell/nav'
import { useT } from '@/lib/i18n'
import { useInventory } from '@/live/hooks'

/** De qual conversa esta saiu e quais saíram dela: as outras frentes do mesmo trabalho, a um toque. */
export function Branches({ pc, id, parent }: { pc: string; id: string; parent?: string | null }) {
  const t = useT(), sessions = useInventory(pc).data?.sessions ?? []
  const from = parent ? sessions.find(item => item.id === parent) : undefined, children = sessions.filter(item => item.parent === id && !item.archived)
  if (!from && !children.length) return null
  const link = 'inline-flex min-h-8 max-w-64 items-center gap-1.5 rounded-lg border bg-surface px-2.5 text-xs font-medium hover:bg-surface-2 pointer-coarse:min-h-11'
  return (
    <nav aria-label={t('Sub-sessões')} className="short:hidden flex flex-wrap items-center gap-1.5 border-b px-4 py-1.5">
      {from ? <Link to={chatPath(pc, from.id)} className={link}><CornerDownRight className="size-3.5 shrink-0 text-muted" aria-hidden /><span className="truncate">{t('Sub-sessão de {{title}}', { title: from.title })}</span></Link> : null}
      {children.length ? <span className="inline-flex items-center gap-1 text-xs text-muted"><GitFork className="size-3.5" aria-hidden />{t('Sub-sessões')}</span> : null}
      {children.map(item => { const view = sessionView(item); return <Link key={item.id} to={chatPath(pc, item.id)} className={link}><SituationIcon value={view.situation} info={view.info} className="size-3.5" /><span className="truncate">{item.title}</span></Link> })}
    </nav>
  )
}
