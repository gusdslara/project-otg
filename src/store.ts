import { chmodSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID } from 'node:crypto'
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
]

function migrate(db: DatabaseSync) {
  const version = () => Number(db.prepare('PRAGMA user_version').get()?.user_version)
  if (version() > migrations.length) throw new Error('O banco local foi criado por uma versão mais nova do OTG.')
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
  private db: DatabaseSync
  /** The host listens here to turn writes into live events. */
  onSession: (id: string) => void = () => {}
  onMessage: (session: string, message: Data, updated: boolean) => void = () => {}

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    if (file !== ':memory:') chmodSync(file, 0o600)
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;')
    migrate(this.db)
  }

  setApproval(id: string, approval: string) {
    this.db.prepare('UPDATE sessions SET approval=? WHERE id=?').run(approval,id)
    this.onSession(id)
  }

  setExecutionOptions(id: string, model: string | null, effort: string | null) {
    this.db.prepare('UPDATE sessions SET model = ?, effort = ? WHERE id = ?').run(model, effort, id)
    this.onSession(id)
  }

  setting(name: string): string | undefined {
    return this.db.prepare('SELECT value FROM settings WHERE name = ?').get(name)?.value as string | undefined
  }

  configure(name: string, value: string) {
    if (value) this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(name, value)
    else this.db.prepare('DELETE FROM settings WHERE name = ?').run(name)
  }

  /** Marks turns cut by a restart and returns their sessions; "asked" is the request that was open and is lost now. */
  recover(): Data[] {
    const cut = this.db.prepare("SELECT id, status, situationText FROM sessions WHERE status IN ('em execução', 'aguardando')").all()
    return cut.map(({ id, status, situationText }) => {
      this.closeTools(String(id), 'interrupted')
      this.settle(String(id), 'interrompida', { situation: 'interrupted', by: 'restart', reason: 'O serviço do OTG reiniciou no meio do trabalho.' }, null)
      return { ...this.get(String(id)), asked: status === 'aguardando' ? situationText ?? 'pedido da IA' : null }
    })
  }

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
  patch(id: string, fields: Partial<Record<'title' | 'titleBy' | 'archived' | 'pinned' | 'mode' | 'usage' | 'todos' | 'tests' | 'card' | 'cwd', string | number | null>>) {
    const names = Object.keys(fields) as (keyof typeof fields)[]
    if (!names.length) return
    this.db.prepare(`UPDATE sessions SET ${names.map(name => name + ' = ?').join(', ')} WHERE id = ?`).run(...names.map(name => fields[name] ?? null), id)
    this.onSession(id)
  }

  queue(session: string): Data[] {
    return this.db.prepare('SELECT id, text, attachments, created, position FROM queue WHERE session = ? ORDER BY position').all(session)
      .map(row => ({ ...row, attachments: parsed<Data[]>(row.attachments, []) }))
  }

  enqueue(session: string, text: string, attachments: unknown[], first = false): string {
    const rows = this.queue(session)
    if (rows.length >= 20) throw new HttpError(429, 'A fila desta conversa já tem 20 mensagens.')
    const position = !rows.length ? 0 : first ? Number(rows[0].position) - 1 : Number(rows.at(-1)!.position) + 1
    const id = randomUUID()
    this.db.prepare('INSERT INTO queue VALUES (?, ?, ?, ?, ?, ?)').run(id, session, position, text, JSON.stringify(attachments), Date.now())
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
    this.db.prepare('INSERT OR REPLACE INTO uploads(id,name,mime,size,kind,state,received,sha256,file,updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(row.id, row.name, row.mime, row.size, row.kind, row.state, row.received, row.sha256, row.file, row.updated)
  }

  search(term: string, limit = 50): Data[] {
    const like = '%' + term.replace(/[\\%_]/g, sign => '\\' + sign) + '%'
    return this.db.prepare(`SELECT s.id AS session, s.title, s.project, s.agent, s.updated AS at,
        (SELECT text FROM messages WHERE session = s.id AND role != 'tool' AND text LIKE ? ESCAPE '\\' ORDER BY sequence DESC LIMIT 1) AS text
      FROM sessions s WHERE s.title LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM messages WHERE session = s.id AND role != 'tool' AND text LIKE ? ESCAPE '\\')
      ORDER BY s.updated DESC LIMIT ?`).all(like, like, like, limit)
  }

  devices(): Data[] { return this.db.prepare('SELECT hash, name, terminal FROM devices').all() }
  allowTerminal(hash: string, allowed: boolean) { return this.db.prepare('UPDATE devices SET terminal = ? WHERE hash = ?').run(allowed ? 1 : 0, hash).changes > 0 }
  terminalAllowed(token: string) { return Boolean(this.db.prepare('SELECT 1 FROM devices WHERE hash = ? AND terminal = 1').get(digest(token))) }

  close() {
    this.db.close()
  }

  create(project: string, agent: string, title: string, providerId: string | null = null, cwd: string | null = null) {
    const session = { id: randomUUID(), project, agent, title, providerId, cwd, status: 'pronta', updated: Date.now() }
    this.db.prepare("INSERT INTO sessions(id,project,agent,title,providerId,status,updated,cwd,situation,situationAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?)").run(
      session.id, project, agent, title, providerId, session.status, session.updated, cwd, session.updated,
    )
    return session
  }

  list(): Data[] {
    return this.db.prepare(`SELECT sessions.*,
      (SELECT MAX(at) FROM messages WHERE session = sessions.id AND role = 'assistant') AS answered
      FROM sessions ORDER BY updated DESC`).all()
  }

  /** Conversations of the OTG that exist in an agent, for matching with what runs on the PC. */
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
    this.onMessage(session, { sequence, role, text, at, ...data }, false)
    return sequence
  }

  /** Replaces only the given parts: the tool and its images arrive at different moments. */
  updateMessage(session: string, sequence: number, change: Data) {
    const row = this.db.prepare('SELECT role, text, at, data FROM messages WHERE sequence = ? AND session = ?').get(sequence, session)
    if (!row) return
    const { data: saved, ...message } = row, data = { ...parsed<Data>(saved, {}), ...change }
    this.db.prepare('UPDATE messages SET data = ? WHERE sequence = ?').run(JSON.stringify(data), sequence)
    this.onMessage(session, { sequence, ...message, ...data }, true)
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
  terminalHashes(): string[] { return this.db.prepare('SELECT hash FROM devices WHERE terminal = 1').all().map(row => String(row.hash)) }

  /** Whole messages, newest page first on disk and oldest first in the result. */
  page(session: string, before?: number, limit = 60): Data[] {
    return this.db.prepare('SELECT sequence, role, text, at, data FROM messages WHERE session = ? AND sequence < ? ORDER BY sequence DESC LIMIT ?')
      .all(session, before ?? Number.MAX_SAFE_INTEGER, limit).reverse()
      .map(({ data, ...row }) => ({ ...row, ...parsed<Data>(data, {}) }))
  }

  hasToolMessages(session: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM messages WHERE session = ? AND role = 'tool' LIMIT 1").get(session))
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

  pair(code: string, name: string) {
    const token = secret()
    const minute = Math.floor(Date.now() / 60_000)
    this.db.prepare('DELETE FROM pairing_limits WHERE stamp < ?').run(minute - 1)
    const attempts = this.db.prepare(`INSERT INTO pairing_limits VALUES (?, 1)
      ON CONFLICT(stamp) DO UPDATE SET attempts = attempts + 1 RETURNING attempts`).get(minute)
    if (Number(attempts?.attempts) > 20) throw new HttpError(429, 'Muitas tentativas de pareamento. Aguarde um minuto.')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const count = this.db.prepare('SELECT COUNT(*) AS count FROM devices').get()?.count
      if (Number(count) >= 512) throw new HttpError(429, 'Limite de dispositivos pareados atingido.')
      const { changes } = this.db.prepare('DELETE FROM pairing WHERE hash = ? AND expiry > ?').run(digest(code.toUpperCase()), Date.now())
      if (!changes) throw new HttpError(401, 'Código inválido, expirado ou já utilizado.')
      this.db.prepare('INSERT INTO devices(hash, name) VALUES (?, ?)').run(digest(token), name)
      this.db.exec('COMMIT')
      return token
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  authorized(token: string) {
    return Boolean(token && this.db.prepare('SELECT 1 FROM devices WHERE hash = ?').get(digest(token)))
  }

  deviceHashes(): string[] {
    return this.db.prepare('SELECT hash FROM devices').all().map(row => String(row.hash))
  }

  revoke(token: string) {
    this.db.prepare('DELETE FROM devices WHERE hash = ?').run(digest(token))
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
