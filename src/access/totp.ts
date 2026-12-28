import { randomBytes } from 'node:crypto'
import { digest } from '../common.ts'

/** What the authenticator application shows as the name of the service. */
const ISSUER = 'Project OTG'
const PERIOD = 30
/** Loaded only when somebody uses it: the host imports the relay too, and there may be no node_modules there. */
const library = () => import('otpauth')
const totp = async (secret: string, label = '') => {
  const { TOTP, Secret } = await library()
  return new TOTP({ issuer: ISSUER, label, algorithm: 'SHA1', digits: 6, period: PERIOD, secret: Secret.fromBase32(secret) })
}

/** 20 bytes, in base32, and the address the QR code carries. */
export async function newSecret(label: string): Promise<{ uri: string; secret: string }> {
  const { Secret } = await library()
  const secret = new Secret({ size: 20 }).base32
  return { secret, uri: (await totp(secret, label)).toString() }
}
/** The number of the period the code belongs to, or nothing when it is wrong. One period before and one after are accepted, for a clock that is off. */
export async function counterOf(secret: string, code: string, now = Date.now()): Promise<number | undefined> {
  if (!/^\d{6}$/.test(code)) return
  const delta = (await totp(secret)).validate({ token: code, window: 1, timestamp: now })
  return delta === null ? undefined : Math.floor(now / 1000 / PERIOD) + delta
}

/** Ten codes that are worth once each, for whoever lost the phone. Only the hash of each one is kept. */
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => randomBytes(8).toString('hex').replace(/(.{4})(?=.)/g, '$1-'))
/** Typed with or without the dashes, with a space in the middle or in capital letters. */
export const recoveryHash = (code: string) => { const plain = code.toLowerCase().replace(/[^0-9a-f]/g, ''); return plain.length === 16 ? digest('reserva:' + plain) : undefined }
/** What was typed, as the six digits or as it came. */
export const typedCode = (value: unknown): string => typeof value === 'string' ? value.trim().slice(0, 64).replace(/^(\d{3})[\s-](\d{3})$/, '$1$2') : ''
