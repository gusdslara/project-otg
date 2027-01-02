import { LoaderCircle, Mic, MicOff, RotateCcw, Square, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useAwake } from '@/lib/awake'
import { dictationVia, insertSpoken, recordReady, startDictation, type Dictation, type DictationState } from '@/lib/dictation'
import { rememberSpoken } from '@/lib/spokenText'
import { tr, useT } from '@/lib/i18n'
import { tell } from '@/lib/native'
import type { Capability, Device } from '@/lib/types'
import { cn } from '@/lib/utils'
import { IconButton } from './ui/button'

/**
 * Microfone de ditado para qualquer campo de texto: mensagem, resposta, card, comentário e comando.
 * A fala entra onde está o cursor, sem apagar o que já foi escrito, e fica no campo para revisar antes de enviar.
 *
 *   const field = useRef<HTMLTextAreaElement>(null)
 *   <Textarea ref={field} value={text} onChange={event => setText(event.target.value)} />
 *   <MicButton field={field} value={text} onChange={setText} device={device} transcription={pcCapability(inventory, 'transcription')} />
 *
 * No app Android usa o ditado do aparelho; no navegador, o reconhecimento de fala em pt-BR; sem nenhum dos dois,
 * ou quando eles não servem, grava e pede a transcrição à máquina (por isso device e transcription). Sem caminho possível,
 * o botão aparece desligado com o motivo. Os estados "Abrindo o microfone…", "Ouvindo…", "Transcrevendo…" e o erro aparecem ao lado do botão.
 *
 * A escuta só para quando a pessoa manda, depois de um silêncio longo (com aviso antes) ou por uma falha sem contorno; veja lib/dictation.ts.
 * Uma gravação que não pôde ser transcrita fica guardada, e o botão passa a tentar de novo.
 *
 * Passe disabled enquanto o texto é enviado: a escuta em curso termina ali e o que ela ainda entender é ignorado,
 * para a fala não voltar ao campo que acabou de ser limpo (e ser enviada de novo).
 */
export function MicButton({ field, value, onChange, device, transcription, disabled, className }: {
  field: RefObject<HTMLTextAreaElement | HTMLInputElement | null>
  value: string
  onChange(value: string): void
  /** Máquina que transcreve quando o aparelho não tem ditado próprio. */
  device?: Device
  transcription?: Capability
  disabled?: boolean
  className?: string
}) {
  const t = useT()
  const [state, setState] = useState<DictationState>('idle')
  /** O motivo do erro; ouvindo, o aviso que toma o lugar de "Ouvindo…"; parado, por que a escuta parou sozinha. */
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState<(() => void) | null>(null)
  const running = useRef<Dictation | null>(null)
  /** Trecho ditado nesta rodada: onde começa no campo, o que já foi escrito ali, a fala inteira de onde ele saiu e quanto dela não muda mais. */
  const spoken = useRef<{ start: number; text: string; full: string; fixed: number } | null>(null)
  /** Quanto do começo da fala a pessoa já tomou para si ao mexer no texto: isso não é escrito de novo. */
  const taken = useRef(0)
  const caret = useRef<number | null>(null)
  /** O que foi escrito e o campo ainda não mostra: dois textos podem chegar antes de a tela ser refeita. */
  const unseen = useRef<{ from: string; to: string } | null>(null)
  const support = dictationVia({ device, transcription })
  const pc = useRef({ device, transcription })
  useLayoutEffect(() => { pc.current = { device, transcription } }, [device, transcription])
  // Um ditado dura minutos: o texto vai para quem cuida do campo agora, não para quem cuidava quando ele começou.
  const change = useRef(onChange)
  useLayoutEffect(() => { change.current = onChange }, [onChange])

  // O campo é controlado: o cursor só pode ser reposto depois de o valor novo chegar a ele.
  useLayoutEffect(() => { unseen.current = null }, [value])
  useEffect(() => {
    if (caret.current === null) return
    field.current?.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [field, value])
  useEffect(() => () => running.current?.cancel(), [])
  // No mesmo commit em que o campo é limpo, antes de qualquer resultado atrasado do reconhecedor chegar.
  useLayoutEffect(() => { if (disabled) { running.current?.cancel(); running.current = spoken.current = unseen.current = null } }, [disabled])
  useAwake(state === 'listening')

  const write = (full: string, final: boolean, fixed = 0) => {
    // Um final vazio só encerra a rodada: o que já entrou no campo fica.
    if (!full.trim()) { if (final) spoken.current = null; return }
    const input = field.current
    const shown = input?.value ?? value
    const behind = unseen.current?.from === shown ? unseen.current : null
    const current = behind?.to ?? shown
    const last = spoken.current
    // Se a pessoa mexeu no trecho ditado, o texto novo entra no cursor em vez de sobrescrever o que ela digitou.
    const kept = last && current.slice(last.start, last.start + last.text.length) === last.text
    if (last && !kept) {
      // Nada novo foi dito desde que ela mexeu.
      if (full === last.full) { if (final) spoken.current = null; return }
      // Numa fala longa o campo já tem minutos de texto corrigido: só entra o que veio depois.
      taken.current = Math.max(taken.current, last.fixed)
    }
    const text = full.slice(taken.current)
    if (!text.trim()) { if (final) spoken.current = null; return }
    // Num campo que ninguém tocou ainda, com texto guardado ou de um card, o navegador põe o cursor no começo: a fala entra no fim.
    const untouched = input && input !== document.activeElement && !input.selectionStart && !input.selectionEnd
    const at = (side: 'selectionStart' | 'selectionEnd') => (behind ? caret.current : untouched ? null : input?.[side]) ?? current.length
    const start = kept ? last.start : at('selectionStart')
    const end = kept ? last.start + last.text.length : at('selectionEnd')
    const next = insertSpoken(current, start, end, text)
    spoken.current = final ? null : { start, text: next.inserted, full, fixed }
    if (next.value === current) input?.setSelectionRange(next.caret, next.caret)
    else { caret.current = next.caret; unseen.current = { from: shown, to: next.value }; change.current(next.value) }
  }
  const start = () => {
    // Sem ditado, o botão continua tocável para mostrar o motivo (uma dica de botão desativado não aparece no toque).
    // Por isso, e para não perder o foco do teclado enquanto transcreve, ele usa aria-disabled em vez de disabled.
    if (!support.via) { setState('error'); setMessage(support.reason); return }
    setMessage(''); setRetry(null)
    spoken.current = unseen.current = null
    taken.current = 0
    running.current = startDictation(support.via, {
      onPartial: (text, fixed) => write(text, false, fixed),
      onFinal: (text, fixed) => { rememberSpoken(text); write(text, true, fixed); tell('haptic', 'success') },
      onState: (next, reason = next === 'error' ? tr('O ditado falhou.') : '', again) => {
        setState(next); setMessage(reason); setRetry(() => again ?? null)
        if (next === 'error') {
          // O que já foi ouvido fica no campo, e continua sendo fala.
          rememberSpoken(spoken.current?.full ?? '')
          if (!again) spoken.current = null
          tell('haptic', 'error')
        }
        if (next === 'idle' || next === 'error' && !again) running.current = null
      },
    }, device, {
      get fallback() { return recordReady(pc.current) ? pc.current.device : undefined },
      get missing() { return pc.current.transcription?.ready === false ? pc.current.transcription.reason : null },
    })
  }
  const listening = state === 'listening' || state === 'starting'
  const label = retry ? t('Transcrever de novo') : !support.via ? t('Ditado indisponível: {{reason}}', { reason: support.reason }) : listening ? t('Parar o ditado') : state === 'transcribing' ? t('Transcrevendo') : t('Ditar')
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)}>
      <IconButton icon={retry ? RotateCcw : !support.via || state === 'error' ? MicOff : listening ? Square : state === 'transcribing' ? LoaderCircle : Mic} label={label} aria-pressed={listening}
        disabled={disabled} aria-disabled={!support.via && !retry || state === 'transcribing' || undefined} data-tone={listening ? 'danger' : undefined} data-state={state} data-note={message ? '' : undefined}
        variant={listening ? 'outline' : 'ghost'} className={cn(listening && 'border-tone bg-tone-soft text-tone-ink hover:bg-tone-soft', state === 'transcribing' && '[&_svg]:animate-spin')}
        onClick={() => { if (retry) retry(); else if (listening) running.current?.stop(); else if (state !== 'transcribing') start() }} />
      <span role="status" className={cn('min-w-0 text-xs', state === 'error' ? 'wrap-anywhere text-danger' : message ? 'wrap-anywhere text-muted' : 'truncate text-muted')}>
        {state === 'starting' ? t('Abrindo o microfone…') : listening ? message || t('Ouvindo…') : state === 'transcribing' ? t('Transcrevendo…') : message}
      </span>
      {retry ? <IconButton icon={X} label={t('Descartar a gravação')} variant="ghost" onClick={() => { running.current?.cancel(); running.current = spoken.current = null }} /> : null}
    </span>
  )
}
