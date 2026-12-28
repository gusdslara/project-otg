import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import type { LogPage } from '../../shared/contract.ts'
import { HttpError } from '../common.ts'
import { mask } from '../kanban/text.ts'
import type { HelperService } from '../modules.ts'
import type { System } from './system.ts'
import { logFile, type Piece, type Units } from './units.ts'

type Line = LogPage['lines'][number]
const MAX_LINES = 500, MAX_TEXT = 4000, MAX_FILE = 1024 * 1024

/** A line of a key with neither its start nor its end in the page: the lengths the tools cut at, and not the sum of a file, which is only hexadecimal. */
const loose = (text: string) => text.replace(/(^|[\s|])([A-Za-z0-9+/]{64}|[A-Za-z0-9+/]{70}|[A-Za-z0-9+/]{76})(?=\s*$)/, (whole, before, body) => /^[a-f0-9]+$/i.test(body) || !/[a-z]/.test(body) || !/[A-Z]/.test(body) ? whole : before + '[segredo]')

/** What looks like a credential never leaves the machine. A key takes several lines, so the lines are looked at together. */
export function clean(lines: Line[]): Line[] {
  let key = false
  // The page may start in the middle of a key: what comes before its end is still the key.
  const end = lines.findIndex(({ text }) => /-----END [A-Z ]*PRIVATE KEY-----/.test(text)), start = lines.findIndex(({ text }) => /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text))
  const orphan = end >= 0 && (start < 0 || start > end) ? end : -1
  /** Whoever joins the output of several programs writes the name of each one before the text. */
  const last = (text: string) => /[^\s|]*$/.exec(text.trim())![0]
  return lines.flatMap((line, index) => {
    const text = line.text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|[\x00-\x08\x0b-\x1f\x7f]/g, '')
    if (index <= orphan && (index === orphan || (index === orphan - 1 ? /^[A-Za-z0-9+/=]+$/ : /^[A-Za-z0-9+/=]{16,}$/).test(last(text)))) return []
    if (key) { if (/-----END [A-Z ]*PRIVATE KEY-----/.test(text)) key = false; return [] }
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text) && !/-----END [A-Z ]*PRIVATE KEY-----/.test(text)) key = true
    // The same rule of the command lines that the panel shows (src/runtime.ts).
    const safe = mask(loose(text)).replace(/(--?[\w-]*(?:token|secret|passw(?:or)?d|api-?key|senha)[\w-]*)[ =]+(?!-)\S+/gi, '$1 [segredo]')
    return [{ ...line, text: safe.length > MAX_TEXT ? safe.slice(0, MAX_TEXT) + '…' : safe }]
  })
}

/** "2026-12-26T05:32:01.123456789Z text", as Docker writes with the time. */
function stamped(text: string): (Line & { stamp: string })[] {
  return text.split('\n').flatMap(line => { const [, stamp, rest] = /^(\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)) ?(.*)$/.exec(line.replace(/\r$/, '')) ?? []; return stamp ? [{ at: Date.parse(stamp), text: rest, stamp }] : [] })
}
const nanos = (stamp: string) => { const [, fraction = ''] = /\.(\d+)/.exec(stamp) ?? []; return Math.floor(Date.parse(stamp) / 1000) + '.' + fraction.padEnd(9, '0').slice(0, 9) }
/** Only what came after the last line the person has. Docker counts smaller than Date does, and with the same number of digits the text is in order. */
function after(lines: (Line & { stamp: string })[], cursor: string | undefined, max: number) {
  const fresh = cursor ? lines.filter(({ stamp }) => nanos(stamp) > cursor) : lines
  return { lines: fresh.slice(-max).map(({ stamp: _stamp, ...line }) => line), cursor: fresh.length ? nanos(fresh.at(-1)!.stamp) : cursor }
}

export function parseJournal(text: string): { lines: Line[]; cursor?: string } {
  let cursor: string | undefined
  const lines = text.split('\n').flatMap((line): Line[] => {
    let row: Record<string, unknown>
    try { row = JSON.parse(line) } catch { return [] }
    if (typeof row.__CURSOR === 'string') cursor = row.__CURSOR
    // What is not plain text comes as a list of bytes.
    const message = Array.isArray(row.MESSAGE) ? Buffer.from(row.MESSAGE as number[]).toString('utf8') : typeof row.MESSAGE === 'string' ? row.MESSAGE : ''
    const at = Math.floor(Number(row.__REALTIME_TIMESTAMP) / 1000)
    return message.split('\n').map(part => ({ ...(at > 0 ? { at } : {}), text: part }))
  })
  return { lines, ...(cursor ? { cursor } : {}) }
}

function tailOf(path: string, cursor: string | undefined, max: number): { lines: Line[]; cursor?: string } {
  const fd = openSync(path, 'r')
  try {
    const { size, ino } = fstatSync(fd), [file, read] = (cursor ?? '').split('.').map(Number)
    // Another file with the same name, or the same one emptied, starts over.
    const known = file === ino && read <= size ? read : 0, from = Math.max(known, size - MAX_FILE), bytes = Buffer.alloc(size - from)
    // Counted in the bytes of the file: text in another encoding does not have the same size after it is read.
    const got = bytes.subarray(0, readSync(fd, bytes, 0, bytes.length, from)), end = got.lastIndexOf(10) + 1
    // Half of a line may be half of a password, which nothing would recognize.
    const start = from > known ? Math.min(end, got.indexOf(10) + 1) : 0
    return { lines: got.subarray(start, end).toString('utf8').split('\n').slice(0, -1).slice(-max).map(line => ({ text: line })), cursor: ino + '.' + (from + end) }
  } finally { closeSync(fd) }
}

export async function readLogs(sys: System, units: Units, helper: HelperService | undefined, piece: Piece, input: { lines?: string; cursor?: string }): Promise<LogPage> {
  const max = input.lines === undefined ? 200 : Number(input.lines), cursor = input.cursor || undefined
  if (!Number.isInteger(max) || max < 1 || max > MAX_LINES) throw new HttpError(400, 'Peça de 1 a 500 linhas.')
  if (cursor !== undefined && !/^[\w=;.-]{1,400}$/.test(cursor)) throw new HttpError(400, 'Posição do log inválida.')
  if (!piece.unit.actions.includes('logs')) throw new HttpError(409, piece.unit.locked ?? 'O OTG não alcança o log disto: ele só existe no terminal ou no programa que o abriu.')
  const { unit, container, service, pid } = piece
  const page = (found: { lines: Line[]; cursor?: string }): LogPage => ({ unit: unit.id, lines: clean(found.lines), ...(found.cursor ? { cursor: found.cursor } : {}) })
  const failed = () => new HttpError(502, 'Não deu para ler o log agora. Tente de novo.')
  try {
    if (container && !units.viaHelper()) return page(after(stamped(await units.docker.logs(container.id, { lines: max, since: cursor && /^\d+\.\d{9}$/.test(cursor) ? cursor : undefined })), cursor, max))
    if (container) return page(after(stamped(await helper!.read('logs', [unit.id, String(max)])), cursor, max))
    if (service && (service.scope === 'user' || units.journal())) {
      const name = unit.id.slice(unit.id.indexOf(':') + 1)
      const { code, out } = await sys.run('journalctl', [...(service.scope === 'user' ? ['--user-unit=' + name] : ['--unit=' + name]), '--output=json', '--output-fields=MESSAGE', '--no-pager', '--quiet', '--lines=' + max, ...(cursor ? ['--after-cursor=' + cursor] : [])], { ms: 10_000 })
      if (code !== 0) throw failed()
      const found = parseJournal(out)
      return page({ ...found, cursor: found.cursor ?? cursor })
    }
    if (service) {
      const found = parseJournal(await helper!.read('logs', [unit.id, String(max)]))
      // The helper has no "from here on", so what the person already has is taken out here, by the time.
      const from = Number(cursor) || 0, fresh = found.lines.filter(line => (line.at ?? 0) > from)
      return page({ lines: fresh, cursor: String(fresh.at(-1)?.at ?? cursor ?? 0) })
    }
    const path = pid === undefined ? undefined : logFile(sys, pid)
    if (path) return page(tailOf(path, cursor, max))
  } catch (error) { throw error instanceof HttpError ? error : failed() }
  throw new HttpError(409, 'Isto não tem log que o OTG alcance.')
}
