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
  onstart: (() => void) | null = null; onresult: ((event: unknown) => void) | null = null; onerror: ((event: { error: string }) => void) | null = null; onend: (() => void) | null = null
  start = vi.fn(() => this.onstart?.()); abort = vi.fn()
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
    expect(dictationVia()).toEqual({ via: null, reason: 'Nenhuma máquina conectada para transcrever o áudio.' })
    expect(dictationVia({ device, transcription: { ready: false, reason: 'Sem chave do Gemini nesta máquina.' } })).toEqual({ via: null, reason: 'Sem chave do Gemini nesta máquina.' })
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
    const fetcher = vi.fn((url: string) => Promise.resolve(url.endsWith('/uploads') ? json({ id: 'up1', chunkSize: 1048576, parts: 1, received: [] }, 201) : url.endsWith('/transcribe') ? json({ text: 'texto pela máquina' }) : json({ id: 'up1', received: [0] })))
    vi.stubGlobal('fetch', fetcher)
    stopRecording.mockResolvedValue(new File(['som'], 'gravacao.webm', { type: 'audio/webm' }))
    expect(recordReady({ device, transcription: { ready: true } })).toBe(true)
    expect(recordReady({ device, transcription: { ready: false, reason: 'Sem chave.' } })).toBe(false)
    expect(recordReady({})).toBe(false)
    const h = handlers()
    const dictation = startDictation('speech', h, device, { fallback: device })
    FakeRecognition.last.onerror!({ error: 'network' })
    FakeRecognition.last.onend!()
    expect(FakeRecognition.last.abort).toHaveBeenCalled()
    await vi.waitFor(() => expect(h.log).toEqual(['listening', 'listening']))
    dictation.stop()
    await vi.waitFor(() => expect(h.log).toEqual(['listening', 'listening', 'transcribing', 'final texto pela máquina', 'idle']))
  })
  it('sem PC que transcreva, a falta de rede continua sendo um erro claro', () => {
    const h = handlers()
    startDictation('speech', h, device)
    FakeRecognition.last.onerror!({ error: 'network' })
    FakeRecognition.last.onend!()
    expect(h.log).toEqual(['listening', 'error Sem conexão para o ditado.'])
  })
  it('sem o serviço do navegador e sem PC que transcreva, o erro diz o que fazer', () => {
    const h = handlers()
    startDictation('speech', h, device, { missing: 'Para falar sem chave, rode scripts/install-voice.sh.' })
    FakeRecognition.last.onerror!({ error: 'network' })
    expect(h.log).toEqual(['listening', 'error Sem conexão para o ditado. Para falar sem chave, rode scripts/install-voice.sh.'])
  })
  describe('reconhecedor que existe só no nome: não começa nem dá erro', () => {
    beforeEach(() => { vi.resetModules(); vi.useFakeTimers({ shouldAdvanceTime: true }) })
    afterEach(() => { vi.useRealTimers(); Reflect.deleteProperty(navigator, 'permissions') })
    class Mute extends FakeRecognition { override start = vi.fn() }
    it('a gravação assume sozinha, "ouvindo" só aparece quando grava, e o próximo ditado já grava', async () => {
      Object.assign(window, { webkitSpeechRecognition: Mute })
      media()
      stopRecording.mockResolvedValue(new File(['som'], 'gravacao.webm', { type: 'audio/webm' }))
      vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.endsWith('/uploads') ? json({ id: 'up1', chunkSize: 1048576, parts: 1, received: [] }, 201) : url.endsWith('/transcribe') ? json({ text: 'texto pela máquina' }) : json({ id: 'up1', received: [0] }))))
      let state = 'prompt'
      Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: () => Promise.resolve({ state }) } })
      const fresh = await import('./dictation'), options = { device, transcription: { ready: true, reason: null } }
      const first = handlers(), asking = fresh.startDictation('speech', first, device, { fallback: device })
      await vi.advanceTimersByTimeAsync(1600)
      expect(first.log).toEqual(['starting', 'listening'])
      asking.cancel()
      // Podia ser só a pergunta de permissão: o reconhecedor ganha outra chance.
      expect(fresh.dictationVia(options)).toEqual({ via: 'speech' })
      state = 'granted'
      const h = handlers()
      const dictation = fresh.startDictation('speech', h, device, { fallback: device })
      expect(h.log).toEqual(['starting'])
      await vi.advanceTimersByTimeAsync(1600)
      expect(FakeRecognition.last.abort).toHaveBeenCalled()
      expect(h.log).toEqual(['starting', 'listening'])
      dictation.stop()
      await vi.waitFor(() => expect(h.log).toEqual(['starting', 'listening', 'transcribing', 'final texto pela máquina', 'idle']))
      expect(fresh.dictationVia(options)).toEqual({ via: 'record' })
      // Sem máquina que transcreva não há troca.
      expect(fresh.dictationVia({ device, transcription: { ready: false, reason: 'Sem motor.' } })).toEqual({ via: 'speech' })
    })
    it('sem PC que assuma, diz o que fazer; com a permissão ainda aberta na tela, espera', async () => {
      Object.assign(window, { webkitSpeechRecognition: Mute })
      let state = 'prompt'
      Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: () => Promise.resolve({ state }) } })
      const asking = handlers()
      startDictation('speech', asking, device, { missing: 'Rode scripts/install-voice.sh.' })
      await vi.advanceTimersByTimeAsync(3000)
      expect(asking.log).toEqual(['starting'])
      FakeRecognition.last.onstart!()
      expect(asking.log).toEqual(['starting', 'listening'])
      state = 'granted'
      const h = handlers()
      startDictation('speech', h, device, { missing: 'Rode scripts/install-voice.sh.' })
      await vi.advanceTimersByTimeAsync(1600)
      expect(h.log).toEqual(['starting', 'error O serviço de voz deste navegador não respondeu. Rode scripts/install-voice.sh.'])
    })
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
      vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.endsWith('/uploads') ? json({ id: 'up1', chunkSize: 1048576, parts: 1, received: [] }, 201) : url.endsWith('/transcribe') ? json({ text: 'texto pela máquina' }) : json({ id: 'up1', received: [0] }))))
      stopRecording.mockResolvedValue(new File(['som'], 'gravacao.webm', { type: 'audio/webm' }))
      const h = handlers()
      const dictation = startDictation('native', h, device, { fallback: device })
      window.otgDictation!({ id: ask(), state: 'listening' })
      window.otgDictation!({ id: ask(), state: 'unavailable', text: 'Sem português.' })
      await vi.waitFor(() => expect(h.log).toEqual(['listening', 'listening Gravando: fale agora']))
      dictation.stop()
      await vi.waitFor(() => expect(h.log.slice(2)).toEqual(['transcribing', 'final texto pela máquina', 'idle']))
      expect(stopDictation).not.toHaveBeenCalled()
      expect(dictationVia({ device, transcription: { ready: true } })).toEqual({ via: 'record' })
      // Sem máquina que transcreva, o aparelho continua sendo a única tentativa; depois de um tempo ele volta a valer.
      expect(dictationVia({ device, transcription: { ready: false } })).toEqual({ via: 'native' })
      vi.mocked(Date.now).mockReturnValue(1000 + 11 * 60_000)
      expect(dictationVia({ device, transcription: { ready: true } })).toEqual({ via: 'native' })
    })
    it('depois de a pessoa parar, não abre o microfone de novo sozinho', () => {
      const h = handlers()
      startDictation('native', h, device, { fallback: device }).stop()
      window.otgDictation!({ id: ask(), state: 'unavailable', text: 'O reconhecimento não respondeu.' })
      expect(h.log).toEqual(['error O ditado do aparelho falhou. Toque de novo: a máquina transcreve.'])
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
  it('sem provedor no PC (503, setup) mostra o que o PC diz que falta', async () => {
    fetcher.mockImplementation(url => Promise.resolve(url.endsWith('/uploads') ? json({ id: 'up1', chunkSize: 1048576, parts: 1, received: [] }, 201) : url.endsWith('/transcribe') ? json({ error: 'Para falar sem chave, rode scripts/install-voice.sh.', setup: true }, 503) : json({ id: 'up1', received: [0] })))
    const h = handlers()
    await run(h)
    expect(h.log).toEqual(['listening', 'transcribing', 'error Para falar sem chave, rode scripts/install-voice.sh.'])
  })
  it('silêncio: nada entra no campo e a tela diz que não ouviu', async () => {
    fetcher.mockImplementation(url => Promise.resolve(url.endsWith('/uploads') ? json({ id: 'up1', chunkSize: 1048576, parts: 1, received: [] }, 201) : url.endsWith('/transcribe') ? json({ text: '' }) : json({ id: 'up1', received: [0] })))
    const h = handlers()
    await run(h)
    expect(h.log).toEqual(['listening', 'transcribing', 'error Não ouvi nada. Tente de novo.'])
  })
  it('fala longa: o relay desiste antes do PC (504), e o mesmo pedido é repetido até a resposta', async () => {
    let asked = 0
    fetcher.mockImplementation(url => Promise.resolve(url.endsWith('/uploads') ? json({ id: 'up1', chunkSize: 1048576, parts: 1, received: [] }, 201)
      : url.endsWith('/transcribe') ? ++asked < 4 ? json({ error: 'A máquina não confirmou a operação.' }, 504) : json({ text: 'texto demorado' }) : json({ id: 'up1', received: [0] })))
    const h = handlers()
    const dictation = startDictation('record', h, device)
    await vi.waitFor(() => expect(h.log).toContain('listening'))
    dictation.stop()
    await vi.waitFor(() => expect(h.log).toContain('final texto demorado'), { timeout: 6000 })
    const keys = fetcher.mock.calls.filter(([url]) => url.endsWith('/transcribe')).map(([, init]) => (init.headers as Record<string, string>)['Idempotency-Key'])
    expect([keys.length, new Set(keys).size]).toEqual([4, 1])
  }, 10_000)
  it('sem PC, diz que não há quem transcreva', () => {
    const h = handlers()
    startDictation('record', h)
    expect(h.log).toEqual(['error Nenhuma máquina conectada para transcrever o áudio.'])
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
