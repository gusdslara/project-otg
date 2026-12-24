import { Archive, ArchiveRestore, Columns2, Ellipsis, Pencil, Pin, PinOff } from 'lucide-react'
import { memo } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router'
import { ProgressBar } from '@/components/Progress'
import { SituationIcon } from '@/components/Situation'
import { TestsChip } from '@/components/TestsChip'
import { Elapsed } from '@/components/ui/basics'
import { IconButton } from '@/components/ui/button'
import { Menu, MenuItem } from '@/components/ui/menu'
import { liveFor } from '@/features/auth/access'
import { chatPath } from '@/features/shell/nav'
import { agentFullNames, agentNames } from '@/lib/agents'
import type { Pending } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useProjectName, type Row } from '@/live/hooks'
import { besidePath } from './panes'
import { sessionAction } from './actions'
import { progressSaid, useSessionProgress } from './progress'
import { sessionView, stamp } from './view'

const agentTone: Record<string, string> = { claude: 'text-[light-dark(oklch(0.5_0.12_45),oklch(0.8_0.1_50))]', codex: 'text-busy', antigravity: 'text-accent' }
export const AgentMark = ({ agent }: { agent: string }) => (
  <span title={agentFullNames[agent] ?? agent} className={cn('grid size-7 shrink-0 place-items-center rounded-lg bg-surface-2 font-mono text-[0.7rem] font-semibold', agentTone[agent])}>{(agentNames[agent] ?? agent).slice(0, 2)}</span>
)

/**
 * Uma conversa em qualquer lista: ícone e nome do estado, o que a IA faz ou por que parou, progresso, testes e card.
 * O percentual é o do card do motor quando a conversa tem um; sem ele, o das tarefas (ver progress.ts).
 * asked são os pedidos abertos dela; offline, quando o PC está desligado.
 */
export const SessionRow = memo(function SessionRow({ row, asked, offline, compact, showPc }: { row: Row; asked?: Pick<Pending, 'kind'>[]; offline?: boolean; compact?: boolean; showPc?: boolean }) {
  const projectName = useProjectName(row.pc)
  const view = sessionView(row, { pending: asked, offline })
  const navigate = useNavigate()
  const location = useLocation()
  const beside = besidePath(location, row.pc, row.id)
  const working = view.situation === 'working'
  const shown = useSessionProgress(row.pc, row)
  const { percent } = shown
  const facts = compact
    ? [view.info.label, working && percent !== null ? percent + '%' : '']
    : [view.info.label, view.text, row.cardRef ? '#' + row.cardRef.number : '', projectName(row.project), showPc ? row.pcName : '']
  const extra = !compact && ((working && shown.progress) || row.tests)
  return (
    <div data-situation={view.situation} className="group relative flex items-center rounded-lg transition-colors hover:bg-surface-2 has-[[aria-current=page]]:bg-surface-2">
      <NavLink to={chatPath(row.pc, row.id)} className={cn('flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5', !compact && 'min-h-14 gap-3 sm:px-3')}>
        {compact ? <SituationIcon value={view.situation} decorative /> : <AgentMark agent={row.agent} />}
        <span className="grid min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            {row.pinned ? <Pin className="size-3 shrink-0 text-muted" aria-label="Fixada" /> : null}
            <span className={cn('truncate', compact ? 'text-sm' : 'font-medium')}>{row.title}</span>
          </span>
          <span className="flex items-center gap-1.5 text-xs text-muted">
            {compact ? null : <SituationIcon value={view.situation} decorative className="size-3.5" />}
            <span className={cn('min-w-0 truncate', view.info.needsYou && 'font-medium text-ink')}>{facts.filter(Boolean).join(' · ')}</span>
            {view.since ? <Elapsed since={view.since} skew={liveFor(row.pc)?.skew} className="shrink-0" /> : view.at && !compact ? <span className="shrink-0">{stamp(view.at)}</span> : null}
          </span>
          {extra ? (
            <span className="mt-1 flex min-w-0 items-center gap-2">
              {working && shown.progress ? <>
                <ProgressBar bare progress={shown.progress} text={progressSaid(shown)} label={'Progresso de ' + row.title} tone={view.info.tone} className="max-w-40" />
                {percent === null ? null : <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{percent}%</span>}
                {shown.tasks ? <span className="min-w-0 truncate text-xs text-muted">{shown.tasks}</span> : null}
              </> : null}
              <TestsChip tests={row.tests} />
            </span>
          ) : null}
        </span>
      </NavLink>
      <Menu label={'Ações de ' + row.title} trigger={<IconButton icon={Ellipsis} label={'Ações de ' + row.title} className={cn('mr-1', compact && 'absolute right-0 mr-0.5 size-7 bg-surface-2 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100')} />}>
        {beside ? <MenuItem icon={Columns2} onSelect={() => void navigate(beside)}>Abrir ao lado</MenuItem> : null}
        <MenuItem icon={row.pinned ? PinOff : Pin} disabled={offline} hint={offline ? 'PC desligado' : undefined} onSelect={() => void sessionAction(row.pc, row, row.pinned ? 'unpin' : 'pin')}>{row.pinned ? 'Desafixar' : 'Fixar'}</MenuItem>
        <MenuItem icon={Pencil} disabled={offline} onSelect={() => void sessionAction(row.pc, row, 'rename')}>Renomear</MenuItem>
        <MenuItem icon={row.archived ? ArchiveRestore : Archive} disabled={offline} onSelect={() => void sessionAction(row.pc, row, row.archived ? 'unarchive' : 'archive')}>{row.archived ? 'Desarquivar' : 'Arquivar'}</MenuItem>
      </Menu>
    </div>
  )
})
