import { useQuery } from '@tanstack/react-query'
import { Bot, Crown, Users } from 'lucide-react'
import { Link } from 'react-router'
import { SituationIcon } from '@/components/Situation'
import { isBusy } from '@/features/chat/Agents'
import { sessionView } from '@/features/sessions/view'
import { chatPath } from '@/features/shell/nav'
import { request } from '@/lib/api'
import { useT } from '@/lib/i18n'
import type { Subagent } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice, useInventory } from '@/live/hooks'

/**
 * A equipe da conversa, a um toque: quem a abriu (a líder), as conversas que ela abriu e os subagentes de dentro dela, pelo nome.
 * inner: quantos subagentes a conversa diz ter; onAgent abre um deles no painel ao lado (sem id, a lista).
 */
export function Branches({ pc, id, parent, inner = 0, onAgent }: { pc: string; id: string; parent?: string | null; inner?: number; onAgent?(id?: string): void }) {
  const t = useT(), device = useDevice(pc), sessions = useInventory(pc).data?.sessions ?? []
  const from = parent ? sessions.find(item => item.id === parent) : undefined, children = sessions.filter(item => item.parent === id && !item.archived)
  const { data } = useQuery({
    queryKey: ['subagents', pc, id], enabled: Boolean(device) && inner > 0 && Boolean(onAgent), retry: false, staleTime: 1000,
    queryFn: ({ signal }) => request<{ known?: boolean; items?: Subagent[] }>(device!, 'sessions/' + encodeURIComponent(id) + '?agents=1', undefined, { signal }),
    refetchInterval: query => query.state.data?.items?.some(isBusy) ? 2500 : false,
  })
  const named = onAgent && data?.known ? data.items ?? [] : []
  if (!from && !children.length && !named.length) return null
  const link = 'inline-flex min-h-8 max-w-64 items-center gap-1.5 rounded-lg border bg-surface px-2.5 text-xs font-medium hover:bg-surface-2 pointer-coarse:min-h-11'
  return (
    <nav aria-label={t('Líder e subagentes')} className="short:hidden flex flex-wrap items-center gap-1.5 border-b px-4 py-1.5">
      {from ? <Link to={chatPath(pc, from.id)} className={cn(link, 'border-accent')}><Crown className="size-3.5 shrink-0 text-accent" aria-hidden /><span className="truncate">{t('Subagente de {{title}}', { title: from.title })}</span></Link> : null}
      {children.length || named.length ? <span className="inline-flex items-center gap-1 text-xs text-muted"><Users className="size-3.5" aria-hidden />{t('Subagentes')}</span> : null}
      {children.map(item => { const view = sessionView(item); return <Link key={item.id} to={chatPath(pc, item.id)} className={link}><SituationIcon value={view.situation} info={view.info} className="size-3.5" /><span className="truncate">{item.title}</span></Link> })}
      {named.map((item, index) => <button key={item.id ?? index} type="button" data-agent={item.id} onClick={() => onAgent!(item.id)} className={link}><Bot className={cn('size-3.5 shrink-0', isBusy(item) ? 'text-busy' : 'text-muted')} aria-hidden /><span className="truncate">{item.role ?? item.name ?? item.type ?? t('Subagente')}</span></button>)}
    </nav>
  )
}
