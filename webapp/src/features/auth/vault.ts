import { tr } from '@/lib/i18n'
import { saved } from '@/lib/store'
import type { Device } from '@/lib/types'
import { base64ToBytes, bytesToBase64 } from '@/lib/utils'

// Mesmo formato do console anterior: quem já pareou continua entrando com a mesma senha.
const NAME = 'otg-vault'
let unlocked: { key: CryptoKey; salt: Uint8Array<ArrayBuffer> } | undefined

async function vaultKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600_000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
export const hasVault = () => Boolean(saved.get(NAME))
export const clearVault = () => { saved.remove(NAME); unlocked = undefined }

async function open(password: string) {
  const vault = JSON.parse(saved.get(NAME) ?? '') as { salt: string; iv: string; data: string }
  const salt = base64ToBytes(vault.salt)
  const key = await vaultKey(password, salt)
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(vault.iv) }, key, base64ToBytes(vault.data))
  return { key, salt, value: JSON.parse(new TextDecoder().decode(plain)) as unknown }
}

export async function unlockVault(password: string): Promise<Omit<Device, 'id'>[]> {
  try {
    const { key, salt, value } = await open(password)
    unlocked = { key, salt }
    return (Array.isArray(value) ? value : [value]) as Omit<Device, 'id'>[]
  } catch { throw new Error(tr('Senha incorreta ou pareamento local indisponível.')) }
}
export async function saveVault(devices: Device[], password?: string) {
  if (!unlocked) {
    if (!password) throw new Error(tr('Desbloqueie o navegador antes de salvar.'))
    const salt = crypto.getRandomValues(new Uint8Array(16))
    unlocked = { salt, key: await vaultKey(password, salt) }
  }
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plain = new TextEncoder().encode(JSON.stringify(devices.map(({ prefix, token, name }) => ({ prefix, token, name }))))
  const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, unlocked.key, plain)
  saved.set(NAME, JSON.stringify({ salt: bytesToBase64(unlocked.salt), iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(bytes)) }))
}
