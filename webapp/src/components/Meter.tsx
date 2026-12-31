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
 * compact: o cartão da máquina, dentro de um @container/machine. Nome e valor lado a lado, ou um sobre o outro onde os atalhos ficam à esquerda das medidas; o que tem total vira porcentagem, com a quantidade embaixo da barra: quantos núcleos e quantos GB.
 * A cor vem dos limites da própria máquina; sem limits não há cor. O que a máquina não informa aparece como "–".
 */
export function Meter({ kind, metrics, limits, onOpen, compact, className }: { compact?: boolean; kind: Measure; metrics: Partial<Metrics> | undefined; limits?: AlertLimits; onOpen?(): void; className?: string }) {
  useT()
  const item = reading(kind, metrics, limits)
  const net = kind === 'net' && item.down !== undefined
  const last = metrics?.net && 'value' in metrics.net ? metrics.net.value.last : undefined
  if (compact) return (
    <button type="button" data-tone={item.tone} data-measure={kind} aria-label={spoken(item)} title={spoken(item)} onClick={onOpen}
      className={cn('grid min-w-0 content-start gap-1 rounded-lg px-1 py-0.5 text-left @min-[24rem]/machine:px-1.5 transition-colors hover:bg-surface-2 pointer-coarse:min-h-11', className)}>
      <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-1 @min-[24rem]/machine:grid">
        <span className="flex items-center gap-1 text-[0.7rem] leading-4 text-muted">{item.label}{item.tone === 'muted' ? null : <TriangleAlert className="size-3 shrink-0 text-tone" aria-hidden />}</span>
        {net ? <span className="flex flex-wrap items-baseline gap-x-1 whitespace-nowrap text-[0.76rem] font-semibold leading-4"><span className="inline-flex items-center"><ArrowDown className="size-3 text-muted" aria-hidden />{item.down}</span><span className="inline-flex items-center"><ArrowUp className="size-3 text-muted" aria-hidden />{item.up}</span></span>
          : <strong className="whitespace-nowrap text-[0.8rem] font-semibold leading-4">{item.unit && item.percent !== undefined && kind !== 'load' ? percent(item.percent) : item.value}</strong>}
      </span>
      {item.percent === undefined ? <span aria-hidden className="block h-1" /> : <Bar percent={item.percent} className="h-1" />}
      {item.unit && item.percent !== undefined ? <span data-amount className="text-[0.7rem] leading-4 text-muted">{kind === 'load' || kind === 'cpu' ? item.unit : item.value + ' ' + item.unit}</span> : null}
    </button>
  )
  return (
    <button type="button" data-tone={item.tone} data-measure={kind} aria-label={spoken(item)} onClick={onOpen}
      className={cn('@container/meter grid min-w-0 content-start gap-1 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-2', className)}>
      <span className="flex items-center gap-1 text-xs text-muted">{item.label}{net ? <span className="text-[0.7rem]">MB/s</span> : null}{item.tone === 'muted' ? null : <TriangleAlert className="size-3 shrink-0 text-tone" aria-hidden />}</span>
      {net ? <>
        <span className="flex items-baseline gap-2 whitespace-nowrap text-[0.86rem] font-semibold leading-[1.28rem]">
          <span className="inline-flex items-center gap-0.5"><ArrowDown className="size-3 text-muted" aria-hidden />{item.down}</span><span className="inline-flex items-center gap-0.5"><ArrowUp className="size-3 text-muted" aria-hidden />{item.up}</span>
        </span>
        <Spark points={(last ?? []).map(([down, up]) => down + up)} className="-mt-1" />
      </> : <>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1"><strong className="whitespace-nowrap text-base font-semibold leading-tight">{item.value}</strong>{item.unit ? <span className="min-w-0 text-xs leading-tight text-muted">{item.unit}</span> : null}</span>
        {item.percent === undefined ? <span className="text-xs leading-tight text-muted">{item.note}</span> : <Bar percent={item.percent} />}
      </>}
    </button>
  )
}
