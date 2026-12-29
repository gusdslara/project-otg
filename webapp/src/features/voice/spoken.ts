import { createStore, type Store } from '@/lib/store'
import { createDetector } from './detect'
import { isEcho, isHush } from './speakable'

/** Uma fala pronta para tocar. */
export interface Playable { /** Resolve quando acaba, também quando é cortada. */ play(): Promise<void>; pause(): void; resume(): void; stop(): void }
/** O que a conversa falada usa do mundo de fora: o aparelho e a máquina. */
export interface SpokenIo {
  /** Abre o microfone. Cada pedaço vem a 16 kHz. */
  listen(onSound: (samples: Float32Array) => void): Promise<{ stop(): void }>
  understand(sound: Float32Array): Promise<string>
  speak(text: string): Promise<Playable>
  send(text: string): Promise<void>
  /** A IA foi calada: o resto do que ela está escrevendo também não é lido. */
  hushed?(): void
  /** O motivo de um erro, como a tela mostra. */
  why(error: unknown): string
}
export interface SpokenState {
  /** opening: o microfone ainda não abriu. */
  mic: 'opening' | 'on' | 'muted' | 'failed'
  /** Alguém está falando agora. */
  hearing: boolean
  /** Falas ditas que ainda viram texto. */
  understanding: number
  /** O que a IA diz agora. */
  saying: string | null
  /** O último pedido entendido. */
  heard: string | null
  error: string | null
}

/** Uma conversa de mãos livres: ouve, manda, e lê a resposta. Falar por cima cala a IA. */
export function createSpoken(io: SpokenIo): { state: Store<SpokenState>; level: Store<number>; start(): Promise<void>; say(texts: string[]): void; mute(muted: boolean): void; skip(): void; close(): void } {
  const state = createStore<SpokenState>({ mic: 'opening', hearing: false, understanding: 0, saying: null, heard: null, error: null }), level = createStore(0)
  const change = (part: Partial<SpokenState>) => state.set(current => ({ ...current, ...part }))
  const detector = createDetector()
  let microphone: { stop(): void } | undefined, closed = false
  /** O que ainda vai ser dito. A fala seguinte é preparada enquanto a de agora toca, para não haver buraco entre elas. */
  let waiting: { text: string; ready?: Promise<Playable> }[] = [], playing: { sound: Playable; text: string } | null = null, turn = 0, busy = false
  /** O que a IA disse nos últimos instantes, para reconhecer a própria voz dela no microfone. */
  let recent: { text: string; until: number }[] = []
  /** Os pedaços de uma fala comprida, na ordem em que foram ditos. */
  let parts: Promise<string>[] = [], sending: Promise<void> = Promise.resolve(), over = false

  const prepare = (item?: { text: string; ready?: Promise<Playable> }) => { if (item && !item.ready) { item.ready = io.speak(item.text); item.ready.catch(() => {}) } }
  async function talk() {
    if (busy) return
    busy = true
    const mine = turn
    try {
      while (waiting.length && !closed && mine === turn) {
        const item = waiting.shift()!
        prepare(item); prepare(waiting[0])
        const sound = await item.ready!
        if (closed || mine !== turn) { sound.stop(); break }
        playing = { sound, text: item.text }
        recent = [...recent.filter(old => old.until > Date.now()), { text: item.text, until: Infinity }]
        change({ saying: item.text })
        // A pessoa já começou a falar enquanto esta fala era preparada: ela espera a vez.
        const ended = sound.play()
        if (state.get().hearing) { over = true; sound.pause() }
        await ended
        for (const said of recent) if (said.until === Infinity) said.until = Date.now() + 2500
        playing = null
      }
    } catch (error) {
      waiting = []
      if (!closed && mine === turn) change({ error: io.why(error) })
    } finally {
      busy = false; playing = null
      if (!closed) change({ saying: null })
      if (waiting.length && !closed) void talk()
    }
  }
  const resume = () => { if (!state.get().hearing) playing?.sound.resume() }
  function hush() {
    turn++
    if (!closed) io.hushed?.()
    for (const item of waiting) void item.ready?.then(sound => sound.stop(), () => {})
    waiting = []
    playing?.sound.stop()
  }

  const understand = (sound: Float32Array) => {
    const text = io.understand(sound)
    text.catch(() => {})
    parts.push(text)
  }
  function finish() {
    const mine = parts, above = over, said = recent.filter(old => old.until > Date.now()).map(old => old.text).join(' ')
    parts = []; over = false
    if (!mine.length) return resume()
    change({ understanding: state.get().understanding + 1 })
    // Uma fala de cada vez: a segunda não passa na frente da primeira que ainda está sendo entendida.
    sending = sending.then(async () => {
      try {
        const text = (await Promise.all(mine)).map(part => part.trim()).filter(Boolean).join(' ')
        if (closed) return
        if (!text || said && isEcho(text, said)) return
        if (above) hush()
        if (above && isHush(text)) return
        change({ heard: text, error: null })
        await io.send(text)
      } catch (error) { if (!closed) change({ error: io.why(error) }) } finally { if (!closed) { change({ understanding: Math.max(0, state.get().understanding - 1) }); resume() } }
    })
  }

  function onSound(samples: Float32Array) {
    if (closed || state.get().mic !== 'on') return
    const result = detector.push(samples, Boolean(playing) && !state.get().hearing)
    level.set(result.level)
    for (const event of result.events) {
      if (event.type === 'start') { change({ hearing: true }); if (playing) { over = true; playing.sound.pause() } }
      else if (event.type === 'piece') understand(event.sound)
      else { if (event.sound) understand(event.sound); change({ hearing: false }); finish() }
    }
  }
  return {
    state, level,
    async start() {
      change({ mic: 'opening', error: null })
      try {
        const opened = await io.listen(onSound)
        if (closed) opened.stop(); else { microphone = opened; change({ mic: 'on' }) }
      } catch (error) { if (!closed) change({ mic: 'failed', error: io.why(error) }) }
    },
    say(texts) {
      if (closed || !texts.length) return
      waiting.push(...texts.map(text => ({ text })))
      if (playing) prepare(waiting[0])
      void talk()
    },
    mute(muted) {
      if (state.get().mic !== 'on' && state.get().mic !== 'muted') return
      detector.forget(); parts = []; over = false; level.set(0)
      change({ mic: muted ? 'muted' : 'on', hearing: false })
      if (muted) playing?.sound.resume()
    },
    skip: hush,
    close() { closed = true; hush(); microphone?.stop(); level.set(0) },
  }
}
