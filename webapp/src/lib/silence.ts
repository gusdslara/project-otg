/**
 * Quanto silêncio seguido encerra um ditado sozinho, em segundos. É o único lugar que decide isto no console; o aplicativo
 * Android tem o mesmo valor em Quiet.kt, e test/ditado.test.ts reprova os dois diferentes.
 *
 * Um minuto e meio: parar para ler a tela, procurar um nome ou atender alguém leva até um minuto, e um microfone aberto um pouco a mais
 * custa menos do que uma frase perdida. Só serve para não deixar ligado o microfone de quem foi embora.
 */
export const SILENCE = 90
/** O aviso vem antes, com tempo de ler e de dizer qualquer coisa. */
export const WARNING = 15

/** Um pedaço do som medido de cada vez, e por quantos deles o barulho da sala é aprendido (meio minuto). */
const BIN = 0.1, MEMORY = 300
/** Quanto o som precisa passar do barulho da sala para poder ser voz, em dB. Pouco de propósito: na dúvida, é voz. */
const ABOVE = 6
/** Abaixo disto nem voz baixa chega: é o chiado do próprio aparelho. */
const FAINTEST = -65

export type Hush = /** Alguém falou depois do aviso. */ 'voice' | 'warning' | 'over'
export interface Silence {
  /** O som do microfone. O tempo anda pelo som que chegou: sem som para medir, não há silêncio confirmado. */
  push(samples: Float32Array, rate: number): void
  /** Prova de voz que não veio do som: uma palavra reconhecida. */
  voice(): void
  /** Tempo ouvindo sem nenhum sinal de voz, para quem não consegue medir o som. */
  wait(seconds: number): void
  /** Segundos desde a última voz. */
  readonly quiet: number
  /** Quantas vezes houve sinal de voz até agora. */
  readonly heard: number
}

/** Conta o silêncio seguido. Voz é o que passa do barulho da sala, que ele aprende sozinho, ou uma palavra reconhecida. */
export function createSilence(tell: (now: Hush) => void): Silence {
  let quiet = 0, heard = 0, power = 0, time = 0, loud: boolean[] = []
  const levels: number[] = []
  const wait = (seconds: number) => {
    const before = quiet
    quiet += seconds
    if (before < SILENCE - WARNING && quiet >= SILENCE - WARNING) tell('warning')
    if (before < SILENCE && quiet >= SILENCE) tell('over')
  }
  const voice = () => {
    const warned = quiet >= SILENCE - WARNING
    quiet = 0; heard++
    if (warned) tell('voice')
  }
  const bin = (db: number, seconds: number) => {
    levels.push(db)
    if (levels.length > MEMORY) levels.shift()
    // O barulho da sala é o nível dos momentos mais calmos: até quem fala sem parar respira entre as palavras, e um ventilador que ligou é aprendido.
    const floor = [...levels].sort((a, b) => a - b)[Math.floor(levels.length / 10)]!
    loud = [...loud.slice(-2), db > Math.max(floor + ABOVE, FAINTEST)]
    // Dois de três: uma sílaba basta, um estalo não.
    if (loud.filter(Boolean).length >= 2) voice()
    else wait(seconds)
  }
  return {
    push(samples, rate) {
      for (const value of samples) power += value * value
      time += samples.length
      if (time < rate * BIN) return
      bin(10 * Math.log10(power / time + 1e-10), time / rate)
      power = time = 0
    },
    voice, wait,
    get quiet() { return quiet }, get heard() { return heard },
  }
}
