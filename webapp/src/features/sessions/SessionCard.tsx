import { useQuery } from '@tanstack/react-query'
import { MessageCircle, Pin } from 'lucide-react'
import { memo, useState } from 'react'
import { Plate } from '@/components/Brand'
import { Facts, ItemCard, Whence } from '@/components/ItemCard'
import { ProgressBar } from '@/components/Progress'
import { SituationChip } from '@/components/Situation'
import { TestsChip } from '@/components/TestsChip'
import { Elapsed } from '@/components/ui/basics'
import { liveFor } from '@/features/auth/access'
import { usageShare } from '@/features/chat/UsageMeter'
import { isAsleep } from '@/features/cloud/moment'
import { PriorityMark } from '@/features/resources/Priority'
import { chatPath } from '@/features/shell/nav'
import { effortLabel, modelLabel } from '@/lib/agents'
import { compact, money } from '@/lib/format'
import { useT } from '@/lib/i18n'
import type { Board, Pending } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useProjectName, type Row } from '@/live/hooks'
import { keys } from '@/live/live'
import { useMachine } from '@/live/machines'
import { progressSaid, sessionCard, useSessionProgress } from './progress'
import { LeadLink, TeamChip, useFamily } from './Family'
import { followerOf, isStopped } from './over'
import { SessionMenu } from './SessionMenu'
import { StopActions } from './StopActions'
import { sessionView, stamp } from './view'

/** Projeto, branch e card; ou "Conversa geral". */
export function SessionFacts({ row }: { row: Row }) {
  const t = useT()
  const projectName = useProjectName(row.pc), { lead } = useFamily(row.pc, row)
  if (row.kind === 'general') return <Facts><span className="inline-flex items-center gap-1.5"><MessageCircle className="size-3.5" aria-hidden />{t('Conversa geral')}</span>{row.parent ? <LeadLink pc={row.pc} parent={row.parent} title={lead?.title} className="relative z-1" /> : null}<TeamChip pc={row.pc} row={row} />{row.priority && row.priority !== 'normal' ? <PriorityMark value={row.priority} /> : null}</Facts>
  return (
    <Facts>
      {row.project ? <span className="min-w-0 truncate font-medium text-ink">{projectName(row.project)}</span> : null}
      {row.branch ? <span className="min-w-0 truncate font-mono text-[0.76rem]">{row.branch}</span> : null}
      {row.cardRef ? <span className="shrink-0 font-mono text-[0.76rem]">#{row.cardRef.number}</span> : null}
      {row.parent ? <LeadLink pc={row.pc} parent={row.parent} title={lead?.title} className="relative z-1" /> : null}
      <TeamChip pc={row.pc} row={row} />
      {row.priority && row.priority !== 'normal' ? <PriorityMark value={row.priority} /> : null}
    </Facts>
  )
}
/** A máquina da conversa e o PR do card dela, que a tela já tem em memória. */
export function SessionWhence({ row }: { row: Row }) {
  const { data: pr } = useQuery<Board, Error, { number: number; url: string } | null>({ queryKey: keys.board, enabled: false, select: board => sessionCard(board.cards, row.pc, row)?.pr ?? null })
  return <Whence pc={row.pc} pr={pr} />
}

/** O modelo e o uso, em uma linha. O que o agente não informa é dito; uma máquina que ainda não conta não diz nada. */
export function SessionUse({ row }: { row: Row }) {
  const t = useT()
  if (row.used === undefined && !row.usage) return null
  const { used, usage = {} } = row, share = usageShare(usage)
  const model = used ? used.label ?? modelLabel(used.model) : row.model ? modelLabel(row.model) : t('Modelo não informado'), effort = used ? used.effort : row.effort
  const tokens = (value: number | undefined) => value === undefined ? undefined : compact(value)
  if (!used && !row.model && !Object.keys(usage).length) return <p data-use className="text-xs text-muted">{t('Modelo e uso não informados')}</p>
  const parts = [
    share !== undefined ? t('contexto {{percent}}% de {{total}}', { percent: Math.round(share * 100), total: compact(usage.contextWindow!) }) : usage.contextTokens !== undefined ? t('contexto {{size}}', { size: compact(usage.contextTokens) }) : '',
    usage.inputTokens !== undefined ? usage.cacheReadTokens ? t('entrada {{size}}, {{cache}} do cache', { size: tokens(usage.inputTokens), cache: tokens(usage.cacheReadTokens) }) : t('entrada {{size}}', { size: tokens(usage.inputTokens) }) : '',
    usage.outputTokens !== undefined ? t('saída {{size}}', { size: tokens(usage.outputTokens) }) : '',
    usage.costUsd != null ? money(usage.costUsd) : '',
  ].filter(Boolean)
  return <p data-use className="flex min-w-0 flex-wrap gap-x-1.5 text-xs text-muted [&>*+*]:before:mr-1.5 [&>*+*]:before:content-['·']"><span className="font-medium">{model}{effort ? ' ' + effortLabel(effort) : ''}</span>{parts.length ? parts.map(part => <span key={part}>{part}</span>) : <span>{t('uso não informado')}</span>}</p>
}

/**
 * Uma conversa, em qualquer lista: o logo do agente, o estado, de onde ela é, o que a IA faz ou por que parou, progresso e testes.
 * O percentual é o do card do motor quando a conversa tem um; sem ele, o das tarefas (ver progress.ts).
 * asked são os pedidos abertos dela; offline, quando a máquina está sem conexão.
 */
export const SessionCard = memo(function SessionCard({ row, asked, offline, className }: { row: Row; asked?: Pick<Pending, 'kind'>[]; offline?: boolean; className?: string }) {
  const t = useT()
  const [menu, setMenu] = useState(false)
  const asleep = isAsleep(useMachine(row.pc)), view = sessionView(row, { pending: asked, offline, asleep })
  const working = view.situation === 'working'
  const shown = useSessionProgress(row.pc, row)
  return (
    <ItemCard to={chatPath(row.pc, row.id)} title={row.title} plate={<Plate id={row.agent} />} data-situation={view.situation} className={className}
      onContextMenu={event => { if ((event.target as Element).closest('button, input')) return; event.preventDefault(); setMenu(true) }}
      state={<span className="flex shrink-0 items-center gap-1.5">{row.pinned ? <Pin className="size-3.5 text-muted" role="img" aria-label={t('Fixada')} /> : null}<SituationChip value={view.situation} info={view.info} short iconOnly detail={row.situationText} /></span>}
      menu={<SessionMenu row={row} offline={offline} open={menu} onOpenChange={setMenu} className="size-8" />}>
      <SessionFacts row={row} />
      <SessionWhence row={row} />
      {view.situation === 'done' || view.situation === 'idle' ? view.at ? <p className="text-xs text-muted">{stamp(view.at)}</p> : null : (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[0.8rem]">
          <p className={cn('flex min-w-0 items-baseline gap-1.5', working ? 'text-muted' : 'text-ink')}><span className={working ? 'truncate' : 'line-clamp-2 [overflow-wrap:anywhere]'}>{view.text || t(view.info.label)}</span>{view.since ? <Elapsed since={view.since} skew={liveFor(row.pc)?.skew} className="shrink-0" /> : null}</p>
          {working && shown.progress ? <span className="ml-auto flex min-w-28 flex-1 items-center gap-2 @min-[26rem]:max-w-44">
            <ProgressBar bare progress={shown.progress} text={progressSaid(shown)} label={t('Progresso de {{title}}', { title: row.title })} tone={view.info.tone} />
            {shown.percent === null ? null : <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{shown.percent}%</span>}
          </span> : null}
        </div>
      )}
      {working && shown.tasks ? <p className="text-xs text-muted">{shown.tasks}</p> : null}
      <TestsChip tests={row.tests} />
      <SessionUse row={row} />
      {isStopped(view.situation) && !offline ? <div className="relative z-1 mt-1 flex flex-wrap gap-2 empty:hidden"><StopActions pc={row.pc} id={row.id} situation={view.situation} waits={Boolean(row.retry)} card={followerOf(row.pc, row.id)} primary={false} /></div> : null}
    </ItemCard>
  )
})
