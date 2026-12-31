import { slugOf } from '../dev/slug.ts'

/** Names that other people, the mail and the site itself live from. No AI gets one, not even free. */
const MAIL = ['mail', 'email', 'smtp', 'imap', 'pop', 'pop3', 'webmail', 'mx', 'autoconfig', 'autodiscover', 'correio', 'dkim', 'dmarc', 'spf']
const TAKEN = new Set([...MAIL, 'www', 'ns', 'ns1', 'ns2', 'ns3', 'ns4', 'ftp', 'cpanel', 'localhost'])
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/
/** The first part of a name is one of them. */
export const reserved = (name: string) => TAKEN.has(name.split('.')[0]!)
export const AI_LIMITS = { card: 3, day: 10 }

/**
 * The name an AI gets for what it asked: the one of the project, alone or with something after it. It only gives the label, and everything else comes
 * from the register, so another project, the domain itself and the mail cannot be written.
 */
export function nameFor(label: unknown, project: string, others: string[]): { name: string } | { refused: string } {
  const slug = slugOf(project), asked = String(label ?? '').trim().toLowerCase()
  if (!slug) return { refused: 'O nome deste projeto não serve para um endereço. Peça a um administrador para criá-lo.' }
  if (!LABEL.test(asked)) return { refused: 'Rótulo inválido. Use de 1 a 30 letras minúsculas, números e hífen, como "card" ou "previa".' }
  if (TAKEN.has(asked) || TAKEN.has(slug)) return { refused: 'Este nome é reservado. Escolha outro rótulo.' }
  const name = asked === slug || asked.startsWith(slug + '-') ? asked : slug + '-' + asked
  const theirs = others.map(slugOf).filter(other => other && other !== slug)
  if (theirs.some(other => asked === other || asked.startsWith(other + '-') || ((name === other || name.startsWith(other + '-')) && other.startsWith(slug + '-')))) return { refused: 'Este nome é de outro projeto. Escolha outro rótulo.' }
  return name.length > 63 ? { refused: 'O nome ficou longo demais. Escolha um rótulo menor.' } : { name }
}
