import { ArrowRight, ArrowUpDown, ChevronDown, ChevronUp, FlaskConical, X } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, IconButton } from '@/components/ui/button'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { grow, place, placeHead, type Box, type Size } from './layout'
import type { Mark, Screen } from './screens'

/**
 * O destaque de uma tela: o fundo escurece, todos os botões principais ficam recortados ao mesmo tempo, e cada um tem a sua legenda.
 *
 * - Tela larga: a legenda fica ao lado do alvo, ligada a ele por uma linha, sem cobrir outra legenda nem outro alvo (layout.ts).
 * - Celular, relógio e janela em que as legendas não cabem: cada alvo ganha um número, e a lista numerada fica numa folha embaixo. A tela encolhe
 *   para o espaço acima da folha, então os alvos continuam todos à vista; tocar num item realça o alvo dele e, se ele estiver fora da vista, rola até ele.
 *
 * Enquanto está aberto, a tela de trás não recebe toque, foco nem atalho de teclado: nada do que aparece ali pode ser acionado.
 */
interface Seen { mark: Mark; index: number; node: HTMLElement; box: Box; /** A barra em que o alvo mora (o menu de baixo, o topo): o recorte não passa dela, para não mostrar um pedaço do que está atrás. */ bar?: Box; /** Inteiro dentro da área em que a tela aparece. */ shown: boolean }
interface Props { screen: Screen; /** O alvo do passo que abriu o destaque: já nasce realçado. */ focus?: string; at: number; total: number; onNext(): void; onExit(): void }

const HOLE = 6, NARROW = 768, LOW = 560
const boxOf = (node: Element): Box => { const rect = node.getBoundingClientRect(); return { x: rect.left, y: rect.top, w: rect.width, h: rect.height } }
const root = () => document.getElementById('root')
/** O que rola a tela em que o alvo está. */
function scrollerOf(node: HTMLElement | undefined): HTMLElement | undefined {
  for (let item = node?.parentElement; item && item !== document.body; item = item.parentElement) if (item.scrollHeight > item.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(item).overflowY)) return item
}
/** O pedaço do elemento que aparece de verdade: o que sobra depois da janela, da área da tela (limit) e de cada lista que rola e o corta. */
function seenBox(node: HTMLElement, limit: number): Box {
  let { x, y, w, h } = boxOf(node), right = Math.min(x + w, innerWidth), bottom = Math.min(y + h, limit)
  x = Math.max(x, 0); y = Math.max(y, 0)
  for (let item = node.parentElement; item && item !== document.body; item = item.parentElement) {
    const style = getComputedStyle(item)
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
    const frame = item.getBoundingClientRect()
    if (style.overflowX !== 'visible') { x = Math.max(x, frame.left); right = Math.min(right, frame.right) }
    if (style.overflowY !== 'visible') { y = Math.max(y, frame.top); bottom = Math.min(bottom, frame.bottom) }
  }
  w = Math.max(0, right - x); h = Math.max(0, bottom - y)
  return { x, y, w, h }
}
/** Está à vista quando aparece em toda a largura e, num alvo alto, pelo menos a parte de cima dele. */
const inView = (whole: Box, seen: Box) => seen.w >= whole.w - 2 && seen.h >= Math.min(whole.h, 96) - 2 && seen.y <= whole.y + 2
/** O elemento de um alvo: entre os que a tela desenha com aquele nome, o primeiro que está à vista; sem nenhum à vista, o primeiro. */
function nodeOf(mark: Mark, limit: number): HTMLElement | undefined {
  const all = [...document.querySelectorAll<HTMLElement>(`[data-tutorial~="${mark.target}"]`)].map(node => mark.first || getComputedStyle(node).display === 'contents' ? node.firstElementChild as HTMLElement | null : node).filter(node => node !== null).filter(node => node.getClientRects().length > 0)
  return all.find(node => inView(boxOf(node), seenBox(node, limit))) ?? all[0]
}
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function Spotlight({ screen, focus, at, total, onNext, onExit }: Props) {
  const t = useT(), titleId = useId(), aboutId = useId(), maskId = useId(), listId = useId()
  const dialog = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null), sheet = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null), notes = useRef(new Map<number, HTMLLIElement>())
  const [view, setView] = useState<Size>({ w: innerWidth, h: innerHeight })
  const [seen, setSeen] = useState<Seen[]>([])
  const [sizes, setSizes] = useState<{ notes: Record<number, Size>; head?: Size; sheet: number }>({ notes: {}, sheet: 0 })
  const [active, setActive] = useState<number>()
  /** A lista recolhida: a folha fica só com o cabeçalho, e a tela de trás aparece quase inteira, com os números. */
  const [folded, setFolded] = useState(false), seenRef = useRef<Seen[]>([])
  useEffect(() => { seenRef.current = seen })
  /** Nesta janela as legendas não couberam ao lado dos alvos: fica a lista, até a janela mudar de tamanho. */
  const [crowdedAt, setCrowdedAt] = useState('')
  const sizeKey = view.w + 'x' + view.h
  const compact = view.w < NARROW || view.h < LOW || crowdedAt === sizeKey
  /** A área em que a tela aparece: inteira, ou o que sobra acima da folha. */
  const stage = compact ? Math.max(120, view.h - sizes.sheet) : view.h

  // A tela de trás fica parada e, com a folha aberta, encolhe para caber acima dela.
  useLayoutEffect(() => { const app = root(); if (!app) return; app.inert = true; return () => { app.inert = false } }, [])
  useLayoutEffect(() => { const app = root(); if (!app || !compact) return; app.style.height = stage + 'px'; return () => { app.style.height = '' } }, [compact, stage])

  const measure = useCallback(() => {
    setView(old => old.w === innerWidth && old.h === innerHeight ? old : { w: innerWidth, h: innerHeight })
    const used = new Set<HTMLElement>()
    const limit = root()?.getBoundingClientRect().height ?? innerHeight
    const list = screen.marks.flatMap((mark, index): Seen[] => {
      const node = nodeOf(mark, limit)
      if (!node || used.has(node)) return []
      used.add(node)
      const whole = boxOf(node), box = seenBox(node, limit), shown = inView(whole, box)
      const bar = node.closest('nav, header')
      return [{ mark, index, node, box: shown ? box : whole, shown, ...(bar ? { bar: boxOf(bar) } : {}) }]
    })
    setSeen(old => old.length === list.length && old.every((item, n) => item.node === list[n]!.node && item.shown === list[n]!.shown && item.box.x === list[n]!.box.x && item.box.y === list[n]!.box.y && item.box.w === list[n]!.box.w && item.box.h === list[n]!.box.h && item.bar?.y === list[n]!.bar?.y && item.bar?.h === list[n]!.bar?.h) ? old : list)
    setSizes(old => {
      const next = { notes: Object.fromEntries([...notes.current].map(([index, node]) => [index, { w: node.offsetWidth, h: node.offsetHeight }])) as Record<number, Size>, head: head.current ? { w: head.current.offsetWidth, h: head.current.offsetHeight } : undefined, sheet: sheet.current?.offsetHeight ?? 0 }
      return JSON.stringify(next) === JSON.stringify(old) ? old : next
    })
  }, [screen])
  // Os exemplos chegam depois da tela, e ela muda de forma ao girar, redimensionar e rolar: a medida é refeita sempre que algo pode ter mudado.
  useLayoutEffect(() => {
    let frame = 0
    const soon = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure) }
    soon()
    const timer = setInterval(measure, 250), changes = new MutationObserver(soon)
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true })
    addEventListener('resize', soon); addEventListener('orientationchange', soon); document.addEventListener('scroll', soon, true)
    return () => { cancelAnimationFrame(frame); clearInterval(timer); changes.disconnect(); removeEventListener('resize', soon); removeEventListener('orientationchange', soon); document.removeEventListener('scroll', soon, true) }
  }, [measure])

  const wanted = seen.find(item => item.mark.target === focus)?.index
  const lit = active ?? wanted
  const shown = seen.filter(item => item.shown), away = seen.filter(item => !item.shown)
  /** O recorte tem folga em volta do alvo, menor quando há outro alvo colado, e nunca sai da janela. */
  const holes = useMemo(() => shown.map(item => {
    const gap = Math.min(...shown.filter(other => other !== item).map(other => Math.max(other.box.x - item.box.x - item.box.w, item.box.x - other.box.x - other.box.w, other.box.y - item.box.y - item.box.h, item.box.y - other.box.y - other.box.h)).map(space => Math.max(0, space)), HOLE * 2)
    const wide = grow(item.box, Math.min(HOLE, Math.floor(gap / 2)))
    const bar = item.bar ?? { x: 0, y: 0, w: view.w, h: view.h }
    const x = Math.max(wide.x, 2, bar.x), y = Math.max(wide.y, 2, bar.y)
    return { ...item, hole: { x, y, w: Math.min(wide.x + wide.w, view.w - 2, bar.x + bar.w) - x, h: Math.min(wide.y + wide.h, stage - 2, bar.y + bar.h) - y } }
  }).filter(item => item.hole.w > 0 && item.hole.h > 0), [shown, view, stage])
  /** Pronto para ser lido: a folha já foi medida e a tela de trás já coube acima dela. */
  const fits = !compact || (sizes.sheet > 0 && shown.every(item => item.box.y + item.box.h <= stage + 1))

  const headBox = useMemo(() => compact || !sizes.head ? undefined : placeHead(sizes.head, shown.map(item => item.box), view), [compact, sizes.head, shown, view])
  const layout = useMemo(() => {
    if (compact || !headBox || shown.some(item => !sizes.notes[item.index])) return undefined
    return place(shown.map(item => item.box), shown.map(item => sizes.notes[item.index]!), view, [headBox])
  }, [compact, headBox, shown, sizes.notes, view])
  if (layout?.crowded && crowdedAt !== sizeKey) setCrowdedAt(sizeKey)

  // Ao recolher a lista a tela de trás cresce; se ainda sobra alvo fora da vista, ela rola até o primeiro alvo ficar no alto, para caberem todos.
  const fold = () => {
    const next = !folded
    setFolded(next)
    if (next) setTimeout(() => {
      const inside = seenRef.current.filter(item => scrollerOf(item.node)), scroller = scrollerOf(inside[0]?.node)
      if (!scroller || inside.every(item => item.shown)) return
      const top = Math.min(...inside.map(item => item.node.getBoundingClientRect().top)) - scroller.getBoundingClientRect().top
      if (top > 12) scroller.scrollBy({ top: top - 12 })
    }, 320)
  }
  const reach = (item: Seen) => {
    setActive(item.index)
    if (!item.shown) item.node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: calm() ? 'auto' : 'smooth' })
  }

  // O foco entra no destaque e não sai dele; Esc fecha; nenhum atalho, colagem ou arquivo solto chega à tela de trás.
  useEffect(() => {
    title.current?.focus({ preventScroll: true })
    const key = (event: KeyboardEvent) => {
      const inside = dialog.current?.contains(event.target as Node | null) ?? false
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); onExit(); return }
      if (event.key === 'Tab') {
        const stops = [...dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? []].filter(node => node.getClientRects().length > 0)
        const first = stops[0], last = stops.at(-1), now = document.activeElement
        if (!first || !last) { event.preventDefault(); return }
        if (!inside || now === title.current) { event.preventDefault(); (event.shiftKey ? last : first).focus() }
        else if (event.shiftKey && now === first) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && now === last) { event.preventDefault(); first.focus() }
        return
      }
      // O resto só vale dentro do destaque, e sem os atalhos do console (Ctrl K e companhia).
      if (!inside || event.ctrlKey || event.metaKey || event.altKey) event.stopImmediatePropagation()
      if (!inside && !event.ctrlKey && !event.metaKey && !event.altKey) event.preventDefault()
    }
    const block = (event: Event) => { event.stopImmediatePropagation(); if (event.type !== 'paste') event.preventDefault() }
    addEventListener('keydown', key, true)
    for (const type of ['paste', 'drop', 'dragover']) addEventListener(type, block, true)
    return () => { removeEventListener('keydown', key, true); for (const type of ['paste', 'drop', 'dragover']) removeEventListener(type, block, true) }
  }, [onExit])

  /** A roda do mouse continua rolando a tela de trás, para ver o que está mais abaixo. */
  const wheel = (event: React.WheelEvent) => { if (sheet.current?.contains(event.target as Node)) return; scrollerOf((seen.find(item => item.node.closest('main')) ?? seen[0])?.node)?.scrollBy({ top: event.deltaY }) }

  const last = at + 1 >= total
  const lead = <p id={aboutId} className="text-sm text-muted">{t(screen.about)}</p>
  const example = (note: string) => (
    <p data-example className="flex items-start gap-2 rounded-lg bg-warn-soft px-2.5 py-1.5 text-[0.8rem] leading-snug"><FlaskConical className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
      <span><strong className="font-semibold">{t('Dados de exemplo')}</strong> · {note}</span></p>
  )
  const count = <span className="shrink-0 text-xs tabular-nums text-muted">{t('Tela {{index}} de {{total}}', { index: at + 1, total })}</span>
  const next = <Button variant="primary" onClick={onNext}>{last ? t('Entendi, concluir') : t('Entendi, próxima tela')}<ArrowRight aria-hidden /></Button>
  const number = (index: number) => seen.findIndex(item => item.index === index) + 1

  return createPortal(
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={aboutId} data-spotlight={screen.id} data-compact={compact || undefined} data-ready={seen.length > 0 && (compact ? fits : Boolean(layout)) || undefined}
      className="fixed inset-0 z-80 animate-fade text-ink" onWheel={wheel}>
      <svg aria-hidden className="absolute inset-0 size-full">
        <defs><mask id={maskId}><rect width="100%" height="100%" fill="white" />{holes.map(({ hole, index }) => <rect key={index} x={hole.x} y={hole.y} width={hole.w} height={hole.h} rx={10} fill="black" />)}</mask></defs>
        <rect width="100%" height="100%" className="fill-spot-veil" mask={`url(#${maskId})`} />
        {layout ? shown.map((item, n) => { const spot = layout.placed[n]; return spot ? <g key={item.index} className={cn('stroke-spot-line', lit === item.index ? 'opacity-100' : 'opacity-80')}><line x1={spot.line[0]} y1={spot.line[1]} x2={spot.line[2]} y2={spot.line[3]} strokeWidth={1.5} /><circle cx={spot.line[0]} cy={spot.line[1]} r={3} className="fill-spot-line" /></g> : null }) : null}
      </svg>
      {holes.map(({ hole, index, mark }) => (
        <span key={index} aria-hidden data-hole={mark.target} data-lit={lit === index || undefined} className="pointer-events-none absolute rounded-[10px] ring-2 ring-accent transition-opacity data-lit:bg-accent-soft data-lit:ring-4"
          style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }}>
          {compact ? <span className="absolute grid size-6 place-items-center rounded-full bg-accent text-xs font-semibold tabular-nums text-accent-ink shadow-lift" style={{ left: Math.max(2 - hole.x, -9), top: Math.max(2 - hole.y, -9) }}>{number(index)}</span> : null}
        </span>
      ))}

      {compact ? (
        <div ref={sheet} data-sheet className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[50dvh] max-w-xl animate-sheet flex-col gap-2 md:max-h-[46dvh] md:max-w-4xl rounded-t-2xl border border-b-0 bg-surface px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 shadow-lift short:max-h-[56dvh] short:gap-1.5 short:pt-2 sm:px-4">
          <div className="flex items-center gap-2"><h2 id={titleId} ref={title} tabIndex={-1} className={folded ? 'sr-only' : 'min-w-0 flex-1 truncate outline-none'}>{t(screen.title)}</h2>
            {folded ? <p data-example className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-lg bg-warn-soft px-2.5 text-[0.8rem] font-semibold leading-snug"><FlaskConical className="size-4 shrink-0 text-warn" aria-hidden /><span className="truncate">{t('Dados de exemplo')}</span></p> : count}
            {folded ? <IconButton variant="primary" icon={ArrowRight} label={last ? t('Concluir') : t('Próxima tela')} onClick={onNext} />
              : <Button size="sm" variant="primary" className="hidden short:inline-flex" onClick={onNext}>{last ? t('Concluir') : t('Próxima tela')}<ArrowRight aria-hidden /></Button>}
            <IconButton icon={folded ? ChevronUp : ChevronDown} label={folded ? t('Abrir a lista') : t('Recolher a lista e ver a tela')} aria-expanded={!folded} aria-controls={listId} onClick={fold} /><IconButton icon={X} label={t('Sair do tutorial')} className="-mr-1.5" onClick={onExit} /></div>
          <div className="sr-only">{lead}</div>
          {folded ? null : example(t('Nada aqui é acionado.'))}
          <ol id={listId} hidden={folded} aria-label={t('O que cada botão faz')} className="-mx-1 grid min-h-14 flex-1 content-start gap-px overflow-y-auto overscroll-contain md:grid-cols-2 md:gap-x-3">
            {seen.map((item, n) => (
              <li key={item.index}><button type="button" data-note={item.mark.target} aria-pressed={lit === item.index} onClick={() => reach(item)}
                className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left text-sm leading-snug transition-colors hover:bg-surface-2 aria-pressed:bg-accent-soft">
                <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold tabular-nums text-accent-ink">{n + 1}</span>
                <span className="min-w-0 flex-1">{t(item.mark.label)}{item.shown ? null : <span className="mt-0.5 flex items-center gap-1 text-xs text-muted"><ArrowUpDown className="size-3 shrink-0" aria-hidden />{t('Fora da vista: toque para a tela rolar até lá')}</span>}</span>
              </button></li>
            ))}
          </ol>
          {folded ? null : <div className="flex justify-end short:hidden">{next}</div>}
        </div>
      ) : <>
        <ol aria-label={t('O que cada botão faz')} className="contents">
          {shown.map((item, n) => { const spot = layout?.placed[n]; return (
            <li key={item.index} ref={node => { if (node) notes.current.set(item.index, node); else notes.current.delete(item.index) }} data-note={item.mark.target} data-lit={lit === item.index || undefined} onMouseEnter={() => setActive(item.index)}
              className={cn('absolute w-max max-w-64 rounded-lg border bg-surface px-2.5 py-1.5 text-[0.8rem] font-medium leading-snug shadow-lift data-lit:border-accent', spot ? 'animate-pop' : 'invisible')} style={spot ? { left: spot.x, top: spot.y } : { left: 0, top: 0 }}>{t(item.mark.label)}</li>
          ) })}
        </ol>
        <div ref={head} data-head className={cn('absolute grid w-96 max-w-[calc(100vw-2.5rem)] gap-2.5 rounded-2xl border bg-surface p-4 shadow-lift', headBox ? 'animate-pop' : 'invisible')} style={headBox ? { left: headBox.x, top: headBox.y } : { left: 0, top: 0 }}>
          <div className="flex items-start gap-2"><div className="grid min-w-0 flex-1 gap-0.5"><h2 id={titleId} ref={title} tabIndex={-1} className="outline-none">{t(screen.title)}</h2>{lead}</div>{count}</div>
          {example(t('Nada aqui é seu, e nenhum botão é acionado.'))}
          {away.length ? <Button size="sm" variant="ghost" icon={ArrowUpDown} className="justify-self-start" onClick={() => reach(away[0]!)}>{t('{{count}} fora da vista: rolar até lá', { count: away.length })}</Button> : null}
          <div className="flex flex-wrap items-center justify-between gap-2"><Button variant="ghost" className="-ml-2" onClick={onExit}>{t('Sair do tutorial')}</Button>{next}</div>
        </div>
      </>}
    </div>, document.body)
}
