import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { digest, HttpError } from '../common.ts'
import { COMMON_WORDS } from './common-words.ts'

/** scrypt; without n, r and p it is the cost used until version 0.3.1. */
export type Password = { salt: string; hash: string; n?: number; r?: number; p?: number }

const OLD = { n: 16_384, r: 8, p: 1 }
/** 128 MB and about a third of a second for each guess. */
const COST = { n: 131_072, r: 8, p: 1 }
export const MIN_LENGTH = 12
const MAX_LENGTH = 256

/** Each calculation takes a lot of memory, so only two run at a time, and a queue that long is somebody guessing. */
const TOGETHER = 2, MAX_QUEUE = 60
let running = 0
const queue: (() => void)[] = []
async function derive(password: string, salt: string, size: number, { n, r, p }: typeof COST): Promise<Buffer> {
  if (running >= TOGETHER) {
    if (queue.length >= MAX_QUEUE) throw new HttpError(429, 'Muita gente entrando ao mesmo tempo. Tente de novo em alguns segundos.', { retryAfter: 10 })
    await new Promise<void>(resolve => queue.push(resolve))
  } else running++
  try {
    return await new Promise<Buffer>((resolve, reject) => scrypt(password, salt, size, { N: n, r, p, maxmem: 256 * n * r }, (error, key) => error ? reject(error) : resolve(key)))
  } finally {
    const next = queue.shift()
    if (next) next(); else running--
  }
}

/** The words nobody has as a password: they cost the same time, so an unknown e-mail is not told apart. */
const DUMMY: Password = { salt: 'ninguem', hash: '0'.repeat(64), ...COST }
export async function passwordMatches(saved: Password | null | undefined, password: unknown): Promise<boolean> {
  if (typeof password !== 'string' || !password || password.length > MAX_LENGTH) return false
  const { salt, hash, n = OLD.n, r = OLD.r, p = OLD.p } = saved ?? DUMMY
  const wanted = Buffer.from(hash, 'hex')
  const found = await derive(password, salt, wanted.length || 32, { n, r, p })
  return Boolean(saved) && wanted.length > 0 && timingSafeEqual(found, wanted)
}
export async function hashPassword(password: string): Promise<Password> {
  const salt = randomBytes(16).toString('hex')
  return { salt, hash: (await derive(password, salt, 32, COST)).toString('hex'), ...COST }
}
/** Made with less work than today's: it is made again at the next login, when the password is at hand. */
export const isOld = ({ n = OLD.n }: Password) => n < COST.n

let common: Set<string> | undefined
/**
 * The 10 thousand most used passwords with 12 characters or more, from SecLists (MIT, Daniel Miessler), each as the start of the SHA-256 of
 * the password in lower case. Shorter ones are already refused by the length.
 */
const isCommon = (password: string) => {
  common ??= new Set(readFileSync(new URL('./common-passwords.txt', import.meta.url), 'utf8').split('\n').filter(Boolean))
  return common.has(digest(password.toLowerCase()).slice(0, 12))
}

const plainly = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
const ALIKE: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' }
/** The longest first, so "administrador" leaves nothing of itself behind. */
const words = [...new Set(COMMON_WORDS)].sort((a, b) => b.length - a.length)

/** What is left of a password without the words everybody uses, also with a number in the place of a letter, and without years and sequences. */
function unusual(text: string): string {
  let left = text, letters = left.replace(/[013457@$!]/g, sign => ALIKE[sign])
  for (const word of words) {
    for (;;) {
      const at = [left.indexOf(word), letters.indexOf(word)].find(index => index >= 0)
      if (at === undefined) break
      const cut = (from: string) => from.slice(0, at) + ' '.repeat(word.length) + from.slice(at + word.length)
      left = cut(left)
      letters = cut(letters)
    }
  }
  return withoutSequences(left.replace(/(?:19|20)\d\d(?!\d)/g, ' ')).replaceAll(' ', '')
}
/** Without 12345, 98765, 777 and abcd. After 9 comes 0. */
function withoutSequences(text: string): string {
  const step = (at: number) => {
    const pair = text.slice(at, at + 2), by = pair.charCodeAt(1) - pair.charCodeAt(0)
    const turn = /^\d\d$/.test(pair) ? by === 9 ? -1 : by === -9 ? 1 : by : /^[a-z]{2}$/.test(pair) ? by : NaN
    return Math.abs(turn) <= 1 ? turn : undefined
  }
  let out = ''
  for (let i = 0; i < text.length;) {
    let end = i
    while (step(i) !== undefined && step(end) === step(i)) end++
    if (end - i >= 2) i = end + 1
    else out += text[i++]
  }
  return out
}

/** Refuses a new password that is easy to guess: one of the most used, or only the name of the person or of the organization, common words and sequences. */
export function requireStrong(value: unknown, about: (string | null | undefined)[] = []): string {
  if (typeof value !== 'string' || [...value].length < MIN_LENGTH) throw new HttpError(400, 'Use uma senha com 12 caracteres ou mais.')
  if (value.length > MAX_LENGTH) throw new HttpError(400, 'A senha é longa demais.')
  const plain = value.toLowerCase(), folded = plainly(value)
  let rest = folded
  for (const word of about.flatMap(text => plainly(text ?? '').split(/[^\p{L}\p{N}]+/u)).filter(word => word.length > 2)) rest = rest.replaceAll(word, '')
  const left = unusual(rest)
  if (isCommon(plain) || new Set(plain).size < 5 || (left !== folded && [...left].length < 8)) throw new HttpError(400, 'Esta senha é fácil de adivinhar. Escolha outra, como quatro palavras sem ligação entre si.')
  return value
}
