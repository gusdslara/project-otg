import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, expect, test, type Browser, type Page } from '@playwright/test'

export const speech = (name: string) => join(process.env.OTG_VOICE_SPEECHES!, name + '.ogg')
export const phrase = (name: string) => readFileSync(join(import.meta.dirname, 'falas', name + '.txt'), 'utf8').trim()
export const words = (text: string): string[] => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[a-z0-9]+/g) ?? []
export const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args])

let browser: Browser | undefined
export async function closeBrowser() { await browser?.close(); browser = undefined }

export interface Microphone { page: Page; seconds: number; asked: string[] }
/** Um navegador cujo microfone toca uma fala, uma vez, depois de um instante de silêncio. Sem nome, o microfone fica mudo. then: outra fala depois de uma pausa, em segundos. */
export async function microphone(name?: string, then?: { pause: number; name: string }): Promise<Microphone> {
  await closeBrowser()
  const folder = test.info().outputPath('microfone')
  mkdirSync(folder, { recursive: true })
  const file = join(folder, 'fala.wav')
  if (name && then) ffmpeg('-i', speech(name), '-i', speech(then.name), '-filter_complex', `[0]adelay=1500,apad=pad_dur=${then.pause}[a];[1]anull[b];[a][b]concat=n=2:v=0:a=1`, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', file)
  else ffmpeg(...(name ? ['-i', speech(name), '-af', 'adelay=1500'] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '3']), '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', file)
  const seconds = (readFileSync(file).length - 44) / 96_000
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-audio-capture=' + file + '%noloop'] })
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'pt-BR', viewport: { width: 1360, height: 860 }, serviceWorkers: 'block', permissions: ['microphone'] })
  const page = await context.newPage()
  const asked: string[] = []
  page.on('request', request => { if (request.url().endsWith('/v1/transcribe')) asked.push(request.url()) })
  return { page, seconds, asked }
}
export async function login(page: Page, hash: string) {
  await page.goto('/' + hash)
  await page.getByLabel('Senha de acesso').fill('senha-de-teste')
  // O estado da máquina diz se ela transcreve. Numa máquina ocupada ele chega bem depois da tela.
  const known = page.waitForResponse(response => response.url().includes('/v1/inventory') && response.ok())
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByLabel('Senha de acesso')).toBeHidden()
  await known
}
/** OTG_VOICE_SHOTS=<pasta> guarda uma captura de cada passo. */
export const shot = async (page: Page, name: string) => { if (process.env.OTG_VOICE_SHOTS) await page.screenshot({ path: join(process.env.OTG_VOICE_SHOTS, name + '.png') }) }

/** O texto é o que foi dito, com no máximo uma palavra diferente, e os nomes técnicos estão certos. */
export function same(heard: string, name: string, ...names: string[]) {
  const said = words(phrase(name)), got = words(heard)
  console.log(name + ': ' + heard)
  for (const word of names) expect(got, heard).toContain(word)
  expect(said.filter(word => !got.includes(word)).length, heard).toBeLessThanOrEqual(1)
  expect(Math.abs(got.length - said.length), heard).toBeLessThanOrEqual(1)
}
