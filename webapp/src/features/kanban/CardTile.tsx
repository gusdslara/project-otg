import { ArrowRightLeft, CircleCheck, CircleX, ExternalLink, GitPullRequest, GripVertical } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { Badge, Dot, Mono } from '@/components/ui/basics'
import { IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuLabel } from '@/components/ui/menu'
import type { Card, Column } from '@/lib/types'
import { cn, safeUrl } from '@/lib/utils'
import { cardUrl, columnLabel, flagLabel, moveHint, moveTargets, priorityLabel, stageLabel, stageTone } from './model'

export function MoveMenu({ card, onMove, trigger }: { card: Card; onMove(column: Column): void; trigger: ReactNode }) {
  const targets = moveTargets(card)
  return (
    <Menu label={'Mover card ' + card.number} trigger={trigger}>
      <MenuLabel>Mover para</MenuLabel>
      {targets.length ? targets.map(t => <MenuItem key={t.id} hint={moveHint(card.column, t.id)} onSelect={() => onMove(t.id)}>{t.label}</MenuItem>) : <MenuItem disabled>A automação cuida deste card agora</MenuItem>}
    </Menu>
  )
}

const passed = (state?: string) => /pass|ok|success|approved|aprov/i.test(state ?? '')
export function StateChip({ label, state, title }: { label: string; state?: string; title?: string }) {
  if (!state) return null
  const good = passed(state), bad = /fail|erro|reject|changes/i.test(state)
  return <span title={title} className={cn('inline-flex items-center gap-1 text-xs', good ? 'text-accent' : bad ? 'text-danger' : 'text-muted')}>{good ? <CircleCheck className="size-3.5" aria-hidden /> : bad ? <CircleX className="size-3.5" aria-hidden /> : null}{label}<span className="sr-only">{good ? ' passou' : bad ? ' falhou' : ' ' + state}</span></span>
}

export function CardTile({ card, onOpen, onMove, handle, dragging, overlay, ...props }: { card: Card; onOpen(): void; onMove(column: Column): void; handle?: ComponentProps<'button'>; dragging?: boolean; overlay?: boolean } & Omit<ComponentProps<'article'>, 'onMouseMove'>) {
  const url = safeUrl(cardUrl(card))
  const pr = safeUrl(card.pr?.url)
  return (
    <article aria-label={'#' + card.number + ' ' + card.title} {...props}
      className={cn('group relative grid gap-2 rounded-xl border bg-surface p-3 transition-colors hover:border-line-strong', card.flag === 'needs_you' && 'border-warn/60', card.flag === 'failed' && 'border-danger/50', dragging && 'opacity-35', overlay && 'rotate-1 border-accent shadow-lift')}>
      <div className="flex items-start gap-1">
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 rounded text-left font-medium leading-snug after:absolute after:inset-0 after:rounded-xl"><span className="mr-1.5 font-mono text-xs font-normal text-muted">#{card.number}</span>{card.title}</button>
        {handle ? <button type="button" {...handle} aria-label={'Arrastar card ' + card.number} className="relative z-1 -mr-1.5 -mt-1 hidden size-7 shrink-0 cursor-grab place-items-center rounded-lg text-muted opacity-0 hover:bg-surface-2 focus-visible:opacity-100 group-hover:opacity-100 lg:grid"><GripVertical className="size-4" aria-hidden /></button> : null}
      </div>
      {card.flag ? <div className="flex items-start gap-2 text-sm"><Badge tone={card.flag === 'needs_you' ? 'warn' : card.flag === 'failed' ? 'error' : 'idle'}>{flagLabel[card.flag]}</Badge>{card.flagReason ? <span className="line-clamp-2 min-w-0 text-xs leading-5 text-muted">{card.flagReason}</span> : null}</div> : null}
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <span className="flex items-center gap-1.5"><Dot tone={stageTone(card)} className="size-1.5 ring-0" />{stageLabel[card.stage] ?? card.stage}</span>
        <Mono className="text-xs">{card.project.name}</Mono>
        {card.priority !== 'normal' ? <span className={cn(card.priority === 'high' && 'font-medium text-warn')}>{priorityLabel[card.priority]}</span> : null}
        <StateChip label="Testes" state={card.tests?.state} title={card.tests?.summary} />
      </div>
      <div className="flex min-w-0 items-center gap-2 text-xs">
        {card.pr && pr ? <a href={pr} target="_blank" rel="noopener noreferrer" className="relative z-1 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded text-muted hover:text-ink hover:underline pointer-coarse:min-h-11"><GitPullRequest className="size-3.5" aria-hidden />PR {card.pr.number}</a> : null}
        {url ? <a href={url} target="_blank" rel="noopener noreferrer" className="relative z-1 inline-flex min-w-0 items-center gap-1 rounded text-accent hover:underline pointer-coarse:min-h-11"><ExternalLink className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{new URL(url).host}</span></a> : null}
        <span className="relative z-1 -mb-1 -mr-1.5 ml-auto"><MoveMenu card={card} onMove={onMove} trigger={<IconButton icon={ArrowRightLeft} label={'Mover para… (está em ' + columnLabel(card.column) + ')'} className="size-8" />} /></span>
      </div>
    </article>
  )
}
