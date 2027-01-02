import { ArrowDown, ArrowRightLeft, ArrowUp, ArrowUpToLine, Bot, ChevronsDown, ChevronsUp, ExternalLink, Eye, FileWarning, GitPullRequest, GripVertical, ListOrdered, MessagesSquare } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { Origin } from '@/components/Origin'
import { WorkLine } from '@/components/Progress'
import { SituationChip } from '@/components/Situation'
import { TestsChip } from '@/components/TestsChip'
import { IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui/menu'
import { agentNames } from '@/lib/agents'
import { SourceLink } from '@/features/github/parts'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import { useInventory } from '@/live/hooks'
import { OriginLink, TeamBadge } from '@/features/team/TeamBoard'
import { percentOf } from '@/lib/situations'
import type { Card, Column } from '@/lib/types'
import { cn, safeUrl } from '@/lib/utils'
import { cardMachine, useCardState } from './away'
import { TileActions } from './CardActions'
import { columnLabel, holding, moveHint, moveTargets, orderMoves, ownUrl, placeOf, priorityLabel, proofOf, waitLine } from './model'
import { changeOf } from '../../../../shared/forge'

const orderIcon = { top: ArrowUpToLine, up: ArrowUp, down: ArrowDown }
/** lane: a coluna inteira, quando a tela não deixa arrastar; o menu passa a mudar também a ordem. */
export function MoveMenu({ card, onMove, lane, trigger }: { card: Card; onMove(column: Column, before?: string): void; lane?: Card[]; trigger: ReactNode }) {
  const t = useT()
  const order = lane ? orderMoves(lane, card.id) : []
  const targets = moveTargets(card)
  const empty = card.origin === 'session' ? t('Este card acompanha a conversa') : t('A automação cuida deste card agora')
  return (
    <Menu label={t('Mover card {{number}}', { number: card.number })} trigger={trigger}>
      <MenuLabel>{t('Mover para')}</MenuLabel>
      {targets.length ? targets.map(item => <MenuItem key={item.id} hint={moveHint(card.column, item.id)} onSelect={() => onMove(item.id)}>{t(item.label)}</MenuItem>) : <MenuItem disabled>{empty}</MenuItem>}
      {order.length ? <><MenuSeparator /><MenuLabel>{t('Ordem em {{column}}', { column: columnLabel(placeOf(card)) })}</MenuLabel>{order.map(o => <MenuItem key={o.to} icon={orderIcon[o.to]} onSelect={() => onMove(card.column, o.before)}>{o.label}</MenuItem>)}</> : null}
    </Menu>
  )
}

const mark = 'inline-flex min-w-0 items-center gap-1 [&_svg]:size-3.5 [&_svg]:shrink-0'
const out = 'hit relative z-1 inline-flex min-w-0 items-center gap-1 rounded hover:underline pointer-coarse:min-h-11 [&_svg]:size-3.5 [&_svg]:shrink-0'

/**
 * Um card no quadro, para ler num relance: o estado (ícone, texto e cor da tabela única), quanto falta,
 * o que a IA faz agora, os testes com contagem, quem programa e de onde o card veio.
 */
export function CardTile({ card, onOpen, onMove, lane, handle, dragging, overlay, ...props }: { card: Card; onOpen(): void; onMove(column: Column, before?: string): void; lane?: Card[]; handle?: ComponentProps<'button'>; dragging?: boolean; overlay?: boolean } & Omit<ComponentProps<'article'>, 'onMouseMove'>) {
  const t = useT()
  const { situation, info, text } = useCardState(card)
  const working = situation === 'working'
  const url = safeUrl(ownUrl(card))
  const pr = safeUrl(card.pr?.url)
  // Por qual card espera: na fila, a frase do relay diz o mesmo, e a de cá traz também o nome dele.
  const before = holding(card)
  // Com a IA trabalhando, a linha é a tarefa atual, ao vivo; parado, é o motivo que o relay deu.
  const line = working ? heard(card.now || card.progress?.label || '') : situation === 'idle' || situation === 'delivered' || (before && situation === 'queued') ? '' : text
  // Com a IA parada, a lista do que falta e a barra de ações dizem mais que a frase e o percentual.
  const proof = proofOf(card), listed = proof === 'pending' || proof === 'unsure'
  const started = card.column !== 'ideas' && card.column !== 'todo'
  const percent = percentOf(card.progress)
  const reviewing = card.stage === 'reviewing'
  const machine = cardMachine(card)
  const agent = (reviewing ? card.reviewer : card.coder)?.agent
  // As frentes de um trabalho dividido são de conversas: a do card diz o que dividiu ou de qual trabalho ela é.
  const talk = useInventory(card.session?.host).data?.sessions.find(item => item.id === card.session?.id)
  const Priority = card.priority === 'high' ? ChevronsUp : ChevronsDown
  return (
    <article aria-label={'#' + card.number + ' ' + card.title} data-tone={info.tone} data-card={card.number} data-tutorial={overlay ? undefined : 'kanban.card'} {...props}
      className={cn('@container group relative grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2 rounded-xl border bg-surface p-2.5 transition-colors hover:border-line-strong', (info.needsYou || situation === 'error') && 'border-tone/70', dragging && 'opacity-35', overlay && 'rotate-1 border-accent shadow-lift')}>
      <div className="flex min-w-0 items-center gap-1.5">
        {/* O estado fica sozinho na linha: com o número ao lado, "Interrompida" e "Sem conexão" eram cortados nas seis colunas de 1280 a 1440 px. */}
        <SituationChip value={situation} info={info} short solid={info.needsYou} detail={text} className="min-w-0 shrink" />
        {handle ? <button type="button" {...handle} aria-label={t('Arrastar card {{number}}', { number: card.number })} className="absolute right-1 top-1.5 z-1 hidden size-7 cursor-grab place-items-center rounded-lg bg-surface text-muted opacity-0 hover:bg-surface-2 focus-visible:opacity-100 group-hover:opacity-100 sm:grid"><GripVertical className="size-4" aria-hidden /></button> : null}
      </div>
      <button type="button" onClick={onOpen} className="min-w-0 rounded text-left font-medium leading-snug [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-xl pointer-coarse:min-h-11">{card.title}</button>
      {!listed && line && line !== t(info.label) ? <p data-line className={cn('line-clamp-2 text-xs leading-5 [overflow-wrap:anywhere]', info.needsYou || situation === 'error' ? 'text-ink' : 'text-muted')}>{line}</p> : null}
      {before ? <p data-after={before.number} className="flex min-w-0 items-start gap-1.5 text-xs leading-5 text-muted"><ListOrdered className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span className="grid min-w-0"><span className="[overflow-wrap:anywhere]">{waitLine(before)}</span>{before.title ? <span className="truncate">{before.title}</span> : null}</span></p> : null}
      {started && !(proof && proof !== 'checking') && (percent !== null || working) ? (
        <WorkLine working={working} progress={card.progress} tone={info.tone} label={t('Progresso do card {{number}}', { number: card.number })} />
      ) : null}
      {machine ? <Origin pc={machine} still={Boolean(card.session)} className={cn('relative z-1', !card.session && 'pointer-coarse:my-1.5')} /> : null}
      {talk?.front && card.session ? <OriginLink pc={card.session.host} origin={talk.front.origin} className="relative z-1 text-xs text-muted" /> : null}
      {talk?.team && card.session ? <TeamBadge pc={card.session.host} lead={talk} team={talk.team} /> : null}
      {card.tests ? <TestsChip tests={card.tests} short /> : null}
      <div className="flex min-w-0 items-end gap-1">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-2 text-xs text-muted">
          <span className="shrink-0 font-mono">#{card.number}</span>
          <span className="min-w-0 truncate font-mono">{card.project.name}</span>
          {agent ? <span className={mark} title={reviewing ? t('Quem revisa') : t('Quem programa')}>{reviewing ? <Eye aria-hidden /> : <Bot aria-hidden />}<span className="sr-only">{reviewing ? t('Revisa') : t('Programa')}: </span>{agentNames[agent] ?? agent}</span> : null}
          {card.origin === 'session' && !card.session ? <span className={mark} title={t('Card criado sozinho a partir de uma conversa')}><MessagesSquare aria-hidden />{t('Conversa')}</span> : null}
          {card.docs?.state === 'missing' ? <span data-tone="warn" className={cn(mark, 'shrink-0 whitespace-nowrap font-medium text-tone-ink')}><FileWarning aria-hidden />{t('Sem documentação')}</span> : null}
          {card.environment === 'dev' ? <span className="rounded border px-1 font-mono text-[0.7rem]" title={t('Ambiente de dev')}>{card.environment}</span> : null}
          {card.priority !== 'normal' ? <span className={cn(mark, card.priority === 'high' && 'font-medium text-ink')}><Priority aria-hidden /><span className="sr-only">{t('Prioridade')}: </span>{t(priorityLabel[card.priority])}</span> : null}
          {card.source ? <SourceLink source={card.source} className="shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11" /> : null}
          {card.pr && pr ? <a href={pr} target="_blank" rel="noopener noreferrer" className={cn(out, 'shrink-0 whitespace-nowrap hover:text-ink')}><GitPullRequest aria-hidden />{changeOf(card.pr).label}</a> : null}
          {url ? <a href={url} target="_blank" rel="noopener noreferrer" className={cn(out, 'text-accent')}><ExternalLink aria-hidden /><span className="truncate">{new URL(url).host}</span></a> : null}
        </div>
        <span className="relative z-1 -mb-1.5 -mr-1.5 shrink-0"><MoveMenu card={card} onMove={onMove} lane={lane} trigger={<IconButton icon={ArrowRightLeft} label={t('Mover para… (está em {{column}})', { column: columnLabel(placeOf(card)) })} className="size-8" />} /></span>
      </div>
      {overlay ? null : <TileActions card={card} />}
    </article>
  )
}
