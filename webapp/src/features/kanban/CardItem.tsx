import { SquareKanban } from 'lucide-react'
import { Brand } from '@/components/Brand'
import { cardPath } from '@/components/CardLink'
import { Facts, ItemCard, Whence } from '@/components/ItemCard'
import { WorkLine } from '@/components/Progress'
import { SituationChip } from '@/components/Situation'
import { TestsChip } from '@/components/TestsChip'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import type { Card, Situation } from '@/lib/types'
import { cardMachine, useCardState } from './away'

export const CardPlate = () => <span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-surface text-muted"><SquareKanban className="size-4.5" aria-hidden /></span>
export function CardFacts({ card }: { card: Card }) {
  const t = useT()
  return (
    <Facts>
      <span className="min-w-0 truncate font-medium text-ink">{card.project.name}</span>
      {card.branch ? <span className="min-w-0 truncate font-mono text-[0.76rem]">{card.branch}</span> : null}
      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[0.76rem]">{card.source ? <Brand id="github" title={t('Veio do GitHub')} className="size-3.5" /> : null}#{card.number}</span>
    </Facts>
  )
}
/** Um card do quadro sem conversa à vista, nas listas do Painel e de Sessões. */
export function CardItem({ card, situation }: { card: Card; situation: Situation }) {
  const t = useT(), machine = cardMachine(card), { info, text } = useCardState(card, situation)
  const working = situation === 'working'
  return (
    <ItemCard to={cardPath(card.id)} title={card.title} plate={<CardPlate />} data-situation={situation} state={<SituationChip value={situation} info={info} short iconOnly detail={text} />}>
      <CardFacts card={card} />
      {machine ? <Whence pc={machine} pr={card.pr} /> : null}
      {situation !== 'done' && situation !== 'delivered' && (working ? card.now : text) ? <p className="line-clamp-2 text-[0.8rem] text-muted">{working ? heard(card.now!) : text}</p> : null}
      {working && card.progress ? <WorkLine working progress={card.progress} label={t('Progresso do card {{number}}', { number: card.number })} tone={info.tone} /> : null}
      <TestsChip tests={card.tests} />
    </ItemCard>
  )
}
