import { besideRecognizer, type Ear } from './ear'
import { language, msg, tr } from './i18n'
import { backInTime, joined, nothingHeard, quietOver, quietSoon, recordLong, resuming, waitingBack } from './longRecording'
import { can, native, onDictation, tell } from './native'
import { createSilence } from './silence'
import type { Capability, Device } from './types'
import { uuid } from './utils'

/**
 * Ditado: transforma fala em texto por um de três caminhos, nesta ordem.
 * - native: dentro do app Android, pelo reconhecedor do aparelho (OtgNative.dictate). Se ele não servir, a escuta vira record;
 * - speech: SpeechRecognition do navegador, no idioma do console, com texto parcial enquanto a pessoa fala;
 * - record: grava o áudio e pede a transcrição à máquina (POST /v1/transcribe).
 *
 * O ditado só acaba por três motivos: a pessoa parou, um silêncio longo e confirmado (silence.ts, com aviso antes), ou uma falha que nada
 * contorna. Quando é o navegador, o aparelho ou o sistema que encerra, a escuta é religada e o texto continua de onde estava.
 */
export type DictationVia = 'native' | 'speech' | 'record'
/** starting: o microfone ainda não abriu, e o que for dito agora se perde. */
export type DictationState = 'idle' | 'starting' | 'listening' | 'transcribing' | 'error'
export interface DictationHandlers {
  /** Texto reconhecido até agora; substitui o parcial anterior. fixed: quantas letras do começo não mudam mais. */
  onPartial(text: string, fixed?: number): void
  /** Texto definitivo. Vazio quando nada foi entendido. */
  onFinal(text: string, fixed?: number): void
  /**
   * message: o motivo do erro; ouvindo, o que dizer à pessoa no lugar de "Ouvindo…"; parado, por que parou sem ela pedir.
   * retry: a gravação que não pôde ser transcrita continua guardada, e isto tenta de novo.
   */
  onState(state: DictationState, message?: string, retry?: () => void): void
}
export interface Dictation { /** Para de ouvir e entrega o que entendeu. */ stop(): void; /** Desiste sem entregar nada. */ cancel(): void }

interface SpeechResult { isFinal: boolean; 0: { transcript: string } }
interface SpeechEvent { resultIndex: number; results: ArrayLike<SpeechResult> }
interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean
  onstart: (() => void) | null; onsoundstart: (() => void) | null; onsoundend: (() => void) | null; onspeechstart: (() => void) | null; onspeechend: (() => void) | null; onresult: ((event: SpeechEvent) => void) | null; onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null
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
/** Quanto esperar a escuta religada abrir, e a última responder depois de parar. */
const ANSWER_MS = 4000, FAREWELL_MS = 4000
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
  'no-speech': nothingHeard,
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

/** Uma escuta que acaba antes disto não chegou a ouvir: foi uma falha. */
const QUICK = 1500
/** Falhas seguidas até desistir de religar o mesmo reconhecedor. */
const TRIES = 6
const patience = (failures: number) => failures ? Math.min(250 * 2 ** (failures - 1), 4000) : 0
/** De quanto em quanto tempo o silêncio é somado quando só o reconhecedor sabe o que ouve. */
const TICK = 1000
/** O tempo entre duas batidas. Um relógio que a página em segundo plano segurou não vira silêncio. */
function beat(every: (seconds: number) => void) {
  let last = Date.now()
  const timer = setInterval(() => { const now = Date.now(); every(Math.min(now - last, 2 * TICK) / 1000); last = now }, TICK)
  return () => clearInterval(timer)
}

/**
 * O app atual (steady) religa o reconhecedor e mede o silêncio sozinho. O antigo encerra na primeira pausa: aí quem pede de novo é o console,
 * e cada pedido continua o texto do anterior.
 */
function viaNative(handlers: DictationHandlers, options: DictationOptions): Dictation {
  let open = true, stopped = false, steady = false, failures = 0
  /** O que as escutas anteriores ouviram, e o que esta ouviu até agora. */
  let settled = '', phrase = ''
  let id = '', since = 0, live = false, between = false
  let other: Dictation | undefined
  let off = () => {}
  const full = () => settled ? joined(settled, phrase) : phrase
  const silence = createSilence(now => {
    if (!open || stopped || steady) return
    if (now === 'over') { why = quietOver(); stop() } else handlers.onState('listening', now === 'warning' ? quietSoon() : undefined)
  })
  let why: string | undefined
  const still = beat(seconds => { if (live && !steady) silence.wait(seconds) })
  const close = () => { open = false; off(); still() }
  const end = (state: DictationState, message?: string) => { if (!open) return; close(); handlers.onState(state, message) }
  const deliver = (message = why) => { if (!open) return; const text = full(); close(); handlers.onFinal(text, text.length); handlers.onState('idle', message) }
  /** A mesma escuta segue gravando, para a máquina transcrever. */
  const record = (message?: string) => {
    const device = options.fallback
    if (!device || !open || stopped) return false
    nativeDown = Date.now()
    close(); other = recordLong(handlers, device, { message, before: full() })
    return true
  }
  async function again(away: boolean, reason?: string) {
    const quick = (!live || Date.now() - since < QUICK) && !phrase
    settled = full(); phrase = ''; live = false; between = true; off()
    if (settled) handlers.onPartial(settled, settled.length)
    failures = quick ? failures + 1 : 0
    if (failures >= TRIES) { if (!record()) end('error', reason || tr('Não foi possível ouvir.')); return }
    // Um app antigo não diz que saiu da frente: a página descobre logo depois.
    await new Promise(resolve => setTimeout(resolve, Math.max(300, patience(failures))))
    if (!open || stopped) return
    if (away || document.hidden) {
      handlers.onState('listening', waitingBack())
      if (!await backInTime()) return deliver(quietOver())
      if (!open || stopped) return
      failures = 0
      handlers.onState('listening')
    }
    listen()
  }
  function listen() {
    id = uuid(); since = Date.now(); between = false
    off = onDictation(id, event => {
      if (event.state === 'listening') { steady ||= event.steady === true; live = true; handlers.onState('listening', event.text || undefined) }
      else if (event.state === 'partial') { phrase = event.text ?? ''; silence.voice(); const text = full(); handlers.onPartial(text, text.length - phrase.length + Math.min(event.settled ?? 0, phrase.length)) }
      else if (event.state === 'final') {
        phrase = event.text || phrase
        if (stopped) deliver()
        else if (event.ended === 'silence') deliver(quietOver())
        else if (event.ended === 'failed') { if (!record()) { const text = full(); close(); if (text) handlers.onFinal(text, text.length); handlers.onState('error', event.why || tr('Não foi possível ouvir.')) } }
        else if (event.ended === 'away') void again(true)
        else if (steady) deliver()
        else void again(false)
      } else if (event.state === 'unavailable' && !full()) {
        nativeDown = Date.now()
        // O que foi dito enquanto o aparelho não respondia se perdeu: a tela pede para falar de novo.
        if (record(tr('Gravando: fale agora'))) return
        // A pessoa já parou de falar: gravar agora abriria o microfone sem ela pedir.
        end('error', options.fallback ? tr('O ditado do aparelho falhou. Toque de novo: a máquina transcreve.') : (event.text || tr('Não foi possível ouvir.')) + because(options))
      } else if (stopped && full()) deliver()
      // O app antigo chama de erro o silêncio do reconhecedor: quem já estava ouvindo continua.
      else if (!steady && !stopped && (settled || phrase || live && Date.now() - since >= QUICK)) void again(false, event.text)
      else end('error', event.text || tr('Não foi possível ouvir.'))
    })
    if (!tell('dictate', id)) end('error', tr('O ditado não está disponível nesta versão do app.'))
  }
  function stop() {
    if (other) return other.stop()
    if (!open || stopped) return
    stopped = true
    // Entre uma escuta e a próxima não há quem responda.
    if (between) return deliver()
    tell('stopDictation', id)
    // Se o app não devolver o texto final, o botão não fica preso em "ouvindo".
    setTimeout(() => { if (full()) deliver(); else end('idle') }, 5000)
  }
  listen()
  return { stop, cancel: () => { if (other) return other.cancel(); if (!open) return; tell('stopDictation', id); end('idle') } }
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

/** O navegador encerra a escuta por conta própria (silêncio, tempo de sessão, rede): cada uma que acaba dá lugar a outra, e o texto continua de onde parou. */
function viaSpeech(handlers: DictationHandlers, options: DictationOptions): Dictation {
  let settled = '', phrase = '', fixed = 0
  let engine: Recognition | undefined, other: Dictation | undefined, ear: Ear | undefined
  let started = false, live = false, sound = false, stopping = false, closed = false, failures = 0, why: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const full = () => settled ? joined(settled, phrase) : phrase
  const silence = createSilence(now => {
    if (closed || stopping) return
    if (now === 'over') { why = quietOver(); stop() } else handlers.onState('listening', now === 'warning' ? quietSoon() : undefined)
  })
  // Com o som medido ao lado, vale a medida; sem ela, o que o reconhecedor diz ouvir.
  const still = beat(seconds => { if (ear || !live) return; if (sound) silence.voice(); else silence.wait(seconds) })
  const close = () => { closed = true; clearTimeout(timer); still(); ear?.stop(); const last = engine; engine = undefined; last?.abort() }
  const deliver = (message = why) => { if (closed) return; const text = full(); engine = undefined; close(); handlers.onFinal(text, text.length); handlers.onState('idle', message) }
  const fail = (error: string) => { if (closed) return; close(); handlers.onState('error', tr(speechErrors[error] ?? msg('O ditado falhou. Tente de novo.')) + (error === 'network' ? because(options) : '')) }
  /** A mesma escuta segue gravando, para a máquina transcrever. */
  const record = () => {
    const device = options.fallback
    if (!device || closed) return false
    close(); other = recordLong(handlers, device, { before: full() })
    return true
  }
  const listening = () => {
    if (live || closed) return
    live = true; clearTimeout(timer)
    if (started) { if (failures > 1) handlers.onState('listening'); return }
    started = true
    handlers.onState('listening')
    besideRecognizer((samples, rate) => silence.push(samples, rate)).then(made => { if (closed) made?.stop(); else ear = made }, () => {})
  }

  async function next(trouble: string | undefined, quick: boolean) {
    settled = full(); phrase = ''; fixed = 0; live = sound = false; engine = undefined; clearTimeout(timer)
    if (stopping) return deliver()
    failures = trouble || quick ? (quick ? failures : 0) + 1 : 0
    if (failures && document.hidden) {
      handlers.onState('listening', waitingBack())
      const back = await backInTime()
      if (closed || stopping) return
      if (!back) return deliver(quietOver())
      failures = 0
      handlers.onState('listening')
    }
    // Sem o serviço do navegador a fala se perderia até ele voltar: a máquina assume na hora, se puder.
    else if (trouble && trouble !== 'aborted' && record()) return
    else if (failures >= TRIES) { if (!record()) fail(trouble ?? 'aborted'); return }
    else if (failures > 1) handlers.onState('listening', resuming())
    if (!failures) return listen()
    timer = setTimeout(listen, patience(failures))
  }

  function listen() {
    if (closed || stopping) return
    const mine = new (recognition()!)(), since = Date.now(), first = !started
    let trouble: string | undefined
    engine = mine
    mine.lang = language(); mine.continuous = true; mine.interimResults = true
    timer = first ? setTimeout(() => void unanswered(), START_MS) : setTimeout(() => { if (engine !== mine) return; engine = undefined; mine.abort(); void next('network', true) }, ANSWER_MS)
    mine.onstart = () => { if (engine === mine) listening() }
    mine.onsoundstart = mine.onspeechstart = () => { if (engine === mine) { sound = true; silence.voice() } }
    mine.onsoundend = mine.onspeechend = () => { if (engine === mine) sound = false }
    mine.onresult = event => {
      if (engine !== mine) return
      listening()
      failures = 0
      phrase = heardText(event.results)
      const text = full(), sure = settled ? joined(settled, heardText(Array.from(event.results).filter(result => result.isFinal))) : heardText(Array.from(event.results).filter(result => result.isFinal))
      fixed = text.toLowerCase().startsWith(sure.toLowerCase()) ? sure.length : settled.length
      silence.voice()
      handlers.onPartial(text, fixed)
    }
    mine.onerror = event => {
      // Silêncio não é falha: a escuta acaba e outra começa.
      if (engine !== mine || event.error === 'no-speech') return
      trouble = event.error
      if (event.error === 'aborted' || !first || full() || stopping) return
      // Nada ouvido ainda. Sem rede ou sem o serviço de voz do navegador, a máquina assume.
      if ((event.error === 'network' || event.error === 'service-not-allowed') && record()) return
      fail(event.error)
    }
    mine.onend = () => { if (engine === mine) void next(trouble, Date.now() - since < QUICK && !phrase) }
    try { mine.start(); if (first && !started) handlers.onState('starting') } catch { if (engine !== mine) return; if (first) fail(''); else void next('aborted', true) }
  }
  /** O primeiro pedido não começou nem deu erro. */
  async function unanswered() {
    // Sem a permissão dada, o silêncio pode ser só a pergunta do navegador ainda aberta: nada se conclui do reconhecedor.
    const granted = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).then(status => status.state === 'granted', () => false)
    if (started || closed) return
    if (record()) { mute = Boolean(granted); return }
    if (!granted) return
    close()
    handlers.onState('error', tr('O serviço de voz deste navegador não respondeu.') + because(options))
  }

  const cancel = () => { if (other) return other.cancel(); if (closed) return; close(); handlers.onState('idle') }
  function stop() {
    if (other) return other.stop()
    if (closed || stopping) return
    if (!started) return cancel()
    stopping = true
    clearTimeout(timer)
    if (!engine || !live) { engine?.abort(); return deliver() }
    // Há reconhecedores que nunca respondem ao pedido de parar.
    timer = setTimeout(() => deliver(), FAREWELL_MS)
    engine.stop()
  }
  listen()
  return { stop, cancel }
}

/** Um microfone só: começar outro ditado encerra o anterior, que entrega o que ouviu. Sem isto os dois se religariam, um derrubando o outro. */
let current: Dictation | undefined
export function startDictation(via: DictationVia, handlers: DictationHandlers, device?: Device, options: DictationOptions = {}): Dictation {
  current?.stop(); current = undefined
  if (via === 'native') return current = viaNative(handlers, options)
  if (via === 'speech') return current = viaSpeech(handlers, options)
  if (!device) { handlers.onState('error', tr('Nenhuma máquina conectada para transcrever o áudio.')); return { stop() {}, cancel() {} } }
  return current = recordLong(handlers, device)
}

/** Põe o texto falado no lugar de value[start, end), com os espaços que faltarem em volta. */
export function insertSpoken(value: string, start: number, end: number, spoken: string): { value: string; inserted: string; caret: number } {
  const before = value.slice(0, start), after = value.slice(end)
  const text = spoken.trim()
  if (!text) return { value: before + after, inserted: '', caret: before.length }
  const inserted = (before && !/\s$/.test(before) ? ' ' : '') + text + (after && !/^[\s.,;:!?)\]]/.test(after) ? ' ' : '')
  return { value: before + inserted + after, inserted, caret: before.length + inserted.length }
}
