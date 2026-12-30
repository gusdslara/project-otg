import { CircleAlert, Hand, ListPlus, LoaderCircle, MessageCircleQuestionMark, Mic, MicOff, PhoneOff, SlidersHorizontal, VolumeX, Zap, type LucideIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui/menu'
import { activityLabel } from '@/lib/agents'
import { errorText } from '@/lib/api'
import { msg, tr, useT } from '@/lib/i18n'
import { saved, useStore, type Store } from '@/lib/store'
import type { Device, Pending, SessionDetail } from '@/lib/types'
import { cn } from '@/lib/utils'
import type { Aside } from '../../../../shared/slash'
import { deviceIo } from './device'
import { createReader, pieces, plain } from './speakable'
import { createSpoken, type SpokenState } from './spoken'

/** O que fazer com o que a pessoa diz enquanto a IA trabalha. */
export type While = 'wait' | 'interrupt' | 'aside'
const WHILE: { id: While; icon: LucideIcon; label: string; hint: string }[] = [
  { id: 'wait', icon: ListPlus, label: msg('Esperar a vez'), hint: msg('Entra na fila e a IA lê quando terminar o que faz.') },
  { id: 'interrupt', icon: Zap, label: msg('Interromper'), hint: msg('A IA para o que faz e lê na hora.') },
  { id: 'aside', icon: MessageCircleQuestionMark, label: msg('Perguntar à parte'), hint: msg('A IA continua o trabalho e responde por fora.') },
]
const VOICES = 10, KEY = 'otg-spoken'
const kept = (): { during: While; voice: number } => {
  try {
    const { during, voice } = JSON.parse(saved.get(KEY) ?? '{}') as { during?: While; voice?: number }
    return { during: WHILE.some(item => item.id === during) ? during! : 'wait', voice: Number.isInteger(voice) && voice! >= 0 && voice! < VOICES ? voice! : 0 }
  } catch { return { during: 'wait', voice: 0 } }
}

/** O que dizer quando a IA para e espera a pessoa. A resposta é dada na tela: uma palavra mal ouvida não autoriza nada. */
const asks = (item: Pending) => item.kind === 'permission' ? tr('A IA pede uma permissão. Responda na tela.')
  : tr('A IA tem uma pergunta. Responda na tela.') + ' ' + plain(item.questions?.[0]?.question ?? item.title ?? '')

/** As barras seguem o som do microfone sem passar pelo React: são trinta mudanças por segundo. */
function Meter({ level, on }: { level: Store<number>; on: boolean }) {
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const past = Array<number>(15).fill(0)
    const paint = () => {
      past.push(on ? level.get() : 0); past.shift()
      const bars = box.current?.children
      // Do meio para as pontas, a voz mais nova no centro.
      if (bars) for (let index = 0; index < bars.length; index++) (bars[index] as HTMLElement).style.transform = `scaleY(${Math.max(0.12, past[past.length - 1 - Math.abs(index - 7) * 2] ?? 0)})`
    }
    paint()
    return level.subscribe(paint)
  }, [level, on])
  return <span ref={box} aria-hidden className="flex h-8 shrink-0 items-center gap-[3px]">{Array.from({ length: 15 }, (_, index) => <span key={index} className={cn('h-full w-[3px] rounded-full transition-transform duration-75 motion-reduce:transition-none', on ? 'bg-accent' : 'bg-line-strong')} />)}</span>
}

const phase = (state: SpokenState, data: Pick<SessionDetail, 'running' | 'activity' | 'pending'>): { text: string; hint?: string; icon?: LucideIcon; turning?: boolean } =>
  state.mic === 'opening' ? { text: tr('Abrindo o microfone…'), icon: LoaderCircle, turning: true }
  : state.mic === 'failed' ? { text: tr('Sem microfone'), icon: MicOff }
  : state.hearing ? { text: tr('Ouvindo você…') }
  : state.understanding ? { text: tr('Entendendo…'), icon: LoaderCircle, turning: true }
  : state.saying ? { text: tr('Falando'), hint: tr('Fale por cima para interromper.') }
  : data.pending.length ? { text: tr('A IA espera você na tela'), icon: Hand }
  : data.running ? { text: data.activity ? activityLabel(data.activity) : tr('Em andamento…'), icon: LoaderCircle, turning: true }
  : state.mic === 'muted' ? { text: tr('Microfone desligado'), icon: MicOff }
  : { text: tr('Pode falar') }

/** A conversa falada, encaixada acima do campo: a conversa escrita continua à vista e tudo o que é dito aparece nela. */
export function SpokenPanel({ ears, mouth, sound, data, asides, onSend, onAside, onLost, onClose }: {
  ears: Device; mouth?: Device; /** Aberto no toque que abriu a conversa. */ sound: AudioContext | null
  data: SessionDetail; asides: readonly Aside[]
  onSend(text: string, now: boolean): Promise<void>
  /** Sem isto a máquina não responde por fora. Devolve o id da pergunta. */
  onAside?(text: string): Promise<string>
  /** O que foi dito e não pôde ser enviado vai para o campo. */
  onLost(text: string): void; onClose(): void
}) {
  const t = useT(), [choice, setChoice] = useState(kept), asked = useRef(new Set<string>()), told = useRef(new Set(data.pending.map(item => item.id)))
  // Trocar de máquina ou de tela não recomeça a conversa falada: o que muda é lido na hora de usar.
  const now = useRef({ choice, onSend, onAside, onLost, running: data.running })
  useLayoutEffect(() => { now.current = { choice, onSend, onAside, onLost, running: data.running } })
  const [reader] = useState(() => createReader(data.messages, data.draft, { more: tr('O resto está na tela.'), onScreen: tr('A resposta está na tela.') }))
  const [spoken, setSpoken] = useState<ReturnType<typeof createSpoken> | null>(null)
  useEffect(() => {
    const made = createSpoken({
      ...deviceIo({ ears, mouth, sound, voice: () => now.current.choice.voice }),
      why: errorText, hushed: () => reader.skip(),
      async send(text) {
        const { choice, running, onAside, onSend, onLost } = now.current
        try {
          if (running && choice.during === 'aside' && onAside) asked.current.add(await onAside(text))
          else await onSend(text, running && choice.during === 'interrupt')
        } catch (error) { onLost(text); throw error }
      },
    })
    setSpoken(made)
    void made.start()
    return () => made.close()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a conversa falada dura o painel inteiro
  }, [ears.id, mouth?.id, sound])
  // A tela do celular apagaria no meio da conversa, e com ela o microfone.
  useEffect(() => {
    let lock: { release(): Promise<void> } | undefined, gone = false
    const hold = () => { if (document.visibilityState === 'visible') void navigator.wakeLock?.request('screen').then(got => { if (gone) void got.release(); else lock = got }, () => {}) }
    hold()
    document.addEventListener('visibilitychange', hold)
    return () => { gone = true; document.removeEventListener('visibilitychange', hold); void lock?.release().catch(() => {}) }
  }, [])
  useEffect(() => { if (spoken) spoken.say(reader.feed(data.messages, data.draft)) }, [spoken, reader, data.messages, data.draft])
  useEffect(() => {
    if (!spoken) return
    for (const item of data.pending) if (!told.current.has(item.id)) { told.current.add(item.id); spoken.say([asks(item)]) }
  }, [spoken, data.pending])
  useEffect(() => {
    if (!spoken) return
    for (const item of asides) if (item.state !== 'asking' && asked.current.delete(item.id)) spoken.say(item.answer ? pieces(plain(item.answer)).slice(0, 6) : [tr('Não houve resposta para a pergunta à parte.')])
  }, [spoken, asides])
  if (!spoken) return null
  const pick = (part: Partial<typeof choice>) => { const next = { ...choice, ...part }; setChoice(next); saved.set(KEY, JSON.stringify(next)) }
  const during = WHILE.filter(item => item.id !== 'aside' || onAside)
  return <Shown {...{ spoken, data, onClose }} settings={
    <Menu align="end" label={t('Ajustes da conversa por voz')} trigger={<IconButton icon={SlidersHorizontal} label={t('Ajustes da conversa por voz')} />}>
      <MenuLabel>{t('Se eu falar com a IA trabalhando')}</MenuLabel>
      {during.map(item => <MenuItem key={item.id} icon={item.icon} hint={t(item.hint)} checked={(during.some(one => one.id === choice.during) ? choice.during : 'wait') === item.id} onSelect={() => pick({ during: item.id })}>{t(item.label)}</MenuItem>)}
      {mouth ? <><MenuSeparator /><MenuLabel>{t('Voz da IA')}</MenuLabel>
        <div className="grid grid-cols-5">{Array.from({ length: VOICES }, (_, index) => <MenuItem key={index} checked={choice.voice === index} onSelect={() => { pick({ voice: index }); spoken.skip(); spoken.say([tr('Esta é a voz {{number}}.', { number: index + 1 })]) }}>{index + 1}</MenuItem>)}</div></> : null}
    </Menu>} />
}

function Shown({ spoken, data, settings, onClose }: { spoken: ReturnType<typeof createSpoken>; data: SessionDetail; settings: React.ReactNode; onClose(): void }) {
  const t = useT(), state = useStore(spoken.state), said = phase(state, data), Icon = said.icon, muted = state.mic === 'muted'
  const under = state.error ?? (state.hearing || state.understanding ? null : state.saying) ?? (state.heard ? t('Você disse: {{text}}', { text: state.heard }) : said.hint ?? t('Fale normalmente. Quando você parar, a mensagem vai.'))
  return (
    <section aria-label={t('Conversa por voz')} data-spoken={state.mic} className="@container animate-pop rounded-2xl border border-accent/40 bg-surface">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 p-2 pl-3.5">
        <Meter level={spoken.level} on={state.mic === 'on'} />
        <div className="min-w-0 flex-1 basis-44 py-0.5">
          <p role="status" className="flex items-center gap-1.5 text-sm font-medium">{Icon ? <Icon aria-hidden className={cn('size-4 shrink-0 text-muted', said.turning && 'animate-spin motion-reduce:animate-none')} /> : null}<span className="min-w-0 truncate">{said.text}</span></p>
          <p className={cn('line-clamp-2 text-xs wrap-anywhere', state.error ? 'text-danger' : 'text-muted')}>{state.error ? <CircleAlert aria-hidden className="mr-1 inline size-3.5 align-text-bottom" /> : null}{under}</p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {state.saying ? <IconButton icon={VolumeX} label={t('Pular a fala')} onClick={spoken.skip} /> : null}
          {state.mic === 'failed' ? <Button size="sm" variant="outline" icon={Mic} onClick={() => void spoken.start()}>{t('Tentar de novo')}</Button>
            : <IconButton icon={muted ? MicOff : Mic} variant={muted ? 'outline' : 'ghost'} aria-pressed={muted} disabled={state.mic === 'opening'} label={muted ? t('Ligar o microfone') : t('Desligar o microfone')} onClick={() => spoken.mute(!muted)} />}
          {settings}
          <Button size="sm" variant="danger" icon={PhoneOff} onClick={onClose}>{t('Encerrar')}</Button>
        </div>
      </div>
    </section>
  )
}
