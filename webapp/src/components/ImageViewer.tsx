import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, ExternalLink, ImageOff, LoaderCircle, Maximize, Scan, X, ZoomIn, ZoomOut } from 'lucide-react'
import { Dialog as Radix } from 'radix-ui'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useT } from '@/lib/i18n'
import { fileName, imageKeys, type RemoteImage } from '@/lib/images'
import { native } from '@/lib/native'
import { cn } from '@/lib/utils'
import { Button, IconButton, LinkButton } from './ui/button'
import { useReturnFocus, useTopLayer } from './ui/dialog'

/**
 * Visualizador de imagens em tela cheia, para ler um print de verdade.
 *
 *   const [open, setOpen] = useState<number | null>(null)
 *   {open === null ? null : <ImageViewer images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
 *
 * images vem de uploadImage() ou evidenceImage() (lib/images). Para miniaturas que já abrem o visualizador, use <Gallery>.
 * Pinça, roda do mouse e duplo toque ampliam; arrastar move; deslizar troca de imagem.
 * Teclado: setas trocam de imagem (ou movem, quando ampliada), + e - ampliam, 0 ajusta, Home e End vão à primeira e à última, Esc fecha.
 */
export interface View { scale: number; x: number; y: number }
interface Box { width: number; height: number }
interface Point { x: number; y: number }
export const FIT: View = { scale: 1, x: 0, y: 0 }
const MAX_SCALE = 8

/** Amplia mantendo sob o dedo (ou o cursor) o mesmo ponto da imagem. point é medido a partir do centro da área. */
export function zoomAt(view: View, factor: number, point: Point = { x: 0, y: 0 }): View {
  const scale = Math.min(MAX_SCALE, Math.max(1, view.scale * factor))
  if (scale === 1) return FIT
  const ratio = scale / view.scale
  return { scale, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio }
}
/** Não deixa a imagem sair da área. image é o tamanho dela ajustada à tela; area, o da tela. */
export function clampView(view: View, image: Box, area: Box): View {
  const within = (value: number, size: number, box: number) => { const limit = Math.max(0, (size * view.scale - box) / 2); return Math.min(limit, Math.max(-limit, value)) }
  return { scale: view.scale, x: within(view.x, image.width, area.width), y: within(view.y, image.height, area.height) }
}

const measure = (img: HTMLImageElement | null, area: HTMLElement | null) =>
  img && area ? { image: { width: img.offsetWidth, height: img.offsetHeight }, area: { width: area.clientWidth, height: area.clientHeight } } : undefined
const fromCenter = (area: HTMLElement, clientX: number, clientY: number): Point => {
  const rect = area.getBoundingClientRect()
  return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 }
}

export function ImageViewer({ images, index, onIndex, onClose }: { images: RemoteImage[]; index: number; onIndex(index: number): void; onClose(): void }) {
  const t = useT()
  const image = images[Math.min(images.length - 1, Math.max(0, index))]
  const [view, setView] = useState(FIT)
  const [shown, setShown] = useState(index)
  if (shown !== index) { setShown(index); setView(FIT) }
  const stage = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLImageElement>(null)
  const touches = useRef(new Map<number, Point>())
  const swipe = useRef<Point | null>(null)
  const returnFocus = useReturnFocus(true)
  const top = useTopLayer(true, onClose)
  const full = useQuery({ queryKey: image ? imageKeys.full(image) : ['image', 'none'], queryFn: ({ signal }) => image!.full(signal), enabled: Boolean(image), staleTime: Infinity, gcTime: Infinity, retry: 1 })
  // A miniatura já está no cache de quem abriu: aparece na hora enquanto a imagem inteira chega.
  const thumb = useQuery({ queryKey: image ? imageKeys.thumb(image) : ['image', 'none'], queryFn: ({ signal }) => image!.thumb(signal), enabled: Boolean(image) && !full.data, staleTime: Infinity, retry: false })

  /** Muda a vista sem deixar a imagem sair da área; as medidas são lidas na hora do gesto. */
  const change = (next: (current: View) => View) => {
    const limits = measure(picture.current, stage.current)
    setView(current => { const wanted = next(current); return limits ? clampView(wanted, limits.image, limits.area) : wanted })
  }
  const zoom = (factor: number, point?: Point) => { if (full.data) change(current => zoomAt(current, factor, point)) }
  const pan = (x: number, y: number) => change(current => ({ ...current, x: current.x + x, y: current.y + y }))
  const go = (next: number) => { if (next >= 0 && next < images.length && next !== index) onIndex(next) }
  const toggle = (point?: Point) => {
    // 100% dos pontos da imagem; quando ela já cabe inteira, o dobro.
    const img = picture.current
    const ratio = img && img.offsetWidth ? img.naturalWidth / img.offsetWidth : 1
    change(current => current.scale > 1 ? FIT : zoomAt(FIT, ratio > 1.05 ? ratio : 2, point))
  }

  // A roda precisa de um ouvinte não passivo para não ampliar a página junto (Ctrl + roda, pinça no touchpad).
  useEffect(() => {
    const area = stage.current
    if (!area) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const [limits, point, factor] = [measure(picture.current, area), fromCenter(area, event.clientX, event.clientY), Math.exp(-event.deltaY * 0.002)]
      setView(current => { const wanted = zoomAt(current, factor, point); return limits ? clampView(wanted, limits.image, limits.area) : wanted })
    }
    area.addEventListener('wheel', wheel, { passive: false })
    return () => area.removeEventListener('wheel', wheel)
  }, [])

  if (!image) return null
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('button, a')) return
    // Mantém o gesto mesmo se o dedo sair da área. Um ponteiro que o navegador não reconhece (evento sintético) segue sem a captura.
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* sem captura */ }
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    swipe.current = touches.current.size === 1 ? { x: event.clientX, y: event.clientY } : null
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const before = touches.current.get(event.pointerId)
    if (!before) return
    const now = { x: event.clientX, y: event.clientY }
    touches.current.set(event.pointerId, now)
    const other = [...touches.current].find(([id]) => id !== event.pointerId)?.[1]
    if (!other) { if (view.scale > 1) pan(now.x - before.x, now.y - before.y); return }
    const [was, is] = [Math.hypot(before.x - other.x, before.y - other.y), Math.hypot(now.x - other.x, now.y - other.y)]
    if (was > 0 && is > 0) zoom(is / was, fromCenter(event.currentTarget, (now.x + other.x) / 2, (now.y + other.y) / 2))
  }
  const up = (event: PointerEvent<HTMLDivElement>) => {
    const start = swipe.current
    const had = touches.current.delete(event.pointerId)
    if (!had || !start || touches.current.size) return
    swipe.current = null
    const [dx, dy] = [event.clientX - start.x, event.clientY - start.y]
    if (view.scale === 1 && Math.abs(dx) > 56 && Math.abs(dx) > 2 * Math.abs(dy)) go(index + (dx < 0 ? 1 : -1))
  }
  const key = (event: KeyboardEvent) => {
    const zoomed = view.scale > 1
    const actions: Record<string, () => void> = {
      ArrowLeft: () => zoomed ? pan(80, 0) : go(index - 1), ArrowRight: () => zoomed ? pan(-80, 0) : go(index + 1),
      ArrowUp: () => pan(0, 80), ArrowDown: () => pan(0, -80), PageUp: () => go(index - 1), PageDown: () => go(index + 1),
      Home: () => go(0), End: () => go(images.length - 1), '+': () => zoom(1.5), '=': () => zoom(1.5), '-': () => zoom(1 / 1.5), 0: () => setView(FIT),
    }
    const action = event.ctrlKey || event.metaKey || event.altKey ? undefined : actions[event.key]
    if (action) { event.preventDefault(); action() }
  }
  const url = full.data
  const many = images.length > 1
  return (
    <Radix.Root open onOpenChange={next => { if (!next) onClose() }}>
      <Radix.Portal>
        <Radix.Content aria-describedby={undefined} {...top} onCloseAutoFocus={returnFocus} onKeyDown={key} className="fixed inset-0 z-50 flex animate-pop flex-col bg-black outline-none">
          <header className="flex items-center gap-0.5 border-b bg-surface px-2 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] text-ink">
            <div className="min-w-0 flex-1 px-2">
              <Radix.Title className="truncate text-sm font-semibold">{image.name}</Radix.Title>
              <p role="status" className="truncate font-mono text-xs text-muted">{many ? t('{{index}} de {{total}}', { index: index + 1, total: images.length }) + ' · ' : ''}{url ? Math.round(view.scale * 100) + '%' : full.isError ? t('Falhou') : t('Carregando…')}</p>
            </div>
            {/* aria-disabled, e não disabled: um botão com foco que é desativado engole as teclas, e o visualizador pararia de responder. */}
            <IconButton icon={ZoomOut} label={t('Afastar')} aria-disabled={view.scale <= 1 || undefined} onClick={() => zoom(1 / 1.5)} />
            <IconButton icon={ZoomIn} label={t('Aproximar')} aria-disabled={view.scale >= MAX_SCALE || !url || undefined} onClick={() => zoom(1.5)} />
            <IconButton icon={view.scale > 1 ? Maximize : Scan} label={view.scale > 1 ? t('Ajustar à tela') : t('Tamanho real')} disabled={!url} onClick={() => toggle()} />
            {url && !native() ? <>
              <LinkButton size="icon" variant="ghost" icon={ExternalLink} href={url} target="_blank" rel="noopener noreferrer" aria-label={t('Abrir em outra aba')} title={t('Abrir em outra aba')} />
              <LinkButton size="icon" variant="ghost" icon={Download} href={url} download={fileName(image)} aria-label={t('Baixar')} title={t('Baixar')} />
            </> : null}
            <Radix.Close asChild><IconButton icon={X} label={t('Fechar')} /></Radix.Close>
          </header>
          <div ref={stage} data-testid="viewer-stage" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={event => toggle(fromCenter(event.currentTarget, event.clientX, event.clientY))}
            className={cn('relative min-h-0 flex-1 touch-none select-none overflow-hidden', view.scale > 1 ? 'cursor-grab active:cursor-grabbing' : many ? 'cursor-ew-resize' : '')}>
            {url || thumb.data ? <img ref={picture} src={url ?? thumb.data} alt={image.caption || image.name} draggable={false}
              style={{ transform: 'translate3d(' + view.x + 'px, ' + view.y + 'px, 0) scale(' + view.scale + ')' }} className={cn('absolute inset-0 m-auto max-h-full max-w-full object-contain', !url && 'h-full opacity-60')} /> : null}
            {full.isError ? (
              <div role="alert" className="absolute inset-0 m-auto grid h-fit w-fit max-w-xs justify-items-center gap-2 rounded-xl border bg-surface p-4 text-center text-sm text-ink">
                <ImageOff aria-hidden className="size-6 text-muted" />{t('A imagem não carregou.')}<Button size="sm" onClick={() => void full.refetch()}>{t('Tentar de novo')}</Button>
              </div>
            ) : url ? null : <span aria-hidden className="absolute inset-0 m-auto grid size-11 place-items-center rounded-full bg-surface text-ink"><LoaderCircle className="size-5 animate-spin" /></span>}
            {many ? <>
              <IconButton icon={ChevronLeft} label={t('Imagem anterior')} variant="outline" aria-disabled={index <= 0 || undefined} onClick={() => go(index - 1)} className="absolute left-2 top-1/2 -translate-y-1/2 aria-disabled:pointer-events-none aria-disabled:opacity-0 aria-disabled:focus-visible:opacity-60" />
              <IconButton icon={ChevronRight} label={t('Próxima imagem')} variant="outline" aria-disabled={index >= images.length - 1 || undefined} onClick={() => go(index + 1)} className="absolute right-2 top-1/2 -translate-y-1/2 aria-disabled:pointer-events-none aria-disabled:opacity-0 aria-disabled:focus-visible:opacity-60" />
            </> : null}
          </div>
          {image.caption && image.caption !== image.name ? <p className="border-t bg-surface px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 text-sm text-ink">{image.caption}</p> : null}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  )
}
