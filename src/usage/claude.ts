import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Data } from '../common.ts'
import type { Book } from './book.ts'
import type { Source } from './files.ts'

const root = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')

/** A request the owner wrote, and not what Claude Code adds to the conversation by itself. */
function asked(row: Data): boolean {
  if (row.isMeta || row.isSidechain || row.isCompactSummary) return false
  const { content } = row.message ?? {}
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map(block => block?.type === 'text' ? block.text : '').join('\n') : ''
  return Boolean(text.trim()) && !/^\s*(<|\[Request interrupted)/.test(text)
}

/**
 * The conversations Claude Code saves, one line for each step. Resuming or copying one repeats the lines of the other with the same id of
 * the answer, and one answer with several blocks is written once for each block, always with the same count.
 */
export const claudeSource: Source = {
  agent: 'claude',
  list() {
    const files: string[] = []
    const add = (folder: string) => { try { for (const item of readdirSync(folder, { withFileTypes: true, recursive: true })) if (item.isFile() && item.name.endsWith('.jsonl')) files.push(join(item.parentPath, item.name)) } catch { /* Claude Code was never used here. */ } }
    add(root())
    return files
  },
  /** The one of the conversation and the ones of its helpers. */
  of(session) {
    if (!/^[a-z0-9-]{1,80}$/i.test(session)) return []
    try {
      return readdirSync(root()).flatMap(folder => {
        const base = join(root(), folder, session)
        const helpers = () => { try { return readdirSync(base, { withFileTypes: true, recursive: true }).filter(item => item.isFile() && item.name.endsWith('.jsonl')).map(item => join(item.parentPath, item.name)) } catch { return [] } }
        return [...(statSync(base + '.jsonl', { throwIfNoEntry: false }) ? [base + '.jsonl'] : []), ...helpers()]
      })
    } catch { return [] }
  },
  line(book: Book, line: string, state: Data) {
    // Most lines are long and say nothing about usage, so they are not even parsed.
    const answer = line.includes('"type":"assistant"') && line.includes('"usage"'), request = !answer && line.includes('"type":"user"') && !line.includes('"tool_result"')
    if (!answer && !request) return
    const row = JSON.parse(line) as Data
    const at = new Date(row.timestamp ?? NaN).getTime(), session = String(row.sessionId ?? state.session ?? '')
    if (!session || !at) return
    state.session = session
    if (request) { if (row.type === 'user' && asked(row)) book.turn('claude', session, at); return }
    const { id, model, usage } = row.message ?? {}
    // What Claude Code writes in the place of an answer did not come from a model.
    if (row.type !== 'assistant' || typeof id !== 'string' || !usage || model === '<synthetic>') return
    const count = (value: unknown) => Math.max(0, Number(value) || 0)
    book.add('claude', session, {
      key: 'claude:' + id, at, model: typeof model === 'string' && model ? model : null, effort: typeof row.effort === 'string' ? row.effort : null, cwd: String(row.cwd ?? ''),
      input: count(usage.input_tokens), cacheRead: count(usage.cache_read_input_tokens), cacheWrite: count(usage.cache_creation_input_tokens), output: count(usage.output_tokens), side: Boolean(row.isSidechain),
    })
  },
}
