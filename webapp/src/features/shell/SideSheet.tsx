import { Dialog as Radix } from 'radix-ui'
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Skeletons } from '@/components/ui/basics'
import { useReturnFocus, useTopLayer } from '@/components/ui/dialog'
import { Splitter } from '@/components/ui/split'
import { useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import { useMedia } from './media'
import { Sheet, SheetFrame } from './Sheet'
import { onOpenSheet, sheetIn, sheetKinds, sheetLink, withSheet, type SheetRef } from './sheets'

const MIN = 352, MAX = 640, NORMAL = 432
const WIDTH = 'otg-sheet-width'
const LAYERS = '[role=dialog], [role=menu], [role=listbox], [role=alertdialog]'
const TITLE = 'otg-sheet-title'
const readWidth = () => Math.min(MAX, Math.max(MIN, Number(saved.get(WIDTH)) || NORMAL))

/**
 * O painel lateral, um por vez, guardado no endereço (?lado=tipo:id): o voltar do navegador e do Android fecha, e o link pode ser guardado.
 * 1280 px ou mais: encaixado à direita, e a página continua utilizável. Menos: por cima, com véu. Menos de 768: a tela inteira.
 */
export function SideSheet() {
  const location = useLocation()
  const navigate = useNavigate()
  const sheet = sheetIn(location.search)
  const docked = useMedia('(min-width: 1280px)')
  const full = !useMedia('(min-width: 768px)')
  const place = useRef(location)
  useEffect(() => { place.current = location }, [location])
  const close = useCallback(() => {
    const { pathname, search, state } = place.current
    // Quem abriu por aqui empilhou uma entrada no histórico: fechar é voltar. Quem chegou por um link troca o endereço no lugar.
    if ((state as { sheet?: true } | null)?.sheet) void navigate(-1); else void navigate(pathname + withSheet(search), { replace: true })
  }, [navigate])
  useEffect(() => {
    onOpenSheet((kind, id) => { const { to, ...history } = sheetLink(place.current, kind, id); void navigate(to, history) })
    return () => onOpenSheet(undefined)
  }, [navigate])
  const returnFocus = useReturnFocus(sheet ? sheet.kind + ':' + sheet.pc + '/' + sheet.item : '')
  if (!sheet) return null
  const body = <SheetFrame value={{ close, full, titleId: TITLE }}><Body key={sheet.kind + sheet.pc + sheet.item} sheet={sheet} onClose={close} /></SheetFrame>
  return docked ? <Docked onClose={close} returnFocus={returnFocus}>{body}</Docked> : <Over full={full} onClose={close} returnFocus={returnFocus}>{body}</Over>
}

function Body({ sheet, onClose }: { sheet: SheetRef; onClose(): void }) {
  const t = useT()
  const { view: View } = sheetKinds[sheet.kind]
  return <Suspense fallback={<Sheet title={t('Carregando')} pc={sheet.pc || undefined}><Skeletons count={4} /></Sheet>}><View pc={sheet.pc} item={sheet.item} onClose={onClose} /></Suspense>
}

function Docked({ children, onClose, returnFocus }: { children: ReactNode; onClose(): void; returnFocus(event: Event): void }) {
  const t = useT()
  const [width, setWidth] = useState(readWidth)
  const latest = useRef(returnFocus)
  useEffect(() => { latest.current = returnFocus })
  useEffect(() => {
    // O Esc é da camada de cima: com um diálogo ou menu aberto, ou já usado por um campo, o painel não fecha.
    const listen = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector(LAYERS)) { event.preventDefault(); onClose() } }
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [onClose])
  // Vale o de quando o painel fecha, não o de quando abriu.
  useEffect(() => () => latest.current(new Event('close', { cancelable: true })), [])
  return (
    <>
      <Splitter label={t('Largura do painel lateral')} value={width} min={MIN} max={MAX} invert onChange={next => { setWidth(next); saved.set(WIDTH, String(next)) }} />
      <aside aria-labelledby={TITLE} data-sheet="" className="flex shrink-0 animate-pop flex-col bg-surface" style={{ width }}>{children}</aside>
    </>
  )
}
function Over({ children, full, onClose, returnFocus }: { children: ReactNode; full: boolean; onClose(): void; returnFocus(event: Event): void }) {
  const top = useTopLayer(true, onClose)
  return (
    <Radix.Root open onOpenChange={next => { if (!next) onClose() }}>
      <Radix.Portal>
        <div aria-hidden className="fixed inset-0 z-40 bg-black/45" />
        <Radix.Content aria-describedby={undefined} aria-labelledby={TITLE} data-sheet="" {...top} onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={returnFocus}
          className={full ? 'fixed inset-0 z-50 flex animate-sheet flex-col bg-surface outline-none' : 'fixed inset-y-0 right-0 z-50 flex w-[28rem] animate-pop flex-col border-l bg-surface shadow-lift outline-none'}>
          <Radix.Title className="hidden" />{children}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  )
}
