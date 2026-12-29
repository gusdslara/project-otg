import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '@/lib/types'
import { createDetector, createResampler, encode, RATE } from './detect'
import { createReader, isEcho, isHush, pieces, plain } from './speakable'
import { createSpoken, type Playable, type SpokenIo } from './spoken'

const tone = (seconds: number, loud: number, rate = RATE) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => loud * Math.sin(i / 5) + (Math.sin(i * 12.9898) * 43758.5453 % 1) * 0.0008)
const quiet = (seconds: number) => tone(seconds, 0), voice = (seconds: number) => tone(seconds, 0.2)

describe('quando alguém fala', () => {
  const run = (...sounds: Float32Array[]) => { const detector = createDetector(); return sounds.flatMap(sound => detector.push(sound).events) }
  it('uma pausa curta continua a frase; silêncio de verdade encerra, com o começo da palavra inteiro', () => {
    const events = run(quiet(1), voice(1), quiet(0.6), voice(1), quiet(1.5))
    expect(events.map(event => event.type)).toEqual(['start', 'end'])
    const sound = (events[1] as { sound: Float32Array }).sound
    expect(sound.length / RATE).toBeGreaterThan(2.6)
    expect(sound.length / RATE).toBeLessThan(3.4)
  })
  it('um estalo não é fala, e o silêncio nunca vira pedido', () => {
    expect(run(quiet(1), voice(0.05), quiet(2))).toEqual([])
    expect(run(quiet(1), voice(0.12), quiet(2)).filter(event => event.type === 'end' && event.sound)).toEqual([])
    expect(run(quiet(30))).toEqual([])
  })
  it('fala comprida sai em pedaços de 20 s, sem perder som, e um ventilador que ligou deixa de contar', () => {
    const detector = createDetector()
    detector.push(quiet(1))
    const events = detector.push(tone(70, 0.02)).events
    expect(events.map(event => event.type).slice(0, 3)).toEqual(['start', 'piece', 'end'])
    expect(events.filter(event => event.type === 'start')).toHaveLength(1)
  })
  it('com a IA falando é preciso falar mais alto que o eco dela', () => {
    const calm = createDetector(), over = createDetector()
    calm.push(quiet(1)); over.push(quiet(1))
    expect(calm.push(tone(0.5, 0.008)).events).toHaveLength(1)
    expect(over.push(tone(0.5, 0.008), true).events).toHaveLength(0)
    expect(over.push(voice(0.5), true).events).toHaveLength(1)
  })
  it.each([44_100, 48_000, 16_000])('o som de %i Hz vira 16 kHz em pedaços de qualquer tamanho, sem escorregar', rate => {
    const resample = createResampler(rate)
    let total = 0
    for (let at = 0; at < rate * 10; at += 1024) total += resample(new Float32Array(1024)).length
    expect(Math.abs(total / RATE - Math.ceil(rate * 10 / 1024) * 1024 / rate)).toBeLessThan(0.01)
  })
  it('vai em 16 bits, sem estourar', () => {
    const bytes = Uint8Array.from(atob(encode(Float32Array.from([0, 1, -1, 3]))), letter => letter.charCodeAt(0))
    expect([...new Int16Array(bytes.buffer)]).toEqual([0, 32767, -32767, 32767])
  })
})

describe('o que é lido em voz alta', () => {
  it('sem código, tabela, endereço nem marcas', () => {
    expect(plain('## Pronto\n\nCorrigi o **login** em `auth.ts` ([PR 12](https://x.y/12)).\n\n```ts\nconst a = 1\n```\n| a | b |\n|---|---|\n- [x] Testes passam\n1. Veja https://exemplo.com')).toBe('Pronto. Corrigi o login em auth.ts (PR 12). Testes passam. Veja.')
    expect(plain('use snake_case_aqui e 2 * 3 * 4')).toBe('use snake_case_aqui e 2 * 3 * 4.')
  })
  it('a primeira frase sai sozinha, as curtas vão juntas e a comprida é cortada numa pausa', () => {
    expect(pieces('Pronto. Um. Dois. Três.')).toEqual(['Pronto.', 'Um. Dois. Três.'])
    expect(pieces('A versão 1.2.3 está no ar.')).toEqual(['A versão 1.2.3 está no ar.'])
    const long = pieces(('palavra '.repeat(20).trim() + ', ').repeat(6))
    expect(long.every(piece => piece.length <= 281)).toBe(true)
    expect(long.join(' ').split(/\s+/)).toHaveLength(120)
  })
  const message = (sequence: number, text: string, role: Message['role'] = 'assistant'): Message => ({ sequence, role, text }), rest = { more: 'MAIS', onScreen: 'TELA' }
  it('lê a resposta enquanto ela é escrita, uma vez só, e continua na mensagem pronta', () => {
    const old = [message(1, 'Antiga.')], reader = createReader(old, null, rest)
    expect(reader.feed(old, null)).toEqual([])
    expect(reader.feed(old, 'Vou olhar o arq')).toEqual([])
    expect(reader.feed(old, 'Vou olhar o arquivo. Depois')).toEqual(['Vou olhar o arquivo.'])
    const all = [...old, message(2, 'oi', 'user'), message(3, 'Vou olhar o arquivo. Depois eu volto.')]
    expect(reader.feed(all, null)).toEqual(['Depois eu volto.'])
    expect(reader.feed(all, null)).toEqual([])
  })
  it('não lê um bloco de código que ainda não fechou, e diz quando a resposta é só código', () => {
    const reader = createReader([], null, rest)
    expect(reader.feed([], 'Assim:\n```\nrm -rf. tudo. ')).toEqual(['Assim:'])
    expect(reader.feed([message(1, 'Assim:\n```\nrm -rf. tudo. \n```\nFim.')], null)).toEqual(['Fim.'])
    expect(reader.feed([message(1, ''), message(2, '```\na\n```')], null)).toEqual(['TELA'])
  })
  it('uma resposta longa para no meio, e a mensagem seguinte volta a ser lida; calar vale só para a de agora', () => {
    const reader = createReader([], null, rest), long = 'Uma frase de bom tamanho para contar. '.repeat(60)
    const said = reader.feed([message(1, long)], null)
    expect(said.at(-1)).toBe('MAIS')
    expect(said.join('').length).toBeLessThan(1300)
    expect(reader.feed([message(2, 'Outra.')], null)).toEqual(['Outra.'])
    expect(reader.feed([], 'Um começo. ')).toEqual(['Um começo.'])
    reader.skip()
    expect(reader.feed([], 'Um começo. Um meio. ')).toEqual([])
    expect(reader.feed([message(3, 'Um começo. Um meio. Fim.'), message(4, 'Nova.')], null)).toEqual(['Nova.'])
    reader.skip()
    expect(reader.feed([message(5, 'Mais uma.')], null)).toEqual(['Mais uma.'])
  })
  it('reconhece o eco da própria voz e os pedidos de silêncio', () => {
    expect(isEcho('corrigi o login', 'Corrigi o login em auth.ts.')).toBe(true)
    expect(isEcho('sim', 'Quer que eu publique? Diga sim ou não.')).toBe(false)
    expect(isEcho('publica também o site novo', 'Corrigi o login.')).toBe(false)
    for (const text of ['Pare.', 'para', 'Chega!', 'pode parar', 'Stop', 'Silêncio']) expect(isHush(text), text).toBe(true)
    for (const text of ['pare o servidor', 'para todos os testes', 'sim']) expect(isHush(text), text).toBe(false)
  })
})

describe('a conversa falada', () => {
  /** Um aparelho de mentira: a fala toca até alguém a encerrar, e o microfone recebe o que o teste disser. */
  function world(understood: string[]) {
    const log: string[] = [], sounds: { text: string; end(): void }[] = []
    let mic: (samples: Float32Array) => void = () => {}, stopped = false
    const io: SpokenIo = {
      listen: async onSound => { mic = onSound; return { stop() { stopped = true } } },
      understand: async () => understood.shift() ?? '',
      async speak(text): Promise<Playable> {
        let end = () => {}
        const ended = new Promise<void>(resolve => { end = resolve })
        return { play() { log.push('toca ' + text); sounds.push({ text, end }); return ended }, pause: () => log.push('pausa'), resume: () => log.push('segue'), stop() { log.push('cala ' + text); end() } }
      },
      send: async text => { if (text === 'falha') throw new Error('Sem conexão'); log.push('envia ' + text) },
      hushed: () => log.push('calada'), why: error => (error as Error).message,
    }
    const spoken = createSpoken(io)
    return { spoken, log, sounds, say: (sound: Float32Array) => mic(sound), stopped: () => stopped, settle: () => vi.waitFor(() => expect(spoken.state.get().understanding).toBe(0)) }
  }
  const open: ReturnType<typeof createSpoken>[] = []
  afterEach(() => { for (const one of open.splice(0)) one.close() })
  const start = async (understood: string[]) => { const made = world(understood); open.push(made.spoken); await made.spoken.start(); made.say(quiet(1)); return made }

  it('o que é dito é enviado quando a pessoa para de falar', async () => {
    const w = await start(['rode os testes'])
    w.say(voice(1))
    expect(w.spoken.state.get().hearing).toBe(true)
    w.say(quiet(1.5))
    await w.settle()
    expect(w.log).toEqual(['envia rode os testes'])
    expect(w.spoken.state.get()).toMatchObject({ heard: 'rode os testes', hearing: false })
  })
  it('lê as frases na ordem; falar por cima pausa, e o pedido novo cala o resto', async () => {
    const w = await start(['faça outra coisa'])
    w.spoken.say(['um', 'dois', 'três'])
    await vi.waitFor(() => expect(w.log).toEqual(['toca um']))
    w.sounds[0]!.end()
    await vi.waitFor(() => expect(w.log.at(-1)).toBe('toca dois'))
    w.say(voice(1))
    expect(w.log.at(-1)).toBe('pausa')
    w.say(quiet(1.5))
    await vi.waitFor(() => expect(w.log).toContain('envia faça outra coisa'))
    expect(w.log).toContain('cala dois')
    expect(w.log).not.toContain('toca três')
    await vi.waitFor(() => expect(w.spoken.state.get().saying).toBeNull())
  })
  it('um barulho ou o eco dela mesma por cima não a cala: a fala continua de onde parou', async () => {
    const w = await start(['', 'estou lendo o arquivo'])
    w.spoken.say(['Estou lendo o arquivo agora.'])
    await vi.waitFor(() => expect(w.log).toHaveLength(1))
    for (let round = 0; round < 2; round++) { w.say(voice(1)); w.say(quiet(1.5)); await w.settle() }
    expect(w.log.filter(line => line !== 'segue')).toEqual(['toca Estou lendo o arquivo agora.', 'pausa', 'pausa'])
    expect(w.log.at(-1)).toBe('segue')
  })
  it('"pare" por cima só a cala, e nada é enviado', async () => {
    const w = await start(['Pare.'])
    w.spoken.say(['Uma resposta comprida.', 'O resto.'])
    await vi.waitFor(() => expect(w.log).toHaveLength(1))
    w.say(voice(0.6)); w.say(quiet(1.5))
    await w.settle()
    expect(w.log).toContain('calada')
    expect(w.log.some(line => line.startsWith('envia'))).toBe(false)
  })
  it('com o microfone desligado nada é ouvido; uma falha aparece e a conversa segue', async () => {
    const w = await start(['falha', 'de novo'])
    w.spoken.mute(true)
    w.say(voice(1)); w.say(quiet(2))
    expect(w.log).toEqual([])
    w.spoken.mute(false)
    w.say(quiet(0.5)); w.say(voice(1)); w.say(quiet(1.5))
    await w.settle()
    expect(w.spoken.state.get().error).toBe('Sem conexão')
    w.say(voice(1)); w.say(quiet(1.5))
    await w.settle()
    expect(w.log).toEqual(['envia de novo'])
    expect(w.spoken.state.get().error).toBeNull()
    w.spoken.close()
    expect(w.stopped()).toBe(true)
  })
})
