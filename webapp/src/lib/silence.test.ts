import { expect, it } from 'vitest'
import { createSilence, SILENCE, WARNING, type Hush } from './silence'

const RATE = 16_000
/** Som de mentira: um chiado com o volume pedido, em dB, entregue em pedaços como os do navegador. */
function sound(seconds: number, db: number): Float32Array[] {
  const amplitude = 10 ** (db / 20) * Math.sqrt(3), blocks: Float32Array[] = []
  for (let at = 0; at < seconds * RATE; at += 1024) blocks.push(Float32Array.from({ length: 1024 }, () => (Math.random() * 2 - 1) * amplitude))
  return blocks
}
function room() {
  const told: Hush[] = [], silence = createSilence(now => told.push(now))
  return { told, silence, hear(seconds: number, db: number) { for (const block of sound(seconds, db)) silence.push(block, RATE) } }
}
/** Uma frase: sílabas com respiros, como na fala. */
const speak = (here: ReturnType<typeof room>, seconds: number, voice: number, noise: number) => { for (let at = 0; at < seconds; at += 1) { here.hear(0.7, voice); here.hear(0.3, noise) } }

it('o silêncio que encerra é generoso, e o aviso chega antes', () => {
  expect(SILENCE).toBeGreaterThanOrEqual(60)
  const here = room()
  here.hear(SILENCE - WARNING - 2, -60)
  expect(here.told).toEqual([])
  here.hear(4, -60)
  expect(here.told).toEqual(['warning'])
  here.hear(WARNING, -60)
  expect(here.told).toEqual(['warning', 'over'])
})
it('minutos de fala com pausas para pensar nunca avisam nem encerram', () => {
  const here = room()
  for (let turn = 0; turn < 8; turn++) { speak(here, 20, -25, -60); here.hear(45, -60) }
  expect(here.told).toEqual([])
})
it('voz baixa numa sala barulhenta é voz', () => {
  const here = room()
  // Só 9 dB acima de um ventilador ligado.
  for (let turn = 0; turn < 6; turn++) { speak(here, 10, -36, -45); here.hear(50, -45) }
  expect(here.told).toEqual([])
})
it('uma sílaba depois do aviso cancela, e a conta recomeça do zero', () => {
  const here = room()
  here.hear(SILENCE - WARNING + 2, -60)
  here.hear(0.3, -30)
  expect(here.told).toEqual(['warning', 'voice'])
  here.hear(SILENCE - WARNING - 2, -60)
  expect(here.told).toEqual(['warning', 'voice'])
})
it('um estalo não é voz, e um ventilador que liga é aprendido como barulho da sala', () => {
  const here = room()
  here.hear(40, -60)
  for (let turn = 0; turn < 4; turn++) { here.hear(0.05, -20); here.hear(5, -60) }
  expect(here.silence.quiet).toBeGreaterThan(55)
  here.hear(40, -35)
  expect(here.silence.quiet).toBeGreaterThan(5)
  here.hear(SILENCE, -35)
  expect(here.told.at(-1)).toBe('over')
})
it('sem som para medir o tempo não anda: falta de medida não é silêncio', () => {
  const here = room()
  here.hear(SILENCE - WARNING - 5, -60)
  for (let turn = 0; turn < 1000; turn++) here.silence.push(new Float32Array(0), RATE)
  expect(here.told).toEqual([])
})
