import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { claudeTalk } from './agents.ts'
import { HttpError, type Data } from './common.ts'
import { clip } from './kanban/text.ts'
import { transcriptOf } from './terminal-agents.ts'

/**
 * Claude Code keeps the whole conversation of each subagent in a file of its own, next to the one of the conversation that created it.
 * Reading it there works the same for a conversation of the OTG and for one of a terminal, while the subagent works and after it ended.
 */
export type SubagentLine = {
  id: string; role: string; type?: string; model?: string; status: 'running' | 'done' | 'stopped'
  /** What it does now or, when it ended, the beginning of its answer. */
  summary?: string
  /** The action of the conversation that created it. */
  tool?: string
  startedAt?: number; endedAt?: number; actions: number
}
const NAME = /^agent-([a-z0-9_-]{1,80})\.jsonl$/i
const MAX_AGENTS = 200, MAX_FILE = 32 * 1024 * 1024, MAX_ROWS = 400, MAX_BYTES = 1_500_000

/** File of each subagent, the ones that a workflow started included. */
function filesOf(cwd: string, session: string): Map<string, string> {
  const talk = transcriptOf(cwd, session), found = new Map<string, string>()
  if (!talk) return found
  const root = join(dirname(talk), session, 'subagents')
  const walk = (dir: string, depth: number) => {
    let items: import('node:fs').Dirent[] = []
    try { items = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const item of items) {
      const id = item.isFile() ? NAME.exec(item.name)?.[1] : undefined
      if (id) found.set(id, join(dir, item.name))
      else if (item.isDirectory() && depth < 2) walk(join(dir, item.name), depth + 1)
    }
  }
  if (existsSync(root)) walk(root, 0)
  return found
}

const parse = (text: string): Data | undefined => { try { const value = JSON.parse(text); return value && typeof value === 'object' ? value : undefined } catch { return undefined } }
const timeOf = (row: Data | undefined) => new Date(row?.timestamp ?? NaN).getTime() || undefined
function read(file: string): { rows: Data[]; meta: Data } {
  if (statSync(file).size > MAX_FILE) throw new HttpError(413, 'A conversa deste subagente é grande demais para abrir aqui.')
  // The last line may still be being written.
  const rows = readFileSync(file, 'utf8').split('\n').flatMap(line => parse(line) ?? [])
  let meta: Data = {}
  try { meta = parse(readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')) ?? {} } catch { /* An older Claude Code does not write it. */ }
  return { rows, meta }
}

const word = (value: unknown, max = 120) => typeof value === 'string' && value.trim() ? clip(value.replace(/\s+/g, ' ').trim(), max) : undefined
/** A finished file never changes again, and a conversation may have hundreds of them. */
const known = new Map<string, { stamp: string; line: SubagentLine; ended: boolean }>()

function lineOf(id: string, file: string, busy: boolean): SubagentLine {
  const { size, mtimeMs } = statSync(file), stamp = size + ':' + mtimeMs + ':' + metaStamp(file)
  let kept = known.get(file)
  if (kept?.stamp !== stamp) {
    const { rows, meta } = read(file), talk = claudeTalk(rows), said = rows.filter(row => row.type === 'assistant' || row.type === 'user')
    const last = said.at(-1), answer = talk.findLast(message => message.role === 'assistant'), action = talk.findLast(message => message.role === 'tool'), request = talk.find(message => message.role === 'user')
    // It ended when its last word was an answer that asks for nothing else.
    const ended = meta.finished === true || (last?.type === 'assistant' && last.message?.stop_reason === 'end_turn')
    const model = said.findLast(row => row.type === 'assistant' && row.message?.model && row.message.model !== '<synthetic>')?.message.model
    kept = { stamp, ended, line: {
      id, role: word(meta.name) ?? word(meta.description) ?? word(request?.text, 80) ?? 'Subagente', status: 'done', actions: talk.filter(message => message.role === 'tool').length,
      ...(word(meta.agentType) ? { type: word(meta.agentType) } : {}), ...(word(model) ? { model: word(model) } : {}),
      ...(word(meta.enclosingToolUseId ?? meta.toolUseId) ? { tool: word(meta.enclosingToolUseId ?? meta.toolUseId) } : {}),
      ...(word(ended ? answer?.text : action?.text ?? answer?.text, 300) ? { summary: word(ended ? answer?.text : action?.text ?? answer?.text, 300) } : {}),
      ...(timeOf(rows[0]) ? { startedAt: timeOf(rows[0]) } : {}), endedAt: timeOf(last) ?? Math.round(mtimeMs),
    } }
    if (known.size > 2000) known.clear()
    known.set(file, kept)
  }
  // In a terminal the conversation may already rest while its subagents still write.
  const status = kept.ended ? 'done' as const : busy || Date.now() - mtimeMs < 60_000 ? 'running' as const : 'stopped' as const
  const { endedAt, ...line } = kept.line
  return { ...line, status, ...(status === 'running' ? {} : { endedAt }) }
}
const metaStamp = (file: string) => { try { return statSync(file.replace(/\.jsonl$/, '.meta.json')).mtimeMs } catch { return 0 } }

/** The ones at work first, then the newest. */
export function subagentsOf(cwd: string, session: string, busy: boolean): SubagentLine[] {
  const lines = [...filesOf(cwd, session)].flatMap(([id, file]) => { try { return [lineOf(id, file, busy)] } catch { return [] } })
  return lines.sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || (b.startedAt ?? 0) - (a.startedAt ?? 0)).slice(0, MAX_AGENTS)
}

/** The conversation of one subagent, as the screens show any other. The oldest part goes first when it does not fit. */
export function subagentTalk(cwd: string, session: string, id: string, busy: boolean): { agent: SubagentLine; messages: Data[]; cut: boolean } {
  const file = filesOf(cwd, session).get(id)
  if (!file) throw new HttpError(404, 'Subagente não encontrado nesta conversa.')
  const agent = lineOf(id, file, busy)
  const all = claudeTalk(read(file).rows, cwd, agent.status === 'running').map((message, index): Data => ({ at: null, ...message, sequence: index + 1 }))
  let first = all.length, size = 0
  while (first > 0 && all.length - first < MAX_ROWS && (size += JSON.stringify(all[first - 1]).length) < MAX_BYTES) first--
  // The request says what it is there for, so it stays even when the middle does not fit.
  const messages = first > 0 ? [all[0]!, ...all.slice(Math.max(1, first))] : all
  return { agent, messages, cut: messages.length < all.length }
}
