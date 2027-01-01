import { chmodSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID } from 'node:crypto'
import type { How } from './sharpen.ts'
import type { QueueRun } from '../shared/contract.ts'
import type { Aside } from '../shared/slash.ts'
import { digest, HttpError, secret, type Data, type Reply } from './common.ts'
import { needsYou, type CardRef, type Outcome, type Situation } from './contract.ts'

/** One unreadable value must not hide everything around it. */
function parsed<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback
  try { return JSON.parse(value) ?? fallback } catch { return fallback }
}

// Applied in order at startup and recorded in PRAGMA user_version. Never edit an applied step; add a new one.
const migrations: ((db: DatabaseSync) => void)[] = [
  db => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, project TEXT NOT NULL, agent TEXT NOT NULL,
        title TEXT NOT NULL, providerId TEXT, status TEXT NOT NULL, updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        sequence INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id),
        role TEXT NOT NULL, text TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pairing (hash TEXT PRIMARY KEY, expiry INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS pairing_limits (stamp INTEGER PRIMARY KEY, attempts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS devices (hash TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS operations (
        key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, received INTEGER NOT NULL, response TEXT
      );
      CREATE TABLE IF NOT EXISTS hook_requests (
        id TEXT PRIMARY KEY, pid INTEGER NOT NULL, project TEXT NOT NULL,
        providerId TEXT NOT NULL, expiry INTEGER NOT NULL, data TEXT NOT NULL, result TEXT
      );
    `)
    // Databases created before versioning may have any subset of these columns.
    const add = (table: string, column: string, type: string) => {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(row => String(row.name))
      if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
    }
    add('sessions', 'approval', 'TEXT')
    add('sessions', 'finished', 'INTEGER')
    add('messages', 'at', 'INTEGER')
    add('sessions', 'model', 'TEXT')
    add('sessions', 'effort', 'TEXT')
  },
  db => db.exec(`
    CREATE INDEX messages_by_session ON messages(session, role, at);
    CREATE INDEX messages_in_order ON messages(session, sequence);
    ALTER TABLE sessions ADD COLUMN cwd TEXT;
  `),
  db => db.exec(`
    ALTER TABLE messages ADD COLUMN data TEXT;
    ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sessions ADD COLUMN mode TEXT;
    ALTER TABLE sessions ADD COLUMN usage TEXT;
    ALTER TABLE sessions ADD COLUMN todos TEXT;
    ALTER TABLE sessions ADD COLUMN card TEXT;
    CREATE TABLE queue (
      id TEXT PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id), position REAL NOT NULL,
      text TEXT NOT NULL, attachments TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX queue_by_session ON queue(session, position);
    CREATE TABLE uploads (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL,
      state TEXT NOT NULL, received TEXT NOT NULL, sha256 TEXT, file TEXT NOT NULL, updated INTEGER NOT NULL
    );
    ALTER TABLE devices ADD COLUMN terminal INTEGER NOT NULL DEFAULT 0;
  `),
  db => db.exec(`
    ALTER TABLE sessions ADD COLUMN situation TEXT;
    ALTER TABLE sessions ADD COLUMN situationText TEXT;
    ALTER TABLE sessions ADD COLUMN situationAt INTEGER;
    ALTER TABLE sessions ADD COLUMN stoppedBy TEXT;
    ALTER TABLE sessions ADD COLUMN reason TEXT;
    ALTER TABLE sessions ADD COLUMN tests TEXT;
    ALTER TABLE sessions ADD COLUMN titleBy TEXT NOT NULL DEFAULT 'auto';
    CREATE TABLE card_refs (session TEXT PRIMARY KEY, card TEXT NOT NULL);
    UPDATE sessions SET situationAt = COALESCE(finished, updated), titleBy = CASE WHEN card IS NULL THEN 'auto' ELSE 'user' END,
      situation = CASE status WHEN 'erro' THEN 'error' WHEN 'interrompida' THEN 'interrupted'
        WHEN 'pronta' THEN CASE WHEN EXISTS (SELECT 1 FROM messages WHERE session = sessions.id) THEN 'done' ELSE 'idle' END
        ELSE 'working' END;
  `),
  // Version 3. Everything the machine screens keep is here at once, since a step already applied never changes.
  db => db.exec(`
    ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'project';
    ALTER TABLE sessions ADD COLUMN owner TEXT;
    ALTER TABLE devices ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE uploads ADD COLUMN owner TEXT;
    CREATE TABLE panel_projects (path TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL) STRICT;
    CREATE TABLE terminals (id TEXT PRIMARY KEY, owner TEXT, name TEXT, target TEXT NOT NULL, created INTEGER NOT NULL) STRICT;
    CREATE TABLE terminal_layouts (owner TEXT PRIMARY KEY, layout TEXT NOT NULL, version INTEGER NOT NULL, updated INTEGER NOT NULL) STRICT;
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, op TEXT NOT NULL, title TEXT NOT NULL, state TEXT NOT NULL, steps TEXT NOT NULL,
      params TEXT NOT NULL, commands TEXT NOT NULL, output TEXT NOT NULL DEFAULT '', error TEXT,
      owner TEXT, ownerName TEXT, ip TEXT, started INTEGER NOT NULL, ended INTEGER
    ) STRICT;
    CREATE INDEX tasks_recent ON tasks(started DESC);
    CREATE TABLE ssh_targets (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, user TEXT NOT NULL, address TEXT NOT NULL, port INTEGER NOT NULL, fingerprint TEXT, machine TEXT
    ) STRICT;
    CREATE TABLE project_facts (project TEXT NOT NULL, what TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (project, what)) STRICT;
    CREATE TABLE snoozed_alerts (id TEXT PRIMARY KEY, until INTEGER NOT NULL) STRICT;
  `),
  // Each message of the queue keeps the model and the effort it was sent with, as JSON. Null: the ones the conversation has.
  db => db.exec('ALTER TABLE queue ADD COLUMN run TEXT'),
  // What has to be there again after the machine restarts, and what the panel says about it. `wanted` and `stopped*` are what a person asked for,
  // apart from what is running: nothing brings back what somebody stopped.
  db => db.exec(`
    CREATE TABLE dev_servers (
      id TEXT PRIMARY KEY, project TEXT NOT NULL, card TEXT, session TEXT,
      name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, cwd TEXT NOT NULL, command TEXT NOT NULL,
      port INTEGER NOT NULL UNIQUE, prefix TEXT, local INTEGER NOT NULL DEFAULT 0,
      policy TEXT NOT NULL CHECK (policy IN ('manual','session','always')),
      wanted INTEGER NOT NULL DEFAULT 0, access TEXT NOT NULL DEFAULT 'team' CHECK (access IN ('team','link','public')), access_until INTEGER,
      used INTEGER, started INTEGER, boot TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT
    ) STRICT;
    CREATE INDEX dev_servers_by_project ON dev_servers(project);
    CREATE TABLE tunnels (
      id TEXT PRIMARY KEY, machine TEXT, project TEXT, port INTEGER NOT NULL, remotePort INTEGER, bind TEXT,
      owner TEXT, ownerName TEXT, created INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE always_units (
      unit TEXT PRIMARY KEY, name TEXT NOT NULL, project TEXT, onBy TEXT, onAt INTEGER NOT NULL, stoppedBy TEXT, stoppedAt INTEGER
    ) STRICT;
    CREATE TABLE boots (boot TEXT PRIMARY KEY, machineAt INTEGER NOT NULL, otgAt INTEGER NOT NULL, report TEXT) STRICT;
    CREATE INDEX boots_recent ON boots(otgAt DESC);
    CREATE TABLE open_asks (
      id TEXT PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id), kind TEXT NOT NULL, data TEXT NOT NULL, created INTEGER NOT NULL, expiry INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX open_asks_by_session ON open_asks(session);
    CREATE TABLE turn_retries (session TEXT PRIMARY KEY REFERENCES sessions(id), attempts INTEGER NOT NULL DEFAULT 0, next INTEGER, reason TEXT, updated INTEGER NOT NULL) STRICT;
  `),
  // A device whose token was made in the relay opens other machines too. The relay calls it here by a name worth in this machine only, and this is the hash of that name.
  db => db.exec('ALTER TABLE devices ADD COLUMN alias TEXT'),
  // When a conversation is compacted by itself: tokens, or "off". Null is the usual of the agent.
  db => db.exec('ALTER TABLE sessions ADD COLUMN compactAt TEXT'),
  // Questions at the side of a conversation. They are not messages: the AI does not have them in what it knows of it.
  db => db.exec(`
    CREATE TABLE asides (
      id TEXT PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id), thread TEXT NOT NULL, question TEXT NOT NULL, answer TEXT,
      state TEXT NOT NULL CHECK (state IN ('asking','done','error')), reason TEXT, at INTEGER NOT NULL, endedAt INTEGER
    ) STRICT;
    CREATE INDEX asides_by_session ON asides(session, at);
  `),
  // The conversation from which this one was opened, for another front of the same work.
  // And how each message of the queue came: spoken, or written by the OTG or by an AI.
  db => db.exec('ALTER TABLE queue ADD COLUMN how TEXT; ALTER TABLE sessions ADD COLUMN parent TEXT; CREATE INDEX sessions_by_parent ON sessions(parent) WHERE parent IS NOT NULL'),
  // One request divided into fronts. The plan lives in the machine of the conversation that divided it; each front becomes a conversation only when it
  // begins, here or in another machine. `run` is the front and the attempt: with the same one, no machine begins the same work twice.
  db => db.exec(`
    CREATE TABLE teams (
      id TEXT PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id), title TEXT NOT NULL, who TEXT NOT NULL,
      most INTEGER NOT NULL, wakes INTEGER NOT NULL DEFAULT 0, silent INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, ended INTEGER, wake TEXT
    ) STRICT;
    CREATE INDEX teams_by_session ON teams(session, created);
    CREATE TABLE fronts (
      id TEXT PRIMARY KEY, team TEXT NOT NULL REFERENCES teams(id), position REAL NOT NULL, name TEXT NOT NULL, title TEXT NOT NULL, prompt TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('work','coordinator')), spec TEXT NOT NULL, waits TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('waiting','ready','starting','running','done','failed','stopped','cancelled')),
      attempt INTEGER NOT NULL DEFAULT 1, paused INTEGER NOT NULL DEFAULT 0, machine TEXT, session TEXT, project TEXT, branch TEXT, why TEXT, seen TEXT,
      overAt INTEGER, lostAt INTEGER, started INTEGER, ended INTEGER, told INTEGER NOT NULL DEFAULT 0, lostTold INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX fronts_by_team ON fronts(team, position);
    ALTER TABLE sessions ADD COLUMN run TEXT;
    ALTER TABLE sessions ADD COLUMN front TEXT;
    ALTER TABLE sessions ADD COLUMN report TEXT;
    CREATE UNIQUE INDEX sessions_by_run ON sessions(run) WHERE run IS NOT NULL;
  `),
]

const MAX_DEVICES = 512
const versionOf = (db: DatabaseSync) => Number(db.prepare('PRAGMA user_version').get()?.user_version)
/** An older version refuses a database at one of these steps, so what it can still open is kept beside it: 0.3.1 stops at the first, the first v3 at the second. */
const COPIED_BEFORE = [5, 7]

/** A consistent copy, written under another name and renamed at the end. Without it the database is not touched. */
function keepCopy(db: DatabaseSync, file: string, step: number) {
  const kept = file + '.antes-do-passo-' + step, temporary = kept + '.tmp.' + process.pid
  try {
    rmSync(temporary, { force: true })
    // VACUUM accepts an empty file, and this one is already closed to other users.
    writeFileSync(temporary, '', { mode: 0o600, flag: 'wx' })
    db.prepare('VACUUM INTO ?').run(temporary)
    const copy = new DatabaseSync(temporary, { readOnly: true })
    let old: boolean
    try { old = versionOf(copy) < step } finally { copy.close() }
    // The Claude hook opens the same file: if another process migrated it meanwhile, the good copy is the one it made.
    if (old) renameSync(temporary, kept)
    else rmSync(temporary)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw new Error('O banco local não foi atualizado porque a cópia de segurança falhou (' + kept + '): ' + (error instanceof Error ? error.message : 'falha desconhecida'))
  }
}

function migrate(db: DatabaseSync, file: string) {
  const version = () => versionOf(db)
  if (version() > migrations.length) throw new Error('O banco local foi criado por uma versão mais nova do OTG.')
  // VACUUM does not run inside a transaction, so the copy comes first. A new database has nothing to copy. One copy is enough: the steps
  // that come after the first of these are applied in the same start.
  const step = COPIED_BEFORE.find(step => version() < step)
  if (step && file !== ':memory:' && db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) keepCopy(db, file, step)
  while (version() < migrations.length) {
    // The Claude hook opens the same file, so take the write lock and look again.
    db.exec('BEGIN IMMEDIATE')
    try {
      const current = version()
      if (current < migrations.length) {
        migrations[current](db)
        db.exec('PRAGMA user_version = ' + (current + 1))
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}

export class Store {
  readonly db: DatabaseSync
  /** The host listens here to turn writes into live events. */
  onSession: (id: string) => void = () => {}
  onMessage: (session: string, message: Data, updated: boolean) => void = () => {}

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    if (file !== ':memory:') chmodSync(file, 0o600)
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;')
    migrate(this.db, file)
  }

  private held: (() => void)[] | undefined
  /** What is told about a message waits for the end of the transaction: nobody hears of a write that was undone. */
  private tell(work: () => void) { if (this.held) this.held.push(work); else work() }

  /** Everything or nothing. */
  atomic<T>(work: () => T): T {
    if (this.held) return work()
    const told: (() => void)[] = this.held = []
    let result: T
    this.db.exec('BEGIN IMMEDIATE')
    try {
      result = work()
      this.db.exec('COMMIT')
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    } finally { this.held = undefined }
    for (const say of told) say()
    return result
  }

  setApproval(id: string, approval: string) {
    this.db.prepare('UPDATE sessions SET approval=? WHERE id=?').run(approval,id)
    this.onSession(id)
  }

  setExecutionOptions(id: string, model: string | null, effort: string | null) {
    this.db.prepare('UPDATE sessions SET model = ?, effort = ? WHERE id = ?').run(model, effort, id)
    this.onSession(id)
  }

  private lastAsked(session: string): number | null {
    return this.db.prepare("SELECT MAX(sequence) AS at FROM messages WHERE session = ? AND role = 'user'").get(session)?.at as number | null
  }
  /** What the AI is writing, kept now and then: a service that is killed has no time to do it. It goes with the request that it answers. */
  keepDraft(session: string, text: string | null) { this.configure('draft:' + session, text ? JSON.stringify({ asked: this.lastAsked(session), text }) : '') }

  /** What the AI left in background, and only that keeps the turn open. */
  keepRest(session: string, tasks: string[] | null) { this.configure('rest:' + session, tasks?.length ? JSON.stringify(tasks) : '') }
  restOf(session: string): string[] { return parsed<string[]>(this.setting('rest:' + session), []) }

  /** On start each one becomes a message that was cut, unless the whole of it had already arrived or it answered an earlier request. */
  recoverDrafts() {
    this.atomic(() => {
      for (const { name, value } of this.db.prepare("SELECT name, value FROM settings WHERE name LIKE 'draft:%'").all()) {
        const session = String(name).slice(6), kept = parsed<Data>(value, {}), text = String(kept.text ?? '').trim(), rows = this.page(session, undefined, 50)
        this.configure(String(name), '')
        if (kept.asked !== this.lastAsked(session)) continue
        const whole = rows.slice(rows.findLastIndex(row => row.role === 'user') + 1).some(row => row.role === 'assistant' && String(row.text).includes(text))
        if (text && !whole && this.db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(session)) this.append(session, 'assistant', String(kept.text), Date.now(), { interrupted: true })
      }
    })
  }

  setting(name: string): string | undefined {
    return this.db.prepare('SELECT value FROM settings WHERE name = ?').get(name)?.value as string | undefined
  }

  configure(name: string, value: string) {
    if (value) this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(name, value)
    else this.db.prepare('DELETE FROM settings WHERE name = ?').run(name)
  }

  /** Conversations whose turn had ended well and whose next message was still in the queue when the service stopped. They are ready for it. */
  between(): Data[] {
    return this.db.prepare("SELECT id FROM sessions WHERE status = 'entre turnos'").all().map(({ id }) => {
      this.closeTools(String(id), 'done')
      return this.get(String(id))
    })
  }

  /** Conversations that ended well and still have a message to send: the service may have stopped more than once before it went. */
  unsent(): string[] {
    return this.db.prepare("SELECT id FROM sessions WHERE status = 'pronta' AND card IS NULL AND EXISTS (SELECT 1 FROM queue WHERE session = sessions.id)").all().map(({ id }) => String(id))
  }

  /** Conversations with something still to send, and the ones stopped between two messages of the queue. */
  waitingToSend(): Data[] {
    return this.db.prepare("SELECT * FROM sessions WHERE status = 'entre turnos' OR EXISTS (SELECT 1 FROM queue WHERE session = sessions.id)").all()
  }

  /** Requests of the AI that wait for a person. They are here to be told after a fall; the answer only reaches the turn that asked. */
  openAsk(id: string, session: string, data: Data, expiry: number) {
    this.db.prepare('INSERT OR REPLACE INTO open_asks (id, session, kind, data, created, expiry) VALUES (?, ?, ?, ?, ?, ?)').run(id, session, String(data.kind), JSON.stringify(data), Date.now(), expiry)
  }
  closeAsk(id: string) { this.db.prepare('DELETE FROM open_asks WHERE id = ?').run(id) }
  asks(): { id: string; session: string; data: Data; expiry: number }[] {
    return this.db.prepare('SELECT id, session, data, expiry FROM open_asks ORDER BY created').all().map(row => ({ id: String(row.id), session: String(row.session), data: parsed<Data>(row.data, {}), expiry: Number(row.expiry) }))
  }

  /** Conversations that go on by themselves: how many times in a row, when the next one is (null while it runs) and why. */
  retries(): { session: string; attempts: number; next: number | null; reason: string }[] {
    return this.db.prepare('SELECT session, attempts, next, reason FROM turn_retries').all().map(row => ({ session: String(row.session), attempts: Number(row.attempts), next: row.next === null ? null : Number(row.next), reason: String(row.reason ?? '') }))
  }
  keepRetry(session: string, attempts: number, next: number | null, reason: string) {
    this.db.prepare('INSERT OR REPLACE INTO turn_retries (session, attempts, next, reason, updated) VALUES (?, ?, ?, ?, ?)').run(session, attempts, next, reason, Date.now())
  }
  dropRetry(session: string) { this.db.prepare('DELETE FROM turn_retries WHERE session = ?').run(session) }

  /** A person stopped the turn, or wants the next message in its place. The turn takes a while to end, and a fall meanwhile must not bring it back. */
  noteStop(session: string, how: 'stop' | 'next' | null) { this.configure('stop:' + session, how ?? '') }

  /**
   * Marks turns cut by a restart and returns their sessions; "asked" is the request that was open and is lost now. A session comes back in
   * each start until "planned" says that it is known how it goes on: the service may fall again before that. With "stoppedBy" of the
   * person there is nothing to go on with.
   */
  recover(): Data[] {
    return this.atomic(() => {
      for (const { id, status, situationText, card } of this.db.prepare("SELECT id, status, situationText, card FROM sessions WHERE status IN ('em execução', 'aguardando')").all()) {
        const session = String(id), stop = this.setting('stop:' + session)
        this.noteStop(session, null)
        this.closeTools(session, 'interrupted')
        const byPerson: Outcome = { situation: 'interrupted', by: 'user', reason: 'Você interrompeu a IA.' }
        // The engine gives the next message to the sessions of its own cards.
        if (stop === 'next' && !card && this.queue(session).length) this.settle(session, 'pronta', byPerson, null)
        else if (stop === 'stop') this.settle(session, 'interrompida', byPerson, null)
        else {
          this.settle(session, 'interrompida', { situation: 'interrupted', by: 'restart', reason: 'O serviço do OTG reiniciou no meio do trabalho.' }, null)
          this.configure('cut:' + session, JSON.stringify({ asked: status === 'aguardando' ? situationText ?? 'pedido da IA' : null }))
        }
      }
      return this.db.prepare("SELECT name, value FROM settings WHERE name LIKE 'cut:%'").all().flatMap(({ name, value }) => {
        const session = String(name).slice(4), row = this.db.prepare("SELECT 1 FROM sessions WHERE id = ? AND status = 'interrompida' AND stoppedBy = 'restart'").get(session)
        if (row) return [{ ...this.get(session), asked: parsed<Data>(value, {}).asked ?? null }]
        this.planned(session)
        return []
      })
    })
  }
  planned(session: string) { this.configure('cut:' + session, '') }

  /** The state shown to the owner. Its time only moves when the state itself changes; another question is another state. */
  situate(id: string, situation: Situation, text: string | null) {
    this.db.prepare(`UPDATE sessions SET situationAt = CASE WHEN situation IS ? AND (? OR situationText IS ?) THEN COALESCE(situationAt, ?) ELSE ? END,
      situation = ?, situationText = ?, stoppedBy = NULL, reason = NULL WHERE id = ?`).run(situation, needsYou(situation) ? 0 : 1, text, Date.now(), Date.now(), situation, text, id)
    this.onSession(id)
  }

  /** The end of a turn, in one write. */
  settle(id: string, status: string, outcome: Outcome, text: string | null) {
    const now = Date.now()
    this.db.prepare(`UPDATE sessions SET status = ?, updated = ?, finished = ?, situation = ?, situationText = ?, situationAt = ?, stoppedBy = ?, reason = ?
      WHERE id = ?`).run(status, now, now, outcome.situation, text ?? outcome.reason ?? null, now, outcome.situation === 'interrupted' ? outcome.by ?? 'agent' : null, outcome.reason ?? null, id)
    this.onSession(id)
  }

  /** Whether something the agent started, such as a command, still did not end. */
  toolOpen(session: string): boolean {
    return Boolean(this.db.prepare(`SELECT 1 FROM messages WHERE session = ? AND role = 'tool' AND data LIKE '%"state":"running"%' LIMIT 1`).get(session))
  }

  /** The turn is over, so nothing in it is still running. */
  closeTools(session: string, situation: Outcome['situation']) {
    if (parsed<Data>(this.get(session).tests, {}).state === 'running') this.patch(session, { tests: null })
    const rows = this.db.prepare(`SELECT sequence, data FROM messages WHERE session = ? AND role = 'tool' AND data LIKE '%"state":"running"%'`).all(session)
    for (const row of rows) {
      const data = parsed<Data>(row.data, {})
      if (data.tool?.state !== 'running') continue
      const cut = situation === 'interrupted' ? 'Interrompida antes de terminar.' : situation === 'done' ? undefined : 'A IA parou antes do resultado.'
      this.updateMessage(session, Number(row.sequence), { tool: { ...data.tool, state: cut ? 'error' : 'done', endedAt: Date.now(),
        ...(cut ? { unfinished: true, output: [data.tool.output, cut].filter(Boolean).join('\n') } : {}) } })
    }
  }

  asides(session: string): Aside[] {
    return this.db.prepare('SELECT * FROM (SELECT * FROM asides WHERE session = ? ORDER BY at DESC, rowid DESC LIMIT 100) ORDER BY at, id').all(session).map(({ reason, endedAt, ...row }) =>
      ({ ...row, ...(reason ? { reason } : {}), ...(endedAt ? { endedAt } : {}) }) as unknown as Aside)
  }
  putAside(item: Aside) {
    this.db.prepare(`INSERT INTO asides VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET answer = excluded.answer, state = excluded.state, reason = excluded.reason, endedAt = excluded.endedAt`)
      .run(item.id, item.session, item.thread, item.question, item.answer, item.state, item.reason ?? null, item.at, item.endedAt ?? null)
  }
  dropAsides(session: string, thread: string): boolean { return Number(this.db.prepare("DELETE FROM asides WHERE session = ? AND thread = ? AND state <> 'asking'").run(session, thread).changes) > 0 }
  dropAsking(reason: string) { this.db.prepare("UPDATE asides SET state = 'error', reason = ?, endedAt = ? WHERE state = 'asking'").run(reason, Date.now()) }

  /** One message of a conversation, with its data. */
  message(session: string, sequence: number): Data | undefined {
    const row = this.db.prepare('SELECT sequence, role, text, at, data FROM messages WHERE session = ? AND sequence = ?').get(session, sequence)
    if (!row) return undefined
    const { data, ...message } = row
    return { ...message, ...parsed<Data>(data, {}) }
  }

  cardRefs(): Map<string, CardRef> {
    return new Map(this.db.prepare('SELECT session, card FROM card_refs').all().flatMap(row => {
      const card = parsed<CardRef | null>(row.card, null)
      return card ? [[String(row.session), card] as const] : []
    }))
  }

  setCardRef(session: string, card: CardRef | null) {
    if (card) this.db.prepare('INSERT OR REPLACE INTO card_refs VALUES (?, ?)').run(session, JSON.stringify(card))
    else this.db.prepare('DELETE FROM card_refs WHERE session = ?').run(session)
  }

  /** Changes descriptive fields without moving the session in the list. */
  patch(id: string, fields: Partial<Record<'title' | 'titleBy' | 'archived' | 'pinned' | 'mode' | 'usage' | 'todos' | 'tests' | 'card' | 'cwd' | 'project' | 'providerId' | 'compactAt' | 'parent' | 'run' | 'front' | 'report', string | number | null>>) {
    const names = Object.keys(fields) as (keyof typeof fields)[]
    if (!names.length) return
    this.db.prepare(`UPDATE sessions SET ${names.map(name => name + ' = ?').join(', ')} WHERE id = ?`).run(...names.map(name => fields[name] ?? null), id)
    this.onSession(id)
  }

  queue(session: string): Data[] {
    return this.db.prepare('SELECT id, text, attachments, created, position, run, how FROM queue WHERE session = ? ORDER BY position').all(session)
      .map(({ run, how, ...row }) => { const chosen = parsed<QueueRun | null>(run, null); return { ...row, attachments: parsed<Data[]>(row.attachments, []), ...(chosen ? { run: chosen } : {}), ...(how ? { how } : {}) } })
  }

  enqueue(session: string, text: string, attachments: unknown[], first = false, run?: QueueRun, how?: How): string {
    const rows = this.queue(session)
    if (rows.length >= 20) throw new HttpError(429, 'A fila desta conversa já tem 20 mensagens.')
    const position = !rows.length ? 0 : first ? Number(rows[0].position) - 1 : Number(rows.at(-1)!.position) + 1
    const id = randomUUID()
    this.db.prepare('INSERT INTO queue(id, session, position, text, attachments, created, run, how) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, session, position, text, JSON.stringify(attachments), Date.now(), run ? JSON.stringify(run) : null, how ?? null)
    return id
  }

  editQueue(session: string, id: string, text: string) {
    return this.db.prepare('UPDATE queue SET text = ? WHERE id = ? AND session = ?').run(text, id, session).changes > 0
  }

  dequeue(session: string, id: string) {
    return this.db.prepare('DELETE FROM queue WHERE id = ? AND session = ?').run(id, session).changes > 0
  }

  moveQueue(session: string, id: string, before: string | undefined) {
    const rows = this.queue(session).filter(row => row.id !== id)
    const at = before === undefined ? rows.length : rows.findIndex(row => row.id === before)
    if (at < 0) return false
    const left = rows[at - 1]?.position, right = rows[at]?.position
    const position = left === undefined ? Number(right ?? 1) - 1 : right === undefined ? Number(left) + 1 : (Number(left) + Number(right)) / 2
    return this.db.prepare('UPDATE queue SET position = ? WHERE id = ? AND session = ?').run(position, id, session).changes > 0
  }

  upload(id: string): Data | undefined { return this.db.prepare('SELECT * FROM uploads WHERE id = ?').get(id) }
  uploads(): Data[] { return this.db.prepare('SELECT * FROM uploads').all() }
  removeUpload(id: string) { this.db.prepare('DELETE FROM uploads WHERE id = ?').run(id) }
  saveUpload(row: Data) {
    this.db.prepare('INSERT OR REPLACE INTO uploads(id,name,mime,size,kind,state,received,sha256,file,updated,owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(row.id, row.name, row.mime, row.size, row.kind, row.state, row.received, row.sha256, row.file, row.updated, row.owner ?? null)
  }
  /** Conversations that show this attachment. */
  uploadSessions(id: string): string[] {
    return this.db.prepare(`SELECT DISTINCT session FROM messages WHERE data IS NOT NULL AND instr(data, ?) UNION SELECT DISTINCT session FROM queue WHERE instr(attachments, ?)`).all(id, id).map(row => String(row.session))
  }

  search(term: string, limit = 50): Data[] {
    const like = '%' + term.replace(/[\\%_]/g, sign => '\\' + sign) + '%'
    return this.db.prepare(`SELECT s.id AS session, s.title, s.project, s.agent, s.updated AS at, s.kind, s.owner, s.cwd,
        (SELECT text FROM messages WHERE session = s.id AND role != 'tool' AND text LIKE ? ESCAPE '\\' ORDER BY sequence DESC LIMIT 1) AS text
      FROM sessions s WHERE s.title LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM messages WHERE session = s.id AND role != 'tool' AND text LIKE ? ESCAPE '\\')
      ORDER BY s.updated DESC LIMIT ?`).all(like, like, like, limit)
  }

  /** Projects added or taken out on the screens: "hidden" ones do not come back from host.json or from the search for repositories. */
  panelProjects(): Data[] { return this.db.prepare('SELECT path, id, name, hidden FROM panel_projects ORDER BY at').all() }
  savePanelProject({ path, id, name, hidden }: { path: string; id: string; name: string; hidden: boolean }) {
    this.db.prepare('DELETE FROM panel_projects WHERE path = ? OR id = ?').run(path, id)
    this.db.prepare('INSERT INTO panel_projects(path, id, name, hidden, at) VALUES (?, ?, ?, ?, ?)').run(path, id, name, hidden ? 1 : 0, Date.now())
  }

  devices(): Data[] { return this.db.prepare('SELECT hash, name, terminal, pending FROM devices').all() }
  /** Paired with a code while there was more than one account: it opens nothing until an administrator approves it. */
  pendingHashes(): string[] { return this.db.prepare('SELECT hash FROM devices WHERE pending = 1').all().map(row => String(row.hash)) }
  isPending(token: string) { return this.knows(token, 'pending = 1') }
  /** By its own token or by the name the relay gives it here. */
  private knows(token: string, more: string) { return Boolean(token && this.db.prepare(`SELECT 1 FROM devices WHERE (hash = ?1 OR alias = ?1) AND ${more}`).get(digest(token))) }
  /** Whether the relay calls a device of this machine by this name. */
  isAlias(name: string) { return Boolean(this.db.prepare('SELECT 1 FROM devices WHERE alias = ?').get(digest(name))) }
  approve(hash: string) { return this.db.prepare('UPDATE devices SET pending = 0 WHERE hash = ? AND pending = 1').run(hash).changes > 0 }
  allowTerminal(hash: string, allowed: boolean) { return this.db.prepare('UPDATE devices SET terminal = ? WHERE hash = ?').run(allowed ? 1 : 0, hash).changes > 0 }
  terminalAllowed(token: string) { return this.knows(token, 'terminal = 1 AND pending = 0') }

  close() {
    this.db.close()
  }

  /** `owner` is the account that opened it; null without an account. A general conversation belongs only to its owner. */
  create(project: string, agent: string, title: string, providerId: string | null = null, cwd: string | null = null, { owner = null, kind = 'project' }: { owner?: string | null; kind?: 'project' | 'general' } = {}) {
    const session = { id: randomUUID(), project, agent, title, providerId, cwd, status: 'pronta', updated: Date.now(), kind, owner }
    this.db.prepare("INSERT INTO sessions(id,project,agent,title,providerId,status,updated,cwd,situation,situationAt,kind,owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?, ?)").run(
      session.id, project, agent, title, providerId, session.status, session.updated, cwd, session.updated, kind, owner,
    )
    return session
  }

  list(): Data[] {
    return this.db.prepare(`SELECT sessions.*,
      (SELECT MAX(at) FROM messages WHERE session = sessions.id AND role = 'assistant') AS answered
      FROM sessions ORDER BY updated DESC`).all()
  }

  /** Conversations of the OTG that exist in an agent, for matching with what runs on the machine. */
  owned(): Data[] {
    return this.db.prepare('SELECT id, agent, providerId, finished FROM sessions WHERE providerId IS NOT NULL').all()
  }

  byProvider(agent: string, providerId: string): Data | undefined {
    const row = this.db.prepare('SELECT id FROM sessions WHERE agent = ? AND providerId = ? ORDER BY updated DESC LIMIT 1').get(agent, providerId)
    return row && this.get(String(row.id))
  }

  get(id: string): Data {
    const session = this.db.prepare(`SELECT sessions.*,
      (SELECT MAX(at) FROM messages WHERE session = sessions.id AND role = 'assistant') AS answered
      FROM sessions WHERE id = ?`).get(id)
    if (!session) throw new HttpError(404, 'Sessão não encontrada.')
    return session
  }

  update(id: string, status: string, providerId: string | null = null) {
    this.db.prepare('UPDATE sessions SET status = ?, providerId = COALESCE(?, providerId), updated = ? WHERE id = ?')
      .run(status, providerId, Date.now(), id)
    this.onSession(id)
  }

  append(session: string, role: string, text: string, at: number | null = Date.now(), data?: Data): number | undefined {
    if (!text.trim()) return undefined
    const info = this.db.prepare('INSERT INTO messages (session, role, text, at, data) VALUES (?, ?, ?, ?, ?)').run(session, role, text, at, data ? JSON.stringify(data) : null)
    const sequence = Number(info.lastInsertRowid)
    this.tell(() => this.onMessage(session, { sequence, role, text, at, ...data }, false))
    return sequence
  }

  /** Replaces only the given parts: the tool and its images arrive at different moments. */
  updateMessage(session: string, sequence: number, change: Data) {
    const row = this.db.prepare('SELECT role, text, at, data FROM messages WHERE sequence = ? AND session = ?').get(sequence, session)
    if (!row) return
    const { data: saved, ...message } = row, data = { ...parsed<Data>(saved, {}), ...change }
    this.db.prepare('UPDATE messages SET data = ? WHERE sequence = ?').run(JSON.stringify(data), sequence)
    this.tell(() => this.onMessage(session, { sequence, ...message, ...data }, true))
  }

  hasMessages(session: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM messages WHERE session = ? LIMIT 1').get(session))
  }

  usageOf(session: string): Data {
    return parsed<Data>(this.db.prepare('SELECT usage FROM sessions WHERE id = ?').get(session)?.usage, {})
  }

  /** Last thing the agent said in this conversation. */
  lastText(session: string): string {
    return String(this.db.prepare("SELECT text FROM messages WHERE session = ? AND role = 'assistant' ORDER BY sequence DESC LIMIT 1").get(session)?.text ?? '')
  }

  revokeHash(hash: string) { return this.db.prepare('DELETE FROM devices WHERE hash = ?').run(hash).changes > 0 }
  terminalHashes(): string[] { return this.db.prepare('SELECT hash FROM devices WHERE terminal = 1 AND pending = 0').all().map(row => String(row.hash)) }

  /** Whole messages, newest page first on disk and oldest first in the result. */
  lastRequestOf(session: string): Data | undefined {
    const row = this.db.prepare("SELECT sequence, data FROM messages WHERE session = ? AND role = 'user' ORDER BY sequence DESC LIMIT 1").get(session)
    return row && { ...parsed<Data>(row.data, {}), sequence: Number(row.sequence) }
  }
  page(session: string, before?: number, limit = 60): Data[] {
    return this.db.prepare('SELECT sequence, role, text, at, data FROM messages WHERE session = ? AND sequence < ? ORDER BY sequence DESC LIMIT ?')
      .all(session, before ?? Number.MAX_SAFE_INTEGER, limit).reverse()
      .map(({ data, ...row }) => ({ ...row, ...parsed<Data>(data, {}) }))
  }

  hasToolMessages(session: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM messages WHERE session = ? AND role = 'tool' LIMIT 1").get(session))
  }

  /** When the person last asked something here. Null when nothing was asked through the OTG. */
  askedAt(session: string): number | null {
    return Number(this.db.prepare("SELECT MAX(at) AS at FROM messages WHERE session = ? AND role = 'user'").get(session)?.at) || null
  }

  toolMessages(session: string) {
    return this.db.prepare("SELECT sequence, role, text FROM messages WHERE session = ? AND role = 'tool' ORDER BY sequence").all(session)
  }

  messages(session: string) {
    return this.db.prepare(`
      SELECT sequence, role, text, at FROM messages WHERE session = ? ORDER BY sequence
    `).all(session)
  }

  issuePairing() {
    const code = randomBytes(6).toString('hex').toUpperCase()
    this.db.prepare('DELETE FROM pairing WHERE expiry <= ?').run(Date.now())
    this.db.prepare('INSERT INTO pairing VALUES (?, ?)').run(digest(code), Date.now() + 600_000)
    return code
  }

  pair(code: string, name: string, pending = false) {
    const token = secret()
    const minute = Math.floor(Date.now() / 60_000)
    this.db.prepare('DELETE FROM pairing_limits WHERE stamp < ?').run(minute - 1)
    const attempts = this.db.prepare(`INSERT INTO pairing_limits VALUES (?, 1)
      ON CONFLICT(stamp) DO UPDATE SET attempts = attempts + 1 RETURNING attempts`).get(minute)
    if (Number(attempts?.attempts) > 20) throw new HttpError(429, 'Muitas tentativas de pareamento. Aguarde um minuto.')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const count = this.db.prepare('SELECT COUNT(*) AS count FROM devices').get()?.count
      if (Number(count) >= MAX_DEVICES) throw new HttpError(429, 'Limite de dispositivos pareados atingido.')
      const { changes } = this.db.prepare('DELETE FROM pairing WHERE hash = ? AND expiry > ?').run(digest(code.toUpperCase()), Date.now())
      if (!changes) throw new HttpError(401, 'Código inválido, expirado ou já utilizado.')
      this.db.prepare('INSERT INTO devices(hash, name, pending) VALUES (?, ?, ?)').run(digest(token), name, pending ? 1 : 0)
      this.db.exec('COMMIT')
      return token
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  authorized(token: string) { return this.knows(token, 'pending = 0') }

  /** A device made in the relay, which says only by what it is recognized. */
  addDevice({ hash, alias, name }: { hash: string; alias: string; name: string }) {
    if (Number(this.db.prepare('SELECT COUNT(*) AS count FROM devices').get()?.count) >= MAX_DEVICES) throw new HttpError(429, 'Limite de dispositivos pareados atingido.')
    this.db.prepare('INSERT INTO devices(hash, alias, name) VALUES (?, ?, ?)').run(hash, alias, name)
  }

  deviceHashes(): string[] {
    return this.db.prepare('SELECT hash FROM devices WHERE pending = 0').all().map(row => String(row.hash))
  }

  revoke(token: string) {
    this.db.prepare('DELETE FROM devices WHERE hash = ?1 OR alias = ?1').run(digest(token))
  }

  revokeAll() {
    this.db.exec('DELETE FROM devices; DELETE FROM pairing')
  }

  openHook(request: Data) {
    const now = Date.now()
    this.db.prepare('DELETE FROM hook_requests WHERE expiry < ?').run(now - 60_000)
    this.db.prepare('INSERT INTO hook_requests VALUES (?, ?, ?, ?, ?, ?, NULL)').run(
      request.id, process.pid, request.project, request.providerId, request.expiry, JSON.stringify(request.data),
    )
  }

  hooks(): Data[] {
    const rows = this.db.prepare('SELECT * FROM hook_requests WHERE expiry > ? AND result IS NULL').all(Date.now())
    return rows.flatMap(row => {
      try { process.kill(Number(row.pid), 0) } catch { return [] }
      const data = parsed<Data | null>(row.data, null)
      return data ? [{ ...row, data }] : []
    })
  }

  resolveHook(id: string, result: Data) {
    const { changes } = this.db.prepare('UPDATE hook_requests SET result = ? WHERE id = ? AND result IS NULL AND expiry > ?')
      .run(JSON.stringify(result), id, Date.now())
    if (!changes) throw new HttpError(409, 'Pendência expirada ou já resolvida.')
  }

  hookResult(id: string) {
    const row = this.db.prepare('SELECT result FROM hook_requests WHERE id = ?').get(id)
    return typeof row?.result === 'string' ? JSON.parse(row.result) : undefined
  }

  closeHook(id: string) {
    this.db.prepare('DELETE FROM hook_requests WHERE id = ?').run(id)
  }

  reserve(key: string, fingerprint: string): Reply | undefined {
    // Keep retry identities even after a restart. A crash during dispatch leaves the result unknown.
    this.db.prepare('DELETE FROM operations WHERE received < ? AND response IS NOT NULL').run(Date.now() - 7 * 86_400_000)
    const { changes } = this.db.prepare('INSERT OR IGNORE INTO operations VALUES (?, ?, ?, NULL)')
      .run(key, fingerprint, Date.now())
    if (changes) return
    const previous = this.db.prepare('SELECT fingerprint, response FROM operations WHERE key = ?').get(key)
    if (previous?.fingerprint !== fingerprint) throw new HttpError(409, 'ID de operação já usado com outros dados.')
    if (typeof previous.response !== 'string') throw new HttpError(409, 'Resultado anterior incerto. Atualize a sessão.')
    return JSON.parse(previous.response)
  }

  complete(key: string, result: Reply) {
    this.db.prepare('UPDATE operations SET response = ? WHERE key = ?').run(JSON.stringify(result), key)
  }
}
