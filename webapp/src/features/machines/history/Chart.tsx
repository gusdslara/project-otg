import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Range } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import { number } from '@/lib/format'
import { clock, dayName, when } from '@/lib/time'
import type { Moment, Scale } from './model'

/** Recebendo na cor da marca; enviando em outra, longe dela também para quem não distingue verde. */
export const TINTS = ['var(--accent)', 'var(--tok-key)'] as const
const HEIGHT = 208
/** Resolve um token na cor de agora: o canvas não entende var() nem light-dark(). */
function painter(host: HTMLElement) {
  const probe = document.createElement('i')
  probe.hidden = true
  host.append(probe)
  return (token: string, share = 100) => { probe.style.color = share === 100 ? token : 'color-mix(in srgb, ' + token + ' ' + share + '%, transparent)'; return getComputedStyle(probe).color }
}

/**
 * O gráfico do histórico: média em linha, pico do intervalo em faixa clara, eixo do zero ao limite. Ponteiro, dedo e setas mostram
 * hora, média e pico. É baixado só quando um histórico abre (uPlot vem junto).
 */
export default function Chart({ label, names, list, scale, range, since, marks }: {
  label: string; /** Um nome por linha; vazio quando há uma só. */ names: string[]; /** Já com os vazios (broken). */ list: Moment[]; scale: Scale; range: Range; since: number; marks: number[]
}) {
  const t = useT()
  const host = useRef<HTMLDivElement>(null)
  const plot = useRef<uPlot>(undefined)
  const [at, setAt] = useState<number | null>(null)
  const [{ left, width }, setPlace] = useState({ left: 0, width: 0 })
  const last = list.findLastIndex(moment => moment.values.some(Boolean))
  useEffect(() => {
    const box = host.current
    if (!box) return
    const ink = painter(box)
    const hour = range === '1h' || range === '24h'
    const text = '11px "Geist Variable", system-ui, sans-serif'
    const column = (index: number, part: 0 | 1) => list.map(moment => { const value = moment.values[index]?.[part]; return value === undefined ? null : value / scale.divide })
    const axis = { font: text, stroke: () => ink('var(--muted)'), ticks: { show: false }, grid: { stroke: () => ink('var(--border)'), width: 1 } }
    const chart = new uPlot({
      width: Math.max(200, box.clientWidth), height: HEIGHT, padding: [10, 10, 0, 0], legend: { show: false },
      cursor: { drag: { x: false, y: false }, y: false, points: { size: 9, width: 2, stroke: () => ink('var(--surface)'), fill: (_u, index) => ink(TINTS[Math.floor((index - 1) / 2)] ?? TINTS[0]) } },
      scales: { x: { range: () => [since / 1000, Math.max(Date.now(), list.at(-1)?.at ?? 0) / 1000] }, y: { range: () => [0, scale.top] } },
      axes: [
        { ...axis, grid: { show: false }, size: 28, space: 64, values: (_u, splits) => splits.map(value => hour ? clock(value * 1000) : dayName(value * 1000)) },
        { ...axis, size: 46, space: 44, values: (_u, splits) => splits.map(value => number(value, value % 1 ? scale.top < 0.5 ? 2 : 1 : 0)) },
      ],
      series: [{}, ...names.flatMap((_, index): uPlot.Series[] => {
        const tint = TINTS[index] ?? TINTS[0], one = names.length === 1
        return [
          { width: 0, points: { show: false }, stroke: 'transparent' },
          { width: 2, stroke: () => ink(tint), ...(one ? { fill: () => ink(tint, 10) } : {}), points: { show: list.length < 4, size: 5 } },
        ]
      })],
      // Com duas linhas as faixas se cobririam: o pico de cada uma fica no balão e na tabela.
      bands: names.length === 1 ? [{ series: [1, 2], fill: () => ink(TINTS[0], 22) }] : [],
      hooks: {
        setCursor: [u => { setAt(u.cursor.idx ?? null); setPlace({ left: (u.cursor.left ?? 0) + u.over.offsetLeft, width: box.clientWidth }) }],
        draw: [u => {
          const { ctx, bbox } = u
          ctx.save()
          ctx.strokeStyle = ink('var(--muted)'); ctx.fillStyle = ink('var(--muted)'); ctx.lineWidth = devicePixelRatio
          for (const mark of marks) {
            const x = Math.round(u.valToPos(mark / 1000, 'x', true)) + 0.5
            if (x < bbox.left || x > bbox.left + bbox.width) continue
            ctx.setLineDash([4 * devicePixelRatio, 4 * devicePixelRatio])
            ctx.beginPath(); ctx.moveTo(x, bbox.top); ctx.lineTo(x, bbox.top + bbox.height); ctx.stroke()
            const size = 4 * devicePixelRatio
            ctx.beginPath(); ctx.moveTo(x - size, bbox.top - size); ctx.lineTo(x + size, bbox.top - size); ctx.lineTo(x, bbox.top + size); ctx.fill()
          }
          ctx.restore()
        }],
      },
    }, [list.map(moment => moment.at / 1000), ...names.flatMap((_, index) => [column(index, 1), column(index, 0)])], box)
    plot.current = chart
    const line = chart.over.querySelector<HTMLElement>('.u-cursor-x')
    if (line) line.style.borderRight = '1px solid var(--border-strong)'
    // O uPlot só ouve o mouse: o dedo anda pela linha do mesmo jeito, e a página continua rolando na vertical.
    const touch = (event: PointerEvent) => { if (event.pointerType !== 'mouse') chart.setCursor({ left: event.clientX - chart.over.getBoundingClientRect().left, top: 10 }) }
    chart.over.style.touchAction = 'pan-y'
    chart.over.addEventListener('pointerdown', touch); chart.over.addEventListener('pointermove', touch)
    const size = new ResizeObserver(() => { if (box.clientWidth) chart.setSize({ width: box.clientWidth, height: HEIGHT }) })
    size.observe(box)
    // As cores saem dos tokens a cada desenho: trocar o tema só pede outro desenho.
    const repaint = () => chart.redraw(false)
    const theme = new MutationObserver(repaint), system = matchMedia('(prefers-color-scheme: dark)')
    theme.observe(document.documentElement, { attributeFilter: ['data-theme'] })
    system.addEventListener('change', repaint)
    void document.fonts?.ready.then(repaint)
    return () => { size.disconnect(); theme.disconnect(); system.removeEventListener('change', repaint); chart.destroy(); box.replaceChildren(); plot.current = undefined }
  }, [list, names, scale, range, since, marks])

  const go = (index: number) => {
    const chart = plot.current, moment = list[index]
    if (chart && moment) chart.setCursor({ left: chart.valToPos(moment.at / 1000, 'x'), top: 10 })
  }
  const step = (event: KeyboardEvent) => {
    const from = at ?? last
    const known = (start: number, by: number) => { let next = start; while (list[next] && !list[next]!.values.some(Boolean)) next += by; return next }
    const to = event.key === 'ArrowLeft' ? known(from - 1, -1) : event.key === 'ArrowRight' ? known(from + 1, 1) : event.key === 'Home' ? known(0, 1) : event.key === 'End' ? last : undefined
    if (to === undefined) return
    event.preventDefault()
    if (list[to]) go(to)
  }
  const shown = at === null ? undefined : list[at]
  const values = (moment: Moment) => moment.values.flatMap((value, index) => value ? [{ name: names[index] ?? '', tint: TINTS[index] ?? TINTS[0], average: scale.text(value[0]), peak: scale.text(value[1]) }] : [])
  const spoken = (moment: Moment) => when(moment.at) + ': ' + (values(moment).map(item => (item.name ? item.name + ' ' : '') + t('média {{average}}, pico {{peak}}', { average: item.average, peak: item.peak })).join('; ') || t('sem medida'))
  return (
    <div className="relative">
      <div ref={host} role="slider" tabIndex={0} aria-label={label} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={Math.max(0, list.length - 1)} aria-valuenow={at ?? Math.max(0, last)} aria-valuetext={spoken(list[at ?? last] ?? { at: since, values: [] })}
        onKeyDown={step} onFocus={event => { if (event.currentTarget.matches(':focus-visible')) go(at ?? last) }} onBlur={() => plot.current?.setCursor({ left: -10, top: -10 })} className="min-h-52 w-full rounded-lg" />
      {shown && values(shown).length ? (
        <div aria-hidden className="pointer-events-none absolute top-1 z-10 grid w-max max-w-[14rem] gap-0.5 rounded-lg border bg-surface px-2.5 py-1.5 text-xs shadow-lift" style={left > width / 2 ? { right: width - left + 10 } : { left: left + 10 }}>
          <span className="text-muted">{when(shown.at)}</span>
          {values(shown).map(item => <span key={item.name} className="flex items-center gap-1.5"><i className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: item.tint }} /><strong className="text-sm font-semibold">{item.average}</strong><span className="text-muted">{item.name ? item.name + ', ' : ''}{t('pico {{peak}}', { peak: item.peak })}</span></span>)}
        </div>
      ) : null}
    </div>
  )
}
