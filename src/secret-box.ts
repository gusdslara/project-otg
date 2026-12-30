import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { closeSync, fchmodSync, fstatSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { HttpError } from './common.ts'

/** What a secret is for. Each purpose has a key of its own, made from the same file: what is closed for one never opens as another. */
export type Purpose = 'second-factor' | 'cloud' | 'wake' | 'share'
/** Says that the text was closed with the key of a purpose. The second factor came before it and has no mark. */
const MARK = 'v1.'
const SAID: Record<'second-factor' | 'other', Record<'folder' | 'read' | 'write' | 'changed', string>> = {
  'second-factor': {
    folder: 'Falta uma pasta para guardar a chave do segundo fator. Defina OTG_STATE_DIR no serviço do intermediador.',
    read: 'A chave do segundo fator não pôde ser lida.',
    write: 'Não foi possível guardar a chave do segundo fator. Confira o espaço em disco do intermediador.',
    changed: 'A chave do segundo fator mudou e não abre mais este segredo. Use um código de reserva.',
  },
  other: {
    folder: 'Falta uma pasta para guardar a chave do cofre. Defina OTG_STATE_DIR no serviço do intermediador.',
    read: 'A chave do cofre não pôde ser lida.',
    write: 'Não foi possível guardar a chave do cofre. Confira o espaço em disco do intermediador.',
    changed: 'A chave do cofre mudou e não abre mais este segredo. Informe-o de novo.',
  },
}

/** The key as it is in the file, closed to everybody else first: one that came back from a copy may have lost its mode. It throws when it cannot be closed. */
function readKey(file: string): Buffer {
  const at = openSync(file, 'r')
  try {
    if (fstatSync(at).mode & 0o077) {
      try { fchmodSync(at, 0o600) } catch (error) { console.error('Cofre: outros usuários desta máquina podem ler ' + file + ', e a permissão não pôde ser corrigida. Rode chmod 600 nele, como o dono do arquivo.'); throw error }
      console.error('Cofre: outros usuários desta máquina podiam ler ' + file + '. A permissão foi corrigida para 600. Se alguém mais usa esta máquina, troque as chaves dos provedores.')
    }
    return Buffer.from(readFileSync(at, 'utf8').trim(), 'hex')
  } finally { closeSync(at) }
}

/**
 * Keeps secrets unreadable in the database and in its copies. The key is one file that only this service reads, secret.key, and it never goes
 * with a copy of the database. Nothing here writes a secret in a message, and what cannot be opened is said without telling why.
 */
export function createSecretBox(file: string | undefined) {
  let main: Buffer | undefined
  const said = (purpose: Purpose) => SAID[purpose === 'second-factor' ? purpose : 'other']

  function load(purpose: Purpose): Buffer {
    if (main) return main
    const words = said(purpose)
    if (!file) throw new HttpError(422, words.folder)
    let key: Buffer
    try { key = readKey(file) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new HttpError(503, words.read)
      key = randomBytes(32)
      try { writeFileSync(file, key.toString('hex') + '\n', { mode: 0o600, flag: 'wx' }) } catch { throw new HttpError(503, words.write) }
    }
    if (key.length !== 32) throw new HttpError(503, words.read)
    return main = key
  }
  /** The second factor uses the key as it is, which is how its secrets were written before there were other purposes. */
  const keyOf = (purpose: Purpose) => purpose === 'second-factor' ? load(purpose) : Buffer.from(hkdfSync('sha256', load(purpose), '', 'otg ' + purpose, 32))
  // As a list, so that two pieces never read the same as other two.
  const tied = (bound: string | string[]) => Buffer.from(typeof bound === 'string' ? bound : JSON.stringify(bound))

  // At the start, and not only when the first secret is asked for. What is wrong is said again then, to who asked.
  if (file) try { readKey(file) } catch { /* Not there yet, or it is said when it is used. */ }

  return {
    /** Fails now, instead of after the person has typed or read something. */
    ready(purpose: Purpose) { load(purpose) },
    /** `bound` ties the text to where it is kept, such as the person or the account and the provider: copied to another line, it does not open. */
    seal(purpose: Purpose, text: string, bound: string | string[]): string {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', keyOf(purpose), iv).setAAD(tied(bound))
      return (purpose === 'second-factor' ? '' : MARK) + Buffer.concat([iv, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url')
    },
    open(purpose: Purpose, sealed: string, bound: string | string[]): string {
      const key = keyOf(purpose), marked = purpose !== 'second-factor'
      try {
        if (marked && !sealed.startsWith(MARK)) throw new Error('Sem a marca.')
        const bytes = Buffer.from(marked ? sealed.slice(MARK.length) : sealed, 'base64url'), decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 }).setAAD(tied(bound))
        decipher.setAuthTag(bytes.subarray(-16))
        return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8')
      } catch { throw new HttpError(503, said(purpose).changed) }
    },
  }
}
export type SecretBox = ReturnType<typeof createSecretBox>

/** The box as the sign-in uses it: only the second factor, tied to one person. */
export const secondFactor = (box: SecretBox) => ({
  ready() { box.ready('second-factor') },
  seal: (text: string, owner: string) => box.seal('second-factor', text, owner),
  open: (sealed: string, owner: string) => box.open('second-factor', sealed, owner),
})
export type Cipher = ReturnType<typeof secondFactor>
