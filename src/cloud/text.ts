import type { Text } from '../../shared/contract.ts'
import { mask } from '../kanban/text.ts'

/** What a screen gets of a console, in bytes, and the longest line of it. */
export const CONSOLE_MAX = 256 * 1024, LINE_MAX = 1000
// The colours and movements of a terminal, the titles of its window, and any other character that is not text.
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b\n]*(?:\x07|\x1b\\)?|[PX^_][^\x1b\n]*(?:\x1b\\)?|[ -/]*[0-~])/g, CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g
const VALUE = String.raw`(?:"[^"\n]*"?|'[^'\n]*'?|[^\s"',;]+)`
/** The first boot of a machine prints its password, and any program prints what it was called with. Each of these keeps $1 and takes away the rest. */
const SAID: RegExp[] = [
  // --db-password X, x-api-key: X, DB_PASS=X, PASSPHRASE=X
  new RegExp(String.raw`(?<![\w-])(--?[\w-]{0,40}(?:token|secret|passw(?:or)?d|api-?key|senha)[\w-]{0,40}[ =]+)(?!-)` + VALUE, 'gi'),
  new RegExp(String.raw`(?<![\w-])([\w-]{0,40}(?:api-key|_pass|_pwd|_pw|passphrase)["']?\s*[=:]\s*)` + VALUE, 'gi'),
  // "Senha do painel: X", "A temporary password is generated for root@localhost: X"
  /\b((?:password|passwd|passphrase|senha)\b[^:\n]{0,80}:\s+)[^\s[]\S{3,}/gi,
  // "Setting the password to 'X'", "The password is X": without quotes only what looks made up, so that an ordinary sentence stays.
  /\b((?:[Pp]assword|PASSWORD|[Pp]assphrase|[Ss]enha)\b[^\n]{0,60}?\s(?:is|to|é|para)\s+)(?:'[^'\n]+'|"[^"\n]+"|(?=\S{0,60}(?:\d|[a-z][A-Z]))\S{6,})/g,
  /((?:^|\s)(?:-u|--user)[ =]?["']?[^\s:"']{1,64}:)[^\s"']+/gm,
  /\b((?:mysql|mariadb)[\w-]{0,20}\s(?:[^\n]{0,200}?\s)?-p)[^\s]+/g,
  /\b(sshpass\s+-p\s*)\S+/g,
  /([\w.-]{1,32}:)[^\s"':]+(?=[^\n]{0,80}\bchpasswd\b)/g,
]
/** cloud-init says "Set the following 'random' passwords", and then one user:password in each line. */
const FIRST = /\brandom\b.{0,3} passwords?\b/i, PAIR = /^((?:\[[^\]\n]{0,40}\]\s*)?(?:[\w.-]{1,40}\[\d+\]:\s*)?[\w.-]{1,32}:)\S+\s*$/
function firstBoot(text: string): string {
  let left = 0
  return text.split('\n').map(line => { if (FIRST.test(line)) { left = 20; return line } return left-- > 0 ? line.replace(PAIR, '$1[segredo]') : line }).join('\n')
}

/**
 * The end of it, in lines of an ordinary size, before anything looks for a credential: what comes from the provider has no limit, and the cost of that
 * search grows with the length of a line. A cut never leaves half a word, and never the end of a key without its beginning.
 */
export function bounded(text: string, secrets: readonly string[] = []): { text: string; cut: boolean } {
  let cut = false
  const tail = (value: string, max: number) => {
    if (value.length <= max) return value
    cut = true
    const end = value.slice(-max), line = end.indexOf('\n'), at = line < 0 ? end.search(/\s/) : line
    return at < 0 ? '' : end.slice(at + 1)
  }
  let plain = tail(text, 2 * CONSOLE_MAX).replace(/\r\n?/g, '\n').replace(ANSI, '').replace(CONTROL, '')
  for (const secret of secrets) if (secret.length >= 8) plain = plain.replaceAll(secret, '[segredo]')
  plain = tail(plain, CONSOLE_MAX)
  const end = cut ? /-----END [A-Z ]{0,40}PRIVATE KEY-----/.exec(plain) : null
  if (end && !/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----/.test(plain.slice(0, end.index))) plain = '[chave privada]' + plain.slice(end.index + end[0].length)
  const lines = plain.split('\n').map(line => {
    if (line.length <= LINE_MAX) return line
    cut = true
    return line.slice(0, LINE_MAX - 1).replace(/\S*$/, '') + '…'
  })
  return { text: lines.join('\n'), cut }
}
/** What the provider wrote, as plain text: no colour, no command to the terminal, no credential. The end is what matters, so that is what stays. */
export function shown(raw: string, secrets: readonly string[] = []): { text: string; cut: boolean } {
  const { text, cut } = bounded(raw, secrets)
  let plain = firstBoot(mask(text, secrets))
  for (const pattern of SAID) plain = plain.replace(pattern, '$1[segredo]')
  const bytes = Buffer.from(plain)
  if (bytes.length <= CONSOLE_MAX) return { text: plain, cut }
  plain = bytes.subarray(-CONSOLE_MAX).toString('utf8')
  return { text: plain.slice(plain.indexOf('\n') + 1), cut: true }
}
/** Undefined when it failed, or took longer than anybody should wait for. */
export async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined
  try { return await Promise.race([work, new Promise<undefined>(done => { timer = setTimeout(() => done(undefined), ms) })]) } catch { return undefined } finally { clearTimeout(timer) }
}
/** Where a sentence goes without its parameters apart, such as the reason of a button that is off. */
export const flat = ({ text, params = {} }: Text) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params[name] ?? ''))
export const say = (text: string, params?: Text['params']): Text => ({ text, ...(params ? { params } : {}) })