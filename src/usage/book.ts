import { existsSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { NO_TOKENS, type Tokens } from '../../shared/usage.ts'

/** One answer of a model. The key is of the answer itself, so the same one copied to another conversation is counted once. */
export type Answer = {
  key: string; at: number; model: string | null; effort: string | null; cwd: string
  input: number; cacheRead: number; cacheWrite: number; output: number
  /** How full the conversation was, when the agent writes it down; otherwise it is what went in and came out. */
  context?: number
  /** Made by a helper of the agent, outside of the main conversation. */
  side?: boolean
}
export type Reading = { size: number; stamp: number; offset: number; state: Record<string, any> }
export type Latest = { model: string | null; effort: string | null; at: number; context: number }

const STEPS = [`
  CREATE TABLE answers (
    key TEXT PRIMARY KEY, agent TEXT NOT NULL, at INTEGER NOT NULL, model TEXT, cwd TEXT NOT NULL,
    input INTEGER NOT NULL, cacheRead INTEGER NOT NULL, cacheWrite INTEGER NOT NULL, output INTEGER NOT NULL, context INTEGER
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX answers_by_time ON answers(at);
  CREATE TABLE said (
    agent TEXT NOT NULL, session TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, effort TEXT, side INTEGER NOT NULL,
    PRIMARY KEY (agent, session, key)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX said_in_order ON said(agent, session, side, at);
  CREATE TABLE turns (agent TEXT NOT NULL, session TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (agent, session, at)) STRICT, WITHOUT ROWID;
  CREATE TABLE models (agent TEXT NOT NULL, model TEXT NOT NULL, label TEXT, at INTEGER NOT NULL, window INTEGER, PRIMARY KEY (agent, model)) STRICT, WITHOUT ROWID;
  CREATE TABLE files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, stamp REAL NOT NULL, offset INTEGER NOT NULL, state TEXT NOT NULL) STRICT, WITHOUT ROWID;
  PRAGMA user_version = 1;
`]
/** Everything here is read again from the histories, so a file from another version is thrown away instead of migrated. */
const VERSION = 1
const SUMS = 'SUM(a.input) AS input, SUM(a.cacheRead) AS cacheRead, SUM(a.cacheWrite) AS cacheWrite, SUM(a.output) AS output, COUNT(*) AS calls'
const tokens = (row: Record<string, unknown> | undefined): Tokens => row?.calls ? { input: Number(row.input), cacheRead: Number(row.cacheRead), cacheWrite: Number(row.cacheWrite), output: Number(row.output), calls: Number(row.calls) } : NO_TOKENS

/** What was counted in the histories of the agents. It never keeps a text of a conversation. */
export class Book {
  private db: DatabaseSync
  constructor(file: string) {
    this.db = this.open(file)
  }

  private open(file: string): DatabaseSync {
    for (let again = false; ; again = true) {
      let db: DatabaseSync | undefined
      try {
        db = new DatabaseSync(file)
        db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
        const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
        if (version === VERSION) return db
        if (version === 0 && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) { for (const step of STEPS) db.exec(step); return db }
        throw new Error('O arquivo da contagem de uso é de outra versão.')
      } catch (error) {
        db?.close()
        if (again || file === ':memory:') throw error
        for (const end of ['', '-wal', '-shm']) if (existsSync(file + end)) rmSync(file + end)
      }
    }
  }

  close() { this.db.close() }

  /** All or nothing: how far a file was read is saved together with what was found in it. */
  together(work: () => void) {
    this.db.exec('BEGIN IMMEDIATE')
    try { work(); this.db.exec('COMMIT') } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }

  reading(path: string): Reading | undefined {
    const row = this.db.prepare('SELECT size, stamp, offset, state FROM files WHERE path = ?').get(path)
    return row && { size: Number(row.size), stamp: Number(row.stamp), offset: Number(row.offset), state: JSON.parse(String(row.state)) }
  }
  saveReading(path: string, { size, stamp, offset, state }: Reading) {
    this.db.prepare('INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?, ?)').run(path, size, stamp, offset, JSON.stringify(state))
  }

  /** The same answer may come in parts, with the count growing, and again in the copy of a conversation. */
  add(agent: string, session: string, item: Answer) {
    this.db.prepare(`INSERT INTO answers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET at = MIN(at, excluded.at),
      input = MAX(input, excluded.input), cacheRead = MAX(cacheRead, excluded.cacheRead), cacheWrite = MAX(cacheWrite, excluded.cacheWrite), output = MAX(output, excluded.output), context = MAX(context, excluded.context)`)
      .run(item.key, agent, item.at, item.model, item.cwd, item.input, item.cacheRead, item.cacheWrite, item.output, item.context || null)
    this.db.prepare('INSERT OR IGNORE INTO said VALUES (?, ?, ?, ?, ?, ?)').run(agent, session, item.key, item.at, item.effort, item.side ? 1 : 0)
  }
  turn(agent: string, session: string, at: number) { this.db.prepare('INSERT OR IGNORE INTO turns VALUES (?, ?, ?)').run(agent, session, at) }
  /** What an agent said about a model, and when: the histories are not read in order, and the newest name is the one that stays. */
  learn(agent: string, model: string, { label, window, at }: { label?: string | null; window?: number | null; at: number }) {
    this.db.prepare(`INSERT INTO models VALUES (?, ?, ?, ?, ?) ON CONFLICT(agent, model) DO UPDATE SET
      label = CASE WHEN excluded.at >= at THEN COALESCE(excluded.label, label) ELSE COALESCE(label, excluded.label) END,
      window = CASE WHEN excluded.at >= at THEN COALESCE(excluded.window, window) ELSE COALESCE(window, excluded.window) END, at = MAX(at, excluded.at)`)
      .run(agent, model, label ?? null, Math.round(at), window || null)
  }
  models(agent: string): Map<string, { label: string | null; window: number | null }> {
    return new Map(this.db.prepare('SELECT model, label, window FROM models WHERE agent = ?').all(agent).map(row => [String(row.model), { label: row.label as string | null, window: row.window as number | null }]))
  }

  /** Sums by agent, model and folder, for the three periods at once. */
  totals(today: number, week: number, month: number) {
    const sum = (name: string, from: number) => ['input', 'cacheRead', 'cacheWrite', 'output'].map(part => `SUM(CASE WHEN at >= ${from} THEN ${part} ELSE 0 END) AS ${name}_${part}`).join(', ') + `, SUM(at >= ${from}) AS ${name}_calls`
    return this.db.prepare(`SELECT agent, model, cwd, ${sum('today', today)}, ${sum('week', week)}, ${sum('month', month)} FROM answers WHERE at >= ? GROUP BY agent, model, cwd`).all(month).map(row => {
      const of = (name: string) => tokens(Object.fromEntries(['input', 'cacheRead', 'cacheWrite', 'output', 'calls'].map(part => [part, row[name + '_' + part]])))
      return { agent: String(row.agent), model: row.model as string | null, cwd: String(row.cwd), today: of('today'), week: of('week'), month: of('month') }
    })
  }

  session(agent: string, session: string): Tokens {
    return tokens(this.db.prepare(`SELECT ${SUMS} FROM said s JOIN answers a ON a.key = s.key WHERE s.agent = ? AND s.session = ?`).get(agent, session))
  }
  /** The last answer of the main conversation: which model, with which effort, and how much it had in front of it. */
  latest(agent: string, session: string): Latest | undefined {
    const row = this.db.prepare(`SELECT a.model, s.effort, s.at, COALESCE(a.context, a.input + a.cacheRead + a.cacheWrite + a.output) AS context FROM said s JOIN answers a ON a.key = s.key
      WHERE s.agent = ? AND s.session = ? AND s.side = 0 ORDER BY s.at DESC, s.key DESC LIMIT 1`).get(agent, session)
    return row && { model: row.model as string | null, effort: row.effort as string | null, at: Number(row.at), context: Number(row.context) }
  }
  byModel(agent: string, session: string) {
    return this.db.prepare(`SELECT a.model, ${SUMS} FROM said s JOIN answers a ON a.key = s.key WHERE s.agent = ? AND s.session = ? GROUP BY a.model ORDER BY SUM(a.input + a.cacheRead + a.cacheWrite + a.output) DESC`)
      .all(agent, session).map(row => ({ model: row.model as string | null, tokens: tokens(row) }))
  }
  /** The newest turns first. What came before the first known request belongs to it. */
  turns(agent: string, session: string, limit = 50) {
    const starts = this.db.prepare('SELECT at FROM turns WHERE agent = ? AND session = ? ORDER BY at').all(agent, session).map(row => Number(row.at))
    const rows = this.db.prepare(`SELECT s.at, s.effort, s.side, a.model, a.input, a.cacheRead, a.cacheWrite, a.output FROM said s JOIN answers a ON a.key = s.key WHERE s.agent = ? AND s.session = ? ORDER BY s.at`).all(agent, session)
    const found = new Map<number, typeof rows>()
    let at = 0
    for (const row of rows) {
      while (at + 1 < starts.length && starts[at + 1] <= Number(row.at)) at++
      const start = starts[at] ?? Number(rows[0].at)
      found.set(start, [...found.get(start) ?? [], row])
    }
    const list = [...found].reverse()
    return { total: list.length, items: list.slice(0, limit).map(([start, items]) => ({ at: start, items: items.map(row => ({ model: row.model as string | null, effort: row.effort as string | null, side: Boolean(row.side), tokens: tokens({ ...row, calls: 1 }) })) })) }
  }
}
