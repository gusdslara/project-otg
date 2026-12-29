import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type { Data } from './common.ts'
import type { Outcome, TestReport } from './contract.ts'
import { claudeTool, finishTool, isTaskTool, TodoTracker, unsharpened, type Todo, type Tool } from './messages.ts'
import { passing } from './passing.ts'
import { parseTests } from './tests-report.ts'

/** What can be seen from outside of an agent the owner opened in a terminal of the machine. */
export type Seen = {
  id: string; title: string; cwd: string; updatedAt: number; approval?: string
  live: 'busy' | 'waiting' | 'idle'
  /** Set when the agent wrote down how its last turn ended. */
  ended?: Outcome['situation']
}

const RECENT = 86_400_000
/** Without any change for this long, "running" was left behind by a process that died. */
const STALE = 1_800_000

function rows(file: string, query: string, ...values: (string | number)[]): Data[] {
  const db = new DatabaseSync(file, { readOnly: true, timeout: 1000 })
  try { return db.prepare(query).all(...values) } finally { db.close() }
}

/** Antigravity keeps one local summary per conversation. It does not say whether a wait is a question or a permission. */
export function antigravitySeen(now = Date.now(), file = join(homedir(), '.gemini', 'antigravity-cli', 'conversation_summaries.db')): Seen[] {
  return rows(file, `SELECT conversation_id, title, workspace_uris, status, has_waiting_steps, last_modified_time FROM conversation_summaries
    WHERE non_top_level = 0 ORDER BY last_modified_time DESC LIMIT 200`).flatMap(row => {
    if (passing.has(String(row.conversation_id))) return []
    let folder = ''
    try { folder = fileURLToPath(JSON.parse(String(row.workspace_uris))[0]) } catch { return [] }
    const updatedAt = new Date(String(row.last_modified_time).replace(' ', 'T')).getTime() || 0
    const running = /RUNNING|BUSY|CANCELING/.test(String(row.status)) && now - updatedAt < STALE
    const waiting = Boolean(row.has_waiting_steps) && now - updatedAt < RECENT
    return [{ id: String(row.conversation_id), title: String(row.title), cwd: folder, updatedAt, live: waiting ? 'waiting' as const : running ? 'busy' as const : 'idle' as const }]
  })
}

/** Last lines of a file that only grows. */
function tail(file: string, size = 65_536): string {
  const handle = openSync(file, 'r')
  try {
    const { size: total } = fstatSync(handle)
    const buffer = Buffer.alloc(Math.min(size, total))
    readSync(handle, buffer, 0, buffer.length, total - buffer.length)
    return buffer.toString('utf8')
  } finally { closeSync(handle) }
}

function codexTurn(file: string): Pick<Seen, 'live' | 'ended'> {
  let lines: string[]
  // Old conversations are compressed, so there is nothing to follow in them.
  try { lines = tail(file).split('\n') } catch { return { live: 'idle' } }
  for (const line of lines.reverse()) {
    const type = /"type":"event_msg","payload":\{"type":"(task_started|turn_started|task_complete|turn_complete|turn_aborted)"/.exec(line)?.[1]
    if (type) return type.endsWith('started') ? { live: 'busy' } : { live: 'idle', ended: type === 'turn_aborted' ? 'interrupted' : 'done' }
  }
  return { live: 'idle' }
}

/** Codex threads of every folder. The open turn comes from the end of the recorded conversation; a wait for approval is not recorded. */
export function codexSeen(now = Date.now(), file = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'state_5.sqlite')): Seen[] {
  return rows(file, 'SELECT id, title, cwd, approval_mode, updated_at, rollout_path FROM threads WHERE archived = 0 ORDER BY updated_at DESC LIMIT 1000').map(row => {
    const updatedAt = Number(row.updated_at) * 1000
    const turn = now - updatedAt < RECENT ? codexTurn(String(row.rollout_path)) : { live: 'idle' as const }
    return { id: String(row.id), title: String(row.title), cwd: String(row.cwd), approval: row.approval_mode as string | undefined, updatedAt, ...turn,
      ...(turn.live === 'busy' && now - updatedAt > STALE ? { live: 'idle' as const } : {}) }
  })
}

/** What a conversation of Claude Code open in a terminal says about its own work. */
export type Talk = { request: string; todos: Todo[]; tests: TestReport | null }

const MAX_BACK = 8 * 1024 * 1024
const MAX_STEP = 16 * 1024 * 1024
const claudeProjects = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')

export function transcriptOf(cwd: string, id: string): string | undefined {
  if (!/^[a-z0-9-]{1,80}$/i.test(id)) return undefined
  const root = claudeProjects(), usual = join(root, cwd.replace(/[^a-z0-9]/gi, '-'), id + '.jsonl')
  if (existsSync(usual)) return usual
  // The folder is the one where the conversation began, which may not be the one it is in now.
  try { return readdirSync(root).map(folder => join(root, folder, id + '.jsonl')).find(existsSync) } catch { return undefined }
}

/** The text of a request the owner typed; what Claude Code itself adds to the conversation is not one. */
function typed(row: Data): string {
  // The summary that opens a conversation continued from another one is long and was not written by the owner.
  if (row.type !== 'user' || row.isMeta || row.isSidechain || row.isCompactSummary) return ''
  const { content } = row.message ?? {}
  const text = typeof content === 'string' ? content : Array.isArray(content) && !content.some(block => block?.type === 'tool_result') ? content.map(block => block?.type === 'text' ? block.text : '').join('\n') : ''
  return /^\s*(<|\[Request interrupted)/.test(text) ? '' : unsharpened(text).trim()
}

/** Reads the saved conversation of a terminal as it grows; each call reads only what is new. */
class TalkReader {
  private offset = -1
  private rest: Buffer = Buffer.alloc(0)
  private tracker = new TodoTracker()
  private open = new Map<string, Tool>()
  private request = ''
  private tests: TestReport | null = null
  private file: string

  constructor(file: string) { this.file = file }

  read(): Talk {
    const handle = openSync(this.file, 'r')
    try {
      const { size } = fstatSync(handle), take = (from: number, to: number) => { const buffer = Buffer.alloc(Math.max(0, to - from)); return buffer.subarray(0, readSync(handle, buffer, 0, buffer.length, from)) }
      if (size < this.offset) { this.offset = -1; this.rest = Buffer.alloc(0); this.tracker = new TodoTracker(); this.open.clear(); this.tests = null }
      if (this.offset < 0) {
        // The first request is in the beginning, the work of now is in the end.
        for (const line of take(0, Math.min(size, 512 * 1024)).toString('utf8').split('\n')) if (!this.request) try { this.request = typed(JSON.parse(line)).slice(0, 2000) } catch { /* A line cut in the middle. */ }
        this.offset = Math.max(0, size - MAX_BACK)
      }
      while (this.offset < size) {
        const added = take(this.offset, Math.min(size, this.offset + MAX_STEP))
        if (!added.length) break
        this.offset += added.length
        const all = Buffer.concat([this.rest, added]), end = all.lastIndexOf(10) + 1
        this.rest = all.subarray(end)
        for (const line of all.subarray(0, end).toString('utf8').split('\n')) this.take(line)
      }
    } finally { closeSync(handle) }
    const running = [...this.open.values()].filter(tool => tool.kind === 'command').at(-1)
    return { request: this.request, todos: this.tracker.list(), tests: (running && parseTests(running.input ?? '', '', null, { startedAt: running.startedAt, at: running.startedAt })) ?? this.tests }
  }

  private take(line: string) {
    // Most lines are long and say nothing about tasks or commands, so they are not even parsed.
    const answered = /"tool_use_id":"([^"]+)"/.exec(line)?.[1]
    if (answered ? ![...this.open.keys()].some(id => line.includes(id)) : !/"name":"(?:Bash|TodoWrite|Task(?:Create|Update|List|Get))"|"type":"user"/.test(line)) return
    let row: Data
    try { row = JSON.parse(line) } catch { return }
    if (row.isSidechain) return
    const at = new Date(row.timestamp ?? NaN).getTime() || Date.now()
    if (typed(row)) {
      this.request ||= typed(row).slice(0, 2000)
      this.open.clear()
      // A finished list belongs to the previous request.
      const todos = this.tracker.list()
      if (todos.length && todos.every(todo => todo.state === 'completed')) this.tracker = new TodoTracker()
      return
    }
    // What was running when the owner stopped it never gives a result.
    if (row.type === 'user' && !answered) this.open.clear()
    for (const block of Array.isArray(row.message?.content) ? row.message.content as Data[] : []) {
      if (row.type === 'assistant' && block?.type === 'tool_use') {
        const tool = { ...claudeTool(block, ''), startedAt: at }
        if (block.name === 'TodoWrite') { this.tracker = new TodoTracker(); for (const [index, todo] of (tool.todos ?? []).entries()) { this.tracker.use('TaskCreate', { subject: todo.text }, String(index)); this.tracker.use('TaskUpdate', { taskId: String(index), status: todo.state }) } }
        else if (isTaskTool(tool.name)) { this.tracker.use(tool.name, block.input, tool.id); this.open.set(tool.id, tool) }
        // Only a shell runs tests: the text of a script or of a request to other agents may just speak of them.
        else if (tool.kind === 'command' && parseTests(tool.input ?? '', '', null)) this.open.set(tool.id, tool)
      } else if (block?.type === 'tool_result' && this.open.has(String(block.tool_use_id))) {
        const tool = finishTool(this.open.get(String(block.tool_use_id))!, block, row.tool_use_result)
        this.open.delete(tool.id)
        if (isTaskTool(tool.name)) this.tracker.result(tool.id, tool.name, row.tool_use_result, Boolean(block.is_error))
        else if (!tool.unfinished && !/running in (the )?background/i.test(tool.output ?? '')) this.tests = parseTests(tool.input ?? '', tool.output ?? '', tool.state === 'error' ? 1 : 0, { startedAt: tool.startedAt, at }) ?? this.tests
      }
    }
  }
}

/** Follows the conversations of Claude Code open in terminals; undefined while there is nothing written to read. */
export function createTalks() {
  const readers = new Map<string, TalkReader>()
  return {
    read(cwd: string, id: string): Talk | undefined {
      try {
        let reader = readers.get(id)
        if (!reader) {
          const file = transcriptOf(cwd, id)
          if (!file) return undefined
          readers.set(id, reader = new TalkReader(file))
        }
        return reader.read()
      } catch { readers.delete(id); return undefined }
    },
    /** Lets go of the ones that are not open any more. */
    keep(ids: Set<string>) { for (const id of readers.keys()) if (!ids.has(id)) readers.delete(id) },
  }
}
