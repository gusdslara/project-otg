import { useQuery } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import { SituationIcon } from '@/components/Situation'
import { Skeletons } from '@/components/ui/basics'
import { sessionView } from '@/features/sessions/view'
import { chatPath } from '@/features/shell/nav'
import { request } from '@/lib/api'
import { useT } from '@/lib/i18n'
import type { Device, Session, Subagent } from '@/lib/types'
import { TeamBoard } from '@/features/team/TeamBoard'
import { AgentRows, isBusy, type AgentPick, type Line } from './Agents'

/** Os subagentes de dentro da conversa, como a máquina conta. Vazio numa máquina ou num agente que não guarda a conversa de cada um. */
export function useAgents(pc: string, device: Device, session: string, running: boolean, enabled: boolean) {
  const { data, isLoading } = useQuery({
    queryKey: ['subagents', pc, session], enabled, retry: false, staleTime: 1000,
    queryFn: ({ signal }) => request<{ known?: boolean; items?: Line[] }>(device, 'sessions/' + encodeURIComponent(session) + '?agents=1', undefined, { signal }),
    refetchInterval: query => running || query.state.data?.items?.some(isBusy) ? 2500 : false,
  })
  return { items: data?.known ? data.items ?? [] : [], loading: isLoading }
}

/**
 * O que o botão de subagentes do andamento abre, ali mesmo: as conversas que esta abriu e os subagentes de dentro dela, com o que cada um faz.
 * Um toque numa linha leva à conversa inteira dela.
 */
export function Team({ id, pc, agents, known, lead, opened, onPick }: { id: string; pc: string; agents: ReturnType<typeof useAgents>; /** O que a própria conversa conta deles. */ known: Subagent[]; lead: Session; opened: Session[]; onPick(pick: AgentPick): void }) {
  const t = useT(), { items, loading } = agents, list = items.length ? items : known
  return (
    <div id={id} role="region" aria-label={t('Subagentes')} className="grid max-h-[55dvh] content-start min-w-0 gap-1.5 overflow-y-auto border-b px-3 py-2 lg:px-4">
      {lead.team ? <TeamBoard pc={pc} lead={lead} team={lead.team} bare className="pb-1" /> : null}
      {lead.team && (opened.length || list.length) ? <h3 className="text-sm font-medium">{t('Subagentes')}</h3> : null}
      {opened.length ? <ul className="grid gap-1.5">{opened.map(item => { const view = sessionView(item); return (
        <li key={item.id} className="min-w-0"><Link to={chatPath(pc, item.id)} className="grid min-w-0 gap-1 rounded-xl border bg-surface p-2.5 transition-colors hover:border-line-strong hover:bg-surface-2">
          <span className="flex min-w-0 items-center gap-2 text-sm"><SituationIcon value={view.situation} info={view.info} className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate font-medium">{item.title}</span><span className="shrink-0 text-xs text-muted">{t(view.info.label)}</span><ChevronRight className="size-4 shrink-0 text-muted" aria-hidden /></span>
          {view.text ? <span className="line-clamp-2 text-xs text-muted [overflow-wrap:anywhere]">{view.text}</span> : null}</Link></li>) })}</ul> : null}
      {list.length ? <AgentRows compact pc={pc} items={list} onPick={items.length ? onPick : undefined} /> : loading ? <Skeletons count={2} className="h-12" /> : opened.length || lead.team ? null : <p className="text-sm text-muted">{t('Quando o agente dividir o trabalho, cada subagente aparece aqui com o seu estado.')}</p>}
    </div>
  )
}
