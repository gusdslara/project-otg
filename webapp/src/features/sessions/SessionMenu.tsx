import { Archive, ArchiveRestore, BookOpenText, Columns2, Ellipsis, Pause, Pencil, Pin, PinOff, Play, RotateCcw, SquareKanban, SquareTerminal } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router'
import { IconButton } from '@/components/ui/button'
import { Menu, MenuItem } from '@/components/ui/menu'
import { mayCommand, openCommands } from '@/features/commands/commands'
import { awayLabel } from '@/features/cloud/moment'
import { sendMode } from '@/lib/agents'
import { pause, proceed } from '@/features/resources/data'
import { PrioritySub } from '@/features/resources/Priority'
import { attempt } from '@/features/shell/feedback'
import { useT } from '@/lib/i18n'
import type { Row } from '@/live/hooks'
import { useMachine } from '@/live/machines'
import { cardPath } from '@/components/CardLink'
import { askForDocs, sessionAction, toCard } from './actions'
import { restore } from './over'
import { besidePath } from './panes'

/** O que dá para fazer com uma conversa sem abri-la. Quem só olha (sem sessions.write naquela máquina) não recebe as ações. */
export function SessionMenu({ row, offline, open, onOpenChange, className }: { row: Row; offline?: boolean; open?: boolean; onOpenChange?(open: boolean): void; className?: string }) {
  const t = useT()
  const navigate = useNavigate()
  const beside = besidePath(useLocation(), row.pc, row.id)
  const machine = useMachine(row.pc)
  const write = machine.can.includes('sessions.write')
  if (!beside && !write && !mayCommand(machine)) return null
  const why = offline ? t(awayLabel(machine)) : undefined
  const label = t('Ações de {{title}}', { title: row.title })
  return (
    <Menu label={label} open={open} onOpenChange={onOpenChange} trigger={<IconButton icon={Ellipsis} label={label} className={className} />}>
      {beside ? <MenuItem icon={Columns2} onSelect={() => void navigate(beside)}>{t('Abrir ao lado')}</MenuItem> : null}
      {mayCommand(machine) ? <MenuItem icon={SquareTerminal} onSelect={() => openCommands(row.pc, { session: row.id })}>{t('Continuar no terminal')}</MenuItem> : null}
      {write ? <>
        <PrioritySub pc={row.pc} session={row} disabled={offline} />
        {row.hold ? <MenuItem icon={Play} disabled={offline} onSelect={() => void attempt(() => proceed(row.pc, row.id))}>{t('Continuar agora')}</MenuItem>
          : row.priority && row.situation === 'working' && !row.card ? <MenuItem icon={Pause} disabled={offline} onSelect={() => void attempt(() => pause(row.pc, row))}>{t('Pausar')}</MenuItem> : null}
        <MenuItem icon={row.pinned ? PinOff : Pin} disabled={offline} hint={why} onSelect={() => void sessionAction(row.pc, row, row.pinned ? 'unpin' : 'pin')}>{row.pinned ? t('Desafixar') : t('Fixar')}</MenuItem>
        <MenuItem icon={Pencil} disabled={offline} onSelect={() => void sessionAction(row.pc, row, 'rename')}>{t('Renomear')}</MenuItem>
        {row.kind === 'general' && row.cardRef ? <MenuItem icon={SquareKanban} onSelect={() => void navigate(cardPath(row.cardRef!.id))}>{t('Abrir o card')}</MenuItem>
          : row.kind === 'general' && machine.can.includes('cards.create') ? <MenuItem icon={SquareKanban} disabled={offline} onSelect={() => void toCard(row.pc, row.id)}>{t('Transformar em card')}</MenuItem> : null}
        {row.kind !== 'general' && ['message', 'resume'].includes(sendMode(row)) ? <MenuItem icon={BookOpenText} disabled={offline} onSelect={() => askForDocs(row.pc, row.id)}>{t('Pedir documentação do que foi feito')}</MenuItem> : null}
        {row.dismissed ? <MenuItem icon={RotateCcw} disabled={offline} onSelect={() => void restore(row.pc, row.id)}>{t('Voltar a avisar desta conversa')}</MenuItem> : null}
        <MenuItem icon={row.archived ? ArchiveRestore : Archive} disabled={offline} onSelect={() => void sessionAction(row.pc, row, row.archived ? 'unarchive' : 'archive')}>{row.archived ? t('Desarquivar') : t('Arquivar')}</MenuItem>
      </> : null}
    </Menu>
  )
}
