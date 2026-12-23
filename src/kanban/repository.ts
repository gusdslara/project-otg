import { randomUUID } from 'node:crypto'
import { HttpError, type Data } from '../common.ts'
import { cardView, projectView, type Card, type Entry, type Project } from './domain.ts'
import type { Queryable } from './migrate.ts'

type Kind = 'plain' | 'json' | 'date' | 'number'
type Field = [property: string, column: string, kind: Kind]
const snake = (name: string) => name.replace(/[A-Z]/g, char => '_' + char.toLowerCase())
const fields = (kinds: Record<Kind, string>, renamed: Record<string, string> = {}): Field[] =>
  Object.entries(kinds).flatMap(([kind, names]) => names.split(' ').filter(Boolean).map((name): Field => [name, renamed[name] ?? snake(name), kind as Kind]))

const CARD = fields({
  plain: 'id version title spec priority column stage flag flagReason hold holdKey projectId autoReview autoPublish attempt sessionHost sessionId reviewSession branch worktree url contentVersion runVersion round cycle released publishRequested position',
  json: 'acceptance approvals coder reviewer pr tests review deployment snapshot',
  date: 'createdAt updatedAt archivedAt leaseUntil',
  number: 'number costUsd fence',
}, { column: 'board_column' })
const PROJECT = fields({
  plain: 'id host path name repo available enabled pausedReason targetBranch testCommand deployCommand url detectedUrl detectedTest autoStart autoReview autoPublish maxAttempts maxMinutes',
  json: 'coder reviewer failedCards',
  date: '',
  number: 'budgetUsd',
})

function read<T>(shape: Field[], row: Data): T {
  return Object.fromEntries(shape.map(([property, column, kind]) => {
    const value = row[column]
    if (value === null || value === undefined) return [property, null]
    return [property, kind === 'date' ? value.getTime() : kind === 'number' ? Number(value) : value]
  })) as T
}
function write(kind: Kind, value: unknown) {
  if (value === null || value === undefined) return null
  return kind === 'json' ? JSON.stringify(value) : kind === 'date' ? new Date(value as number) : value
}
const list = (shape: Field[], alias: string) => shape.map(([, column]) => alias + '.' + column).join(', ')

export type Row = { card: Card; project: Project }
const FEED_KEEP = 5000

/** One transaction of one tenant. Every query names the tenant, and row security repeats the filter in the database. */
export class Repository {
  private db: Queryable
  readonly tenant: string
  readonly now: number
  private events: { card: string; entry: Entry }[] = []
  private cards = new Set<string>()
  private others: Data[] = []

  constructor(db: Queryable, tenant: string, now: number) {
    this.db = db
    this.tenant = tenant
    this.now = now
  }

  async query(text: string, values: unknown[] = []): Promise<Data[]> {
    return (await this.db.query(text, [this.tenant, ...values])).rows
  }

  async controls() {
    const [row] = await this.query('select * from kanban.tenants where id = $1')
    return { paused: row.paused as boolean, reason: row.paused_reason as string | null, perHost: row.per_host as number, seq: Number(row.seq), epoch: row.epoch as string }
  }

  async setControls(paused: boolean, reason: string | null) {
    await this.query('update kanban.tenants set paused = $2, paused_reason = $3 where id = $1', [paused, reason])
    this.others.push({ type: 'controls', controls: { paused, reason } })
  }

  async running(): Promise<number> {
    return Number((await this.query('select count(*) as n from kanban.cards where tenant_id = $1 and lease_until > $2', [new Date(this.now)]))[0].n)
  }

  async projects(host?: string): Promise<Project[]> {
    const rows = await this.query('select ' + list(PROJECT, 'p') + ' from kanban.projects p where p.tenant_id = $1 and ($2::text is null or p.host = $2) order by lower(p.name), p.host, p.path', [host ?? null])
    return rows.map(row => read<Project>(PROJECT, row))
  }

  async project(id: string, lock = false): Promise<Project> {
    const [row] = await this.query('select ' + list(PROJECT, 'p') + ' from kanban.projects p where p.tenant_id = $1 and p.id = $2' + (lock ? ' for update' : ''), [id])
    if (!row) throw new HttpError(404, 'Projeto não encontrado.')
    return read<Project>(PROJECT, row)
  }

  async saveProject(id: string, input: Partial<Project>) {
    const entries = PROJECT.filter(([property]) => property !== 'id' && Object.hasOwn(input, property))
    if (!entries.length) return
    await this.query('update kanban.projects set ' + entries.map(([, column], i) => column + ' = $' + (i + 3)).join(', ') + ' where tenant_id = $1 and id = $2',
      [id, ...entries.map(([property, , kind]) => write(kind, input[property as keyof Project]))])
    this.others.push({ type: 'project', project: projectView(await this.project(id)) })
  }

  async discover(host: string, found: Data[], defaults: Pick<Project, 'coder' | 'reviewer'>) {
    for (const item of found) {
      await this.query(`insert into kanban.projects (tenant_id, id, host, path, name, repo, detected_url, detected_test, target_branch, coder, reviewer)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        on conflict (tenant_id, host, path) do update set name = excluded.name, repo = excluded.repo, detected_url = excluded.detected_url,
          detected_test = excluded.detected_test, available = true`,
      [randomUUID(), host, item.path, item.name, item.repo, item.url, item.testCommand, item.targetBranch ?? 'main', JSON.stringify(defaults.coder), JSON.stringify(defaults.reviewer)])
    }
    await this.query('update kanban.projects set available = false where tenant_id = $1 and host = $2 and available and path <> all($3::text[])', [host, found.map(item => item.path)])
  }

  private rows(rows: Data[]): Row[] {
    return rows.map(row => ({ card: read<Card>(CARD, row), project: read<Project>(PROJECT, row.project) }))
  }

  async board(): Promise<Row[]> {
    const projects = new Map((await this.projects()).map(project => [project.id, project]))
    const rows = await this.query(`select * from (
        select ${list(CARD, 'c')}, row_number() over (partition by c.board_column order by c.updated_at desc) as recent
        from kanban.cards c where c.tenant_id = $1 and c.archived_at is null
      ) c where c.board_column <> 'delivered' or c.recent <= 100 order by c.position, c.number`)
    return rows.map(row => { const card = read<Card>(CARD, row); return { card, project: projects.get(card.projectId)! } })
  }

  async card(id: string, lock = false): Promise<Row> {
    const [row] = await this.query('select ' + list(CARD, 'c') + ' from kanban.cards c where c.tenant_id = $1 and c.id = $2' + (lock ? ' for update' : ''), [id])
    if (!row) throw new HttpError(404, 'Card não encontrado.')
    const card = read<Card>(CARD, row)
    return { card, project: await this.project(card.projectId) }
  }

  async create(input: Partial<Card>): Promise<Card> {
    const id = randomUUID()
    const [{ number }] = await this.query('update kanban.tenants set card_number = card_number + 1 where id = $1 returning card_number as number')
    await this.query(`insert into kanban.cards (tenant_id, id, number, title, board_column, stage, position, project_id, created_at, updated_at)
      values ($1, $2, $3, $4, $5, 'idle', $6, $7, $8, $8)`,
    [id, number, input.title, input.column, await this.last(input.column!), input.projectId, new Date(this.now)])
    const { card } = await this.card(id)
    return this.save(card, { ...card, ...input })
  }

  private async last(column: string): Promise<number> {
    return Number((await this.query('select coalesce(max(position), 0) + 1 as next from kanban.cards where tenant_id = $1 and board_column = $2', [column]))[0].next)
  }

  /** Place before another card, or at the end. Positions are halved between neighbours and renumbered when they run out. */
  async place(card: Card, before?: string): Promise<number> {
    if (!before) return this.last(card.column)
    const order = (await this.query('select id, position from kanban.cards where tenant_id = $1 and board_column = $2 and id <> $3 and archived_at is null order by position, number', [card.column, card.id]))
    const index = order.findIndex(row => row.id === before)
    if (index < 0) throw new HttpError(400, 'O card de referência não está nesta coluna.')
    const next = order[index].position
    const previous = index ? order[index - 1].position : next - 2
    const middle = (previous + next) / 2
    if (middle > previous && middle < next) return middle
    for (const [i, row] of order.entries()) {
      await this.query('update kanban.cards set position = $3 where tenant_id = $1 and id = $2', [row.id, (i < index ? i : i + 1) + 1])
    }
    return index + 1
  }

  async save(before: Card, after: Card, placed = false): Promise<Card> {
    if (after.column !== before.column && !placed) after = { ...after, position: await this.last(after.column) }
    const entries = CARD.filter(([property]) => !['id', 'number', 'createdAt', 'updatedAt'].includes(property)
      && JSON.stringify(before[property as keyof Card]) !== JSON.stringify(after[property as keyof Card]))
    if (!entries.length) return after
    after = { ...after, updatedAt: this.now }
    await this.query('update kanban.cards set updated_at = $3, ' + entries.map(([, column], i) => column + ' = $' + (i + 4)).join(', ') + ' where tenant_id = $1 and id = $2',
      [after.id, new Date(this.now), ...entries.map(([property, , kind]) => write(kind, after[property as keyof Card]))])
    // Renewing a lease is not news for the board.
    if (entries.some(([property]) => !['leaseUntil', 'fence'].includes(property))) this.cards.add(after.id)
    return after
  }

  record(card: string, entries: Entry[]) {
    for (const entry of entries) this.events.push({ card, entry })
  }

  async history(card: string): Promise<Data[]> {
    return (await this.query('select * from (select * from kanban.events where tenant_id = $1 and card_id = $2 order by seq desc limit 1000) e order by seq', [card])).map(event)
  }

  async candidates(host: string, held: { card: string; fence: number }[]): Promise<Row[]> {
    const rows = await this.query(`select ${list(CARD, 'c')}, to_jsonb(p) as project from kanban.cards c
      join kanban.projects p on p.tenant_id = c.tenant_id and p.id = c.project_id
      cross join lateral (select exists (select 1 from unnest($3::uuid[], $4::bigint[]) h(card, fence) where h.card = c.id and h.fence = c.fence) as held) h
      where c.tenant_id = $1 and p.host = $2 and p.enabled and p.available and c.archived_at is null
        and (c.lease_until is null or c.lease_until <= $5 or h.held)
        and ((h.held and c.hold = 'pending') or (c.flag is null and (
          (c.board_column = 'todo' and (c.released or p.auto_start))
          or c.board_column = 'coding'
          or (c.board_column = 'ready' and coalesce(c.auto_review, p.auto_review))
          or (c.board_column = 'review' and (c.stage <> 'waiting_publish' or c.publish_requested or coalesce(c.auto_publish, p.auto_publish))))))
      order by case c.board_column when 'review' then 0 when 'coding' then 1 when 'ready' then 2 else 3 end,
        case c.priority when 'high' then 0 when 'normal' then 1 else 2 end, c.position, c.number
      limit 100 for update of c skip locked`, [host, held.map(item => item.card), held.map(item => item.fence), new Date(this.now)])
    return this.rows(rows)
  }

  /** Repositories with somebody working on them, across every PC, and how many cards this PC already holds. */
  async busy(host: string, except: string[]) {
    const rows = await this.query(`select p.host, coalesce(lower(p.repo), p.id::text) as repo from kanban.cards c
      join kanban.projects p on p.tenant_id = c.tenant_id and p.id = c.project_id
      where c.tenant_id = $1 and c.lease_until > $2 and c.id <> all($3::uuid[])`, [new Date(this.now), except])
    return { repos: new Set(rows.map(row => row.repo as string)), here: rows.filter(row => row.host === host).length }
  }

  /** Reservations of a tenant happen one at a time, so two PCs cannot both see the same repository free. */
  async serializeClaims() {
    await this.query("select pg_advisory_xact_lock(hashtextextended('kanban-claim:' || $1::text, 0))")
  }

  async command(host: string, card: string, kind: string, text: string | null = null) {
    await this.query('insert into kanban.commands (tenant_id, id, host, card_id, kind, text, created_at) values ($1, $2, $3, $4, $5, $6, $7)',
      [randomUUID(), host, card, kind, text, new Date(this.now)])
  }

  async commands(host: string): Promise<Data[]> {
    return (await this.query('select id, card_id as card, kind, text, created_at from kanban.commands where tenant_id = $1 and host = $2 and done_at is null order by seq limit 200', [host]))
      .map(row => ({ ...row, created_at: undefined, at: row.created_at.getTime() }))
  }

  async finishCommands(host: string, ids: string[]) {
    await this.query('update kanban.commands set done_at = $4 where tenant_id = $1 and host = $2 and id = any($3::uuid[]) and done_at is null', [host, ids, new Date(this.now)])
  }

  async operation(key: string): Promise<Data | undefined> {
    return (await this.query('select fingerprint, status, body from kanban.operations where tenant_id = $1 and key = $2', [key]))[0]
  }

  async reserveOperation(key: string, fingerprint: string): Promise<boolean> {
    const rows = await this.query('insert into kanban.operations (tenant_id, key, fingerprint, at) values ($1, $2, $3, $4) on conflict do nothing returning key', [key, fingerprint, new Date(this.now)])
    return rows.length > 0
  }

  async finishOperation(key: string, status: number, body: Data) {
    await this.query('update kanban.operations set status = $3, body = $4 where tenant_id = $1 and key = $2', [key, status, JSON.stringify(body)])
    await this.query('delete from kanban.operations where tenant_id = $1 and at < $2', [new Date(this.now - 7 * 86_400_000)])
  }

  async savepoint() { await this.db.query('savepoint operation') }

  async rollback() {
    await this.db.query('rollback to savepoint operation')
    this.events = []
    this.cards.clear()
    this.others = []
  }

  /**
   * Last step of the transaction. The tenant row stays locked until the commit, so sequence order is commit order and a
   * reader that saw number N never misses a smaller one.
   */
  async flush(): Promise<boolean> {
    const total = this.events.length + this.cards.size + this.others.length
    if (!total) return false
    const [row] = await this.query('update kanban.tenants set seq = seq + $2 where id = $1 returning seq', [total])
    let seq = Number(row.seq) - total
    const feed: Data[] = []
    for (const { card, entry } of this.events) {
      const [saved] = await this.query(`insert into kanban.events (tenant_id, card_id, seq, key, author, kind, text, url, important, at)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict (tenant_id, card_id, key) do nothing returning *`,
      [card, ++seq, entry.key ?? null, entry.author, entry.kind, entry.text, entry.url ?? null, entry.important === true, new Date(this.now)])
      if (saved) feed.push({ seq, type: 'card.event', card, event: event(saved) })
    }
    for (const id of this.cards) {
      const { card, project } = await this.card(id)
      feed.push({ seq: ++seq, type: 'card', card: { ...cardView(card, project, false), ...(card.archivedAt ? { archivedAt: card.archivedAt } : {}) } })
    }
    for (const other of this.others) feed.push({ seq: ++seq, ...other })
    for (const { seq: number, ...payload } of feed) {
      await this.query('insert into kanban.feed (tenant_id, seq, payload) values ($1, $2, $3)', [number, JSON.stringify({ ...payload, at: this.now })])
    }
    await this.query('delete from kanban.feed where tenant_id = $1 and seq <= $2', [seq - FEED_KEEP])
    return feed.length > 0
  }

  async feed(after: number, limit = 500): Promise<Data[]> {
    return (await this.query('select seq, payload from kanban.feed where tenant_id = $1 and seq > $2 order by seq limit $3', [after, limit]))
      .map(row => ({ seq: Number(row.seq), ...row.payload }))
  }

  async oldest(): Promise<number | null> {
    const [row] = await this.query('select min(seq) as seq from kanban.feed where tenant_id = $1')
    return row.seq === null ? null : Number(row.seq)
  }
}

const event = (row: Data) => ({
  seq: Number(row.seq), card: row.card_id, author: row.author, kind: row.kind, text: row.text, ...(row.url ? { url: row.url } : {}),
  at: row.at.getTime(), important: row.important,
})
