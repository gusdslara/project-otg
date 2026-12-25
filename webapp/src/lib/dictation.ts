import { startRecording } from '@/features/chat/recorder'
import { sendFile } from '@/features/uploads/uploads'
import { ApiError, errorText, request } from './api'
import { can, native, onDictation, tell } from './native'
import type { Capability, Device } from './types'
import { uuid } from './utils'

/**
 * Ditado: transforma fala em texto por um de três caminhos, nesta ordem.
 * - native: dentro do app Android, pelo reconhecedor do aparelho (OtgNative.dictate). Se ele não servir, a escuta vira record;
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
  /** message: o motivo do erro ou, ouvindo, o que dizer à pessoa no lugar de "Ouvindo…". */
  onState(state: DictationState, message?: string): void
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

/** Dá para gravar aqui e transcrever no PC? É a reserva quando o reconhecedor do navegador fica sem o serviço dele. */
export const recordReady = (options: { device?: Device; transcription?: Capability } = {}) => canRecord() && Boolean(options.device) && options.transcription?.ready !== false

/** Quando o reconhecedor do aparelho falhou por último: por um tempo a fala já começa pela gravação, sem esperar por ele de novo. */
let nativeDown = -Infinity
const NATIVE_REST = 10 * 60_000

/** Qual caminho este aparelho oferece. Sem nenhum, vem o motivo para a tela mostrar no botão desligado. */
export function dictationVia(options: { device?: Device; transcription?: Capability } = {}): { via: DictationVia } | { via: null; reason: string } {
  if (native() && can('dictate') && !(Date.now() - nativeDown < NATIVE_REST && recordReady(options))) return { via: 'native' }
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

/** record: como passar a gravar e transcrever no PC quando o reconhecedor do aparelho não serve. */
function viaNative(handlers: DictationHandlers, record?: () => Dictation): Dictation {
  const id = uuid()
  let open = true, stopped = false
  let other: Dictation | undefined
  let off = () => {}
  const end = (state: DictationState, error?: string) => { if (!open) return; open = false; off(); handlers.onState(state, error) }
  off = onDictation(id, event => {
    if (event.state === 'listening') handlers.onState('listening')
    else if (event.state === 'partial') handlers.onPartial(event.text ?? '')
    else if (event.state === 'final') { handlers.onFinal(event.text ?? ''); end('idle') }
    else if (event.state === 'unavailable') {
      nativeDown = Date.now()
      if (record && open && !stopped) { open = false; off(); other = record() }
      // A pessoa já parou de falar: gravar agora abriria o microfone sem ela pedir.
      else end('error', record ? 'O ditado do aparelho falhou. Toque de novo: o PC transcreve.' : event.text || 'Não foi possível ouvir.')
    } else end('error', event.text || 'Não foi possível ouvir.')
  })
  if (!tell('dictate', id)) end('error', 'O ditado não está disponível nesta versão do app.')
  return {
    // Se o app não devolver o texto final, o botão não fica preso em "ouvindo".
    stop: () => { if (other) return other.stop(); stopped = true; tell('stopDictation', id); setTimeout(() => end('idle'), 5000) },
    cancel: () => { if (other) return other.cancel(); tell('stopDictation', id); end('idle') },
  }
}

/** b continua a (repete tudo o que a já dizia)? Sem contar maiúsculas, que o reconhecedor troca ao fechar a frase. */
const extends_ = (a: string, b: string) => Boolean(a.trim()) && b.toLowerCase().startsWith(a.toLowerCase())
/**
 * O texto de uma escuta, refeito a cada evento a partir de todos os resultados. No Chrome do computador cada resultado
 * final é um trecho novo; no do Android o resultado seguinte costuma repetir os anteriores desde o começo
 * ("olá", depois "olá mundo"): somar tudo duplicava palavras, então um trecho que repete o que já havia toma o lugar dele.
 */
export function heardText(results: ArrayLike<SpeechResult>): string {
  let settled = '', interim = ''
  for (let i = 0; i < results.length; i++) {
    const result = results[i]!, text = result[0].transcript
    if (result.isFinal) settled = extends_(settled, text) ? text : settled + text
    else interim = extends_(interim, text) ? text : interim + text
  }
  return extends_(settled, interim) ? interim : settled + interim
}

/** record: como passar a gravar e transcrever no PC quando o serviço de voz do navegador não responde. */
function viaSpeech(handlers: DictationHandlers, record?: () => Dictation): Dictation {
  const engine = new (recognition()!)()
  engine.lang = 'pt-BR'; engine.continuous = true; engine.interimResults = true
  let heard = '', failed = false, dropped = false
  let other: Dictation | undefined
  engine.onresult = event => {
    heard = heardText(event.results)
    if (!dropped) handlers.onPartial(heard)
  }
  engine.onerror = event => {
    if (event.error === 'aborted' || dropped) return
    // Sem rede ou sem o serviço de voz do navegador, e nada ouvido ainda: a mesma escuta segue gravando para o PC transcrever.
    if (record && !heard && (event.error === 'network' || event.error === 'service-not-allowed')) { dropped = true; engine.abort(); other = record(); return }
    failed = true
    handlers.onState('error', speechErrors[event.error] ?? 'O ditado falhou. Tente de novo.')
  }
  engine.onend = () => { if (dropped || failed) return; handlers.onFinal(heard); handlers.onState('idle') }
  try { engine.start(); handlers.onState('listening') } catch { handlers.onState('error', 'O ditado falhou. Tente de novo.') }
  return {
    stop: () => other ? other.stop() : engine.stop(),
    cancel: () => { if (other) return other.cancel(); dropped = true; engine.abort(); handlers.onState('idle') },
  }
}

function viaRecord(handlers: DictationHandlers, device: Device, message?: string): Dictation {
  const abort = new AbortController()
  const recording = startRecording()
  const fail = (error: unknown) => { if (!abort.signal.aborted) handlers.onState('error', error instanceof ApiError && error.body.setup === true ? 'A transcrição não está configurada neste PC. Ligue em Ajustes.' : errorText(error)) }
  recording.then(() => { if (!abort.signal.aborted) handlers.onState('listening', message) }, fail)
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

/** fallback: o PC pode transcrever (recordReady), então o ditado do aparelho ou do navegador que ficar sem serviço passa a gravar. */
export function startDictation(via: DictationVia, handlers: DictationHandlers, device?: Device, options: { fallback?: boolean } = {}): Dictation {
  // O que foi dito enquanto o aparelho não respondia se perdeu: a tela pede para falar de novo.
  if (via === 'native') return viaNative(handlers, options.fallback && device ? () => viaRecord(handlers, device, 'Gravando: fale agora') : undefined)
  if (via === 'speech') return viaSpeech(handlers, options.fallback && device ? () => viaRecord(handlers, device) : undefined)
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
