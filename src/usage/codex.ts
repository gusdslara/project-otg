import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Data } from '../common.ts'
import type { Book } from './book.ts'
import type { Source } from './files.ts'

const root = () => process.env.CODEX_HOME || join(homedir(), '.codex')
const FILE = /^rollout-.*-([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl(\.zst)?$/

function list(): string[] {
  const files: string[] = []
  for (const folder of ['sessions', 'archived_sessions']) {
    try { for (const item of readdirSync(join(root(), folder), { withFileTypes: true, recursive: true })) if (item.isFile() && FILE.test(item.name)) files.push(join(item.parentPath, item.name)) } catch { /* Codex was never used here. */ }
  }
  return files
}
const of = (session: string) => list().filter(path => FILE.exec(path.slice(path.lastIndexOf('/') + 1))?.[1] === session)

/**
 * The conversations Codex records. Each answer writes the total of the conversation so far. A copy begins with the lines of the original,
 * so an answer is known by the first conversation of the family and by the total at that point; the same total written again is not another answer.
 */
export const codexSource: Source = {
  agent: 'codex', list, of,
  /** The original goes first, however old, because it says which family the copy belongs to. */
  needs(first) {
    try { const { type, payload } = JSON.parse(first); return type === 'session_meta' && typeof payload?.forked_from_id === 'string' ? of(payload.forked_from_id) : [] } catch { return [] }
  },
  line(book: Book, line: string, state: Data, readingOf) {
    if (!/"type":"(session_meta|turn_context|token_count|task_started|turn_started)"/.test(line)) return
    const { timestamp, type, payload = {} } = JSON.parse(line) as Data
    const at = new Date(timestamp ?? NaN).getTime()
    if (type === 'session_meta') {
      // The second one is of the original.
      if (state.session) return
      state.session = String(payload.id ?? '')
      state.cwd = String(payload.cwd ?? '')
      if (typeof payload.forked_from_id === 'string' && payload.forked_from_id) {
        const original = of(payload.forked_from_id).map(path => readingOf(path)?.state).find(item => item?.session)
        state.family = original?.family ?? payload.forked_from_id
      } else state.family = state.session
      return
    }
    if (!state.session || !at) return
    if (type === 'turn_context') {
      if (typeof payload.model === 'string') state.model = payload.model
      state.effort = typeof payload.effort === 'string' ? payload.effort : null
      if (typeof payload.cwd === 'string') state.cwd = payload.cwd
      return
    }
    if (type !== 'event_msg') return
    if (/_started$/.test(payload.type)) return book.turn('codex', state.session, at)
    const { total_token_usage: total, last_token_usage: last, model_context_window: window } = payload.info ?? {}
    if (payload.type !== 'token_count' || !total || !last) return
    if (state.model && window > 0) book.learn('codex', state.model, { window, at })
    const read = Number(last.cached_input_tokens) || 0, wrote = Number(last.cache_write_input_tokens) || 0
    book.add('codex', state.session, {
      key: ['codex', state.family, total.input_tokens, total.cached_input_tokens, total.output_tokens].join(':'), at, model: state.model ?? null, effort: state.effort ?? null, cwd: state.cwd,
      // The input of Codex already has the cache inside.
      input: Math.max(0, (Number(last.input_tokens) || 0) - read - wrote), cacheRead: read, cacheWrite: wrote, output: Number(last.output_tokens) || 0,
    })
  },
}
