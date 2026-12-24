import { Archive, ArchiveRestore, Columns2, Ellipsis, Pencil, Pin, PinOff } from 'lucide-react'
import { memo } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router'
import { Badge, Dot, Elapsed } from '@/components/ui/basics'
import { IconButton } from '@/components/ui/button'
import { Menu, MenuItem } from '@/components/ui/menu'
import { liveFor } from '@/features/auth/access'
import { chatPath } from '@/features/shell/nav'
import { agentFullNames, agentNames, describe } from '@/lib/agents'
import { cn } from '@/lib/utils'
import { useProjectName, type Row } from '@/live/hooks'
import { besidePath } from './panes'
import { sessionAction } from './actions'

const agentTone: Record<string, string> = { claude: 'text-[light-dark(oklch(0.5_0.12_45),oklch(0.8_0.1_50))]', codex: 'text-busy', antigravity: 'text-accent' }
export const AgentMark = ({ agent }: { agent: string }) => (
  <span title={agentFullNames[agent] ?? agent} className={cn('grid size-7 shrink-0 place-items-center rounded-lg bg-surface-2 font-mono text-[0.7rem] font-semibold', agentTone[agent])}>{(agentNames[agent] ?? agent).slice(0, 2)}</span>
)

export const SessionRow = memo(function SessionRow({ row, waiting, compact, showPc }: { row: Row; waiting: boolean; compact?: boolean; showPc?: boolean }) {
  const projectName = useProjectName(row.pc)
  const info = describe(row, waiting)
  const navigate = useNavigate()
  const location = useLocation()
  const beside = besidePath(location, row.pc, row.id)
  return (
    <div className="group relative flex items-center rounded-lg transition-colors hover:bg-surface-2 has-[[aria-current=page]]:bg-surface-2">
      <NavLink to={chatPath(row.pc, row.id)} className={cn('flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5', !compact && 'min-h-14 gap-3 sm:px-3')}>
        {compact ? <Dot tone={info.tone} /> : <AgentMark agent={row.agent} />}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            {row.pinned ? <Pin className="size-3 shrink-0 text-muted" aria-label="Fixada" /> : null}
            <span className={cn('truncate', compact ? 'text-sm' : 'font-medium')}>{row.title}</span>
          </span>
          <span className="flex items-center gap-1.5 text-xs text-muted">
            {compact ? null : <Dot tone={info.tone} className="size-1.5 ring-0" />}
            <span className="min-w-0 truncate">{[info.label || info.badge, compact ? null : projectName(row.project), showPc && !compact ? row.pcName : null].filter(Boolean).join(' · ')}</span>
            {info.since ? <Elapsed since={info.since} skew={liveFor(row.pc)?.skew} className="shrink-0" /> : null}
          </span>
        </span>
        {info.tone === 'warn' && !compact ? <Badge tone="warn" className="max-sm:hidden">Precisa de você</Badge> : null}
      </NavLink>
      <Menu label={'Ações de ' + row.title} trigger={<IconButton icon={Ellipsis} label={'Ações de ' + row.title} className={cn('mr-1', compact && 'absolute right-0 mr-0.5 size-7 bg-surface-2 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100')} />}>
        {beside ? <MenuItem icon={Columns2} onSelect={() => void navigate(beside)}>Abrir ao lado</MenuItem> : null}
        <MenuItem icon={row.pinned ? PinOff : Pin} onSelect={() => void sessionAction(row.pc, row, row.pinned ? 'unpin' : 'pin')}>{row.pinned ? 'Desafixar' : 'Fixar'}</MenuItem>
        <MenuItem icon={Pencil} onSelect={() => void sessionAction(row.pc, row, 'rename')}>Renomear</MenuItem>
        <MenuItem icon={row.archived ? ArchiveRestore : Archive} onSelect={() => void sessionAction(row.pc, row, row.archived ? 'unarchive' : 'archive')}>{row.archived ? 'Desarquivar' : 'Arquivar'}</MenuItem>
      </Menu>
    </div>
  )
})
