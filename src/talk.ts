import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { HttpError, type Data } from './common.ts'
import { localFolder, localSpeech } from './voice.ts'

const exec = promisify(execFile)
/** Closed after this long without anybody talking: open it takes close to a gigabyte. */
const IDLE = 5 * 60_000, DEADLINE = 60_000
const RATE = 16_000, MOST_SOUND = 30 * RATE * 2, MOST_TEXT = 600
const LANGS = ['pt', 'en', 'es', 'fr'], VOICES = 10
const FAILED = 'O motor de voz desta máquina falhou. Rode scripts/install-voice.sh de novo na pasta do OTG.'

/** The sound of the microphone, 16 kHz mono of 16 bits with no header, in a file that lasts as long as the work. */
export async function hearSpoken(audio: unknown, listen: (path: string) => Promise<string>): Promise<string> {
  const sound = typeof audio === 'string' ? Buffer.from(audio, 'base64') : Buffer.alloc(0)
  if (!sound.length || sound.length % 2) throw new HttpError(400, 'Áudio inválido.')
  if (sound.length > MOST_SOUND) throw new HttpError(413, 'Fala longa demais para enviar de uma vez.')
  return inFolder(async folder => {
    const path = join(folder, 'fala.wav'), head = Buffer.alloc(44)
    head.write('RIFF'); head.writeUInt32LE(36 + sound.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
    head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(sound.length, 40)
    writeFileSync(path, Buffer.concat([head, sound]), { mode: 0o600 })
    return await listen(path)
  })
}
async function inFolder<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = mkdtempSync(join(tmpdir(), 'otg-conversa-'))
  try { return await work(folder) } finally { rmSync(folder, { recursive: true, force: true }) }
}

type Waiting = { done: (answer: Data) => void; fail: (error: Error) => void }
/** The engine of this machine kept open while somebody talks: one process, with one sentence at a time. */
export function createTalk({ idle = IDLE }: { idle?: number } = {}) {
  let program: ChildProcess | undefined, rest: NodeJS.Timeout | undefined, next = 0
  const waiting = new Map<number, Waiting>()
  const close = () => { clearTimeout(rest); program?.kill('SIGKILL'); program = undefined }

  function running(): ChildProcess {
    if (program) return program
    const child = spawn(process.execPath, [fileURLToPath(new URL('./voice-local.ts', import.meta.url)), localFolder(), '--conversa'], { stdio: ['pipe', 'pipe', 'ignore'], env: {} })
    program = child
    // What was asked to a program that closed has no answer any more.
    const over = () => { if (program === child) program = undefined; for (const [id, { fail }] of waiting) { waiting.delete(id); fail(new HttpError(503, FAILED)) } }
    child.on('error', over); child.on('exit', over); child.stdin!.on('error', () => {})
    createInterface({ input: child.stdout! }).on('line', line => {
      let answer: Data
      try { answer = JSON.parse(line) } catch { return }
      const one = waiting.get(answer.id)
      waiting.delete(answer.id)
      if (answer.error) one?.fail(new HttpError(503, FAILED)); else one?.done(answer)
    })
    return child
  }
  async function ask(request: Data): Promise<Data> {
    clearTimeout(rest)
    const child = running(), id = ++next
    let late: NodeJS.Timeout | undefined
    try {
      return await new Promise<Data>((done, fail) => {
        waiting.set(id, { done, fail })
        late = setTimeout(close, DEADLINE)
        child.stdin!.write(JSON.stringify({ ...request, id }) + '\n')
      })
    } finally {
      clearTimeout(late)
      if (!waiting.size) { clearTimeout(rest); rest = setTimeout(close, idle).unref() }
    }
  }

  return {
    open: () => { void ask({}).catch(() => {}) },
    hear: async (path: string) => String((await ask({ hear: path })).text ?? ''),
    async say(text: unknown, lang: unknown, voice: unknown): Promise<{ audio: string; mime: string }> {
      if (typeof text !== 'string' || !/[\p{L}\p{N}]/u.test(text) || text.length > MOST_TEXT) throw new HttpError(400, 'Texto inválido para falar.')
      if (!localSpeech()) throw new HttpError(503, 'Esta máquina ainda não tem voz. Rode scripts/install-voice.sh de novo na pasta do OTG.', { setup: true })
      return inFolder(async folder => {
        const file = join(folder, 'voz.wav'), small = join(folder, 'voz.mp3')
        await ask({ say: text, file, lang: LANGS.includes(String(lang)) ? lang : 'pt', sid: Number.isInteger(voice) && Number(voice) >= 0 && Number(voice) < VOICES ? voice : 0 })
        // Fourteen times smaller, for whoever listens on a mobile network.
        await exec('ffmpeg', ['-v', 'error', '-y', '-i', file, '-ac', '1', '-b:a', '48k', small], { timeout: 20_000 }).catch(() => { throw new HttpError(503, FAILED) })
        return { audio: readFileSync(small).toString('base64'), mime: 'audio/mpeg' }
      })
    },
    close,
  }
}
