import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { json } from '@/test/helpers'
import { dictationVia, heardText, insertSpoken, recordReady, startDictation, type DictationState } from './dictation'

const stopRecording = vi.hoisted(() => vi.fn<() => Promise<File>>())
vi.mock('@/features/chat/recorder', () => ({ startRecording: vi.fn(() => Promise.resolve({ startedAt: 1, cancel: vi.fn(), stop: stopRecording })) }))

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 'tk' }
function handlers() {
  const log: string[] = []
  return { log, onPartial: (text: string) => log.push('parcial ' + text), onFinal: (text: string) => log.push('final ' + text), onState: (state: DictationState, error?: string) => log.push(state + (error ? ' ' + error : '')) }
}
/** O SpeechRecognition do navegador, controlado pelo teste. */
class FakeRecognition {
  static last: FakeRecognition
  lang = ''; continuous = false; interimResults = false
  onresult: ((event: unknown) => void) | null = null; onerror: ((event: { error: string }) => void) | null = null; onend: (() => void) | null = null
  start = vi.fn(); abort = vi.fn()
  stop = vi.fn(() => this.onend?.())
  constructor() { FakeRecognition.last = this }
  say(results: [string, boolean][], resultIndex = 0) { this.onresult?.({ resultIndex, results: results.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } })) }) }
}
const media = () => { Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } }); vi.stubGlobal('MediaRecorder', class {}) }
afterEach(() => { vi.unstubAllGlobals(); delete window.OtgNative; delete window.otgDictation; Reflect.deleteProperty(navigator, 'mediaDevices'); Reflect.deleteProperty(window, 'webkitSpeechRecognition') })

describe('qual caminho de ditado o aparelho oferece', () => {
  it('no app Android vale a ponte, mesmo com o reconhecedor do navegador presente', () => {
    Object.assign(window, { webkitSpeechRecognition: FakeRecognition, OtgNative: { dictate: vi.fn(), stopDictation: vi.fn() } })
    expect(dictationVia()).toEqual({ via: 'native' })
  })
  it('app antigo, sem dictate: não usa o reconhecedor da WebView; grava e transcreve no PC', () => {
    Object.assign(window, { webkitSpeechRecognition: FakeRecognition, OtgNative: {} })
    media()
    expect(dictationVia({ device, transcription: { ready: true } })).toEqual({ via: 'record' })
  })
  it('no navegador usa o SpeechRecognition; sem ele, grava e transcreve', () => {
    Object.assign(window, { webkitSpeechRecognition: FakeRecognition })
    expect(dictationVia()).toEqual({ via: 'speech' })
    Reflect.deleteProperty(window, 'webkitSpeechRecognition')
    media()
    expect(dictationVia({ device })).toEqual({ via: 'record' })
  })
  it('sem caminho possível, explica o motivo', () => {
    expect(dictationVia({ device })).toEqual({ via: null, reason: 'Este navegador não tem ditado nem grava áudio.' })
    media()
    expect(dictationVia()).toEqual({ via: null, reason: 'Nenhum PC ligado para transcrever o áudio.' })
    expect(dictationVia({ device, transcription: { ready: false, reason: 'Sem chave do Gemini neste PC.' } })).toEqual({ via: null, reason: 'Sem chave do Gemini neste PC.' })
  })
})

describe('reconhecimento do navegador', () => {
  beforeEach(() => { Object.assign(window, { webkitSpeechRecognition: FakeRecognition }) })
  it('ouve em pt-BR, mostra o parcial e entrega o texto ao parar', () => {
    const h = handlers()
    const dictation = startDictation('speech', h)
    const engine = FakeRecognition.last
    expect(engine).toMatchObject({ lang: 'pt-BR', continuous: true, interimResults: true })
    expect(engine.start).toHaveBeenCalled()
    engine.say([['corrija o ', false]])
    engine.say([['corrija o teste', true], [' do relay', false]])
    dictation.stop()
    expect(h.log).toEqual(['listening', 'parcial corrija o ', 'parcial corrija o teste do relay', 'final corrija o teste do relay', 'idle'])
  })
  it('Chrome do Android repete nos resultados seguintes o que já tinha entregue: as palavras não saem duplicadas', () => {
    const h = handlers()
    const dictation = startDictation('speech', h)
    const engine = FakeRecognition.last
    engine.say([['olá', true]])
    // O segundo resultado final traz de novo o primeiro, e o parcial traz os dois.
    engine.say([['olá', true], ['Olá mundo', true]], 1)
    engine.say([['olá', true], ['Olá mundo', true], ['olá mundo tudo bem', false]], 2)
    dictation.stop()
    expect(h.log).toEqual(['listening', 'parcial olá', 'parcial Olá mundo', 'parcial olá mundo tudo bem', 'final olá mundo tudo bem', 'idle'])
    const list = (items: [string, boolean][]) => items.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } }))
    // No computador cada final é um trecho novo, mesmo quando começa com a mesma palavra: nada some.
    expect(heardText(list([['sim', true], [' sim senhor', true], [' pode', false]]))).toBe('sim sim senhor pode')
    expect(heardText(list([['corrija o teste', true], [' do relay', false]]))).toBe('corrija o teste do relay')
  })
  it('a lista de resultados é lida inteira a cada evento, mesmo quando o evento aponta só para o último', () => {
    const h = handlers()
    const dictation = startDictation('speech', h)
    FakeRecognition.last.say([['corrija o teste', true]])
    FakeRecognition.last.say([['corrija o teste', true], [' do relay', true]], 1)
    dictation.stop()
    expect(h.log.at(-2)).toBe('final corrija o teste do relay')
  })
  it('sem rede para o ditado do navegador, a mesma escuta passa a gravar e o PC transcreve', async () => {
    media()
    const fetcher = vi.fn((url: string) => Promise.resolve(url.endsWith('/uploads') ? json({ id: 'up1', chunkSize: 1048576, parts: 1, received: [] }, 201) : url.endsWith('/transcribe') ? json({ text: 'texto pelo PC' }) : json({ id: 'up1', received: [0] })))
    vi.stubGlobal('fetch', fetcher)
    stopRecording.mockResolvedValue(new File(['som'], 'gravacao.webm', { type: 'audio/webm' }))
    expect(recordReady({ device, transcription: { ready: true } })).toBe(true)
    expect(recordReady({ device, transcription: { ready: false, reason: 'Sem chave.' } })).toBe(false)
    expect(recordReady({})).toBe(false)
    const h = handlers()
    const dictation = startDictation('speech', h, device, { fallback: true })
    FakeRecognition.last.onerror!({ error: 'network' })
    FakeRecognition.last.onend!()
    expect(FakeRecognition.last.abort).toHaveBeenCalled()
    await vi.waitFor(() => expect(h.log).toEqual(['listening', 'listening']))
    dictation.stop()
    await vi.waitFor(() => expect(h.log).toEqual(['listening', 'listening', 'transcribing', 'final texto pelo PC', 'idle']))
  })
  it('sem PC que transcreva, a falta de rede continua sendo um erro claro', () => {
    const h = handlers()
    startDictation('speech', h, device)
    FakeRecognition.last.onerror!({ error: 'network' })
    FakeRecognition.last.onend!()
    expect(h.log).toEqual(['listening', 'error Sem conexão para o ditado.'])
  })
  it('microfone bloqueado vira um erro em português e não entrega texto', () => {
    const h = handlers()
    startDictation('speech', h)
    FakeRecognition.last.onerror!({ error: 'not-allowed' })
    FakeRecognition.last.onend!()
    expect(h.log).toEqual(['listening', 'error Microfone bloqueado. Libere o acesso nas permissões do navegador.'])
  })
  it('cancelar não escreve nada', () => {
    const h = handlers()
    const dictation = startDictation('speech', h)
    FakeRecognition.last.say([['rascunho', false]])
    dictation.cancel()
    FakeRecognition.last.say([['mais', true]])
    FakeRecognition.last.onend!()
    expect(h.log).toEqual(['listening', 'parcial rascunho', 'idle'])
    expect(FakeRecognition.last.abort).toHaveBeenCalled()
  })
})

describe('ditado do app Android', () => {
  it('pede pelo id, recebe parcial e final por window.otgDictation e para pelo mesmo id', () => {
    const [dictate, stopDictation] = [vi.fn(), vi.fn()]
    Object.assign(window, { OtgNative: { dictate, stopDictation } })
    const h = handlers()
    const dictation = startDictation('native', h)
    const id = dictate.mock.calls[0]![0] as string
    window.otgDictation!({ id, state: 'listening' })
    window.otgDictation!({ id, state: 'partial', text: 'abrir o' })
    dictation.stop()
    expect(stopDictation).toHaveBeenCalledWith(id)
    window.otgDictation!({ id, state: 'final', text: 'abrir o card' })
    window.otgDictation!({ id, state: 'partial', text: 'atrasado' })
    expect(h.log).toEqual(['listening', 'parcial abrir o', 'final abrir o card', 'idle'])
  })
  it('erro do aparelho aparece, e um app que não responde não deixa o botão preso', () => {
    vi.useFakeTimers()
    const dictate = vi.fn()
    Object.assign(window, { OtgNative: { dictate, stopDictation: vi.fn() } })
    const first = handlers()
    startDictation('native', first)
    window.otgDictation!({ id: dictate.mock.calls[0]![0] as string, state: 'error', text: 'Sem permissão de microfone.' })
    expect(first.log).toEqual(['error Sem permissão de microfone.'])
    const second = handlers()
    startDictation('native', second).stop()
    vi.advanceTimersByTime(5000)
    expect(second.log).toEqual(['idle'])
    vi.useRealTimers()
  })
  describe('quando o reconhecedor do aparelho não serve', () => {
    const [dictate, stopDictation] = [vi.fn(), vi.fn()]
    const ask = () => dictate.mock.lastCall![0] as string
    // O descanso do reconhecedor fica no passado para os outros testes.
    beforeEach(() => { media(); vi.spyOn(Date, 'now').mockReturnValue(1000); Object.assign(window, { OtgNative: { dictate, stopDictation } }) })
    afterEach(() => { vi.restoreAllMocks() })
    it('a mesma escuta passa a gravar, o PC transcreve, e o próximo ditado já começa gravando', async () => {
      vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.endsWith('/uploads') ? json({ id: 'up1', chunkSize: 1048576, parts: 1, received: [] }, 201) : url.endsWith('/transcribe') ? json({ text: 'texto pelo PC' }) : json({ id: 'up1', received: [0] }))))
      stopRecording.mockResolvedValue(new File(['som'], 'gravacao.webm', { type: 'audio/webm' }))
      const h = handlers()
      const dictation = startDictation('native', h, device, { fallback: true })
      window.otgDictation!({ id: ask(), state: 'listening' })
      window.otgDictation!({ id: ask(), state: 'unavailable', text: 'Sem português.' })
      await vi.waitFor(() => expect(h.log).toEqual(['listening', 'listening Gravando: fale agora']))
      dictation.stop()
      await vi.waitFor(() => expect(h.log.slice(2)).toEqual(['transcribing', 'final texto pelo PC', 'idle']))
      expect(stopDictation).not.toHaveBeenCalled()
      expect(dictationVia({ device, transcription: { ready: true } })).toEqual({ via: 'record' })
      // Sem PC que transcreva, o aparelho continua sendo a única tentativa; depois de um tempo ele volta a valer.
      expect(dictationVia({ device, transcription: { ready: false } })).toEqual({ via: 'native' })
      vi.mocked(Date.now).mockReturnValue(1000 + 11 * 60_000)
      expect(dictationVia({ device, transcription: { ready: true } })).toEqual({ via: 'native' })
    })
    it('depois de a pessoa parar, não abre o microfone de novo sozinho', () => {
      const h = handlers()
      startDictation('native', h, device, { fallback: true }).stop()
      window.otgDictation!({ id: ask(), state: 'unavailable', text: 'O reconhecimento não respondeu.' })
      expect(h.log).toEqual(['error O ditado do aparelho falhou. Toque de novo: o PC transcreve.'])
    })
    it('sem PC que transcreva, mostra o motivo que o app deu', () => {
      const h = handlers()
      startDictation('native', h, device)
      window.otgDictation!({ id: ask(), state: 'unavailable', text: 'Sem português.' })
      expect(h.log).toEqual(['error Sem português.'])
    })
  })
})

describe('gravar e transcrever no PC', () => {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
  const run = async (h: ReturnType<typeof handlers>) => {
    const dictation = startDictation('record', h, device)
    await vi.waitFor(() => expect(h.log).toContain('listening'))
    dictation.stop()
    await vi.waitFor(() => expect(h.log.some(line => line.startsWith('idle') || line.startsWith('error'))).toBe(true))
  }
  beforeEach(() => { fetcher.mockReset(); vi.stubGlobal('fetch', fetcher); stopRecording.mockResolvedValue(new File(['som'], 'gravacao.webm', { type: 'audio/webm' })) })

  it('envia o áudio, pede POST /v1/transcribe com o anexo e entrega o texto', async () => {
    fetcher.mockImplementation(url => Promise.resolve(url.endsWith('/uploads') ? json({ id: 'up1', chunkSize: 1048576, parts: 1, received: [] }, 201) : url.endsWith('/transcribe') ? json({ text: 'texto transcrito' }) : json({ id: 'up1', received: [0] })))
    const h = handlers()
    await run(h)
    expect(h.log).toEqual(['listening', 'transcribing', 'final texto transcrito', 'idle'])
    const call = fetcher.mock.calls.find(([url]) => url.endsWith('/transcribe'))!
    expect(call[0]).toBe('/pc/casa/v1/transcribe')
    expect(JSON.parse(call[1].body as string)).toEqual({ upload: 'up1' })
  })
  it('sem provedor no PC (503, setup) explica onde ligar', async () => {
    fetcher.mockImplementation(url => Promise.resolve(url.endsWith('/uploads') ? json({ id: 'up1', chunkSize: 1048576, parts: 1, received: [] }, 201) : url.endsWith('/transcribe') ? json({ error: 'Configure a transcrição.', setup: true }, 503) : json({ id: 'up1', received: [0] })))
    const h = handlers()
    await run(h)
    expect(h.log).toEqual(['listening', 'transcribing', 'error A transcrição não está configurada neste PC. Ligue em Ajustes.'])
  })
  it('sem PC, diz que não há quem transcreva', () => {
    const h = handlers()
    startDictation('record', h)
    expect(h.log).toEqual(['error Nenhum PC ligado para transcrever o áudio.'])
  })
})

describe('texto falado dentro do que já estava escrito', () => {
  it('entra no cursor com os espaços que faltam e deixa o cursor depois dele', () => {
    expect(insertSpoken('Corrija teste', 7, 7, 'o')).toEqual({ value: 'Corrija o teste', inserted: ' o', caret: 9 })
    expect(insertSpoken('Corrijateste', 7, 7, 'o')).toEqual({ value: 'Corrija o teste', inserted: ' o ', caret: 10 })
    expect(insertSpoken('', 0, 0, ' olá ')).toEqual({ value: 'olá', inserted: 'olá', caret: 3 })
    expect(insertSpoken('Veja ', 5, 5, 'isto')).toEqual({ value: 'Veja isto', inserted: 'isto', caret: 9 })
    expect(insertSpoken('Rode.', 4, 4, 'os testes')).toEqual({ value: 'Rode os testes.', inserted: ' os testes', caret: 14 })
  })
  it('troca só a seleção e não apaga o resto', () => {
    expect(insertSpoken('Use o banco velho hoje', 12, 17, 'novo')).toEqual({ value: 'Use o banco novo hoje', inserted: 'novo', caret: 16 })
    expect(insertSpoken('abc', 1, 2, '  ')).toEqual({ value: 'ac', inserted: '', caret: 1 })
  })
})
