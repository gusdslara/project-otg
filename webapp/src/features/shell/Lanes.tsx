import { ChevronRight, Pin } from 'lucide-react'
import { useId, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Brand } from '@/components/Brand'
import { SituationIcon } from '@/components/Situation'
import { Skeletons } from '@/components/ui/basics'
import { STUCK_WINDOW } from '@/features/inbox/model'
import type { SessionView } from '@/features/sessions/view'
import { msg, useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import { ago, useNow } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { Row } from '@/live/hooks'
import { chatPath } from './nav'

export type LaneId = 'espera' | 'andamento' | 'concluido'
export interface Seen { row: Row; view: SessionView }
const last = ({ row, view }: Seen) => view.since ?? view.at ?? row.updated ?? 0

/**
 * Em que grupo da barra lateral cada conversa fica. Toda conversa que não foi arquivada está em um deles: nenhuma some ao terminar.
 * A que falhou ou foi interrompida espera a pessoa, e só passa para "Concluído", com o ícone do que houve, depois do prazo do Painel (72 h).
 */
export function laneOf(item: Seen, now: number): LaneId {
  const { situation, info } = item.view
  if (situation === 'blocked' || situation === 'error' || situation === 'interrupted') return now - last(item) > STUCK_WINDOW ? 'concluido' : 'espera'
  if (info.needsYou) return 'espera'
  return situation === 'working' || situation === 'queued' || situation === 'paused' || situation === 'offline' ? 'andamento' : 'concluido'
}
export function lanes(items: Seen[], now: number): Record<LaneId, Seen[]> {
  const groups: Record<LaneId, Seen[]> = { espera: [], andamento: [], concluido: [] }
  for (const item of items) if (!item.row.archived) groups[laneOf(item, now)].push(item)
  const recent = (a: Seen, b: Seen) => Number(b.row.pinned ?? false) - Number(a.row.pinned ?? false) || last(b) - last(a)
  groups.espera.sort((a, b) => a.view.info.rank - b.view.info.rank || last(b) - last(a))
  groups.andamento.sort(recent); groups.concluido.sort(recent)
  return groups
}

const look: Record<LaneId, { label: string; empty: string; all: string; tone?: string }> = {
  espera: { label: msg('Espera você'), empty: msg('Nada depende de você agora'), all: '/sessoes?situacao=voce', tone: 'warn' },
  andamento: { label: msg('Em andamento'), empty: msg('Nada rodando agora.'), all: '/sessoes?situacao=rodando' },
  concluido: { label: msg('Concluído'), empty: msg('Nada concluído ainda.'), all: '/sessoes?situacao=concluida' },
}
const PAGE = 8
const CLOSED = 'otg-lanes-closed'

/** As conversas na barra lateral, em três grupos que abrem e fecham. O que foi fechado fica fechado na próxima vez. */
export function Lanes({ items, loading }: { items: Seen[]; loading: boolean }) {
  const t = useT(), now = useNow(60)
  const [closed, setClosed] = useState(() => new Set((saved.get(CLOSED) ?? '').split(',')))
  const groups = lanes(items, now)
  const toggle = (id: LaneId) => { const next = new Set(closed); if (!next.delete(id)) next.add(id); saved.set(CLOSED, [...next].filter(Boolean).join(',')); setClosed(next) }
  return (
    <nav className="mt-3 min-h-0 flex-1 overflow-y-auto border-t px-2 py-2" aria-label={t('Conversas')}>
      {loading && !items.length ? <Skeletons count={4} className="h-11" /> : (Object.keys(look) as LaneId[]).map(id => <Lane key={id} id={id} items={groups[id]} open={!closed.has(id)} now={now} onToggle={() => toggle(id)} />)}
    </nav>
  )
}
function Lane({ id, items, open, now, onToggle }: { id: LaneId; items: Seen[]; open: boolean; now: number; onToggle(): void }) {
  const t = useT(), body = useId(), { pathname } = useLocation()
  const [limit, setLimit] = useState(PAGE)
  const { label, empty, all, tone } = look[id], rest = items.length - limit
  return (
    <div role="group" aria-label={t(label)} className="pb-1">
      <h2><button type="button" aria-expanded={open} aria-controls={body} onClick={onToggle} className="flex min-h-8 w-full items-center gap-1.5 rounded-lg px-2 text-left text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink pointer-coarse:min-h-11">
        <ChevronRight className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')} aria-hidden /><span className="min-w-0 flex-1 truncate">{t(label)}</span>
        <span data-tone={tone} className={cn('font-mono', tone && items.length > 0 && 'font-semibold text-tone-ink')}>{items.length}</span>
      </button></h2>
      <div id={body} hidden={!open}>
        {items.slice(0, limit).map(item => <LaneRow key={item.row.pc + item.row.id} item={item} here={pathname === chatPath(item.row.pc, item.row.id)} when={id === 'concluido' && last(item) ? ago(last(item), now) : undefined} />)}
        {items.length ? null : <p className="px-2.5 py-1 text-xs text-muted">{t(empty)}</p>}
        {rest > 0 ? <div className="flex items-center justify-between gap-2 px-2.5 text-xs">
          <button type="button" className="min-h-8 text-accent hover:underline pointer-coarse:min-h-11" onClick={() => setLimit(limit + 10)}>{t('Mostrar mais {{count}}', { count: Math.min(10, rest) })}</button>
          <Link to={all} className="inline-flex min-h-8 items-center justify-end text-muted hover:text-ink hover:underline pointer-coarse:min-h-11 pointer-coarse:min-w-11">{t('Ver todas')}</Link>
        </div> : null}
      </div>
    </div>
  )
}
/** Só o nome da máquina: a barra é estreita. when: há quanto tempo terminou. */
function LaneRow({ item: { row, view }, here, when }: { item: Seen; here: boolean; when?: string }) {
  const t = useT()
  return (
    <Link to={chatPath(row.pc, row.id)} aria-current={here ? 'page' : undefined} data-situation={view.situation} className="flex min-h-11 items-start gap-2.5 rounded-lg px-2.5 py-1.5 transition-colors hover:bg-surface-2 aria-[current=page]:bg-surface-2">
      <Brand id={row.agent} title="" className="mt-0.5" />
      <span className="grid min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1">{row.pinned ? <Pin className="size-3 shrink-0 text-muted" role="img" aria-label={t('Fixada')} /> : null}<span className="truncate text-sm">{row.title}</span></span>
        <span data-origin={row.pcName} className="flex min-w-0 items-center gap-1.5 text-xs text-muted"><SituationIcon value={view.situation} info={view.info} className="size-3.5" /><span className="min-w-0 truncate">{row.pcName}</span>{when ? <span className="ml-auto shrink-0">{when}</span> : null}</span>
      </span>
    </Link>
  )
}
