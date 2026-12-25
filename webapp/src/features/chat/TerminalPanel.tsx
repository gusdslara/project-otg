import '@xterm/xterm/css/xterm.css'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useQuery } from '@tanstack/react-query'
import { KeyRound, Plus, SquareTerminal, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Empty } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { canElevate, elevate, NEEDS_RELEASE, refused, withElevation } from '@/features/auth/elevate'
import { attempt, toast } from '@/features/shell/feedback'
import { errorText, request } from '@/lib/api'
import type { Device } from '@/lib/types'
import { base64ToBytes, bytesToBase64, cn } from '@/lib/utils'
import { withAdoptedStyles } from './cspStyles'

interface Term { id: string; cwd?: string; command?: string }
const termName = (term: Term) => [term.cwd?.split('/').pop(), term.command && !/^(ba|z|fi)?sh$/.test(term.command) ? term.command : ''].filter(Boolean).join(' · ') || 'terminal'

export default function TerminalPanel({ pc, device, target }: { pc: string; device: Device; target: object }) {
  const list = useQuery({ queryKey: ['terminals', pc], retry: false, queryFn: ({ signal }) => request<{ items: Term[] }>(device, 'terminal', { action: 'list' }, { signal }) })
  const [current, setCurrent] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  const terms = list.data?.items ?? []
  const active = terms.find(t => t.id === current)?.id ?? terms[0]?.id
  const open = () => attempt(async () => {
    setOpening(true)
    try { const result = await withElevation(() => request<{ id: string }>(device, 'terminal', { action: 'open', target, cols: 80, rows: 24 })); await list.refetch(); setCurrent(result.id) } finally { setOpening(false) }
  })
  const close = (id: string) => attempt(async () => { await withElevation(() => request(device, 'terminal', { action: 'close', id })); await list.refetch() })
  if (!active && refused(list.error)) return canElevate() ? (
    <Empty icon={KeyRound} title="Terminal protegido" action={<Button variant="primary" onClick={() => void attempt(async () => { if (await elevate()) await list.refetch() })}>Confirmar senha</Button>}>O terminal dá controle total deste PC, então a senha é pedida de novo. Vale por 1 hora e se renova com o uso.</Empty>
  ) : <Empty icon={KeyRound} title="Terminal não liberado">{NEEDS_RELEASE}</Empty>
  if (!active) return (
    <Empty icon={SquareTerminal} title={list.error ? 'Terminal indisponível' : 'Terminal na pasta da conversa'} action={<Button variant="primary" icon={Plus} busy={opening || list.isPending} onClick={() => void open()}>Abrir terminal</Button>}>
      {list.error ? list.error.message : 'Roda no PC e continua aberto quando você sai desta tela.'}
    </Empty>
  )
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b p-1">
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto" role="group" aria-label="Terminais">{terms.map((term, index) => (
          <span key={term.id} className={cn('flex items-center rounded-lg', term.id === active && 'bg-surface-2')}>
            <button type="button" aria-pressed={term.id === active} className="min-h-8 whitespace-nowrap pl-3 font-mono text-xs pointer-coarse:min-h-11" onClick={() => setCurrent(term.id)}>{termName(term)}</button>
            <IconButton icon={X} label={'Encerrar terminal ' + (index + 1)} className="size-8" onClick={() => void close(term.id)} /></span>))}</div>
        <span id={EXIT_HINT} className="hidden whitespace-nowrap px-1.5 text-xs text-muted pointer-fine:inline"><kbd className="font-mono">F6</kbd> sai do terminal</span>
        <IconButton icon={Plus} label="Abrir outro terminal" busy={opening} onClick={() => void open()} />
      </div>
      <Screen key={active} id={active} pc={pc} device={device} onClosed={() => void list.refetch()} />
    </div>
  )
}

const EXIT_HINT = 'otg-terminal-exit'
/** Leva o foco para o primeiro controle depois do terminal; sem nenhum, volta ao começo da página. */
function leave(host: HTMLElement) {
  const stops = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !host.contains(el) && (el.checkVisibility?.({ visibilityProperty: true }) ?? true))
  ;(stops.find(el => host.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) ?? stops[0])?.focus()
}
const KEYS: [string, string][] = [['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl+C', '\x03'], ['Ctrl+D', '\x04'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C']]

function Screen({ id, pc, device, onClosed }: { id: string; pc: string; device: Device; onClosed(): void }) {
  const host = useRef<HTMLDivElement>(null)
  const write = useRef<(data: string) => void>(() => {})
  const closed = useRef(onClosed)
  useEffect(() => { closed.current = onClosed }, [onClosed])
  useEffect(() => {
    const element = host.current
    if (!element) return
    const css = getComputedStyle(document.documentElement)
    // O xterm não entende oklch(): o canvas converte para rgb.
    const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const palette = () => {
      const probe = document.createElement('span')
      // Com movimento reduzido toda troca de cor vira uma transição de 0,01 ms, e a leitura traria a cor de antes dela.
      probe.style.setProperty('transition', 'none', 'important')
      element.append(probe)
      const color = (name: string) => {
        probe.style.color = 'var(' + name + ')'
        if (!pixel) return '#888888'
        pixel.clearRect(0, 0, 1, 1); pixel.fillStyle = getComputedStyle(probe).color; pixel.fillRect(0, 0, 1, 1)
        return '#' + [...pixel.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join('')
      }
      // As 16 cores do terminal vêm dos tokens, que dão leitura AA sobre o fundo nos dois temas: o verde e o azul padrão
      // do xterm ficavam em 3,3:1 no tema claro. "Preto" e "branco" viram o texto secundário e o principal.
      // Sobre um fundo colorido (a barra de um programa, preto no verde) quem garante a leitura é o minimumContrastRatio.
      const ansi = { black: color('--muted'), red: color('--danger'), green: color('--tok-str'), yellow: color('--warn'), blue: color('--busy'), magenta: color('--tok-key'), cyan: color('--accent'), white: color('--text') }
      const theme = { background: color('--bg'), foreground: color('--text'), cursor: color('--accent'), cursorAccent: color('--bg'), selectionBackground: color('--border-strong'),
        ...ansi, brightBlack: ansi.black, brightRed: ansi.red, brightGreen: ansi.green, brightYellow: ansi.yellow, brightBlue: ansi.blue, brightMagenta: ansi.magenta, brightCyan: ansi.cyan, brightWhite: ansi.white }
      probe.remove()
      return theme
    }
    const fit = new FitAddon()
    const terminal = withAdoptedStyles(() => {
      const created = new Terminal({ fontFamily: css.getPropertyValue('--font-mono') || 'monospace', fontSize: 13, lineHeight: 1.2, theme: palette(), minimumContrastRatio: 4.5, scrollback: 5000, cursorBlink: !window.matchMedia('(prefers-reduced-motion: reduce)').matches, screenReaderMode: false })
      created.loadAddon(fit)
      created.open(element)
      return created
    })
    // O tema pode mudar com o terminal aberto (o sistema escurece à noite, a pessoa troca em Ajustes): as cores acompanham.
    const repaint = () => { terminal.options.theme = palette() }
    const scheme = window.matchMedia('(prefers-color-scheme: dark)')
    scheme.addEventListener('change', repaint)
    const themed = new MutationObserver(repaint)
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    // O Tab é do programa que roda no terminal (completa comandos), então a saída pelo teclado é o F6.
    terminal.attachCustomKeyEventHandler(event => {
      if (event.key !== 'F6') return true
      if (event.type === 'keydown') { event.preventDefault(); leave(element) }
      return false
    })
    const send = (body: object) => withElevation(() => request(device, 'terminal', { id, ...body }))
    // Envia em ordem: cada bloco espera o anterior, juntando o que foi digitado no intervalo.
    let pending = ''
    let sending = false
    const pump = async () => {
      if (sending) return
      sending = true
      while (pending) { const data = pending; pending = ''; try { await send({ action: 'input', data: bytesToBase64(new TextEncoder().encode(data)) }) } catch (error) { toast(errorText(error), 'error'); pending = ''; break } }
      sending = false
    }
    write.current = data => { pending += data; void pump(); terminal.focus() }
    const typed = terminal.onData(data => { pending += data; void pump() })
    let position: number | undefined
    const early: { offset: number; bytes: Uint8Array }[] = []
    const show = (offset: number, bytes: Uint8Array) => {
      if (position === undefined) { early.push({ offset, bytes }); return }
      if (offset > position) { void restore(); return }
      const fresh = bytes.subarray(position - offset)
      if (fresh.length) { terminal.write(fresh); position += fresh.length }
    }
    const restore = async () => {
      position = undefined
      try {
        const snapshot = await send({ action: 'snapshot' }) as { data?: string; offset?: number }
        const bytes = base64ToBytes(snapshot.data ?? '')
        terminal.reset(); terminal.write(bytes)
        position = snapshot.offset ?? bytes.length
        for (const item of early.splice(0)) show(item.offset, item.bytes)
      } catch (error) { toast(errorText(error), 'error') }
    }
    const off = liveFor(pc)?.on(event => {
      if (event.type === 'terminal' && event.id === id) show(event.offset, base64ToBytes(event.data))
      if (event.type === 'terminal.closed' && event.id === id) { terminal.write('\r\n[terminal encerrado]\r\n'); closed.current() }
    })
    let size = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const resize = () => {
      fit.fit()
      const next = terminal.cols + 'x' + terminal.rows
      if (next === size) return
      size = next
      clearTimeout(timer)
      timer = setTimeout(() => void send({ action: 'resize', cols: terminal.cols, rows: terminal.rows }).catch(() => {}), 150)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    void restore()
    terminal.focus()
    return () => { off?.(); typed.dispose(); observer.disconnect(); themed.disconnect(); scheme.removeEventListener('change', repaint); clearTimeout(timer); terminal.dispose() }
  }, [device, id, pc])
  return (
    <>
      <div ref={host} role="group" aria-label="Terminal" aria-describedby={EXIT_HINT} className="min-h-0 flex-1 overflow-hidden p-2 focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-accent" />
      <div className="hidden gap-1 overflow-x-auto border-t p-1 pointer-coarse:flex">{KEYS.map(([label, data]) => <Button key={label} size="sm" className="font-mono" onClick={() => write.current(data)}>{label}</Button>)}</div>
    </>
  )
}
