import { ArrowDown, ArrowUp, Ban, Bot, CirclePause, CornerDownRight, Ellipsis, FastForward, Flag, GitBranch, Play, RotateCcw, Square, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { MachineGlyph } from '@/components/Origin'
import { SituationIcon } from '@/components/Situation'
import { Elapsed } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator, Popover } from '@/components/ui/menu'
import { liveFor } from '@/features/auth/access'
import { agentPath } from '@/features/sessions/Family'
import { chatPath } from '@/features/shell/nav'
import { agentNames, effortLabel, modelLabel } from '@/lib/agents'
import { useT } from '@/lib/i18n'
import { duration } from '@/lib/time'
import type { Session } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useInventory } from '@/live/hooks'
import { useMachine } from '@/live/machines'
import { countOf, isOver, lookOf, stuck, type FrontOrigin, type FrontView, type TeamView } from '../../../../shared/team'
import { changeTeam, dropFront, stopFronts } from './actions'
import { frontInfo, inOrder, moveTo, saidOf, teamLine, waitLine } from './look'

type Lead = Pick<Session, 'id' | 'title'>

/** O nome da frente: leva à conversa dela quando ela já começou e a pessoa alcança a máquina. */
function Name({ front, className }: { front: FrontView; className?: string }) {
  const reached = useInventory(front.machine?.id).data
  return front.session && front.machine && reached ? <Link to={chatPath(front.machine.id, front.session)} className={cn('hover:underline', className)}>{front.title}</Link> : <span className={className}>{front.title}</span>
}
function Where({ front }: { front: FrontView }) {
  const t = useT(), machine = useMachine(front.machine?.id ?? '')
  return front.machine ? <span className="inline-flex min-w-0 items-center gap-1"><MachineGlyph machine={machine} className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{front.machine.name}</span></span> : <span>{t('O OTG escolhe a máquina')}</span>
}
/** Há quanto tempo trabalha, ou quanto levou. O relógio é o da máquina da conversa que dividiu. */
function Time({ pc, front }: { pc: string; front: FrontView }) {
  if (!front.started) return null
  return front.ended ? <span className="shrink-0 font-mono text-xs text-muted">{duration(front.ended - front.started)}</span> : <Elapsed since={front.started} skew={liveFor(pc)?.skew} className="shrink-0" />
}

/** Por quem ela espera: quantas em cada máquina e, embaixo, cada uma com nome, lugar e estado. */
function Waits({ team, front }: { team: TeamView; front: FrontView }) {
  const t = useT(), line = waitLine(team, front), others = front.waits.flatMap(id => team.fronts.find(item => item.id === id) ?? [])
  if (!line) return null
  return (
    <div className="grid min-w-0 gap-1 rounded-lg bg-surface-2 px-2.5 py-2 text-xs">
      <p className="font-medium">{line}</p>
      <ul aria-label={t('Por quem {{title}} espera', { title: front.title })} className="grid gap-1">{others.map(item => { const info = frontInfo(item); return (
        <li key={item.id} className="flex min-w-0 items-center gap-1.5"><SituationIcon value={info.id} info={info} decorative className="size-3.5" /><span className="min-w-0 truncate">{item.title}</span><span className="ml-auto shrink-0 text-muted">{[t(info.short), item.machine?.name].filter(Boolean).join(' · ')}</span></li>) })}</ul>
    </div>
  )
}

function Actions({ pc, lead, team, front }: { pc: string; lead: Lead; team: TeamView; front: FrontView }) {
  const t = useT(), up = moveTo(team.fronts, front.id, 'up'), down = moveTo(team.fronts, front.id, 'down'), fresh = front.state === 'waiting' || front.state === 'ready'
  const go = (action: 'pause' | 'continue' | 'retry' | 'without') => void changeTeam(pc, lead.id, { action, front: front.id })
  if (isOver(front.state) && !stuck(front.state)) return null
  return (
    <Menu label={t('Ações da frente {{title}}', { title: front.title })} trigger={<IconButton icon={Ellipsis} label={t('Ações da frente {{title}}', { title: front.title })} className="-my-1 -mr-1 size-8" />}>
      {stuck(front.state) ? <><MenuItem icon={RotateCcw} hint={t('Do começo, com outra conversa')} onSelect={() => go('retry')}>{t('Tentar de novo')}</MenuItem><MenuItem icon={FastForward} hint={t('Quem a esperava começa')} onSelect={() => go('without')}>{t('Seguir sem ela')}</MenuItem></> : <>
        {front.paused ? <MenuItem icon={Play} onSelect={() => go('continue')}>{t('Continuar')}</MenuItem> : <MenuItem icon={CirclePause} onSelect={() => go('pause')}>{t('Pausar')}</MenuItem>}
        {fresh ? <>
          {up ? <MenuItem icon={ArrowUp} onSelect={() => void changeTeam(pc, lead.id, { action: 'move', front: front.id, ...up })}>{t('Começar antes')}</MenuItem> : null}
          {down ? <MenuItem icon={ArrowDown} onSelect={() => void changeTeam(pc, lead.id, { action: 'move', front: front.id, ...down })}>{t('Começar depois')}</MenuItem> : null}
          <MenuSeparator /><MenuItem icon={Ban} danger onSelect={() => void dropFront(pc, lead.id, front)}>{t('Dispensar')}</MenuItem></>
          : <><MenuSeparator /><MenuItem icon={Square} danger onSelect={() => void stopFronts(pc, lead.id, front)}>{t('Parar')}</MenuItem></>}
      </>}
    </Menu>
  )
}

function FrontRow({ pc, lead, team, front, may }: { pc: string; lead: Lead; team: TeamView; front: FrontView; may: boolean }) {
  const t = useT(), info = frontInfo(front), look = lookOf(front), said = saidOf(front), percent = front.progress
  const inner = useInventory(front.machine?.id).data?.sessions.find(item => item.id === front.session)?.subagentsCount ?? 0
  const held = front.blocked.flatMap(id => team.fronts.find(item => item.id === id)?.title ?? [])
  const who = [agentNames[front.agent as keyof typeof agentNames] ?? front.agent, front.model ? modelLabel(front.model) : '', front.effort ? effortLabel(front.effort) : ''].filter(Boolean).join(' · ')
  return (
    <li data-front={front.title} data-look={look} data-tone={info.tone} className={cn('grid min-w-0 gap-1.5 rounded-xl border bg-surface p-2.5', (info.needsYou || look === 'failed') && 'border-tone/70')}>
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <SituationIcon value={info.id} info={info} decorative className="size-4" />
        <span className="grid min-w-0 flex-1"><Name front={front} className="hit relative w-fit max-w-full font-medium leading-snug [overflow-wrap:anywhere]" />
          {front.role === 'coordinator' ? <span className="inline-flex items-center gap-1 text-xs text-muted"><Flag className="size-3 shrink-0" aria-hidden />{t('Junta o trabalho das outras')}</span> : null}</span>
        {may ? <Actions pc={pc} lead={lead} team={team} front={front} /> : null}
      </div>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs"><span className="font-medium text-tone-ink">{t(info.short)}{look === 'running' && percent ? ' ' + percent + '%' : ''}</span><Time pc={pc} front={front} /></p>
      {held.length ? <p className="text-xs text-ink">{t('{{names}} parou sem entregar. Ela só começa depois que você decidir.', { names: held.join(', ') })}</p> : null}
      {said && said !== t(info.label) ? <p className="line-clamp-2 text-xs text-muted [overflow-wrap:anywhere]">{said}</p> : null}
      <Waits team={team} front={front} />
      {may && stuck(front.state) ? <div className="flex flex-wrap gap-2"><Button size="sm" icon={RotateCcw} onClick={() => void changeTeam(pc, lead.id, { action: 'retry', front: front.id })}>{t('Tentar de novo')}</Button>{team.fronts.some(item => item.waits.includes(front.id) && !isOver(item.state)) ? <Button size="sm" icon={FastForward} onClick={() => void changeTeam(pc, lead.id, { action: 'without', front: front.id })}>{t('Seguir sem ela')}</Button> : null}</div> : null}
      <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted"><Where front={front} /><span className="min-w-0 truncate">{who}</span>
        {front.branch ? <span className="inline-flex min-w-0 items-center gap-1"><GitBranch className="size-3.5 shrink-0" aria-hidden /><span className="truncate font-mono">{front.branch}</span></span> : null}
        {inner && front.session && front.machine ? <Link to={agentPath(front.machine.id, front.session)} className="inline-flex items-center gap-1 hover:text-ink hover:underline pointer-coarse:min-h-11"><Bot className="size-3.5" aria-hidden />{t('{{count}} subagentes', { count: inner })}</Link> : null}</p>
    </li>
  )
}

/** O trabalho inteiro: cada frente com o que faz agora, onde, com qual modelo, há quanto tempo e por quem espera, e o que se pode mudar nela. */
export function TeamBoard({ pc, lead, team, bare, className }: { pc: string; lead: Lead; team: TeamView; /** O nome e a contagem já estão à vista, no botão que abriu. */ bare?: boolean; className?: string }) {
  const t = useT(), machine = useMachine(pc), [busy, setBusy] = useState(false), may = machine.can.includes('sessions.write') && machine.state === 'online'
  const open = team.fronts.filter(front => !isOver(front.state)), paused = open.length > 0 && open.every(front => front.paused), done = team.fronts.filter(front => front.state === 'done').length
  const whole = () => { setBusy(true); void changeTeam(pc, lead.id, { action: paused ? 'continue' : 'pause' }).finally(() => setBusy(false)) }
  return (
    <section aria-label={t('Frentes de {{title}}', { title: team.title })} className={cn('grid min-w-0 gap-2', className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className={bare ? 'sr-only' : 'grid min-w-0 flex-1 basis-52'}><h3 className="truncate text-sm font-medium">{team.title}</h3><p role="status" className="text-xs text-muted">{teamLine(team)}</p></div>
        {may && open.length ? <div className="flex gap-2"><Button size="sm" icon={paused ? Play : CirclePause} busy={busy} onClick={whole}>{paused ? t('Continuar todas') : t('Pausar todas')}</Button><Button size="sm" variant="danger" icon={Square} onClick={() => void stopFronts(pc, lead.id)}>{t('Parar todas')}</Button></div> : null}
      </div>
      <div role="progressbar" aria-label={t('Frentes prontas')} aria-valuemin={0} aria-valuemax={team.fronts.length} aria-valuenow={done} className="flex gap-1" aria-valuetext={teamLine(team)}>{team.fronts.map(front => <span key={front.id} data-tone={frontInfo(front).tone} className={cn('h-1 min-w-0 flex-1 rounded-full', front.state === 'waiting' || front.state === 'ready' || front.state === 'cancelled' ? 'bg-line-strong' : 'bg-tone')} />)}</div>
      <ul className="grid min-w-0 gap-1.5">{inOrder(team.fronts).map(front => <FrontRow key={front.id} pc={pc} lead={lead} team={team} front={front} may={may} />)}</ul>
    </section>
  )
}

/** As frentes em linhas, para uma barra estreita: o estado, o nome, a máquina e, para quem espera, por quantas e onde. */
export function FrontLines({ team }: { team: TeamView }) {
  const t = useT()
  return <>{inOrder(team.fronts).map(front => { const info = frontInfo(front), wait = waitLine(team, front); return (
    <li key={front.id} data-front={front.title} className="flex min-h-8 min-w-0 items-start gap-2 rounded-lg px-2 py-1.5 text-[0.8rem]"><SituationIcon value={info.id} info={info} className="mt-0.5 size-3.5" />
      <span className="grid min-w-0 flex-1"><Name front={front} className="truncate pointer-coarse:min-h-11" /><span className="text-xs text-muted [overflow-wrap:anywhere]">{wait || [t(info.short), front.machine?.name].filter(Boolean).join(' · ')}</span></span></li>) })}</>
}

/** Em um cartão da lista ou do Kanban: quantas já terminaram; um toque abre o trabalho inteiro ali mesmo. */
export function TeamBadge({ pc, lead, team }: { pc: string; lead: Lead; team: TeamView }) {
  const t = useT(), [open, setOpen] = useState(false), line = teamLine(team), { over, total } = countOf(team)
  return (
    <Popover open={open} onOpenChange={setOpen} className="max-h-[min(34rem,70dvh)] w-[min(28rem,calc(100vw-1rem))] overflow-y-auto" trigger={
      <button type="button" aria-label={t('Frentes de {{title}}', { title: lead.title }) + ': ' + line} title={line} className="hit relative z-1 inline-flex min-h-6 w-fit max-w-full shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-left text-xs font-medium text-muted transition-colors hover:border-line-strong hover:text-ink pointer-coarse:min-h-11"><UsersRound className="size-3.5 shrink-0" aria-hidden />{t('{{done}}/{{total}} frentes', { done: over, total })}</button>}>
      <TeamBoard pc={pc} lead={lead} team={team} />
    </Popover>
  )
}

/** De que trabalho esta conversa é uma frente. Ele pode ter sido dividido em outra máquina, e então ela também é dita. */
export function OriginLink({ pc, origin, lone, className }: { pc: string; origin: FrontOrigin; /** Fora de um cartão: no toque também é um alvo. */ lone?: boolean; className?: string }) {
  const t = useT(), known = useInventory(origin.machine).data?.sessions.find(item => item.id === origin.session), title = known?.title ?? origin.title
  const text = origin.machine === pc ? t('Frente de {{title}}', { title }) : t('Frente de {{title}}, em {{machine}}', { title, machine: origin.machineName })
  const body = <><CornerDownRight className="size-3 shrink-0" aria-hidden /><span className="truncate">{text}</span></>, look = cn('inline-flex min-w-0 max-w-full items-center gap-1', className)
  return known ? <Link to={chatPath(origin.machine, origin.session)} data-lead={origin.session} className={cn(look, 'rounded hover:text-ink hover:underline', !lone && 'pointer-coarse:pointer-events-none')}>{body}</Link> : <span className={look}>{body}</span>
}
