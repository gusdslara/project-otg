import { startRecording } from '@/features/chat/recorder'
import { sendFile } from '@/features/uploads/uploads'
import { errorText, request } from './api'
import { language, msg, tr } from './i18n'
import { can, native, onDictation, tell } from './native'
import type { Capability, Device } from './types'
import { uuid } from './utils'

/**
 * Ditado: transforma fala em texto por um de três caminhos, nesta ordem.
 * - native: dentro do app Android, pelo reconhecedor do aparelho (OtgNative.dictate). Se ele não servir, a escuta vira record;
 * - speech: SpeechRecognition do navegador, no idioma do console, com texto parcial enquanto a pessoa fala;
 * - record: grava o áudio e pede a transcrição à máquina (POST /v1/transcribe).
 */
export type DictationVia = 'native' | 'speech' | 'record'
/** starting: o microfone ainda não abriu, e o que for dito agora se perde. */
export type DictationState = 'idle' | 'starting' | 'listening' | 'transcribing' | 'error'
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
  onstart: (() => void) | null; onresult: ((event: SpeechEvent) => void) | null; onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null
  start(): void; stop(): void; abort(): void
}
const recognition = (): (new () => Recognition) | undefined => {
  const scope = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition
}
const canRecord = () => Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined'

/** Dá para gravar aqui e transcrever na máquina? É a reserva quando o reconhecedor do navegador fica sem o serviço dele. */
export const recordReady = (options: { device?: Device; transcription?: Capability } = {}) => canRecord() && Boolean(options.device) && options.transcription?.ready !== false

/** O reconhecedor existe só no nome (Chromium sem o serviço do Google): nunca começa nem dá erro. Descoberto uma vez, os próximos ditados já gravam. */
let mute = false
const START_MS = 1500
/** Quando o reconhecedor do aparelho falhou por último: por um tempo a fala já começa pela gravação, sem esperar por ele de novo. */
let nativeDown = -Infinity
const NATIVE_REST = 10 * 60_000

/** Qual caminho este aparelho oferece. Sem nenhum, vem o motivo para a tela mostrar no botão desligado. */
export function dictationVia(options: { device?: Device; transcription?: Capability } = {}): { via: DictationVia } | { via: null; reason: string } {
  if (native() && can('dictate') && !(Date.now() - nativeDown < NATIVE_REST && recordReady(options))) return { via: 'native' }
  // Dentro da WebView do app o reconhecedor do navegador não funciona; lá só valem a ponte ou a gravação.
  if (!native() && recognition() && !(mute && recordReady(options))) return { via: 'speech' }
  if (!canRecord()) return { via: null, reason: tr('Este navegador não tem ditado nem grava áudio.') }
  if (!options.device) return { via: null, reason: tr('Nenhuma máquina conectada para transcrever o áudio.') }
  if (options.transcription && !options.transcription.ready) return { via: null, reason: options.transcription.reason || tr('A transcrição não está configurada nesta máquina.') }
  return { via: 'record' }
}

const speechErrors: Record<string, string> = {
  'not-allowed': msg('Microfone bloqueado. Libere o acesso nas permissões do navegador.'),
  'service-not-allowed': msg('Microfone bloqueado. Libere o acesso nas permissões do navegador.'),
  'audio-capture': msg('Nenhum microfone encontrado.'),
  'no-speech': msg('Não ouvi nada. Tente de novo.'),
  network: msg('Sem conexão para o ditado.'),
}

/** Lidas só na hora da troca: quem dita logo ao abrir o app toca no microfone antes de o estado da máquina chegar. */
export interface DictationOptions {
  /** Máquina que pode transcrever (recordReady): o ditado do aparelho ou do navegador que ficar sem serviço passa a gravar para ele. */
  fallback?: Device
  /** Por que a máquina não pode assumir. */
  missing?: string | null
}
const because = (options: DictationOptions) => options.missing ? ' ' + options.missing : ''

function viaNative(handlers: DictationHandlers, options: DictationOptions): Dictation {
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
      const device = options.fallback
      // O que foi dito enquanto o aparelho não respondia se perdeu: a tela pede para falar de novo.
      if (device && open && !stopped) { open = false; off(); other = viaRecord(handlers, device, tr('Gravando: fale agora')) }
      // A pessoa já parou de falar: gravar agora abriria o microfone sem ela pedir.
      else end('error', device ? tr('O ditado do aparelho falhou. Toque de novo: a máquina transcreve.') : (event.text || tr('Não foi possível ouvir.')) + because(options))
    } else end('error', event.text || tr('Não foi possível ouvir.'))
  })
  if (!tell('dictate', id)) end('error', tr('O ditado não está disponível nesta versão do app.'))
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

function viaSpeech(handlers: DictationHandlers, options: DictationOptions): Dictation {
  const engine = new (recognition()!)()
  engine.lang = language(); engine.continuous = true; engine.interimResults = true
  let heard = '', failed = false, dropped = false, started = false
  let other: Dictation | undefined
  const listening = () => { if (started || dropped) return; started = true; clearTimeout(timer); handlers.onState('listening') }
  /** A mesma escuta segue gravando, para a máquina transcrever. */
  const record = () => {
    const device = options.fallback
    if (!device) return false
    dropped = true; clearTimeout(timer); engine.abort(); other = viaRecord(handlers, device)
    return true
  }
  const timer = setTimeout(() => void (async () => {
    // Sem a permissão dada, o silêncio pode ser só a pergunta do navegador ainda aberta: nada se conclui do reconhecedor.
    const granted = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).then(status => status.state === 'granted', () => false)
    if (started || dropped || failed) return
    if (record()) { mute = Boolean(granted); return }
    if (!granted) return
    failed = true; engine.abort()
    handlers.onState('error', tr('O serviço de voz deste navegador não respondeu.') + because(options))
  })(), START_MS)
  engine.onstart = listening
  engine.onresult = event => {
    listening()
    heard = heardText(event.results)
    if (!dropped) handlers.onPartial(heard)
  }
  engine.onerror = event => {
    if (event.error === 'aborted' || dropped) return
    // Sem rede ou sem o serviço de voz do navegador, e nada ouvido ainda.
    if (!heard && (event.error === 'network' || event.error === 'service-not-allowed') && record()) return
    failed = true; clearTimeout(timer)
    handlers.onState('error', tr(speechErrors[event.error] ?? msg('O ditado falhou. Tente de novo.')) + (event.error === 'network' ? because(options) : ''))
  }
  engine.onend = () => { clearTimeout(timer); if (dropped || failed) return; handlers.onFinal(heard); handlers.onState('idle') }
  try { engine.start(); if (!started) handlers.onState('starting') } catch { clearTimeout(timer); handlers.onState('error', tr('O ditado falhou. Tente de novo.')) }
  const cancel = () => { if (other) return other.cancel(); dropped = true; clearTimeout(timer); engine.abort(); handlers.onState('idle') }
  return { stop: () => other ? other.stop() : started ? engine.stop() : cancel(), cancel }
}

function viaRecord(handlers: DictationHandlers, device: Device, message?: string): Dictation {
  const abort = new AbortController()
  const recording = startRecording()
  const fail = (error: unknown) => { if (!abort.signal.aborted) handlers.onState('error', errorText(error)) }
  recording.then(() => { if (!abort.signal.aborted) handlers.onState('listening', message) }, fail)
  return {
    cancel() { abort.abort(); void recording.then(r => r.cancel(), () => {}); handlers.onState('idle') },
    stop() {
      void (async () => {
        const file = await (await recording).stop()
        handlers.onState('transcribing')
        const upload = await sendFile((path, body, options) => request(device, path, body, options), file, { signal: abort.signal })
        const { text } = await request<{ text: string }>(device, 'transcribe', { upload: upload.id }, { signal: abort.signal, timeout: 90_000, patience: 300_000 })
        if (abort.signal.aborted) return
        if (!text?.trim()) { handlers.onState('error', tr(speechErrors['no-speech']!)); return }
        handlers.onFinal(text)
        handlers.onState('idle')
      })().catch(fail)
    },
  }
}

export function startDictation(via: DictationVia, handlers: DictationHandlers, device?: Device, options: DictationOptions = {}): Dictation {
  if (via === 'native') return viaNative(handlers, options)
  if (via === 'speech') return viaSpeech(handlers, options)
  if (!device) { handlers.onState('error', tr('Nenhuma máquina conectada para transcrever o áudio.')); return { stop() {}, cancel() {} } }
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
