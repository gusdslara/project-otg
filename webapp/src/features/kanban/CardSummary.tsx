import { CircleCheck, CircleX, LoaderCircle, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { SessionLink } from '@/components/CardLink'
import { ProgressBar } from '@/components/Progress'
import { SituationChip } from '@/components/Situation'
import { TestsChip } from '@/components/TestsChip'
import { AddressWait, useAddressRequest } from '@/features/dev/AddressRequest'
import { PendingCard } from '@/features/inbox/PendingCard'
import { heard } from '@/lib/heard'
import { msg, useT } from '@/lib/i18n'
import { cardSituation, percentOf } from '@/lib/situations'
import { clock, when } from '@/lib/time'
import type { Card, KanbanProject } from '@/lib/types'
import { money } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useFleet } from '@/live/hooks'
import { useCardState } from './away'
import { actionsFor, progressFacts, proofOf } from './model'

const reviews: Record<string, { label: string; tone: 'ok' | 'danger' | 'busy'; icon: typeof CircleCheck }> = {
  approved: { label: msg('Aprovada'), tone: 'ok', icon: CircleCheck }, changes_requested: { label: msg('Pediu mudanças'), tone: 'danger', icon: CircleX },
  rejected: { label: msg('Reprovada'), tone: 'danger', icon: CircleX }, running: { label: msg('Revisando'), tone: 'busy', icon: LoaderCircle }, pending: { label: msg('Revisando'), tone: 'busy', icon: LoaderCircle },
}
function Fact({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <div className={cn('grid min-w-0 content-start gap-1.5', className)}><dt className="text-xs font-medium text-muted">{label}</dt><dd className="min-w-0 text-sm">{children}</dd></div>
}
const none = (text: string) => <span className="text-muted">{text}</span>

/** O topo do modal: estado, quanto falta e por quê, testes, review e custo, antes de qualquer rolagem. */
export function CardSummary({ card, project }: { card: Card; project?: KanbanProject }) {
  const t = useT()
  const { situation, info, text } = useCardState(card)
  const address = useAddressRequest(card)
  // O que falta já vem em lista, junto de Concluir, logo abaixo: a mesma frase duas vezes só atrapalha.
  const listed = ['pending', 'unsure'].includes(proofOf(card) ?? '') && Boolean(card.check?.items.length) && actionsFor(card, project).main.includes('conclude')
  const facts = progressFacts(card)
  // Sem percentual e sem ninguém trabalhando, "Em andamento" embaixo da barra vazia desmentiria o estado.
  const idle = situation !== 'working' && percentOf(card.progress) === null
  const started = card.column !== 'ideas' && card.column !== 'todo'
  const review = card.review ? reviews[card.review.state] ?? { label: card.review.state, tone: 'busy' as const, icon: LoaderCircle } : undefined
  // A review que ficou da tentativa anterior não vale para a de agora: aparece apagada e dita como tal.
  const oldReview = card.review?.previous === true
  return (
    <section aria-label={t('Resumo')} data-tone={info.tone} className={cn('grid gap-3.5 rounded-xl border bg-side p-3.5', (info.needsYou || situation === 'error') && 'border-tone/70')}>
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <SituationChip value={situation} info={info} solid={info.needsYou} />
          {card.situationAt ? <time dateTime={new Date(card.situationAt).toISOString()} className="text-xs text-muted">{t('desde {{when}}', { when: when(card.situationAt) })}</time> : null}
          {card.environment === 'dev' ? <span className="rounded border px-1.5 font-mono text-xs text-muted">{t('ambiente de dev')}</span> : null}
        </div>
        {address ? <AddressWait request={address} /> : text && !listed && text !== t(info.label) ? <p className="text-sm [overflow-wrap:anywhere]">{text}</p> : null}
        {card.retryAt ? <p className="text-sm text-muted">{t('A IA tenta de novo sozinha às {{time}}.', { time: clock(card.retryAt) })}</p> : null}
        {!address && card.hold === 'question' && card.origin !== 'session' ? <p className="text-sm text-muted">{t('Responda no comentário abaixo: a resposta vai direto para a IA.')}</p> : null}
        {card.edited && !card.flag && card.origin !== 'session' ? <p className="text-sm text-muted">{t('O card mudou depois que a IA começou. Antes do merge ela vai pedir a sua decisão.')}</p> : null}
      </div>
      {started || percentOf(card.progress) ? (
        <div className="grid gap-1.5">
          {/* A tarefa atual já está na frase acima quando as duas são iguais, e o estado, no selo. */}
          <ProgressBar progress={card.progress && { ...card.progress, label: idle || listed || [text, t(info.label)].includes(heard(card.progress.label)) ? '' : heard(card.progress.label) }} tone={info.tone} waiting={situation === 'working'} label={t('Progresso do card')} />
          {facts.length ? <ul aria-label={t('De onde vem o progresso')} className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">{facts.map(fact => <li key={fact}>{fact}</li>)}</ul> : null}
        </div>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Fact label={t('Testes')} className="max-sm:col-span-2">{card.tests ? <TestsChip tests={card.tests} details /> : none(t('Ainda não rodaram'))}</Fact>
        {card.origin === 'session' ? null : <Fact label={t('Review')} className={card.review?.summary ? 'max-sm:col-span-2' : undefined}>{review ? (
          <span className="grid justify-items-start gap-1.5">
            <span data-tone={oldReview ? 'muted' : review.tone} data-previous={oldReview || undefined} className="inline-flex h-6 items-center gap-1.5 rounded-full bg-tone-soft px-2 text-[0.78rem] font-semibold text-tone-ink"><review.icon aria-hidden className={cn('size-3.5', review.tone === 'busy' && !oldReview && 'animate-spin')} />{oldReview ? t('Tentativa anterior') + ': ' : ''}{t(review.label)}</span>
            {card.review?.summary ? <span className="text-muted">{card.review.summary}</span> : null}
          </span>
        ) : none(t('Ainda não houve'))}</Fact>}
        {card.docs ? <Fact label={t('Documentação')} className="max-sm:col-span-2">{card.docs.state === 'updated' ? (
          <span className="grid gap-1"><span>{t('Atualizada')}</span><ul className="grid gap-0.5 font-mono text-xs text-muted">{card.docs.files.slice(0, 5).map(file => <li key={file} className="[overflow-wrap:anywhere]">{file}</li>)}</ul>{card.docs.files.length > 5 ? <span className="text-xs text-muted">{t('e mais {{count}}', { count: card.docs.files.length - 5 })}</span> : null}</span>
        ) : card.docs.state === 'waived' ? <span className="grid gap-1"><span>{t('Dispensada pela IA')}</span><span className="text-muted [overflow-wrap:anywhere]">{card.docs.reason}</span></span>
          : <span className="grid gap-1"><span data-tone="warn" className="inline-flex items-center gap-1.5 font-medium text-tone-ink"><TriangleAlert className="size-3.5 shrink-0 text-tone" aria-hidden />{t('Faltando')}</span><span className="text-muted">{t('A IA foi lembrada uma vez e não escreveu nem disse por quê.')}</span></span>}</Fact> : null}
        <Fact label={t('Custo')}>{card.costUsd == null ? none(card.coder?.agent === 'codex' ? t('O Codex não informa em dólar') : t('Não informado'))
          : <span className="font-mono">{money(card.costUsd)}{project?.budgetUsd ? <span className="text-muted"> {t('de {{total}}', { total: money(project.budgetUsd) })}</span> : null}</span>}</Fact>
      </dl>
    </section>
  )
}

/** O pedido aberto na conversa do card (permissão ou pergunta), respondido aqui mesmo. */
export function CardRequests({ card }: { card: Card }) {
  const t = useT()
  const fleet = useFleet(true)
  const sessions = [card.session, card.reviewSession].filter(session => session != null)
  const items = fleet.pending.filter(item => sessions.some(session => session.host === item.pc && session.id === item.session))
  const situation = cardSituation(card)
  if (!items.length) {
    // O card diz que há um pedido, mas ele não está à mão (máquina desligada ou pedido vencido): o caminho é a conversa.
    const asks = situation === 'permission' || (situation === 'question' && card.hold !== 'question')
    return asks && card.session ? <p role="status" className="flex flex-wrap items-center gap-x-2 text-sm text-muted">{t('O pedido da IA está na conversa.')}<SessionLink pc={card.session.host} session={card.session.id}>{t('Responder na conversa')}</SessionLink></p> : null
  }
  return (
    <section aria-label={t('Pedido da IA')} className="grid gap-2">
      {/* Com a máquina desligada a resposta não teria para onde ir: o pedido fica à vista, sem botões ativos e com o motivo. */}
      {items.map(item => <PendingCard key={item.pc + item.id} item={item} pc={item.pc} offline={fleet.offline.has(item.pc)} />)}
    </section>
  )
}
