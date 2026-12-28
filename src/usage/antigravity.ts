import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type { Data } from '../common.ts'
import type { Book } from './book.ts'
import type { Source } from './files.ts'

const root = () => join(homedir(), '.gemini', 'antigravity-cli')

type Field = { number: number; value: number | Uint8Array }
/** The fields of one message of the binary format Antigravity saves in. Undefined when it is not one. */
export function fields(data: Uint8Array): Field[] | undefined {
  const found: Field[] = []
  let at = 0
  const varint = () => {
    let value = 0, scale = 1
    for (;;) {
      const byte = data[at++]
      if (byte === undefined) return NaN
      value += (byte & 127) * scale
      if (byte < 128) return value
      scale *= 128
    }
  }
  while (at < data.length) {
    const tag = varint(), number = Math.floor(tag / 8), kind = tag % 8
    if (!(number > 0)) return undefined
    if (kind === 0) { const value = varint(); if (Number.isNaN(value)) return undefined; found.push({ number, value }) }
    else if (kind === 2) { const size = varint(); if (!(at + size <= data.length)) return undefined; found.push({ number, value: data.subarray(at, at + size) }); at += size }
    else if (kind === 1 || kind === 5) { at += kind === 1 ? 8 : 4; if (at > data.length) return undefined }
    else return undefined
  }
  return found
}
/** The value at a path of field numbers. */
function get(data: Uint8Array | undefined, ...path: number[]): number | Uint8Array | undefined {
  let value: number | Uint8Array | undefined = data
  for (const number of path) {
    if (!(value instanceof Uint8Array)) return undefined
    value = fields(value)?.find(field => field.number === number)?.value
  }
  return value
}
const numberAt = (data: Uint8Array | undefined, ...path: number[]) => { const value = get(data, ...path); return typeof value === 'number' && value >= 0 && value < 1e12 ? value : 0 }
const textAt = (data: Uint8Array | undefined, ...path: number[]) => { const value = get(data, ...path); return value instanceof Uint8Array ? Buffer.from(value).toString('utf8') : '' }

/** "Gemini Neon (High)" is the model with the effort beside it. */
export function modelName(label: string): { label: string; effort: string | null } {
  const found = /^(.*\S)\s*\((low|medium|high|xhigh|max)\)$/i.exec(label.trim())
  return found ? { label: found[1], effort: found[2].toLowerCase() } : { label: label.trim(), effort: null }
}

/** The step in which the owner wrote. */
const REQUEST = 14

function folderOf(session: string): string {
  const file = join(root(), 'conversation_summaries.db')
  if (!existsSync(file)) return ''
  const db = new DatabaseSync(file, { readOnly: true, timeout: 1000 })
  try { return fileURLToPath(JSON.parse(String(db.prepare('SELECT workspace_uris FROM conversation_summaries WHERE conversation_id = ?').get(session)?.workspace_uris))[0]) } catch { return '' } finally { db.close() }
}

/**
 * Antigravity saves each conversation in a database of its own, with one record for each answer of the model. The format has no
 * documentation: a record that does not look like the known one is left out, and the screen says there is no count instead of a wrong one.
 */
export const antigravitySource: Source = {
  agent: 'antigravity', beside: '-wal',
  list() { try { return readdirSync(join(root(), 'conversations')).filter(name => name.endsWith('.db')).map(name => join(root(), 'conversations', name)) } catch { return [] } },
  of(session) { const file = join(root(), 'conversations', session + '.db'); return /^[a-z0-9-]{1,80}$/i.test(session) && existsSync(file) ? [file] : [] },
  read(book: Book, path: string, state: Data) {
    const session = basename(path, '.db'), db = new DatabaseSync(path, { readOnly: true, timeout: 1000 })
    try {
      const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => String(row.name)))
      if (!tables.has('gen_metadata') || !tables.has('steps')) return
      state.cwd ||= folderOf(session)
      // A step has the time and the id of the answer; the other record has the model and the count.
      const times = new Map<string, number>()
      for (const row of db.prepare('SELECT step_type, metadata FROM steps WHERE idx >= ? ORDER BY idx').iterate(Math.max(0, Number(state.step ?? 0) - 20))) {
        const data = row.metadata as Uint8Array | null
        if (!data) continue
        const at = numberAt(data, 1, 1) * 1000, answer = textAt(data, 9, 11)
        if (at && answer) times.set(answer, at)
        if (at && Number(row.step_type) === REQUEST) book.turn('antigravity', session, at)
      }
      const answers = db.prepare('SELECT idx, data FROM gen_metadata WHERE idx >= ? ORDER BY idx').all(Number(state.next ?? 0)).map(row => {
        const data = (row.data as Uint8Array | null) ?? undefined, answer = textAt(data, 1, 4, 11)
        return { idx: Number(row.idx), data, answer, at: times.get(answer) }
      })
      // One without its step takes the time of the one before. At the end of the list the step may still come, so it waits.
      const last = answers.findLastIndex(item => item.at || !item.answer)
      for (const [index, { idx, data, answer, at: exact }] of answers.slice(0, last + 1).entries()) {
        const at = exact ?? answers.slice(0, index).findLast(item => item.at)?.at ?? answers.slice(index).find(item => item.at)?.at
        state.next = idx + 1
        if (!data || !answer || !at) continue
        const { label, effort } = modelName(textAt(data, 1, 21)), window = numberAt(data, 1, 9, 10, 4)
        // Some names repeat the effort at the end, and the list of the agent has it apart.
        const model = textAt(data, 1, 19).replace(new RegExp('-' + effort + '$'), '')
        if (model) book.learn('antigravity', model, { label: label || null, window, at })
        book.add('antigravity', session, {
          key: 'antigravity:' + answer, at, model: model || null, effort, cwd: state.cwd,
          input: numberAt(data, 1, 4, 2), cacheRead: numberAt(data, 1, 4, 5), cacheWrite: 0, output: numberAt(data, 1, 4, 3), context: numberAt(data, 1, 9, 10, 1),
        })
      }
      state.step = Number(db.prepare('SELECT MAX(idx) AS last FROM steps').get()?.last ?? 0)
    } finally { db.close() }
  },
}
