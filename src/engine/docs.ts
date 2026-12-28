import type { Data } from '../common.ts'
import type { CardDocs } from '../kanban/domain.ts'
import type { Changed } from './guard.ts'

const TEXT = /\.(mdx?|markdown|rst|adoc|asciidoc)$/i, INSIDE = /(^|\/)(docs?|documentation|wiki)\/.+\.(txt|html?|org)$/i, BARE = /(^|\/)README$/i
/** Instructions of the agents and folders of tools are not documentation of the project, and most of them are protected. */
const OTHER = /(^|\/)(\.[^/]+\/|node_modules\/|vendor\/|(CLAUDE|AGENTS|GEMINI)(\.local)?\.md$|LICEN[CS]E)/i

export const isDocs = (path: string) => (TEXT.test(path) || INSIDE.test(path) || BARE.test(path)) && !OTHER.test(path)

/** Whether the documentation went along with the change, read from the diff alone. A file that only gained empty lines does not count. */
export async function docsOf(changes: Changed[], patch: (path: string) => Promise<string>, reason: string | null | undefined): Promise<CardDocs> {
  const files: string[] = []
  for (const { path, status } of changes) {
    if (isDocs(path) && (status === 'D' || (await patch(path)).split('\n').some(line => /^[+-](?![+-]{2} )\s*\S/.test(line)))) files.push(path)
  }
  return files.length ? { state: 'updated', files: files.slice(0, 50) } : reason ? { state: 'waived', reason } : { state: 'missing' }
}

/** The reason in the last answer, for an agent without the tools of the card. */
export const saidNotNeeded = (answer: string): string | undefined => /^[\s*_>-]*sem documenta[çc][ãa]o[*_]*\s*:[\s*_]*(\S.{9,})$/im.exec(answer)?.[1]?.trim()

/** Whoever wrote the change chose these words: they stay in one line, and in a prompt they also go inside untrusted(). */
const flat = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ')
const list = (files: string[], max: number) => files.slice(0, max).map(flat).join(', ') + (files.length > max ? ' (+' + (files.length - max) + ')' : '')
/** The same words in the card, in the PR and for the reviewer. */
export const docsText = (docs: Data): string => docs.state === 'updated' ? 'Documentação atualizada: ' + list(docs.files, 8) + '.'
  : docs.state === 'waived' ? 'Documentação dispensada: ' + flat(docs.reason) : 'Documentação faltando: a IA foi lembrada uma vez e o card seguiu sem ela.'
