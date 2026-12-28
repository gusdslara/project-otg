import '@xterm/xterm/css/xterm.css'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Terminal } from '@xterm/xterm'
import { ChevronDown, ChevronUp, KeyRound, Maximize2, RotateCw, X } from 'lucide-react'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { Dialog } from '@/components/ui/dialog'
import { Button, IconButton } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { withAdoptedStyles } from '@/features/chat/cspStyles'
import { attempt, openDialog, toast } from '@/features/shell/feedback'
import { ApiError, errorText, needsPassword } from '@/lib/api'
import type { TerminalOutput, TerminalSize } from '@/lib/contract'
import { msg, tr, useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import type { Device } from '@/lib/types'
import { base64ToBytes, cn, uuid } from '@/lib/utils'
import { confirm, letGo, onConfirmed, outbox, term } from './call'
import { pastedLines, withModifiers } from './model'

/** O que as teclas de atalho pedem a quem cuida das abas. */
export type Shortcut = 'next' | 'previous' | 'new' | 'split-right' | 'split-down' | 'close'
export interface ScreenHandle { focus(): void; search(): void }
type Output = TerminalOutput & { type: string }
const EXIT_HINT = 'otg-terminal-exit'
/** Teclas em 16 ms viram um envio só. */
const BATCH_MS = 16
/** Esperas entre as tentativas de reler a tela, e quantos avisos ela guarda enquanto isso: o que passar daí vem na leitura. */
const RETRY_MS = [1000, 2000, 4000, 8000, 15_000], EARLY = 500
const SIZES = [13, 15, 17, 11]
const FONT = 'otg.terminal.font'
export const fontSize = () => { const size = Number(saved.get(FONT)); return SIZES.includes(size) ? size : SIZES[0]! }

/** Leva o foco para o primeiro controle depois do terminal; sem nenhum, volta ao começo da página. */
function leave(host: HTMLElement) {
  const stops = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !host.contains(el) && (el.checkVisibility?.({ visibilityProperty: true }) ?? true))
  ;(stops.find(el => host.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) ?? stops[0])?.focus()
}
/** Colar várias linhas roda comandos: a pessoa vê o texto e a máquina antes. */
const confirmPaste = (text: string, machine: string) => openDialog(false, (finish, cancel) => (
  <Dialog title={tr('Colar {{lines}} linhas em {{machine}}?', { lines: pastedLines(text), machine })} description={tr('Cada linha roda como um comando assim que chega.')} onClose={cancel} footer={<>
    <Button variant="ghost" onClick={cancel}>{tr('Cancelar')}</Button><Button variant="primary" onClick={() => finish(true)}>{tr('Colar')}</Button></>}>
    <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border bg-bg p-3 font-mono text-xs">{text}</pre>
  </Dialog>
))
const KEYS: [label: string, data: string, name?: string][] = [['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl+C', '\x03'], ['←', '\x1b[D', msg('Seta para a esquerda')], ['→', '\x1b[C', msg('Seta para a direita')], ['↑', '\x1b[A', msg('Seta para cima')], ['↓', '\x1b[B', msg('Seta para baixo')], ['|', '|'], ['/', '/'], ['-', '-'], ['~', '~']]
const ARROWS = KEYS.filter(([, , name]) => name).map(([, data]) => data)
// Nomes de teclas, iguais em todo idioma.
const CTRL = 'Ctrl', ALT = 'Alt', LETTER = 'Aa'

interface Props {
  id: string; pc: string; device: Device
  /** O nome da máquina, para a pergunta de antes de colar. */
  machine: string
  /** A barra de teclas do toque: aqui mesmo, no lugar que a página der, ou nenhuma. */
  keys?: boolean | HTMLElement | null
  onClosed(): void; onShortcut?(shortcut: Shortcut): void; onFocus?(): void
  ref?: Ref<ScreenHandle>
}

/** Um terminal na tela: o mesmo na página de terminais e dentro da conversa. */
export function Screen({ id, pc, device, machine, keys = true, onClosed, onShortcut, onFocus, ref }: Props) {
  const t = useT()
  const host = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const live = useRef<{ type(data: string): void; paste(text: string): void; find(text: string, back?: boolean): void; focus(): void; resize(size: number): void; restore(): void; claim(): void }>(null)
  const handlers = useRef({ onClosed, onShortcut, onFocus, machine })
  useEffect(() => { handlers.current = { onClosed, onShortcut, onFocus, machine } })
  const mods = useRef({ ctrl: false, alt: false })
  const [held, setHeld] = useState({ ctrl: false, alt: false })
  const [locked, setLocked] = useState(false)
  /** A leitura da tela falhou: retry diz que ela volta a tentar sozinha. */
  const [trouble, setTrouble] = useState<{ text: string; retry: boolean }>()
  /** O tamanho é de outra tela que mostra o mesmo terminal. */
  const [shared, setShared] = useState<string>()
  const [searching, setSearching] = useState(false)
  const [size, setSize] = useState(fontSize)
  const hold = (next: { ctrl: boolean; alt: boolean }) => { mods.current = next; setHeld(next) }
  useImperativeHandle(ref, () => ({ focus: () => live.current?.focus(), search: () => setSearching(true) }), [])
  useEffect(() => { if (searching) field.current?.focus() }, [searching])
  useEffect(() => { live.current?.resize(size) }, [size])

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
    const fit = new FitAddon(), search = new SearchAddon()
    const terminal = withAdoptedStyles(() => {
      const created = new Terminal({ fontFamily: css.getPropertyValue('--font-mono') || 'monospace', fontSize: fontSize(), lineHeight: 1.2, theme: palette(), minimumContrastRatio: 4.5, scrollback: 5000, cursorBlink: !window.matchMedia('(prefers-reduced-motion: reduce)').matches, screenReaderMode: false })
      created.loadAddon(fit)
      created.loadAddon(search)
      created.open(element)
      return created
    })
    // Um programa da máquina não escreve na área de transferência de quem olha (OSC 52) nem troca o título da janela (OSC 0, 1 e 2).
    // E as perguntas que um programa faz ao terminal já têm a resposta do tmux: a do xterm chegaria à máquina como se alguém tivesse digitado,
    // uma vez por tela aberta.
    const { parser } = terminal, yes = () => true
    const ignored = [
      ...[52, 0, 1, 2].map(code => parser.registerOscHandler(code, yes)),
      ...[4, 10, 11, 12].map(code => parser.registerOscHandler(code, data => data.split(';').includes('?'))),
      ...[{ final: 'c' }, { prefix: '>', final: 'c' }, { prefix: '=', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' }, { prefix: '>', final: 'q' },
        { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' }, { final: 't' }, { prefix: '?', final: 'u' }].map(code => parser.registerCsiHandler(code, yes)),
      parser.registerDcsHandler({ intermediates: '$', final: 'q' }, yes),
    ]
    // O tema pode mudar com o terminal aberto (o sistema escurece à noite, a pessoa troca em Ajustes): as cores acompanham.
    const repaint = () => { terminal.options.theme = palette() }
    const scheme = window.matchMedia('(prefers-color-scheme: dark)')
    scheme.addEventListener('change', repaint)
    const themed = new MutationObserver(repaint)
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    let stopped = false
    const send = <T,>(body: object) => term<T>(device, { id, ...body }, { ask: false })
    const refused = (error: unknown) => { if (!needsPassword(error)) toast(errorText(error), 'error'); else if (!stopped) setLocked(true) }
    const box = outbox(device, id)
    let batch: ReturnType<typeof setTimeout> | undefined
    const pump = () => { batch = undefined; void box.flush(refused) }
    const type = (data: string) => {
      // Sem a tela à vista, o que se digita rodaria às cegas.
      if (failing) return
      const { ctrl, alt } = mods.current
      if (ctrl || alt) { data = withModifiers(data, mods.current); hold({ ctrl: false, alt: false }) }
      if (foreign) claim()
      box.add(data)
      batch ??= setTimeout(pump, BATCH_MS)
    }
    /** As setas da barra mandam o que as do teclado mandariam: um programa de tela cheia pode ter pedido a outra forma. */
    const press = (data: string) => { type(ARROWS.includes(data) && terminal.modes.applicationCursorKeysMode ? data.replace('[', 'O') : data); terminal.focus() }
    const typed = terminal.onData(type)
    const paste = async (text: string) => {
      if (!text || (pastedLines(text) > 1 && !await confirmPaste(text, handlers.current.machine))) { terminal.focus(); return }
      terminal.paste(text)
      terminal.focus()
    }
    // O xterm cola sozinho; aqui só entra a pergunta quando há mais de uma linha.
    const pasted = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text/plain') ?? ''
      if (pastedLines(text) < 2) return
      event.preventDefault(); event.stopPropagation()
      void paste(text)
    }
    element.addEventListener('paste', pasted, true)
    const focused = () => { handlers.current.onFocus?.(); if (foreign && !opening) claim() }
    element.addEventListener('focusin', focused)
    element.addEventListener('pointerdown', focused)

    const SHORTCUTS: Record<string, Shortcut> = { arrowright: 'next', arrowdown: 'next', arrowleft: 'previous', arrowup: 'previous', t: 'new', d: 'split-right', e: 'split-down', w: 'close' }
    // O Tab é do programa que roda no terminal (completa comandos), então a saída pelo teclado é o F6.
    terminal.attachCustomKeyEventHandler(event => {
      const key = event.key.toLowerCase(), down = event.type === 'keydown'
      if (event.key === 'F6') { if (down) { event.preventDefault(); leave(element) } return false }
      if (event.ctrlKey && event.shiftKey && key === 'f') { if (down) { event.preventDefault(); setSearching(true) } return false }
      const shortcut = event.altKey && event.shiftKey && !event.ctrlKey ? SHORTCUTS[key] : undefined
      if (shortcut && handlers.current.onShortcut) { if (down) { event.preventDefault(); handlers.current.onShortcut(shortcut) } return false }
      return true
    })

    let position: number | undefined, epoch: string | undefined, seen = 0
    let reading = 0, attempt = 0, failing = false, again: ReturnType<typeof setTimeout> | undefined
    let early: Output[] = []
    const show = (event: Output) => {
      if (position === undefined) { early.push(event); if (early.length > EARLY) early.shift(); return }
      const bytes = base64ToBytes(event.data ?? ''), offset = event.offset ?? 0
      // Outra contagem: o OTG da máquina reiniciou, e a posição daqui não quer dizer mais nada. Na 0.3.1, que não manda a época, ela volta para trás.
      if (event.epoch !== epoch || (epoch === undefined && offset < seen)) { void restore(); return }
      seen = offset
      sized(event)
      // A tela inteira, no lugar do que a máquina deixou de mandar: nada do que estava aqui continua valendo.
      if (event.snapshot) { terminal.reset(); terminal.write(bytes); position = offset + bytes.length; return }
      if (offset > position) { void restore(); return }
      const fresh = bytes.subarray(position - offset)
      if (fresh.length) { terminal.write(fresh); position += fresh.length }
    }
    /** Lê a tela como está na máquina. Sem rede, tenta de novo até conseguir. */
    const restore = async () => {
      const mine = ++reading
      clearTimeout(again)
      position = undefined
      try {
        const snapshot = await send<Output>({ action: 'snapshot' })
        if (stopped || mine !== reading) return
        const bytes = base64ToBytes(snapshot.data ?? '')
        if (snapshot.epoch !== epoch) { epoch = snapshot.epoch; size = undefined }
        sized(snapshot)
        terminal.reset(); terminal.write(bytes)
        position = snapshot.offset ?? bytes.length; seen = 0
        attempt = 0; failing = false
        if (opening) { opening = false; observer.observe(element) }
        setLocked(false); setTrouble(undefined)
        const waited = early, last = waited.at(-1)
        early = []
        for (const item of waited) if (item.epoch === epoch) show(item)
        // O último aviso já é de outra contagem: a leitura foi respondida antes de o OTG de lá reiniciar.
        if (last && last.epoch !== epoch) void restore()
      } catch (error) {
        if (stopped || mine !== reading) return
        if (needsPassword(error)) { setLocked(true); return }
        const { status } = error instanceof ApiError ? error : { status: 0 }, retry = status === 0 || status === 429 || status >= 500
        failing = true
        setTrouble({ text: errorText(error), retry })
        if (retry) again = setTimeout(() => void restore(), RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)])
      }
    }

    // Quem decide o tamanho é a tela em uso: a última que abriu, recebeu o foco ou digitou. As outras desenham no tamanho dela.
    const me = uuid().slice(0, 12), visible = () => document.visibilityState !== 'hidden', here = () => navigator.userActivation?.isActive ?? document.hasFocus()
    const room = () => element.clientWidth > 0 && element.clientHeight > 0
    let size: TerminalSize | undefined, foreign = false, claiming = false, round = 0, opening = true, covered = false, last = ''
    let timer: ReturnType<typeof setTimeout> | undefined, asking: Promise<unknown> | undefined
    const settle = () => {
      foreign = !claiming && size?.cols !== undefined && size.screen !== undefined && size.screen !== me
      if (foreign) terminal.resize(size!.cols!, size!.rows!)
      else if (room()) fit.fit()
      setShared(foreign ? size!.cols + ' × ' + size!.rows : undefined)
    }
    const sized = (told: TerminalSize) => {
      if (told.turn === undefined || (told.cols === undefined && !told.free) || (size && size.turn! >= told.turn)) return
      size = told
      if (told.screen !== me) last = ''
      settle()
      // O tamanho não é de ninguém: a tela que está à vista fica com ele.
      if (told.screen === undefined && visible()) claim()
    }
    /** O tamanho daqui passa a valer. */
    const claim = () => {
      if (!room()) return
      const mine = ++round
      claiming = true
      settle()
      last = terminal.cols + 'x' + terminal.rows
      clearTimeout(timer)
      timer = setTimeout(() => {
        const { cols, rows } = terminal
        // A 0.3.1 não diz a vez: lá vale sempre o tamanho daqui.
        asking = send<{ turn?: number }>({ action: 'resize', cols, rows, screen: me }).then(({ turn }) => { if (turn !== undefined && !(size && size.turn! > turn)) size = { cols, rows, screen: me, turn } }, () => { last = '' })
          .then(() => { if (stopped || mine !== round) return; claiming = false; asking = undefined; settle() })
      }, opening ? 0 : 150)
    }
    const measure = () => {
      if (!room()) { covered = true; return }
      // A aba voltou à frente pela mão da pessoa: é aqui que ela vai usar o terminal.
      const back = covered && here()
      covered = false
      if (foreign && !back) return
      settle()
      if (foreign || terminal.cols + 'x' + terminal.rows !== last) claim()
    }
    const release = () => {
      const held = !foreign && last !== ''
      clearTimeout(timer)
      claiming = false; last = ''
      // Um pedido de tamanho a caminho chegaria depois e deixaria como dona uma tela que já saiu.
      if (held) { if (asking) void asking.then(() => letGo(device, id, me)); else letGo(device, id, me) }
    }
    // Guardar o celular no bolso devolve o tamanho a quem ficou; olhar de novo o toma de volta, se ninguém o quis nesse meio-tempo.
    const looked = () => { if (!visible()) release(); else if (!foreign || element.contains(document.activeElement)) claim() }
    document.addEventListener('visibilitychange', looked)
    window.addEventListener('pagehide', release)
    const off = liveFor(pc)?.on(item => {
      const event = item as Output
      if (event.type === 'terminal' && event.id === id) show(event)
      if (event.type === 'terminal.closed' && event.id === id) { terminal.write('\r\n[' + tr('terminal encerrado') + ']\r\n'); handlers.current.onClosed() }
    })
    // A senha foi confirmada de novo: o terminal volta do ponto em que a máquina está, sem perder o que rodou enquanto isso.
    const back = onConfirmed(() => void restore())

    // A rede ou a máquina voltou: relê sem esperar a vez, porque o que passou nesse meio-tempo pode não vir pelos avisos.
    const status = liveFor(pc)?.status
    let link = status?.get().link
    const linked = status?.subscribe(() => { const before = link; link = status.get().link; if (link === 'live' && before !== 'live') void restore() })
    const observer = new ResizeObserver(measure)
    live.current = {
      type: press, claim: () => { claim(); terminal.focus() }, paste: text => void paste(text), focus: () => terminal.focus(), restore: () => void restore(),
      find: (text, back) => { if (back) search.findPrevious(text); else search.findNext(text) },
      resize: next => { if (terminal.options.fontSize !== next) { terminal.options.fontSize = next; measure() } },
    }
    // Quem acabou de abrir ou de trocar de terminal quer usá-lo. Uma tela refeita sozinha não tira o tamanho nem o foco de ninguém.
    const asked = here()
    if (asked) claim()
    void restore()
    if (asked || document.activeElement === document.body) terminal.focus()
    return () => {
      stopped = true; live.current = null
      // O que foi digitado antes de sair ainda vai, em ordem.
      clearTimeout(batch); void box.flush(refused)
      release(); clearTimeout(again); linked?.(); document.removeEventListener('visibilitychange', looked); window.removeEventListener('pagehide', release); element.removeEventListener('pointerdown', focused)
      off?.(); back(); typed.dispose(); for (const item of ignored) item.dispose(); observer.disconnect(); themed.disconnect(); scheme.removeEventListener('change', repaint)
      element.removeEventListener('paste', pasted, true); element.removeEventListener('focusin', focused)
      terminal.dispose()
    }
  }, [device, id, pc])

  const clipboard = () => attempt(async () => {
    const text = await navigator.clipboard.readText().catch(() => { throw new Error(t('O navegador não deixou ler a área de transferência. Use o colar do teclado.')) })
    live.current?.paste(text)
  })
  const bigger = () => { const next = SIZES[(SIZES.indexOf(size) + 1) % SIZES.length]!; saved.set(FONT, String(next)); setSize(next) }
  const find = (back?: boolean) => live.current?.find(field.current?.value ?? '', back)
  const key = 'min-h-8 min-w-9 shrink-0 font-mono pointer-coarse:min-h-11 pointer-coarse:min-w-11'
  const bar = (
    <div role="toolbar" aria-label={t('Teclas do terminal')} data-keys="" className="hidden shrink-0 gap-1 overflow-x-auto border-t p-1 pointer-coarse:flex">
      {KEYS.slice(0, 2).map(([label, data]) => <Button key={label} size="sm" className={key} onClick={() => live.current?.type(data)}>{label}</Button>)}
      <Button size="sm" className={key} aria-pressed={held.ctrl} variant={held.ctrl ? 'primary' : 'outline'} onClick={() => { hold({ ...mods.current, ctrl: !mods.current.ctrl }); live.current?.focus() }}>{CTRL}</Button>
      <Button size="sm" className={key} aria-pressed={held.alt} variant={held.alt ? 'primary' : 'outline'} onClick={() => { hold({ ...mods.current, alt: !mods.current.alt }); live.current?.focus() }}>{ALT}</Button>
      {KEYS.slice(2).map(([label, data, name]) => <Button key={label} size="sm" className={key} aria-label={name ? t(name) : undefined} onClick={() => live.current?.type(data)}>{label}</Button>)}
      <Button size="sm" className={key} onClick={() => void clipboard()}>{t('Colar')}</Button>
      <Button size="sm" className={key} aria-label={t('Tamanho da letra')} onClick={bigger}>{LETTER}</Button>
    </div>
  )
  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-col" data-terminal={id}>
      {searching ? (
        <form role="search" className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-xl border bg-surface p-1 shadow-lift" onSubmit={event => { event.preventDefault(); find() }}
          onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setSearching(false); live.current?.focus() } }}>
          <input ref={field} type="search" aria-label={t('Buscar no terminal')} placeholder={t('Buscar no terminal')} className="field h-8 w-40 text-sm" onChange={() => find()} />
          <IconButton icon={ChevronUp} label={t('Anterior')} className="size-8" onClick={() => find(true)} />
          <IconButton icon={ChevronDown} label={t('Próximo')} className="size-8" onClick={() => find()} />
          <IconButton icon={X} label={t('Fechar a busca')} className="size-8" onClick={() => { setSearching(false); live.current?.focus() }} />
        </form>
      ) : null}
      {shared ? (
        <div role="status" className="@container flex shrink-0 items-center justify-between gap-2 border-b bg-surface-2 px-3 py-1 text-xs text-muted">
          <span className="min-w-0 truncate" title={t('No tamanho de outra tela: {{size}}', { size: shared })}>{t('No tamanho de outra tela: {{size}}', { size: shared })}</span>
          {/* Em uma divisão estreita fica só o ícone, com o nome para quem lê a tela. */}
          <Button size="sm" icon={Maximize2} title={t('Usar o tamanho desta tela')} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => live.current?.claim()}><span className="sr-only @sm:not-sr-only">{t('Usar o tamanho desta tela')}</span></Button>
        </div>
      ) : null}
      <div ref={host} role="group" aria-label={t('Terminal')} aria-describedby={EXIT_HINT} className={cn('min-h-0 flex-1 p-2', shared ? 'overflow-auto' : 'overflow-hidden', 'focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-accent', (locked || trouble) && 'opacity-40')} />
      {locked ? (
        <div role="alert" className="absolute inset-x-3 top-1/3 z-10 mx-auto grid max-w-sm gap-3 rounded-xl border bg-surface p-4 text-center shadow-lift">
          <p className="text-sm">{t('O acesso ao terminal venceu. Ele continua aberto na máquina e volta de onde está.')}</p>
          <Button variant="primary" icon={KeyRound} onClick={() => void attempt(async () => { if (await confirm(device)) live.current?.restore() })}>{t('Confirmar senha')}</Button>
        </div>
      ) : null}
      {trouble && !locked ? (
        <div role="alert" className="absolute inset-x-3 top-1/3 z-10 mx-auto grid max-w-sm gap-3 rounded-xl border bg-surface p-4 text-center shadow-lift">
          <p className="text-sm">{trouble.retry ? <><strong className="block font-medium">{t('Reconectando…')}</strong>{t('O que for digitado agora não chega à máquina.')}</> : trouble.text}</p>
          <Button variant="primary" icon={RotateCw} onClick={() => live.current?.restore()}>{t('Tentar de novo')}</Button>
        </div>
      ) : null}
      {keys === true ? bar : keys ? createPortal(bar, keys) : null}
    </div>
  )
}
export const ExitHint = () => { const t = useT(); return <span id={EXIT_HINT} className="hidden whitespace-nowrap px-1.5 text-xs text-muted pointer-fine:inline"><kbd className="font-mono">F6</kbd> {t('sai do terminal')}</span> }
