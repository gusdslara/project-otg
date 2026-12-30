import { useQuery } from '@tanstack/react-query'
import { Bot, CornerDownRight } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { SituationIcon } from '@/components/Situation'
import { Popover } from '@/components/ui/menu'
import { isBusy } from '@/features/chat/Agents'
import { chatPath } from '@/features/shell/nav'
import { request } from '@/lib/api'
import { useT } from '@/lib/i18n'
import type { Session, Subagent } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice, useInventory } from '@/live/hooks'
import { sessionView } from './view'

/** O endereço da conversa já com o painel de subagentes aberto, em um deles quando se sabe qual. */
export const agentPath = (pc: string, id: string, agent?: string) => chatPath(pc, id) + '?agente=' + encodeURIComponent(agent ?? '1')

/** Quem abriu esta conversa (a líder) e quem ela abriu. O que foi arquivado não conta como equipe. */
export function useFamily(pc: string, row: Pick<Session, 'id' | 'parent' | 'subagentsCount'>) {
  const sessions = useInventory(pc).data?.sessions
  const lead = row.parent ? sessions?.find(item => item.id === row.parent) : undefined
  const opened = sessions?.filter(item => item.parent === row.id && !item.archived) ?? []
  return { lead, opened, inner: row.subagentsCount ?? 0, total: opened.length + (row.subagentsCount ?? 0) }
}

/**
 * "Subagente de X", que leva à conversa que abriu esta. Sem a líder na lista, só diz que é subagente. Dentro de um cartão que é todo um link, quem usa passa "hit z-1".
 * No toque é só texto: a linha é fina demais para um alvo de 44 px ao lado dos outros, e a líder está a um toque na faixa da conversa aberta.
 */
export function LeadLink({ pc, parent, title, className }: { pc: string; parent: string; title?: string; className?: string }) {
  const t = useT(), look = cn('inline-flex min-w-0 max-w-full items-center gap-1', className)
  const body = <><CornerDownRight className="size-3 shrink-0" aria-hidden /><span className="truncate">{title ? t('Subagente de {{title}}', { title }) : t('Subagente')}</span></>
  return title ? <Link to={chatPath(pc, parent)} data-lead={parent} className={cn(look, 'rounded hover:text-ink hover:underline pointer-coarse:pointer-events-none')}>{body}</Link> : <span className={look}>{body}</span>
}

/**
 * A equipe de uma conversa, cada um a um toque: as conversas que ela abriu (cada uma é uma sessão inteira) e os subagentes
 * de dentro dela, que abrem no painel da própria conversa. Só o Claude Code guarda o nome de cada subagente de dentro; dos outros, vale a contagem.
 */
export function TeamList({ pc, row, className, onGo }: { pc: string; row: Pick<Session, 'id' | 'parent' | 'subagentsCount' | 'title'>; className?: string; onGo?(): void }) {
  const t = useT(), device = useDevice(pc), { opened, inner } = useFamily(pc, row)
  const { data } = useQuery({
    queryKey: ['subagents', pc, row.id], enabled: Boolean(device) && inner > 0, retry: false, staleTime: 1000,
    queryFn: ({ signal }) => request<{ known?: boolean; items?: Subagent[] }>(device!, 'sessions/' + encodeURIComponent(row.id) + '?agents=1', undefined, { signal }),
  })
  const named = data?.known ? data.items ?? [] : []
  const line = 'flex min-h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-[0.8rem] transition-colors hover:bg-surface-2 pointer-coarse:min-h-11'
  return (
    <ul aria-label={t('Subagentes de {{title}}', { title: row.title })} className={cn('grid min-w-0', className)} onClick={onGo}>
      {opened.map(item => { const view = sessionView(item); return <li key={item.id} className="min-w-0"><Link to={chatPath(pc, item.id)} className={line}><SituationIcon value={view.situation} info={view.info} className="size-3.5" /><span className="min-w-0 flex-1 truncate">{item.title}</span></Link></li> })}
      {named.map((item, index) => <li key={item.id ?? index} className="min-w-0"><Link to={agentPath(pc, row.id, item.id)} className={line}><Bot className={cn('size-3.5 shrink-0', isBusy(item) ? 'text-busy' : 'text-muted')} aria-hidden /><span className="min-w-0 flex-1 truncate">{item.role ?? item.name ?? item.type ?? t('Subagente')}</span><span className="shrink-0 text-xs text-muted">{isBusy(item) ? t('Em andamento') : t('Concluído')}</span></Link></li>)}
      {inner > 0 && !named.length ? <li className="min-w-0"><Link to={agentPath(pc, row.id)} className={line}><Bot className="size-3.5 shrink-0 text-muted" aria-hidden /><span className="min-w-0 flex-1 truncate">{t('{{count}} subagentes na conversa', { count: inner })}</span></Link></li> : null}
    </ul>
  )
}

/** O selo com o tamanho da equipe, em um cartão: um toque mostra quem são e leva a cada um. */
export function TeamChip({ pc, row }: { pc: string; row: Pick<Session, 'id' | 'parent' | 'subagentsCount' | 'title'> }) {
  const t = useT(), [open, setOpen] = useState(false), { total } = useFamily(pc, row)
  if (!total) return null
  return (
    <Popover open={open} onOpenChange={setOpen} className="w-[min(20rem,calc(100vw-1rem))] p-1.5" trigger={
      <button type="button" aria-label={t('Subagentes de {{title}}: {{count}}', { title: row.title, count: total })} className="hit z-1 inline-flex min-h-6 pointer-coarse:pointer-events-none shrink-0 items-center justify-center gap-1 rounded-full border px-1.5 text-xs font-medium text-muted transition-colors hover:border-line-strong hover:text-ink"><Bot className="size-3.5" aria-hidden />{total}</button>}>
      <TeamList pc={pc} row={row} onGo={() => setOpen(false)} />
    </Popover>
  )
}
