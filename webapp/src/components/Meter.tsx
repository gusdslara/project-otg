import { ArrowDown, ArrowUp, TriangleAlert } from 'lucide-react'
import type { AlertLimits, Metrics } from '@/lib/contract'
import { percent } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { reading, spoken, type Measure } from '@/lib/measures'
import { cn } from '@/lib/utils'

/** O traço da rede: os últimos minutos, sem eixo. Decoração: os números estão ao lado. */
export function Spark({ points, className }: { points: readonly number[]; className?: string }) {
  if (points.length < 2) return <span aria-hidden className={cn('block h-3', className)} />
  const top = Math.max(...points, 1)
  const path = points.map((value, i) => (i ? 'L' : 'M') + (i / (points.length - 1) * 100).toFixed(1) + ' ' + (15 - value / top * 14).toFixed(1)).join('')
  return <svg viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden className={cn('h-3 w-full text-muted', className)}><path d={path} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>
}
/** A barra sozinha, para listas ("quem usa agora"). */
export const Bar = ({ percent, className }: { percent: number; className?: string }) => (
  <span aria-hidden className={cn('block h-1.5 overflow-hidden rounded-full bg-tone-soft', className)}><span className="block h-full rounded-full bg-tone transition-[width] duration-500" style={{ width: Math.min(100, Math.max(0, percent)) + '%' }} /></span>
)

/**
 * Uma medida da máquina ou do projeto. Tocar abre o histórico.
 *
 *   <Meter kind="disk" metrics={metrics} limits={machine.limits} onOpen={() => openSheet('medida', pc + '/disk')} />
 *
 * As seis têm a mesma anatomia, para as barras ficarem na mesma altura em toda a fileira. "Sem swap" tem a trilha vazia; o que não se sabe não tem trilha, que pareceria zero.
 * compact: o cartão da máquina, dentro de um @container/machine. Nome e valor em cima, a barra (ou o traço da rede) no meio e a quantidade embaixo; o que tem total vira porcentagem.
 * A cor vem dos limites da própria máquina; sem limits não há cor. O que a máquina não informa aparece como "–".
 */
export function Meter({ kind, metrics, limits, onOpen, compact, className }: { compact?: boolean; kind: Measure; metrics: Partial<Metrics> | undefined; limits?: AlertLimits; onOpen?(): void; className?: string }) {
  useT()
  const item = reading(kind, metrics, limits)
  const net = kind === 'net' && item.down !== undefined
  const last = metrics?.net && 'value' in metrics.net ? metrics.net.value.last : undefined
  const points = (last ?? []).map(([down, up]) => down + up)
  const alert = item.tone === 'muted' ? null : <TriangleAlert className="size-3 shrink-0 text-tone" aria-hidden />
  const flow = <><span className="inline-flex items-center gap-0.5"><ArrowDown className="size-3 text-muted" aria-hidden />{item.down}</span><span className="inline-flex items-center gap-0.5"><ArrowUp className="size-3 text-muted" aria-hidden />{item.up}</span></>
  const whole = item.percent !== undefined, missing = item.value === '–'
  if (compact) return (
    <button type="button" data-tone={item.tone} data-measure={kind} aria-label={spoken(item)} title={spoken(item)} onClick={onOpen}
      className={cn('grid min-w-0 content-start gap-0.5 rounded-lg px-1.5 py-0.5 text-left text-[0.72rem] leading-4 transition-colors hover:bg-surface-2 pointer-coarse:min-h-11', className)}>
      <span className="flex min-w-0 items-baseline justify-between gap-x-1 whitespace-nowrap">
        <span className="flex items-center gap-1 text-muted">{item.label}{alert}</span>
        {net ? <span className="text-[0.68rem] text-muted">MB/s</span> : whole || missing ? <strong className="text-[0.82rem] font-semibold">{whole && item.unit && kind !== 'load' ? percent(item.percent!) : item.value}</strong> : null}
      </span>
      <span aria-hidden className="flex h-2.5 items-center">{net ? <Spark points={points} className="h-2.5" /> : missing ? null : <Bar percent={item.percent ?? 0} className="w-full" />}</span>
      {net ? <span className="flex flex-wrap gap-x-1.5 whitespace-nowrap font-semibold">{flow}</span>
        : whole && item.unit ? <span data-amount className="text-muted">{kind === 'load' || kind === 'cpu' ? item.unit : item.value + ' ' + item.unit}{item.more ? <span className="@max-[30rem]/machine:hidden"> {item.more}</span> : null}</span>
        : whole ? null : missing ? <span className="text-muted">{item.note}</span> : <strong className="font-semibold">{item.value}</strong>}
    </button>
  )
  return (
    <button type="button" data-tone={item.tone} data-measure={kind} aria-label={spoken(item)} title={spoken(item)} onClick={onOpen}
      className={cn('grid min-w-0 content-start gap-1 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-2', className)}>
      <span className="flex items-center gap-1 text-xs text-muted">{item.label}{alert}</span>
      <span className="grid">
        {net ? <span className="flex gap-2 whitespace-nowrap text-[0.9rem] font-semibold leading-tight">{flow}</span> : <strong className="whitespace-nowrap text-base font-semibold leading-tight">{item.value}</strong>}
        <span className="text-xs leading-tight text-muted">{net ? 'MB/s' : [item.unit, item.more].filter(Boolean).join(' ') || item.note || '\u00a0'}</span>
      </span>
      {net ? <Spark points={points} /> : missing ? null : <Bar percent={item.percent ?? 0} className="my-[0.1875rem]" />}
    </button>
  )
}
