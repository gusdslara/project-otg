import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecordingEvents } from '@/features/chat/recorder'
import { json } from '@/test/helpers'
import { startDictation, type Dictation, type DictationState } from './dictation'
import { LONGEST, PIECE } from './longRecording'
import { SILENCE, WARNING } from './silence'

/** O microfone de mentira da gravação: cada pedaço é um arquivo numerado. */
const mic = vi.hoisted(() => ({ events: {} as RecordingEvents, opened: 0, files: 0, blocked: false, hear: undefined as undefined | ((samples: Float32Array, rate: number) => void), cancelled: 0 }))
vi.mock('@/features/chat/recorder', () => ({
  startRecording: vi.fn((events: RecordingEvents) => {
    if (mic.blocked) return Promise.reject(new Error('Microfone bloqueado.'))
    mic.opened++; mic.events = events
    const file = () => Promise.resolve(new File(['som'], 'pedaco-' + ++mic.files + '.webm', { type: 'audio/webm' }))
    return Promise.resolve({ startedAt: 1, stream: {}, cut: file, stop: file, cancel: () => { mic.cancelled++ } })
  }),
}))
vi.mock('./ear', () => ({
  openEar: (_: unknown, onSound: typeof mic.hear) => { mic.hear = onSound; return Promise.resolve({ stop() {} }) },
  besideRecognizer: () => Promise.resolve(undefined),
}))

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 'tk' }
type Result = [string, boolean][]
class FakeRecognition {
  static all: FakeRecognition[] = []
  static get last() { return FakeRecognition.all.at(-1)! }
  static refuse: string | null = null
  onstart?: () => void; onresult?: (event: unknown) => void; onerror?: (event: { error: string }) => void; onend?: () => void; onsoundstart?: () => void; onsoundend?: () => void
  over = false
  start = vi.fn(() => { if (FakeRecognition.refuse) { const error = FakeRecognition.refuse; setTimeout(() => { this.onerror?.({ error }); this.end() }, 10) } else this.onstart?.() })
  abort = vi.fn(() => { this.over = true })
  stop = vi.fn(() => this.end())
  constructor() { FakeRecognition.all.push(this) }
  say(results: Result) { this.onresult?.({ resultIndex: 0, results: results.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } })) }) }
  end(error?: string) { if (this.over) return; this.over = true; if (error) this.onerror?.({ error }); this.onend?.() }
}
function listen() {
  const log: string[] = [], said = { text: '', final: undefined as string | undefined, state: '' as DictationState | '', message: undefined as string | undefined, retry: undefined as (() => void) | undefined }
  return { log, said,
    onPartial(text: string) { said.text = text },
    onFinal(text: string) { said.final = text; log.push('final') },
    onState(state: DictationState, message?: string, retry?: () => void) { said.state = state; said.message = message; said.retry = retry; log.push(state) } }
}
const minutes = (count: number) => vi.advanceTimersByTimeAsync(count * 60_000), seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1000)
let hidden = false
const show = (visible: boolean) => { hidden = !visible; document.dispatchEvent(new Event('visibilitychange')) }
let running: Dictation | undefined
beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(mic, { events: {}, opened: 0, files: 0, blocked: false, hear: undefined, cancelled: 0 })
  FakeRecognition.all = []; FakeRecognition.refuse = null; hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
})
afterEach(() => { running?.cancel(); running = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); delete window.OtgNative; delete window.otgDictation; Reflect.deleteProperty(window, 'webkitSpeechRecognition'); Reflect.deleteProperty(document, 'hidden') })

describe('reconhecedor do navegador que encerra sozinho', () => {
  beforeEach(() => { Object.assign(window, { webkitSpeechRecognition: FakeRecognition }) })

  it('dez minutos com pausas e uma escuta encerrada por minuto: nada se perde, nada se repete, o microfone não para', async () => {
    const h = listen(), expected: string[] = []
    running = startDictation('speech', h)
    for (let turn = 1; turn <= 10; turn++) {
      const engine = FakeRecognition.last
      engine.say([[`frase ${turn}`, false]])
      engine.say([[`frase ${turn} começa`, true], [' e termina', false]])
      expected.push(`frase ${turn} começa e termina`)
      await seconds(40)
      // Umas acabam caladas, outras com "não ouvi nada"; o trecho que ainda era provisório também vale.
      engine.end(turn % 2 ? undefined : 'no-speech')
      await seconds(20)
      expect(h.said.state).toBe('listening')
      expect(h.said.text).toBe(expected.join(' '))
    }
    expect(FakeRecognition.all).toHaveLength(11)
    expect(h.log).toEqual(['listening'])
    running.stop()
    expect(h.said.final).toBe(expected.join(' '))
    expect(h.log).toEqual(['listening', 'final', 'idle'])
  })
  it('a escuta religada abre na hora, no mesmo instante em que a anterior acaba', () => {
    running = startDictation('speech', listen())
    FakeRecognition.last.say([['um', true]])
    FakeRecognition.last.end()
    expect(FakeRecognition.all).toHaveLength(2)
    expect(FakeRecognition.last.start).toHaveBeenCalledOnce()
  })
  it('só o silêncio longo para: avisa antes, e uma palavra cancela o aviso', async () => {
    const h = listen()
    running = startDictation('speech', h)
    FakeRecognition.last.say([['começo', true]])
    await seconds(SILENCE - WARNING - 2)
    expect(h.log).toEqual(['listening'])
    await seconds(4)
    expect(h.said.message).toBe(`Não ouço ninguém. Paro em ${WARNING} s se ninguém falar.`)
    FakeRecognition.last.say([['começo', true], [' meio', true]])
    expect([h.said.state, h.said.message]).toEqual(['listening', undefined])
    await seconds(SILENCE - 2)
    expect(h.said.final).toBeUndefined()
    await seconds(4)
    expect(h.said).toMatchObject({ final: 'começo meio', state: 'idle', message: 'Parei de ouvir depois de um bom tempo de silêncio.' })
  })
  it('som que o reconhecedor ouve sem entender não é silêncio', async () => {
    const h = listen()
    running = startDictation('speech', h)
    FakeRecognition.last.onsoundstart!()
    await minutes(5)
    expect(h.log).toEqual(['listening'])
    FakeRecognition.last.onsoundend!()
    await seconds(SILENCE + 2)
    expect(h.said.state).toBe('idle')
  })
  it('a rede cai no meio: sem máquina que transcreva, tenta de novo e segue; se não voltar, diz e guarda o texto', async () => {
    const h = listen()
    running = startDictation('speech', h)
    FakeRecognition.last.say([['antes da queda', true]])
    await seconds(5)
    FakeRecognition.refuse = 'network'
    FakeRecognition.last.end('network')
    await seconds(1)
    expect([h.said.state, h.said.message]).toEqual(['listening', 'Religando o microfone…'])
    FakeRecognition.refuse = null
    await seconds(3)
    expect([h.said.state, h.said.message]).toEqual(['listening', undefined])
    FakeRecognition.last.say([['depois', true]])
    expect(h.said.text).toBe('antes da queda depois')
    await seconds(5)
    FakeRecognition.refuse = 'network'
    FakeRecognition.last.end('network')
    await seconds(60)
    expect(h.said).toMatchObject({ state: 'error', message: 'Sem conexão para o ditado.', text: 'antes da queda depois' })
  })
  it('a rede cai no meio com uma máquina que transcreve: segue gravando, e o texto continua o que já havia', async () => {
    vi.stubGlobal('fetch', machine())
    const h = listen()
    running = startDictation('speech', h, device, { fallback: device })
    FakeRecognition.last.say([['antes da queda', true]])
    await seconds(5)
    FakeRecognition.last.end('network')
    await seconds(1)
    expect([h.said.state, mic.opened]).toEqual(['listening', 1])
    running.stop()
    await seconds(5)
    expect(h.said).toMatchObject({ final: 'antes da queda texto 1', state: 'idle' })
  })
  it('escuta religada que nunca abre não fica muda: é trocada por outra', async () => {
    const h = listen()
    running = startDictation('speech', h)
    FakeRecognition.last.say([['um', true]])
    const before = FakeRecognition.all.length
    class Stuck extends FakeRecognition { override start = vi.fn() }
    Object.assign(window, { webkitSpeechRecognition: Stuck })
    FakeRecognition.last.end()
    expect(FakeRecognition.all).toHaveLength(before + 1)
    Object.assign(window, { webkitSpeechRecognition: FakeRecognition })
    await seconds(6)
    FakeRecognition.last.say([['dois', true]])
    expect(h.said.text).toBe('um dois')
  })
  it('página em segundo plano: espera e retoma ao voltar; fora por muito tempo, encerra com o texto', async () => {
    const h = listen()
    running = startDictation('speech', h)
    FakeRecognition.last.say([['um', true]])
    await seconds(5)
    const away = async () => { show(false); FakeRecognition.refuse = 'not-allowed'; FakeRecognition.last.end('aborted'); await seconds(2) }
    await away()
    expect([h.said.state, h.said.message]).toEqual(['listening', 'Em pausa: volte a esta tela para seguir.'])
    FakeRecognition.refuse = null
    await seconds(20)
    show(true)
    await seconds(1)
    expect([h.said.state, h.said.message]).toEqual(['listening', undefined])
    FakeRecognition.last.say([['dois', true]])
    expect(h.said.text).toBe('um dois')
    await seconds(5)
    await away()
    FakeRecognition.refuse = null
    const engines = FakeRecognition.all.length
    await minutes(30)
    show(true)
    await seconds(1)
    expect(h.said).toMatchObject({ state: 'idle', final: 'um dois' })
    expect(FakeRecognition.all).toHaveLength(engines)
  })
  it('parar entre uma escuta e outra entrega o texto na hora', async () => {
    const h = listen()
    running = startDictation('speech', h)
    FakeRecognition.last.say([['um', true]])
    await seconds(5)
    FakeRecognition.refuse = 'network'
    FakeRecognition.last.end('network')
    await seconds(0.5)
    running.stop()
    expect(h.said).toMatchObject({ final: 'um', state: 'idle' })
    await minutes(1)
    expect(h.log.filter(line => line === 'final')).toHaveLength(1)
  })
  it('começar outro ditado encerra o anterior, que não se religa por cima', async () => {
    const first = listen(), second = listen()
    startDictation('speech', first)
    FakeRecognition.last.say([['primeiro', true]])
    running = startDictation('speech', second)
    expect(first.said).toMatchObject({ final: 'primeiro', state: 'idle' })
    await seconds(10)
    expect(FakeRecognition.all).toHaveLength(2)
  })
})

/** A máquina que transcreve: cada pedaço vira "texto N". */
function machine(answer: (piece: number) => Response | undefined = () => undefined) {
  let uploads = 0
  return vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/uploads')) return Promise.resolve(json({ id: 'up' + ++uploads, chunkSize: 1 << 20, parts: 1, received: [] }, 201))
    if (!url.endsWith('/transcribe')) return Promise.resolve(json({ id: 'up', received: [0] }))
    const piece = Number((JSON.parse(init!.body as string) as { upload: string }).upload.slice(2))
    return Promise.resolve(answer(piece) ?? json({ text: 'texto ' + piece }))
  })
}
const noise = (length: number, db: number) => Float32Array.from({ length }, () => (Math.random() * 2 - 1) * 10 ** (db / 20) * Math.sqrt(3))
/** O tempo passa com a gravação andando: um pedaço por segundo, e o som do microfone de 100 em 100 ms. */
async function recordFor(count: number, db: (second: number) => number) {
  for (let second = 0; second < count; second++) {
    for (let part = 0; part < 10; part++) mic.hear?.(noise(800, db(second + part / 10)), 8000)
    mic.events.onSecond?.()
    await seconds(1)
  }
}
/** Fala com respiros curtos. */
const talking = (second: number) => second % 1 < 0.7 ? -25 : -60

describe('gravação que a máquina transcreve', () => {
  it('fala longa é partida numa respiração, o texto aparece enquanto a pessoa fala, e a ordem é a da fala', async () => {
    vi.stubGlobal('fetch', machine())
    const h = listen()
    running = startDictation('record', h, device)
    await seconds(0)
    await recordFor(PIECE + 20, talking)
    // Falando sem parar, ainda não partiu.
    expect(mic.files).toBe(0)
    await recordFor(2, () => -60)
    expect([mic.files, h.said.text, h.said.state]).toEqual([1, 'texto 1', 'listening'])
    await recordFor(PIECE, talking)
    await recordFor(2, () => -60)
    await recordFor(10, talking)
    running.stop()
    await seconds(5)
    expect(h.said).toMatchObject({ final: 'texto 1 texto 2 texto 3', state: 'idle' })
    expect(mic.opened).toBe(1)
  })
  it('sem nenhuma respiração parte assim mesmo, antes do limite da máquina', async () => {
    expect(LONGEST).toBeLessThan(30 * 60)
    vi.stubGlobal('fetch', machine())
    running = startDictation('record', listen(), device)
    await seconds(0)
    for (let second = 0; second < LONGEST; second++) mic.events.onSecond!()
    expect(mic.files).toBe(1)
  })
  it('silêncio longo avisa e encerra; a máquina não recebe o trecho em que ninguém falou', async () => {
    const fetcher = machine()
    vi.stubGlobal('fetch', fetcher)
    const h = listen()
    running = startDictation('record', h, device)
    await seconds(0)
    await recordFor(PIECE + 5, talking)
    await recordFor(SILENCE - WARNING + 2, () => -60)
    expect(h.said).toMatchObject({ state: 'listening', message: `Não ouço ninguém. Paro em ${WARNING} s se ninguém falar.` })
    await recordFor(WARNING + 2, () => -60)
    await seconds(2)
    expect(h.said).toMatchObject({ final: 'texto 1', state: 'idle', message: 'Parei de ouvir depois de um bom tempo de silêncio.' })
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/transcribe'))).toHaveLength(1)
  })
  it('o aparelho corta o microfone: abre de novo e junta as duas partes', async () => {
    vi.stubGlobal('fetch', machine())
    const h = listen()
    running = startDictation('record', h, device)
    await seconds(0)
    await recordFor(20, talking)
    mic.events.onLost!()
    await seconds(1)
    expect([mic.opened, h.said.state, h.said.message]).toEqual([2, 'listening', undefined])
    await recordFor(20, talking)
    running.stop()
    await seconds(5)
    expect(h.said.final).toBe('texto 1 texto 2')
  })
  it('microfone que não volta: diz o motivo e entrega o que foi dito', async () => {
    vi.stubGlobal('fetch', machine())
    const h = listen()
    running = startDictation('record', h, device)
    await seconds(0)
    await recordFor(20, talking)
    mic.blocked = true
    mic.events.onLost!()
    await minutes(1)
    expect(h.said).toMatchObject({ final: 'texto 1', state: 'error', message: 'O aparelho cortou o microfone. Microfone bloqueado.' })
  })
  it('um pedaço que falha não para a escuta nem some: os outros ficam, e dá para tentar de novo', async () => {
    let broken = true
    vi.stubGlobal('fetch', machine(piece => piece === 1 && broken ? json({ error: 'O provedor recusou.' }, 503) : undefined))
    const h = listen()
    running = startDictation('record', h, device)
    await seconds(0)
    await recordFor(PIECE + 2, talking)
    await recordFor(2, () => -60)
    await recordFor(10, talking)
    expect(h.said.state).toBe('listening')
    running.stop()
    await seconds(5)
    expect(h.said).toMatchObject({ state: 'error', message: 'O provedor recusou.', text: 'texto 2', final: undefined })
    broken = false
    h.said.retry!()
    await seconds(5)
    expect(h.said).toMatchObject({ state: 'idle', final: 'texto 1 texto 2' })
  })
})

describe('aplicativo Android', () => {
  const dictate = vi.fn(), stopDictation = vi.fn()
  const id = () => dictate.mock.lastCall![0] as string, send = (event: object) => window.otgDictation!({ id: id(), ...event } as never)
  beforeEach(() => { dictate.mockClear(); stopDictation.mockClear(); Object.assign(window, { OtgNative: { dictate, stopDictation } }) })

  it('versão antiga, que encerra na primeira pausa: o console pede outra escuta e o texto continua', async () => {
    const h = listen()
    running = startDictation('native', h)
    for (let turn = 1; turn <= 6; turn++) {
      send({ state: 'listening' })
      send({ state: 'partial', text: 'trecho' })
      await seconds(10)
      // O silêncio chega como final ou, quando nada foi dito, como erro.
      send({ state: 'final', text: 'trecho ' + turn })
      await seconds(1)
      send({ state: 'listening' })
      await seconds(5)
      send({ state: 'error', text: 'Não ouvi nada. Tente de novo.' })
      await seconds(1)
    }
    expect(h.said).toMatchObject({ state: 'listening', text: 'trecho 1 trecho 2 trecho 3 trecho 4 trecho 5 trecho 6' })
    running.stop()
    send({ state: 'final', text: 'fim' })
    expect(h.said).toMatchObject({ state: 'idle', final: 'trecho 1 trecho 2 trecho 3 trecho 4 trecho 5 trecho 6 fim' })
  })
  it('versão antiga: o silêncio longo também encerra, somado entre as escutas', async () => {
    const h = listen()
    running = startDictation('native', h)
    send({ state: 'listening' })
    send({ state: 'partial', text: 'só isto' })
    for (let turn = 0; turn < 40 && h.said.state === 'listening'; turn++) { await seconds(5); send({ state: 'error', text: 'Não ouvi nada.' }); await seconds(0.4); send({ state: 'listening' }) }
    send({ state: 'final', text: '' })
    await seconds(6)
    expect(h.said).toMatchObject({ state: 'idle', final: 'só isto' })
  })
  it('versão antiga com o microfone preso: desiste depois de algumas tentativas e diz o motivo', async () => {
    const h = listen()
    running = startDictation('native', h)
    send({ state: 'listening' })
    send({ state: 'partial', text: 'um' })
    await seconds(5)
    for (let turn = 0; turn < 12 && h.said.state !== 'error'; turn++) { await seconds(2); send({ state: 'error', text: 'O microfone está em uso por outro app.' }); await seconds(4) }
    expect(h.said).toMatchObject({ state: 'error', text: 'um', message: 'O microfone está em uso por outro app.' })
  })
  it('versão atual decide sozinha: avisa, e o final dela encerra', async () => {
    const h = listen()
    running = startDictation('native', h)
    send({ state: 'listening', steady: true })
    await minutes(10)
    expect(h.log).toEqual(['listening'])
    send({ state: 'listening', steady: true, text: 'Paro em 15 s.' })
    expect(h.said.message).toBe('Paro em 15 s.')
    send({ state: 'final', text: 'tudo', ended: 'silence' })
    expect(h.said).toMatchObject({ state: 'idle', final: 'tudo' })
    expect(dictate).toHaveBeenCalledOnce()
  })
  it('app fora da frente: retoma ao voltar, com o texto de antes', async () => {
    const h = listen()
    running = startDictation('native', h)
    send({ state: 'listening', steady: true })
    show(false)
    send({ state: 'final', text: 'antes', ended: 'away' })
    await seconds(10)
    expect(h.said).toMatchObject({ state: 'listening', message: 'Em pausa: volte a esta tela para seguir.', text: 'antes' })
    show(true)
    await seconds(1)
    expect(dictate).toHaveBeenCalledTimes(2)
    send({ state: 'listening', steady: true })
    send({ state: 'partial', text: 'depois' })
    expect(h.said.text).toBe('antes depois')
  })
  it('reconhecedor que não volta: a máquina segue gravando, ou a tela diz o motivo com o texto guardado', async () => {
    vi.stubGlobal('fetch', machine())
    const alone = listen()
    running = startDictation('native', alone)
    send({ state: 'listening', steady: true })
    send({ state: 'final', text: 'antes', ended: 'failed', why: 'O reconhecimento de voz está sem conexão.' })
    expect(alone.said).toMatchObject({ state: 'error', final: 'antes', message: 'O reconhecimento de voz está sem conexão.' })
    const h = listen()
    running = startDictation('native', h, device, { fallback: device })
    send({ state: 'listening', steady: true })
    send({ state: 'final', text: 'antes', ended: 'failed', why: 'Sem conexão.' })
    await seconds(1)
    expect([h.said.state, mic.opened]).toEqual(['listening', 1])
    running.stop()
    await seconds(5)
    expect(h.said.final).toBe('antes texto 1')
  })
})
