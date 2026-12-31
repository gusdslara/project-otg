import type RFB from '@novnc/novnc'
import { ArrowLeft, ClipboardCopy, ClipboardPaste, Ellipsis, Hand, Keyboard as KeyboardIcon, LogOut, Maximize, Minimize, MonitorDown, MonitorOff, MonitorPlay, MonitorX, MousePointerClick, Power, Scaling, Trash2, Unplug, UserRound, ZoomIn } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useParams } from 'react-router'
import { Origin } from '@/components/Origin'
import { Problem } from '@/components/Problem'
import { Dot, Empty, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui/menu'
import { confirmLight } from '@/features/ops/confirm'
import { runOp } from '@/features/ops/run'
import { attempt, confirmDialog, copy, textDialog, toast } from '@/features/shell/feedback'
import { useMedia } from '@/features/shell/media'
import { NewButton } from '@/features/shell/NewButton'
import { goBack, machinePath } from '@/features/shell/nav'
import { request } from '@/lib/api'
import type { DesktopState } from '@/lib/contract'
import { bytes } from '@/lib/format'
import { msg, tr, useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import type { Device } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice } from '@/live/hooks'
import { useMachine, usePerson, type MachineView } from '@/live/machines'
import { useRead } from '@/live/reads'
import { CLOSED, ending } from './codes'
import { Keyboard } from './Keyboard'
import { COMBOS, CTRL_ALT_DEL, KEY } from './keys'
import { useScreen, type OpenOptions, type Person } from './useScreen'

type Fit = 'fit' | 'real' | 'match'
const FITS: { id: Fit; label: string; hint: string }[] = [
  { id: 'fit', label: msg('Ajustar à janela'), hint: msg('A tela inteira, menor ou maior') },
  { id: 'real', label: msg('Tamanho real'), hint: msg('100%, movendo o que não cabe') },
  { id: 'match', label: msg('Mudar a resolução dela'), hint: msg('A tela remota fica do tamanho desta janela') },
]
const FIT_KEY = 'otg-tela', SLOW_MS = 15_000, WARN_MS = 60_000

/** Avisa um minuto antes de a máquina desligar a tela por falta de uso. */
function useIdle(live: boolean, rest: (limit: number) => number, limit: number) {
  const [left, setLeft] = useState<number>()
  useEffect(() => {
    if (!live) return
    const look = () => { const time = rest(limit); setLeft(time <= WARN_MS ? Math.max(0, Math.ceil(time / 1000)) : undefined) }
    const timer = setInterval(look, 1000)
    return () => { clearInterval(timer); setLeft(undefined) }
  }, [live, rest, limit])
  return left
}
function useFullscreen() {
  const [full, setFull] = useState(false)
  useEffect(() => {
    const look = () => setFull(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', look)
    return () => { document.removeEventListener('fullscreenchange', look); if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}) }
  }, [])
  const toggle = () => attempt(async () => {
    if (document.fullscreenElement) return document.exitFullscreen()
    await document.documentElement.requestFullscreen()
    // Onde o navegador deixa, Esc e Alt Tab vão para a máquina; segurar Esc sai da tela cheia.
    await (navigator as { keyboard?: { lock?(): Promise<void> } }).keyboard?.lock?.().catch(() => {})
  })
  return { full, toggle, able: Boolean(document.fullscreenEnabled) }
}

/** O próximo toque vale como botão direito: quem ouve o mouse é o noVNC, então ele recebe os mesmos eventos de um mouse. */
export function rightClick(canvas: Element, x: number, y: number) {
  const at = { clientX: x, clientY: y, bubbles: true, cancelable: true }
  canvas.dispatchEvent(new MouseEvent('mousemove', at))
  canvas.dispatchEvent(new MouseEvent('mousedown', { ...at, button: 2, buttons: 2 }))
  // Depois de apertar, ele acompanha o mouse pela janela.
  window.dispatchEvent(new MouseEvent('mouseup', { ...at, button: 2, buttons: 0 }))
}

function Desk({ machine, device, state }: { machine: MachineView; device: Device; state: DesktopState }) {
  const t = useT()
  const pc = machine.id
  const me = usePerson().me?.user.id ?? ''
  const { phase, open, again, leave, holder, copied, touch, rest } = useScreen(device)
  const [fit, setFit] = useState<Fit>(() => FITS.find(item => item.id === saved.get(FIT_KEY))?.id ?? 'fit')
  const [moving, setMoving] = useState(false)
  const [right, setRight] = useState(false)
  const [typing, setTyping] = useState(false)
  const [slow, setSlow] = useState(false)
  const [known, setKnown] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const roomy = useMedia('(min-width: 64rem) and (pointer: fine)')
  const { full, toggle, able } = useFullscreen()
  const live = phase.name === 'live'
  const rfb = live ? phase.rfb : undefined
  const idle = useIdle(live, rest, state.idleStopMs)
  const minutes = Math.round(state.idleStopMs / 60_000)
  const ports = state.ports?.map(item => `${item.name} (${item.port})`).join(', ') ?? ''

  useEffect(() => { if (rfb) look(rfb, fit, moving) }, [rfb, fit, moving])
  useEffect(() => { if (rfb) aim(rfb, typing ? field.current : null) }, [rfb, typing])
  useEffect(() => {
    if (phase.name !== 'opening') return
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    return () => { clearTimeout(timer); setSlow(false) }
  }, [phase.name])

  const start = (options: OpenOptions = {}) => { setRight(false); setTyping(false); void open(options) }
  const choose = (next: Fit) => { setFit(next); setMoving(next === 'real' && !roomy); saved.set(FIT_KEY, next) }
  const off = () => attempt(async () => {
    if (!await confirmLight({ title: tr('Desligar a área de trabalho?'), verb: tr('Desligar'), pc, message: tr('O que estiver aberto nela fecha sem salvar.') })) return
    await request(device, 'desktop', { action: 'stop' })
    leave()
  })
  const clipboard = async () => {
    if (state.clipboard) return start({ clipboard: false })
    if (await confirmDialog(tr('Ligar a área de transferência?'), tr('O que for copiado em um lado passa a existir no outro, inclusive senhas. Vale até você sair desta tela.'), tr('Ligar'))) start({ clipboard: true })
  }
  const paste = () => attempt(async () => {
    const text = await navigator.clipboard?.readText?.().catch(() => undefined) ?? await textDialog({ title: tr('Colar na máquina'), label: tr('Texto'), confirm: tr('Enviar') })
    if (!text || !rfb) return
    touch()
    rfb.clipboardPasteFrom(text)
    toast(tr('Enviado. Agora cole lá com Ctrl V.'))
  })
  const combo = (keys: [number, string][]) => { if (!rfb) return; touch(); for (const [symbol, code] of keys) rfb.sendKey(symbol, code, true); for (const [symbol, code] of keys.toReversed()) rfb.sendKey(symbol, code, false) }

  const menu = (
    <Menu label={t('Mais ações da área de trabalho')} trigger={<IconButton icon={Ellipsis} label={t('Mais ações da área de trabalho')} />}>
      {roomy ? null : <><MenuLabel>{t('Tamanho')}</MenuLabel>{fits(t, fit, choose)}<MenuSeparator /></>}
      <MenuLabel>{t('Enviar teclas')}</MenuLabel>
      <MenuItem onSelect={() => { touch(); rfb?.sendCtrlAltDel() }}>{CTRL_ALT_DEL}</MenuItem>
      {COMBOS.map(item => <MenuItem key={item.label} hint={t(item.hint)} onSelect={() => combo(item.keys)}>{item.label}</MenuItem>)}
      <MenuSeparator />
      <MenuItem checked={state.clipboard} hint={state.clipboard ? t('Ligada: o texto copiado passa de um lado para o outro') : t('Desligada: nada copiado passa')} onSelect={() => void clipboard()}>{t('Área de transferência')}</MenuItem>
      {state.clipboard ? <><MenuItem icon={ClipboardPaste} onSelect={() => void paste()}>{t('Colar na máquina')}</MenuItem><MenuItem icon={ClipboardCopy} disabled={!copied} onSelect={() => void copy(copied)}>{t('Copiar o que veio dela')}</MenuItem></> : null}
      <MenuSeparator />
      <MenuItem icon={LogOut} hint={t('O que está aberto continua aberto lá')} onSelect={leave}>{t('Sair da tela')}</MenuItem>
      <MenuItem icon={Power} danger onSelect={() => void off()}>{t('Desligar')}</MenuItem>
    </Menu>
  )

  let cover: ReactNode = null
  if (phase.name === 'opening') cover = <div className="grid gap-4"><p role="status" className="text-center text-sm text-muted">{t('Abrindo a área de trabalho…')}</p><div aria-hidden><Skeletons count={2} /></div>{slow ? <div className="grid justify-items-center gap-2 text-center text-sm text-muted"><p>{t('Está demorando mais que o normal.')}</p><Button onClick={() => void again()}>{t('Tentar de novo')}</Button></div> : null}</div>
  else if (phase.name === 'ended') {
    const { title, text, final } = ending(phase.code, phase.reason, minutes)
    const other = state.viewer && state.viewer.id !== me, self = phase.code === CLOSED.taken && state.viewer?.id === me
    cover = <Empty className="rounded-xl bg-surface" icon={final ? MonitorX : Unplug} title={self ? t('Você já está usando em outro lugar') : title} action={final ? null : <Button variant="primary" onClick={() => start(other ? { take: true } : {})}>{other ? t('Assumir') : self ? t('Abrir aqui') : state.state === 'on' ? t('Reconectar') : t('Ligar')}</Button>}>{text}</Empty>
  } else if (phase.name === 'failed') cover = phase.viewer && phase.viewer.id !== me ? <Busy viewer={phase.viewer} open={start} /> : <Empty icon={MonitorX} title={t('A área de trabalho não abriu')} action={<Button variant="primary" onClick={() => void again()}>{t('Tentar de novo')}</Button>}>{phase.text}</Empty>
  else if (phase.name === 'idle') cover = <Waiting machine={machine} state={state} me={me} open={start} off={() => void off()} />

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col bg-bg', full && 'fixed inset-0 z-50')}>
      <header className="flex shrink-0 items-center gap-2 border-b px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <IconButton icon={ArrowLeft} label={t('Voltar')} data-back="" onClick={() => goBack(machinePath(pc))} />
        <div className="@container min-w-0 flex-1"><h1 className="truncate text-base">{t('Área de trabalho')}</h1><Origin pc={pc} /></div>
        {live ? <>
          <span className="hidden items-center gap-2 text-sm text-muted sm:flex"><Dot tone="live" />{t('conectada')}</span>
          {roomy ? <Menu label={t('Tamanho')} trigger={<Button size="sm" icon={Scaling}>{t('Ajustar')}</Button>}>{fits(t, fit, choose)}</Menu> : null}
          {able ? <IconButton icon={full ? Minimize : Maximize} label={full ? t('Sair da tela cheia') : t('Tela cheia')} onClick={() => void toggle()} /> : null}
          {menu}
        </> : null}
        {full ? null : <NewButton />}
      </header>
      {idle !== undefined ? <p role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-warn-soft px-3 py-1.5 text-sm"><span>{t('Sem uso: desliga em {{seconds}} s.', { seconds: idle })}</span><Button size="sm" onClick={() => { touch(); rfb?.sendKey(KEY.shift, 'ShiftLeft') }}>{t('Continuar usando')}</Button></p> : null}
      {live && ports && ports !== known ? <p role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-warn-soft px-3 py-1.5 text-sm"><span className="min-w-0 break-words">{t('Programas abertos nesta tela escutam na rede: {{list}}. Se não for de propósito, feche-os.', { list: ports })}</span><Button size="sm" onClick={() => setKnown(ports)}>{t('Entendi')}</Button></p> : null}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {phase.name === 'ended' && phase.shot ? <img src={phase.shot} alt="" className="absolute inset-0 size-full object-contain opacity-30" /> : null}
        <div ref={holder} data-tela={phase.name} role="application" aria-label={t('Tela de {{name}}', { name: machine.name })} className={cn('absolute inset-0', !live && 'invisible')}
          onPointerMoveCapture={touch} onPointerDownCapture={touch} onKeyDownCapture={touch} onWheelCapture={touch} onTouchMoveCapture={touch} />
        {/* No clique, e não ao soltar o dedo: ele é o último evento de um toque, e um anterior deixaria o resto cair na tela como botão esquerdo. */}
        {right && live ? <div data-direito="" className="absolute inset-0 cursor-context-menu touch-none" onClick={event => { const canvas = holder.current?.querySelector('canvas'); if (canvas) { touch(); rightClick(canvas, event.clientX, event.clientY) } setRight(false) }} /> : null}
        {cover ? <div className="absolute inset-0 grid content-center overflow-y-auto p-4">{cover}</div> : null}
      </div>
      {rfb && typing ? <Keyboard rfb={rfb} field={field} onUse={touch} /> : null}
      {live && !roomy ? (
        <div className="flex shrink-0 gap-1.5 overflow-x-auto border-t px-2 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]" role="toolbar" aria-label={t('Controles da tela')}>
          <Tool icon={KeyboardIcon} on={typing} onClick={() => setTyping(!typing)}>{t('Teclado')}</Tool>
          <Tool icon={MousePointerClick} on={right} onClick={() => setRight(!right)}>{t('Direito')}</Tool>
          <Tool icon={ZoomIn} on={fit === 'real'} onClick={() => choose(fit === 'real' ? 'fit' : 'real')}>{fit === 'real' ? '100%' : t('Zoom')}</Tool>
          {fit === 'real' ? <Tool icon={Hand} on={moving} onClick={() => setMoving(!moving)}>{t('Mover')}</Tool> : null}
          <Button size="sm" icon={LogOut} className="ml-auto" onClick={leave}>{t('Sair')}</Button>
        </div>
      ) : live ? <p className="flex shrink-0 flex-wrap justify-between gap-x-6 border-t px-3 py-1.5 text-xs text-muted"><span>{t('Só você está vendo. Desliga depois de {{minutes}} min sem uso.', { minutes })}</span><span>{state.clipboard ? t('Área de transferência: ligada') : t('Área de transferência: desligada')}</span></p> : null}
    </div>
  )
}
const fits = (t: ReturnType<typeof useT>, fit: Fit, choose: (next: Fit) => void) => FITS.map(item => <MenuItem key={item.id} checked={fit === item.id} hint={t(item.hint)} onSelect={() => choose(item.id)}>{t(item.label)}</MenuItem>)
const Tool = ({ icon, on, onClick, children }: { icon: typeof Hand; on: boolean; onClick(): void; children: ReactNode }) => <Button size="sm" icon={icon} variant={on ? 'tonal' : 'outline'} aria-pressed={on} onClick={onClick}>{children}</Button>

/** Com o teclado do celular aberto, um toque na tela remota não tira o foco dele. */
function aim(rfb: RFB, field: HTMLElement | null) {
  rfb.focusOnClick = !field
  if (field) field.focus(); else rfb.focus({ preventScroll: true })
}
/** noVNC guarda o jeito de mostrar em propriedades do objeto dele. */
function look(rfb: RFB, fit: Fit, moving: boolean) {
  rfb.resizeSession = fit === 'match'
  rfb.clipViewport = fit === 'real'
  rfb.scaleViewport = fit !== 'real'
  rfb.dragViewport = fit === 'real' && moving
}

const Busy = ({ viewer, open }: { viewer: Person; open(options?: OpenOptions): void }) => {
  const t = useT()
  return <Empty icon={UserRound} title={t('{{name}} está usando agora', { name: viewer.name })} action={<Button variant="primary" onClick={() => open({ take: true })}>{t('Assumir')}</Button>}>{t('Assumir encerra a conexão de {{name}}. O que está aberto continua aberto.', { name: viewer.name })}</Empty>
}

/** Antes de abrir: falta instalar, está desligada, ou outra pessoa está usando. */
function Waiting({ machine, state, me, open, off }: { machine: MachineView; state: DesktopState; me: string; open(options?: OpenOptions): void; off(): void }) {
  const t = useT()
  const feature = machine.features?.desktop
  const manage = machine.can.includes('system.manage')
  const { install, viewer } = state
  const reason = feature && !feature.ready && feature.reason ? t(feature.reason) : ''
  if (state.state === 'missing') {
    const swap = machine.metrics?.swap
    return (
      <Empty icon={install ? MonitorDown : MonitorOff} title={install ? t('{{name}} ainda não tem área de trabalho', { name: machine.name }) : t('Sem área de trabalho em {{name}}', { name: machine.name })}
        action={!install ? null : manage ? <Button variant="primary" onClick={() => void runOp(machine, 'desktop.install')}>{t('Instalar')}</Button> : <span className="text-sm">{t('Peça a quem administra esta máquina.')}</span>}>
        {[reason, install?.downloadBytes ? t('Baixa {{size}}.', { size: bytes(install.downloadBytes) }) : '', install?.ramBytes ? t('Usa cerca de {{size}} de memória ligada.', { size: bytes(install.ramBytes) }) : '',
          install && swap && 'value' in swap && swap.value.total === 0 ? t('Esta máquina não tem swap: crie antes, para a memória não acabar.') : ''].filter(Boolean).join(' ')}
      </Empty>
    )
  }
  // Travada no host.json, ou sem relay: um botão aqui terminaria em recusa.
  if (reason) return <Empty icon={MonitorOff} title={t('A área de trabalho não abre nesta máquina')}>{reason}</Empty>
  if (viewer && viewer.id !== me) return <Busy viewer={viewer} open={open} />
  if (viewer) return <Empty icon={UserRound} title={t('Você já está usando em outro lugar')} action={<Button variant="primary" onClick={() => open()}>{t('Abrir aqui')}</Button>}>{t('Abrir aqui encerra a outra tela. O que está aberto continua aberto.')}</Empty>
  if (state.state === 'on') return <Empty icon={MonitorPlay} title={t('Área de trabalho ligada')} action={<span className="flex flex-wrap justify-center gap-2"><Button variant="primary" onClick={() => open()}>{t('Abrir')}</Button><Button onClick={off}>{t('Desligar')}</Button></span>}>{t('Ninguém está vendo. O que ficou aberto continua lá.')}</Empty>
  if (state.state === 'starting') return <Empty icon={MonitorPlay} title={t('Ligando…')}><span role="status">{t('Outra pessoa acabou de ligar.')}</span></Empty>
  return (
    <Empty icon={MonitorPlay} title={t('Desligada para poupar memória')} action={<span className="flex flex-wrap justify-center gap-2"><Button variant="primary" icon={Power} onClick={() => open()}>{t('Ligar')}</Button>{manage ? <Button variant="ghost" icon={Trash2} onClick={() => void runOp(machine, 'desktop.remove')}>{t('Remover')}</Button> : null}</span>}>
      {t('Liga em alguns segundos e desliga sozinha depois de {{minutes}} min sem uso.', { minutes: Math.round(state.idleStopMs / 60_000) })}
    </Empty>
  )
}

/** A área de trabalho de uma máquina, em tela toda: o estado dela e, ligada, a imagem ao vivo. */
export default function DesktopPage() {
  const t = useT()
  const { pc = '' } = useParams()
  const machine = useMachine(pc)
  const device = useDevice(pc)
  const { data, error, isLoading, refetch } = useRead('GET desktop', pc, 'desktop', 'desktop')
  // Uma queda da máquina não troca a tela por outra: a última imagem fica, com o que fazer.
  if (device && data) return <div className="flex h-full min-h-0 flex-col"><Desk key={pc} machine={machine} device={device} state={data.desktop} /></div>
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]"><IconButton icon={ArrowLeft} label={t('Voltar')} data-back="" onClick={() => goBack(machinePath(pc))} /><div className="@container min-w-0 flex-1"><h1 className="truncate text-base">{t('Área de trabalho')}</h1><Origin pc={pc} /></div><NewButton /></header>
      <div className="grid min-h-0 flex-1 content-center overflow-y-auto p-4">{isLoading ? <Skeletons /> : <Problem error={error} pc={pc} retry={refetch} />}</div>
    </div>
  )
}
