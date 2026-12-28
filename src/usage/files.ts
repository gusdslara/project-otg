import { createReadStream, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { setTimeout as rest } from 'node:timers/promises'
import { createZstdDecompress } from 'node:zlib'
import type { Data } from '../common.ts'
import type { Book, Reading } from './book.ts'

/** Where the history of an agent is and how to count what is in it. */
export type Source = {
  agent: string
  list(): string[]
  /** The files of one conversation. */
  of(session: string): string[]
  /** Reads one line of a file that only grows. "state" goes from one line to the next and is saved with the position. */
  line?(book: Book, line: string, state: Data, readingOf: (path: string) => Reading | undefined): void
  /** Files that have to be read before this one, told by its first line. */
  needs?(first: string): string[]
  /** For a history that is not made of lines. */
  read?(book: Book, path: string, state: Data): void
  /** Another file where the changes are written first. */
  beside?: string
}

const PIECE = 4 * 1024 * 1024
/** Between one piece and the next the host answers whoever is waiting. */
const PAUSE = 4

function look(path: string, beside?: string): { size: number; stamp: number } | undefined {
  const file = statSync(path, { throwIfNoEntry: false }), other = beside && statSync(path + beside, { throwIfNoEntry: false })
  return file && { size: file.size + (other ? other.size : 0), stamp: Math.max(file.mtimeMs, other ? other.mtimeMs : 0) }
}

export const stampOf = (path: string, beside?: string) => look(path, beside)?.stamp ?? 0

/** Reads only what is new in a file. True when there was something. */
export async function readFile(book: Book, source: Source, path: string, signal: AbortSignal, waiting = new Set<string>()): Promise<boolean> {
  const now = look(path, source.beside), known = book.reading(path)
  if (!now || waiting.has(path) || (known && known.size === now.size && known.stamp === now.stamp)) return false
  waiting.add(path)
  if (source.read) {
    const state = known?.state ?? {}
    book.together(() => { source.read!(book, path, state); book.saveReading(path, { ...now, offset: 0, state }) })
    return true
  }
  const take = (lines: string[], state: Data) => {
    for (const line of lines) if (line) try { source.line!(book, line, state, other => book.reading(other)) } catch (error) { if (!(error instanceof SyntaxError)) throw error }
  }
  const parents = async (first: string) => { for (const other of source.needs?.(first) ?? []) await readFile(book, source, other, signal, waiting) }
  if (path.endsWith('.zst')) {
    // Compressed when it is old, so it does not grow. What was already counted from the original has the same keys.
    const state: Data = {}, lines: string[] = []
    let left = '', first = true
    const flush = () => book.together(() => take(lines.splice(0), state))
    for await (const piece of createReadStream(path, { signal }).pipe(createZstdDecompress()).setEncoding('utf8')) {
      const parts = (left + piece).split('\n')
      left = parts.pop()!
      if (first && parts.length) { first = false; await parents(parts[0]) }
      lines.push(...parts)
      if (lines.length > 2000) flush()
    }
    lines.push(left)
    flush()
    book.together(() => book.saveReading(path, { ...now, offset: now.size, state }))
    return true
  }
  // A file smaller than before was written again from the beginning.
  const again = !known || now.size < known.offset
  let offset = again ? 0 : known.offset
  const state = again ? {} : known.state
  const handle = await open(path, 'r')
  try {
    let left: Buffer = Buffer.alloc(0)
    while (!signal.aborted) {
      const { bytesRead, buffer } = await handle.read(Buffer.allocUnsafe(PIECE), 0, PIECE, offset + left.length)
      const all = left.length ? Buffer.concat([left, buffer.subarray(0, bytesRead)]) : buffer.subarray(0, bytesRead), end = all.lastIndexOf(10) + 1
      if (end) {
        const lines = all.subarray(0, end).toString('utf8').split('\n')
        if (!offset) await parents(lines[0])
        book.together(() => {
          take(lines, state)
          offset += end
          // Only the last piece marks the file as read; before that the size is of what was read, so the next look goes on.
          book.saveReading(path, { size: offset, stamp: 0, offset, state })
        })
      }
      left = Buffer.from(all.subarray(end))
      if (bytesRead < PIECE) { book.together(() => book.saveReading(path, { ...now, offset, state })); break }
      await rest(PAUSE)
    }
  } finally { await handle.close() }
  return true
}
