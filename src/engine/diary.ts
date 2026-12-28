import { randomBytes } from 'node:crypto'
import { chmodSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { Data } from '../common.ts'

// Applied in order and recorded in PRAGMA user_version. Never edit an applied step; add a new one.
const migrations = [`
  CREATE TABLE runs (card TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
  CREATE TABLE notes (name TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
`]

/** What this machine did for each card, written before and after every effect so that a crash can be resumed. */
export class Diary {
  private db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    if (file !== ':memory:') chmodSync(file, 0o600)
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version)
      if (version > migrations.length) throw new Error('O diário do Kanban foi criado por uma versão mais nova do OTG.')
      for (const step of migrations.slice(version)) this.db.exec(step)
      this.db.exec('PRAGMA user_version = ' + migrations.length)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      this.db.close()
      throw error
    }
  }

  private read(table: 'runs' | 'notes', key: string): Data | undefined {
    const row = this.db.prepare('SELECT data FROM ' + table + ' WHERE ' + (table === 'runs' ? 'card' : 'name') + ' = ?').get(key)
    return row && JSON.parse(String(row.data))
  }

  run(card: string) { return this.read('runs', card) }
  saveRun(card: string, data: Data) { this.db.prepare('INSERT OR REPLACE INTO runs VALUES (?, ?)').run(card, JSON.stringify(data)) }
  runs(): Data[] { return this.db.prepare('SELECT card, data FROM runs').all().map(row => ({ card: row.card, ...JSON.parse(String(row.data)) })) }
  note(name: string) { return this.read('notes', name) }
  /** The ones whose name begins like this. */
  notes(prefix: string): { name: string; data: Data }[] {
    return this.db.prepare('SELECT name, data FROM notes WHERE substr(name, 1, ?) = ?').all(prefix.length, prefix).map(row => ({ name: String(row.name), data: JSON.parse(String(row.data)) }))
  }
  saveNote(name: string, data: Data) { this.db.prepare('INSERT OR REPLACE INTO notes VALUES (?, ?)').run(name, JSON.stringify(data)) }

  /** Signs the access tokens of the cards; stays on this machine. */
  secret(): string {
    const saved = this.note('secret')?.value
    if (typeof saved === 'string') return saved
    const value = randomBytes(32).toString('base64url')
    this.saveNote('secret', { value })
    return value
  }

  close() { this.db.close() }
}
