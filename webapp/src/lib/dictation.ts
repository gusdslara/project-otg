import { startRecording } from '@/features/chat/recorder'
import { sendFile } from '@/features/uploads/uploads'
import { ApiError, errorText, request } from './api'
import { can, native, onDictation, tell } from './native'
import type { Capability, Device } from './types'
import { uuid } from './utils'

/**
 * Ditado: transforma fala em texto por um de três caminhos, nesta ordem.
 * - native: dentro do app Android, pelo reconhecedor do aparelho (OtgNative.dictate);
 * - speech: SpeechRecognition do navegador, em pt-BR, com texto parcial enquanto a pessoa fala;
 * - record: grava o áudio e pede a transcrição ao PC (POST /v1/transcribe).
 */
export type DictationVia = 'native' | 'speech' | 'record'
export type DictationState = 'idle' | 'listening' | 'transcribing' | 'error'
export interface DictationHandlers {
  /** Texto reconhecido até agora; substitui o parcial anterior. */
  onPartial(text: string): void
  /** Texto definitivo. Vazio quando nada foi entendido. */
  onFinal(text: string): void
  onState(state: DictationState, error?: string): void
}
export interface Dictation { /** Para de ouvir e entrega o que entendeu. */ stop(): void; /** Desiste sem entregar nada. */ cancel(): void }

interface SpeechResult { isFinal: boolean; 0: { transcript: string } }
interface SpeechEvent { resultIndex: number; results: ArrayLike<SpeechResult> }
interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean
  onresult: ((event: SpeechEvent) => void) | null; onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null
  start(): void; stop(): void; abort(): void
}
const recognition = (): (new () => Recognition) | undefined => {
  const scope = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition
}
const canRecord = () => Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined'

/** Qual caminho este aparelho oferece. Sem nenhum, vem o motivo para a tela mostrar no botão desligado. */
export function dictationVia(options: { device?: Device; transcription?: Capability } = {}): { via: DictationVia } | { via: null; reason: string } {
  if (native() && can('dictate')) return { via: 'native' }
  // Dentro da WebView do app o reconhecedor do navegador não funciona; lá só valem a ponte ou a gravação.
  if (!native() && recognition()) return { via: 'speech' }
  if (!canRecord()) return { via: null, reason: 'Este navegador não tem ditado nem grava áudio.' }
  if (!options.device) return { via: null, reason: 'Nenhum PC ligado para transcrever o áudio.' }
  if (options.transcription && !options.transcription.ready) return { via: null, reason: options.transcription.reason || 'A transcrição não está configurada neste PC.' }
  return { via: 'record' }
}

const speechErrors: Record<string, string> = {
  'not-allowed': 'Microfone bloqueado. Libere o acesso nas permissões do navegador.',
  'service-not-allowed': 'Microfone bloqueado. Libere o acesso nas permissões do navegador.',
  'audio-capture': 'Nenhum microfone encontrado.',
  'no-speech': 'Não ouvi nada. Tente de novo.',
  network: 'Sem conexão para o ditado.',
}

function viaNative(handlers: DictationHandlers): Dictation {
  const id = uuid()
  let open = true
  let off = () => {}
  const end = (state: DictationState, error?: string) => { if (!open) return; open = false; off(); handlers.onState(state, error) }
  off = onDictation(id, event => {
    if (event.state === 'listening') handlers.onState('listening')
    else if (event.state === 'partial') handlers.onPartial(event.text ?? '')
    else if (event.state === 'final') { handlers.onFinal(event.text ?? ''); end('idle') }
    else end('error', event.text || 'Não foi possível ouvir.')
  })
  if (!tell('dictate', id)) end('error', 'O ditado não está disponível nesta versão do app.')
  return {
    // Se o app não devolver o texto final, o botão não fica preso em "ouvindo".
    stop: () => { tell('stopDictation', id); setTimeout(() => end('idle'), 5000) },
    cancel: () => { tell('stopDictation', id); end('idle') },
  }
}

function viaSpeech(handlers: DictationHandlers): Dictation {
  const engine = new (recognition()!)()
  engine.lang = 'pt-BR'; engine.continuous = true; engine.interimResults = true
  let settled = '', heard = '', failed = false, dropped = false
  engine.onresult = event => {
    let interim = ''
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i]!
      if (result.isFinal) settled += result[0].transcript; else interim += result[0].transcript
    }
    heard = settled + interim
    if (!dropped) handlers.onPartial(heard)
  }
  engine.onerror = event => {
    if (event.error === 'aborted' || dropped) return
    failed = true
    handlers.onState('error', speechErrors[event.error] ?? 'O ditado falhou. Tente de novo.')
  }
  engine.onend = () => { if (dropped || failed) return; handlers.onFinal(heard); handlers.onState('idle') }
  try { engine.start(); handlers.onState('listening') } catch { handlers.onState('error', 'O ditado falhou. Tente de novo.') }
  return { stop: () => engine.stop(), cancel: () => { dropped = true; engine.abort(); handlers.onState('idle') } }
}

function viaRecord(handlers: DictationHandlers, device: Device): Dictation {
  const abort = new AbortController()
  const recording = startRecording()
  const fail = (error: unknown) => { if (!abort.signal.aborted) handlers.onState('error', error instanceof ApiError && error.body.setup === true ? 'A transcrição não está configurada neste PC. Ligue em Ajustes.' : errorText(error)) }
  recording.then(() => { if (!abort.signal.aborted) handlers.onState('listening') }, fail)
  return {
    cancel() { abort.abort(); void recording.then(r => r.cancel(), () => {}); handlers.onState('idle') },
    stop() {
      void (async () => {
        const file = await (await recording).stop()
        handlers.onState('transcribing')
        const upload = await sendFile((path, body, options) => request(device, path, body, options), file, { signal: abort.signal })
        const { text } = await request<{ text: string }>(device, 'transcribe', { upload: upload.id }, { signal: abort.signal, timeout: 90_000 })
        if (abort.signal.aborted) return
        handlers.onFinal(String(text ?? ''))
        handlers.onState('idle')
      })().catch(fail)
    },
  }
}

export function startDictation(via: DictationVia, handlers: DictationHandlers, device?: Device): Dictation {
  if (via === 'native') return viaNative(handlers)
  if (via === 'speech') return viaSpeech(handlers)
  if (!device) { handlers.onState('error', 'Nenhum PC ligado para transcrever o áudio.'); return { stop() {}, cancel() {} } }
  return viaRecord(handlers, device)
}

/** Põe o texto falado no lugar de value[start, end), com os espaços que faltarem em volta. */
export function insertSpoken(value: string, start: number, end: number, spoken: string): { value: string; inserted: string; caret: number } {
  const before = value.slice(0, start), after = value.slice(end)
  const text = spoken.trim()
  if (!text) return { value: before + after, inserted: '', caret: before.length }
  const inserted = (before && !/\s$/.test(before) ? ' ' : '') + text + (after && !/^[\s.,;:!?)\]]/.test(after) ? ' ' : '')
  return { value: before + inserted + after, inserted, caret: before.length + inserted.length }
}
