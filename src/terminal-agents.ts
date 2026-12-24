import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type { Data } from './common.ts'
import type { Outcome } from './contract.ts'

/** What can be seen from outside of an agent the owner opened in a terminal of the PC. */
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
