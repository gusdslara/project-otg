import { ArrowUpRight, Bot, CornerDownRight, Crown, ListEnd, PanelRight } from 'lucide-react'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'
import { WorkLine } from '@/components/Progress'
import { Badge, Elapsed } from '@/components/ui/basics'
import { LinkButton } from '@/components/ui/button'
import { Popover } from '@/components/ui/menu'
import { liveFor } from '@/features/auth/access'
import { isBusy } from '@/features/chat/Agents'
import { PriorityMark } from '@/features/resources/Priority'
import { progressSaid, useSessionProgress } from '@/features/sessions/progress'
import { SessionCard } from '@/features/sessions/SessionCard'
import { chatPath } from '@/features/shell/nav'
import { sheetLink } from '@/features/shell/sheets'
import { agentNames } from '@/lib/agents'
import { request } from '@/lib/api'
import { bytes, percent } from '@/lib/format'
import { tr, useT } from '@/lib/i18n'
import { ago, clock, duration } from '@/lib/time'
import type { Pending, Subagent } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice, useParentTitle } from '@/live/hooks'
import { Person } from './Person'
import type { Someone, Use } from './room'

/** "trabalhou 12 min": sem os segundos quando já passou de um minuto. */
const workedText = (ms: number) => tr('trabalhou {{time}}', { time: ms < 60_000 ? duration(ms) : ms < 3_600_000 ? Math.round(ms / 60_000) + ' min' : duration(ms) })
const endedText = (one: Someone, now: number) => [one.at ? ago(one.at, now) : '', one.worked ? workedText(one.worked) : ''].filter(Boolean).join(' · ')
/** "CPU 11%" e "900 MB". Menos de meio por cento é ruído da medida. */
export const spentText = (use: Use | undefined) => [use?.cpu !== undefined && use.cpu >= 0.5 ? tr('CPU {{value}}', { value: percent(use.cpu) }) : '', use?.ram ? tr('RAM {{value}}', { value: bytes(use.ram) }) : ''].filter(Boolean)

/** Os subagentes de quem está aberto, pelo nome e pelo que fazem. */
function Helpers({ one }: { one: Someone }) {
  const t = useT(), { pc, id } = one.row, device = useDevice(pc), wanted = Boolean(one.row.subagentsCount)
  const { data } = useQuery({
    queryKey: ['subagents', pc, id], enabled: Boolean(device) && wanted, retry: false, staleTime: 1000, refetchInterval: one.view.situation === 'working' ? 2500 : false,
    queryFn: ({ signal }) => request<{ known?: boolean; items?: Subagent[] }>(device!, 'sessions/' + encodeURIComponent(id) + '?agents=1', undefined, { signal }),
  })
  if (!wanted) return null
  const items = data?.known ? data.items ?? [] : []
  return <div className="grid gap-1 border-t pt-2"><p className="flex items-center gap-1.5 text-xs font-medium text-muted"><Bot className="size-3.5" aria-hidden />{t('{{count}} subagentes', { count: one.row.subagentsCount! })}</p>
    {items.length ? <ul className="grid gap-1">{items.slice(0, 6).map((item, index) => <li key={item.id ?? index} className="flex min-w-0 items-center gap-2 text-[0.8rem]"><span className="min-w-0 flex-1 truncate">{item.role ?? item.name ?? item.type ?? t('Subagente')}</span><Badge tone={isBusy(item) ? 'busy' : 'done'}>{isBusy(item) ? t('Em andamento') : t('Concluído')}</Badge></li>)}</ul> : null}</div>
}

function Details({ one, asked, offline, now, onClose }: { one: Someone; asked?: Pick<Pending, 'kind'>[]; offline: boolean; now: number; onClose(): void }) {
  const t = useT(), location = useLocation(), { row, view } = one, path = chatPath(row.pc, row.id)
  return (
    <div className="grid gap-2.5">
      <SessionCard row={row} asked={asked} offline={offline} className="border-0 bg-transparent p-0" />
      {view.situation === 'done' && view.text ? <p className="line-clamp-4 text-[0.82rem] [overflow-wrap:anywhere]">{view.text}</p> : null}
      <p className="text-xs text-muted">{[row.askedAt ? t('Último pedido às {{time}}', { time: clock(row.askedAt) }) : '', one.at ? endedText(one, now) : ''].filter(Boolean).join(' · ')}</p>
      <Helpers one={one} />
      <div className="sticky -bottom-3 -mb-3 flex flex-wrap gap-2 border-t bg-surface pb-3 pt-2.5" onClick={onClose}>
        <LinkButton size="sm" variant="primary" href={'#' + path}><ArrowUpRight aria-hidden />{t('Abrir conversa')}</LinkButton>
        <Link {...sheetLink(location, 'conversa', row.pc + '/' + row.id)} className="hidden min-h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium hover:bg-surface-2 lg:inline-flex [&_svg]:size-4"><PanelRight aria-hidden />{t('Ver ao lado')}</Link>
      </div>
    </div>
  )
}

/** Um agente: quem é, o que faz agora, quanto falta e quanto usa. O nome da conversa aparece inteiro. Um toque abre os detalhes. */
export function Seat({ one, asked, offline, now, use }: { one: Someone; asked?: Pick<Pending, 'kind'>[]; offline: boolean; now: number; use?: Use }) {
  const t = useT(), [open, setOpen] = useState(false), { row, view, pose } = one, { info } = view, Icon = info.icon
  const shown = useSessionProgress(row.pc, row), resting = pose === 'resting', working = view.situation === 'working'
  const helpers = working ? row.subagentsCount ?? 0 : 0, parent = useParentTitle(row.pc, row.parent)
  const facts = [...(resting || offline ? [] : spentText(use)), ...(helpers ? [t('{{count}} subagentes', { count: helpers })] : [])]
  return (
    <li data-person={one.key} data-role={one.role} className="min-w-0">
      <Popover open={open} onOpenChange={setOpen} className="w-[min(22rem,calc(100vw-1rem))]" trigger={
        <button type="button" data-pose={pose} data-situation={view.situation} data-tone={info.tone} className={cn('group flex h-full w-full min-w-0 items-start gap-3 rounded-xl border border-transparent p-2 text-left transition-colors hover:bg-surface-2 data-[state=open]:bg-surface-2', pose === 'hand' && 'border-tone bg-tone-soft')}>
          <Person id={row.id} agent={row.agent} pose={pose} away={view.situation === 'offline'} className={cn('shrink-0', resting ? 'w-11' : 'w-16')} />
          <span className="grid min-w-0 flex-1 gap-1">
            <span className="text-[0.88rem] font-medium leading-snug [overflow-wrap:anywhere] group-hover:underline">{row.title}</span>
            {resting ? null : <span className="flex min-w-0 items-start gap-1.5 text-[0.8rem] leading-snug"><Icon aria-hidden className={cn('mt-px size-3.5 shrink-0 text-tone-ink', info.spin && 'animate-spin motion-reduce:animate-none')} /><span className={cn('line-clamp-3 min-w-0 [overflow-wrap:anywhere]', pose === 'hand' && 'font-medium')}>{view.text || t(info.label)}</span></span>}
            {working && shown.progress ? <WorkLine working progress={shown.progress} text={progressSaid(shown)} label={t('Progresso de {{title}}', { title: row.title })} tone={info.tone} /> : null}
            {row.parent ? <span className="flex items-start gap-1 text-xs text-muted"><CornerDownRight className="mt-0.5 size-3 shrink-0" aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]">{parent ? t('Subagente de {{title}}', { title: parent }) : t('Subagente')}</span></span> : null}
            <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
              {one.role === 'lead' ? <span className="inline-flex items-center gap-1 rounded-full border border-accent bg-accent-soft px-1.5 font-medium text-ink"><Crown className="size-3 shrink-0" aria-hidden />{t('Líder')}</span> : null}
              {view.since ? <Elapsed since={working ? row.situationAt ?? view.since : view.since} skew={liveFor(row.pc)?.skew} /> : <span>{endedText(one, now) || t(info.label)}</span>}
              {facts.map(fact => <span key={fact} data-use={fact.startsWith('CPU') || fact.startsWith('RAM') || undefined} className="whitespace-nowrap tabular-nums">{fact}</span>)}
              {row.queued ? <span className="inline-flex items-center gap-1"><ListEnd className="size-3 shrink-0" aria-hidden />{t('{{count}} mensagens na fila', { count: row.queued })}</span> : null}
              {resting ? null : <PriorityMark value={row.priority} />}
            </span>
            <span className="sr-only">{agentNames[row.agent] ?? row.agent}, {t(info.label)}</span>
          </span>
        </button>}>
        <Details one={one} asked={asked} offline={offline} now={now} onClose={() => setOpen(false)} />
      </Popover>
    </li>
  )
}
