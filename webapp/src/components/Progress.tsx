import { LoaderCircle } from 'lucide-react'
import { tr, useT } from '@/lib/i18n'
import { percentOf, type ToneName } from '@/lib/situations'
import type { Progress } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * Progresso de um card ou de uma conversa, de 0 a 100%. Sem percentual (a IA ainda não fez a lista de tarefas)
 * nenhum número é inventado: com a IA trabalhando a barra fica em espera; parada (waiting={false}), fica vazia.
 *
 *   <ProgressBar progress={card.progress} tone={situationInfo(cardSituation(card)).tone} />   // barra, "45%" e a tarefa atual
 *   <ProgressBar progress={shown.progress} text="22% do card · 1 de 3 tarefas" />             // o texto ao lado, quando ele diz mais que o número
 *   <ProgressBar progress={card.progress} bare />                                              // só a barra, para o tile do quadro
 *   <ProgressRing progress={session.progress} waiting={sessionSituation(session) === 'working'} />  // anel com o número, para listas
 */
interface Props {
  progress: Progress | null | undefined
  /** Do que é o progresso, para leitores de tela. */
  label?: string
  /** O que vai escrito ao lado da barra. Sem isto, só o percentual: uma contagem solta ao lado dele pareceria ser a conta. */
  text?: string
  tone?: ToneName
  /** Sem percentual, anima como "em espera". Passe false quando ninguém está trabalhando, para a barra não parecer ativa. */
  waiting?: boolean
  className?: string
}
const beside = (progress: Progress | null | undefined, text?: string) => { const percent = percentOf(progress); return text ?? (percent === null ? '' : percent + '%') }
const aria = (progress: Progress | null | undefined, label: string, said?: string) => {
  const percent = percentOf(progress)
  const text = [beside(progress, said), progress?.label].filter(Boolean).join(' · ')
  return { role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, ...(percent === null ? {} : { 'aria-valuenow': percent }), 'aria-valuetext': text || tr('Sem estimativa ainda') } as const
}

export function ProgressBar({ progress, label, text: said, tone = 'busy', waiting = true, bare, className }: Props & { /** Sem os textos ao lado e embaixo. */ bare?: boolean }) {
  const t = useT()
  const percent = percentOf(progress)
  const track = (
    <div {...aria(progress, label ?? t('Progresso'), said)} data-tone={tone} className={cn('relative h-1.5 min-w-12 flex-1 overflow-hidden rounded-full bg-tone-soft', bare && className)}>
      {percent === null
        ? waiting ? <div className="absolute inset-y-0 left-0 w-1/3 animate-sweep rounded-full bg-tone/60" /> : null
        : <div className="h-full rounded-full bg-tone transition-[width] duration-500" style={{ width: percent + '%' }} />}
    </div>
  )
  if (bare) return track
  const text = beside(progress, said)
  return (
    <div className={cn('grid min-w-0 gap-1', className)}>
      <div className="flex min-w-0 items-center gap-2">{track}{text ? <span className={cn('text-xs tabular-nums text-muted', said === undefined ? 'shrink-0 font-mono' : 'min-w-0 truncate')}>{text}</span> : null}</div>
      {progress?.label ? <span className="truncate text-xs text-muted">{progress.label}</span> : null}
    </div>
  )
}

const RADIUS = 15.5
const LENGTH = 2 * Math.PI * RADIUS
export function ProgressRing({ progress, label, text, tone = 'busy', waiting = true, className }: Props) {
  const t = useT()
  const percent = percentOf(progress)
  return (
    <span {...aria(progress, label ?? t('Progresso'), text)} data-tone={tone} className={cn('relative inline-grid size-9 shrink-0 place-items-center', className)}>
      <svg viewBox="0 0 36 36" aria-hidden className={cn('absolute inset-0 size-full -rotate-90', percent === null && waiting && 'animate-spin')}>
        <circle cx="18" cy="18" r={RADIUS} fill="none" strokeWidth="3" className="stroke-tone-soft" />
        {percent === null && !waiting ? null : <circle cx="18" cy="18" r={RADIUS} fill="none" strokeWidth="3" strokeLinecap="round" className="stroke-tone transition-[stroke-dashoffset] duration-500"
          strokeDasharray={LENGTH} strokeDashoffset={LENGTH * (1 - (percent ?? 25) / 100)} />}
      </svg>
      {percent === null ? null : <span className="font-mono text-[0.62rem] font-semibold tabular-nums text-ink">{percent}</span>}
    </span>
  )
}

/**
 * O andamento em uma linha só dele, igual no cartão da sessão, no card do quadro, na conversa e no Escritório: o spinner azul enquanto a IA
 * trabalha, a barra, "3/8" e o percentual. O total é o da lista de tarefas da IA: nasce quando ela termina de planejar e cresce quando
 * aparece trabalho novo (um bug, uma revisão), e aí a barra recua. Sem lista ainda, só o spinner e a barra em espera, sem número inventado.
 *
 *   <WorkLine progress={shown.progress} working label="Progresso de Corrigir o relay" text={progressSaid(shown)} />
 */
export function WorkLine({ progress, working, label, text, tone = 'busy', className }: Omit<Props, 'waiting'> & { /** A IA está trabalhando agora: gira o spinner e, sem percentual, a barra fica em espera. */ working: boolean }) {
  const t = useT()
  const percent = percentOf(progress), total = progress?.total ?? 0
  return (
    <span data-workline className={cn('flex w-full min-w-0 items-center gap-2', className)}>
      {working ? <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin text-busy motion-reduce:animate-none" /> : null}
      <span {...aria(progress, label ?? t('Progresso'), text)} data-tone={tone} className="relative block h-1.5 min-w-10 flex-1 overflow-hidden rounded-full bg-tone-soft">
        {percent === null
          ? working ? <span className="absolute inset-y-0 left-0 block w-1/3 animate-sweep rounded-full bg-tone/60" /> : null
          : <span className="block h-full rounded-full bg-tone transition-[width] duration-500" style={{ width: percent + '%' }} />}
      </span>
      {total > 0 ? <span data-count title={t('{{done}} de {{count}} tarefas', { done: progress!.done, count: total })} className="shrink-0 font-mono text-xs tabular-nums text-ink">{progress!.done}/{total}</span> : null}
      {percent === null ? null : <span data-percent className="shrink-0 font-mono text-xs tabular-nums text-muted">{percent}%</span>}
    </span>
  )
}
