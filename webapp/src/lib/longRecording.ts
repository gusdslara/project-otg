import { startRecording, type Recording } from '@/features/chat/recorder'
import { sendFile } from '@/features/uploads/uploads'
import { errorText, request } from './api'
import type { Dictation, DictationHandlers } from './dictation'
import { openEar, type Ear } from './ear'
import { msg, tr } from './i18n'
import { createSilence, SILENCE, WARNING } from './silence'
import type { Device } from './types'

/** Textos seguidos, com um espaço entre eles. */
export const joined = (...parts: string[]) => parts.map(part => part.trim()).filter(Boolean).join(' ')
export const quietSoon = () => tr('Não ouço ninguém. Paro em {{seconds}} s se ninguém falar.', { seconds: WARNING })
export const quietOver = () => tr('Parei de ouvir depois de um bom tempo de silêncio.')
export const resuming = () => tr('Religando o microfone…')
export const waitingBack = () => tr('Em pausa: volte a esta tela para seguir.')
export const nothingHeard = msg('Não ouvi nada. Tente de novo.')
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Espera a página voltar à frente. Falso: ela ficou fora mais do que o silêncio que encerra um ditado, e abrir o microfone agora seria surpresa. */
export async function backInTime(): Promise<boolean> {
  const since = Date.now()
  if (document.hidden) await new Promise<void>(resolve => {
    const look = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', look); resolve() } }
    document.addEventListener('visibilitychange', look)
  })
  return Date.now() - since < SILENCE * 1000
}

/**
 * A partir daqui a gravação é partida na próxima respiração, em segundos. Os pedaços são transcritos enquanto a pessoa segue falando: o texto
 * aparece aos poucos, uma falha custa um pedaço e não a fala toda, e nenhum chega perto do limite de duração da máquina (30 minutos).
 */
export const PIECE = 4 * 60
/** Sem nenhuma respiração até aqui, parte assim mesmo. */
export const LONGEST = 12 * 60
const BREATH = 0.7
/** Quanto esperar antes de cada tentativa de reabrir um microfone que o aparelho cortou. */
const REOPEN = [300, 1000, 2000, 4000, 8000]
/** A máquina tem dez minutos para transcrever um pedaço; o pedido espera por ela. */
const PATIENCE = 11 * 60_000

interface Piece { file: File; /** Falta enquanto não foi transcrito. */ text?: string; upload?: string; error?: unknown }

/** Grava pelo tempo que for e pede a transcrição à máquina. before: o que outro caminho já tinha ouvido nesta mesma escuta. */
export function recordLong(handlers: DictationHandlers, device: Device, { message, before = '' }: { message?: string; before?: string } = {}): Dictation {
  const abort = new AbortController(), pieces: Piece[] = []
  let recording: Recording | undefined, ear: Ear | undefined, seconds = 0, voices = 0, finishing = false
  let working: Promise<void> | undefined
  const over = () => finishing || abort.signal.aborted
  const silence = createSilence(now => {
    if (over()) return
    if (now === 'over') void finish(quietOver())
    else handlers.onState('listening', now === 'warning' ? quietSoon() : message)
  })

  /** O texto do começo até o primeiro pedaço que ainda falta: ele só cresce. */
  const sofar = () => { const missing = pieces.findIndex(piece => piece.text === undefined); return joined(before, ...(missing < 0 ? pieces : pieces.slice(0, missing)).map(piece => piece.text!)) }
  async function transcribe(piece: Piece) {
    piece.upload ??= (await sendFile((path, body, options) => request(device, path, body, options), piece.file, { signal: abort.signal })).id
    const { text } = await request<{ text: string }>(device, 'transcribe', { upload: piece.upload }, { signal: abort.signal, timeout: 90_000, patience: PATIENCE })
    piece.text = text?.trim() ?? ''
  }
  const drain = () => working ??= (async () => {
    // A lista pode crescer enquanto um pedaço é transcrito.
    for (let index = 0; index < pieces.length && !abort.signal.aborted; index++) {
      const piece = pieces[index]!
      if (piece.text !== undefined || piece.error) continue
      try { await transcribe(piece) } catch (error) { piece.error = error }
      const text = sofar()
      if (!over() && text) handlers.onPartial(text, text.length)
    }
    working = undefined
  })()
  const keep = (file: File) => { pieces.push({ file }); seconds = 0; voices = silence.heard }

  function cut() {
    const file = recording?.cut?.()
    seconds = 0
    file?.then(done => { keep(done); void drain() }, () => {})
    // A gravação seguinte entra na lista depois desta, mesmo que a pessoa pare agora.
    cutting = cutting.then(() => file).then(() => {}, () => {})
  }
  let cutting: Promise<void> = Promise.resolve()

  async function open() {
    const opened = await startRecording({
      onLost: () => void lost(),
      onSecond: () => { if (++seconds >= LONGEST && !over()) cut() },
    })
    if (over()) { opened.cancel(); return }
    recording = opened
    if (!opened.stream) return
    // Sem como medir o som ninguém confirma o silêncio, e a gravação só para quando a pessoa mandar.
    openEar(opened.stream, (samples, rate) => {
      if (over() || recording !== opened) return
      silence.push(samples, rate)
      if (seconds >= PIECE && silence.quiet >= BREATH) cut()
    }).then(made => { if (over() || recording !== opened) made.stop(); else ear = made }, () => {})
  }
  async function lost() {
    if (over()) return
    const cutOff = recording
    recording = undefined
    ear?.stop(); ear = undefined
    await cutting
    await cutOff?.stop().then(file => { keep(file); void drain() }, () => {})
    let reason: unknown
    for (const wait of REOPEN) {
      if (over()) return
      if (document.hidden) { handlers.onState('listening', waitingBack()); if (!await backInTime()) { void finish(quietOver()); return } }
      else handlers.onState('listening', resuming())
      await pause(wait)
      if (over()) return
      try { await open(); if (!over()) handlers.onState('listening', message); return } catch (error) { reason = error }
    }
    void finish(undefined, tr('O aparelho cortou o microfone.') + ' ' + errorText(reason))
  }

  /** why: por que parou sem ninguém pedir. failure: o que impediu de continuar ouvindo. */
  async function finish(why?: string, failure?: string) {
    if (over()) return
    finishing = true
    ear?.stop()
    const last = recording, measured = Boolean(ear)
    await cutting
    try {
      const file = await last?.stop()
      // Transcrever só silêncio inventa frases.
      if (file && !(pieces.length && measured && silence.heard === voices)) keep(file)
    } catch (error) { if (!pieces.length && !before) { handlers.onState('error', errorText(error)); return } }
    if (!abort.signal.aborted) await settle(why, failure)
  }
  async function settle(why?: string, failure?: string): Promise<void> {
    handlers.onState('transcribing')
    await working
    for (const piece of pieces) piece.error = undefined
    await drain()
    if (abort.signal.aborted) return
    const failed = pieces.find(piece => piece.error), text = joined(before, ...pieces.map(piece => piece.text ?? ''))
    if (failed) {
      // Os outros pedaços já ficam no campo, e a gravação deste continua aqui para tentar de novo.
      if (text) handlers.onPartial(text, sofar().length)
      handlers.onState('error', errorText(failed.error), () => void settle(why, failure))
      return
    }
    if (text) handlers.onFinal(text, text.length)
    if (failure || !text) handlers.onState('error', failure ?? tr(nothingHeard))
    else handlers.onState('idle', why)
  }

  const first = open()
  first.then(() => { if (!over()) handlers.onState('listening', message) }, error => { if (!over()) { finishing = true; handlers.onState('error', errorText(error)) } })
  return {
    cancel() { if (abort.signal.aborted) return; abort.abort(); ear?.stop(); recording?.cancel(); handlers.onState('idle') },
    // Quem para antes de o microfone abrir não disse nada que dê para aproveitar.
    stop() { void first.then(() => finish(), () => {}) },
  }
}
