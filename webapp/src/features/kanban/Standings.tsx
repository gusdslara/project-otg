import { ArrowRight, ChevronDown, CircleDashed, CirclePause, Clock, LoaderCircle, UserRound, Workflow, type LucideIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n'
import type { Board } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useMachines } from '@/live/machines'
import { useBoard } from './api'
import { TurnOn } from './Sequence'
import { boardOf, paces, standingOf, standings, type Pace, type ProjectStanding, type Standing } from './standing'

const looks: Record<Pace, { icon: LucideIcon; tone: string }> = { moving: { icon: LoaderCircle, tone: 'busy' }, line: { icon: Clock, tone: 'muted' }, you: { icon: UserRound, tone: 'warn' }, stopped: { icon: CirclePause, tone: 'danger' }, over: { icon: CircleDashed, tone: 'muted' } }
function PaceMark({ pace, count }: { pace: Pace; count?: number }) {
  const t = useT(), { icon: Icon, tone } = looks[pace]
  return <span data-tone={tone} className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[0.8rem] font-medium text-tone-ink"><Icon className={cn('size-3.5 text-tone', pace === 'moving' && 'motion-safe:animate-spin')} aria-hidden />{t(paces[pace])}{count === undefined ? null : <span className="font-mono tabular-nums">{count}</span>}</span>
}
function Fix({ standing: { go } }: { standing: Standing }) {
  const navigate = useNavigate()
  return go ? <Button size="sm" variant="link" className="shrink-0" onClick={() => void navigate(go.to)}>{go.label}</Button> : null
}
/** Um projeto por linha: como está, por quê e o botão que leva aonde se resolve. */
function Rows({ items, className }: { items: ProjectStanding[]; className?: string }) {
  return (
    <ul className={cn('divide-y', className)}>{items.map(({ project, standing }) => (
      <li key={project.id} data-pace={standing.pace} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 py-2 text-sm">
        <span className="flex min-w-0 basis-52 items-center justify-between gap-3 max-sm:basis-full"><Link to={boardOf(project.id)} className="hit inline-flex min-w-0 items-center font-medium hover:underline pointer-coarse:min-h-11"><span className="truncate">{project.name}</span></Link><PaceMark pace={standing.pace} /></span>
        <span className="min-w-0 flex-1 basis-40 text-muted [overflow-wrap:anywhere]">{standing.text}</span>{standing.off ? <TurnOn project={project} variant="link" /> : null}<Fix standing={standing} />
      </li>
    ))}</ul>
  )
}

/** No quadro: com um projeto só, a linha dele; com vários, quantos andam e quantos não, que abre a lista. */
export function BoardStanding({ board, project }: { board: Board; project?: string }) {
  const t = useT(), id = useId(), { machines } = useMachines(), [open, setOpen] = useState(false)
  // A parada geral e o quadro sem nenhum projeto ligado já têm a faixa deles.
  if (board.controls.paused || (!project && !board.projects.some(item => item.enabled))) return null
  const chosen = project ? board.projects.find(item => item.id === project) : undefined
  const items = chosen ? [{ project: chosen, standing: standingOf(chosen, board.cards, board.controls, machines.find(machine => machine.id === chosen.host)) }] : standings(board, machines)
  if (!items.length) return null
  const bar = 'border-b bg-side px-4 text-sm lg:px-6'
  if (items.length === 1) return <div role="status" className={cn(bar, 'flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1')}><PaceMark pace={items[0]!.standing.pace} />{chosen ? null : <span className="font-medium">{items[0]!.project.name}</span>}<span className="min-w-0 text-muted">{items[0]!.standing.text}</span>{items[0]!.standing.off ? <TurnOn project={items[0]!.project} variant="link" /> : null}<Fix standing={items[0]!.standing} /></div>
  const counts = (Object.keys(paces) as Pace[]).map(pace => ({ pace, count: items.filter(item => item.standing.pace === pace).length })).filter(item => item.count)
  return (
    <section aria-label={t('Andamento dos projetos')} className={bar}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex min-h-9 w-full items-center gap-x-4 gap-y-0.5 text-left pointer-coarse:min-h-11"><span className="sr-only">{t('Andamento dos projetos')}: </span><span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5">{counts.map(item => <PaceMark key={item.pace} {...item} />)}</span><ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden /></button>
      <div id={id} hidden={!open} className="max-h-[40vh] overflow-y-auto border-t"><Rows items={items} /></div>
    </section>
  )
}

const SHOWN = 5
/** No Painel: os projetos que a automação toca, primeiro os que esperam alguém. */
export function HomeStandings({ pc }: { pc?: string }) {
  const t = useT(), { machines } = useMachines(), { data } = useBoard()
  if (!Array.isArray(data?.projects) || !Array.isArray(data.cards)) return null
  const items = standings(data, machines).filter(item => !pc || item.project.host === pc)
  if (!items.length) return null
  return (
    <section aria-label={t('Andamento dos projetos')} className="grid gap-2">
      <div className="flex min-h-8 items-center justify-between gap-3"><h3 className="flex min-w-0 items-center gap-2"><Workflow className="size-4 text-muted" aria-hidden /><span className="truncate">{t('Andamento dos projetos')}</span></h3>
        {items.length > SHOWN ? <Link to="/kanban" className="hit inline-flex shrink-0 items-center gap-1 text-[0.82rem] font-medium text-accent hover:underline">{t('Ver os {{count}}', { count: items.length })}<ArrowRight className="size-3.5" aria-hidden /></Link> : null}</div>
      <Rows items={items.slice(0, SHOWN)} className="rounded-xl border bg-surface px-3" />
    </section>
  )
}
