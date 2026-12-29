/** O ritmo em que a máquina ouve. */
export const RATE = 16_000
const FRAME = 512
const seconds = (value: number) => Math.round(value * RATE / FRAME)
/** Uma pausa para pensar não encerra a frase; acima disto, a pessoa acabou de falar. */
const PAUSE = seconds(1.15), BEFORE = seconds(0.35), SHORTEST = seconds(0.22), LONGEST = seconds(20)
/** Quanto a voz passa do barulho da sala, em dB. Com a IA falando, o que sobra dela no microfone também é barulho. */
const ABOVE = 11, OVER_SPEAKER = 10, FAINTEST = -52

export type Heard = { type: 'start' } | { type: 'end'; /** Nula: foi curto demais para ser fala. */ sound: Float32Array | null } | { type: 'piece'; sound: Float32Array }

/** O som do aparelho (44,1 ou 48 kHz) no ritmo da máquina. Cada amostra é a média das que ela substitui. */
export function createResampler(from: number) {
  const step = from / RATE
  let sum = 0, count = 0, next = step, at = 0
  return (samples: Float32Array): Float32Array => {
    if (step === 1) return samples
    const out: number[] = []
    for (const value of samples) {
      sum += value; count++; at++
      if (at >= next) { out.push(sum / count); sum = count = 0; next += step }
    }
    at -= Math.floor(at / from) * from
    // Sem isto os dois contadores cresceriam sem parar numa conversa longa.
    if (next > from) { next -= Math.floor(next / from) * from; if (next <= at) next += step }
    return Float32Array.from(out)
  }
}

/** Diz quando alguém começa e acaba de falar, pelo volume acima do barulho da sala, que ele aprende sozinho. */
export function createDetector() {
  let rest = new Float32Array(0), before: Float32Array[] = [], spoken: Float32Array[] | null = null
  let floor = -50, loud = 0, quiet = 0, voiced = 0
  let levels: number[] = []
  const join = (frames: Float32Array[]) => { const all = new Float32Array(frames.length * FRAME); frames.forEach((frame, index) => all.set(frame, index * FRAME)); return all }
  const forget = () => { spoken = null; before = []; levels = []; loud = quiet = voiced = 0 }

  function hear(frame: Float32Array, speaking: boolean): { level: number; events: Heard[] } {
    let power = 0
    for (const value of frame) power += value * value
    const db = Math.max(-90, 10 * Math.log10(power / FRAME + 1e-9)), events: Heard[] = []
    const threshold = Math.max(floor + ABOVE, FAINTEST) + (speaking ? OVER_SPEAKER : 0)
    const level = Math.min(1, Math.max(0, (db - floor - 4) / 36))
    if (!spoken) {
      // Desce logo e sobe devagar: a sala que ficou barulhenta é aprendida, e uma palavra não vira barulho.
      floor = db < floor ? floor + (db - floor) * 0.3 : Math.min(-25, floor + Math.min(db - floor, 1) * 0.04)
      before.push(frame)
      if (before.length > BEFORE) before.shift()
      loud = db > threshold ? loud + 1 : 0
      if (loud < (speaking ? 7 : 3)) return { level, events }
      spoken = before; before = []; voiced = loud; quiet = 0; levels = []
      return { level, events: [{ type: 'start' }] }
    }
    spoken.push(frame); levels.push(db)
    if (db > threshold - 5) { voiced++; quiet = 0 } else quiet++
    if (quiet >= PAUSE) {
      const sound = voiced >= SHORTEST ? join(spoken.slice(0, spoken.length - quiet + BEFORE)) : null
      forget()
      events.push({ type: 'end', sound })
    } else if (spoken.length >= LONGEST) {
      events.push({ type: 'piece', sound: join(spoken) })
      // Uma fala tem respiros; um som que nunca baixa é da sala (um ventilador que ligou), e passa a ser o chão.
      floor = Math.max(floor, Math.min(-25, levels.sort((a, b) => a - b)[Math.floor(levels.length / 10)]!))
      spoken = []; levels = []
    }
    return { level, events }
  }
  return {
    push(samples: Float32Array, speaking = false): { level: number; events: Heard[] } {
      const all = new Float32Array(rest.length + samples.length), events: Heard[] = []
      all.set(rest); all.set(samples, rest.length)
      let level = 0, at = 0
      for (; at + FRAME <= all.length; at += FRAME) { const result = hear(all.slice(at, at + FRAME), speaking); level = Math.max(level, result.level); events.push(...result.events) }
      rest = all.slice(at)
      return { level, events }
    },
    /** O microfone foi desligado no meio: o que estava sendo dito não vai. */
    forget,
  }
}

/** 16 bits, sem cabeçalho, em base64: o que a máquina recebe em POST voice. */
export function encode(sound: Float32Array): string {
  const bytes = new Uint8Array(new Int16Array(Float32Array.from(sound, value => Math.max(-1, Math.min(1, value)) * 32_767)).buffer)
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}
