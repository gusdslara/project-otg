import { randomUUID } from 'node:crypto'
import { HttpError, type Data } from '../common.ts'
import { cardView, projectView, settle, situationOf, type Before, type Card, type Context, type Entry, type Image, type Limit, type Project } from './domain.ts'
import type { Picture } from './evidence.ts'
import type { Queryable } from './migrate.ts'

type Kind = 'plain' | 'json' | 'date' | 'number'
type Field = [property: string, column: string, kind: Kind]
const snake = (name: string) => name.replace(/[A-Z]/g, char => '_' + char.toLowerCase())
const fields = (kinds: Record<Kind, string>, renamed: Record<string, string> = {}): Field[] =>
  Object.entries(kinds).flatMap(([kind, names]) => names.split(' ').filter(Boolean).map((name): Field => [name, renamed[name] ?? snake(name), kind as Kind]))

const CARD = fields({
  plain: 'id version title spec priority column stage flag flagReason hold holdKey projectId autoReview autoPublish attempt sessionHost sessionId reviewSession branch worktree url contentVersion runVersion round cycle released publishRequested position origin titleBy environment percent doing archivedBy situation situationText queued afterId',
  json: 'acceptance approvals coder reviewer pr tests review deployment snapshot tasks signal docs source',
  date: 'createdAt updatedAt archivedAt leaseUntil retryAt situationAt',
  number: 'number costUsd fence',
}, { column: 'board_column' })
const PROJECT = fields({
  plain: 'id host path name repo available enabled pausedReason targetBranch testCommand deployCommand url detectedUrl detectedTest autoStart autoReview autoPublish maxAttempts maxMinutes devEnabled devBranch devDeployCommand devUrl docs',
  json: 'coder reviewer failedCards agents',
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

/** "before" is the card this one comes after, while it still has not begun. */
export type Row = { card: Card; project: Project; before: Before | null }
const FEED_KEEP = 5000

/** One transaction of one tenant. Every query names the tenant, and row security repeats the filter in the database. */
export class Repository {
  private db: Queryable
  readonly tenant: string
  readonly now: number
  private events: { card: string; entry: Entry }[] = []
  private cards = new Set<string>()
  /** Cards whose state may have changed without news of their own: only what really changed is told. */
  private checks = new Set<string>()
  private quiet = new Set<string>()
  /** Cards that look different to the ones that come after them: these are told again. */
  private ahead = new Set<string>()
  private seen: Context['seen']
  private others: Data[] = []

  constructor(db: Queryable, tenant: string, now: number, seen: Context['seen'] = () => true) {
    this.db = db
    this.tenant = tenant
    this.now = now
    this.seen = seen
  }

  async context(): Promise<Context> {
    const { paused, reason } = await this.controls()
    return { now: this.now, paused, reason, seen: this.seen }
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
    await this.announce(id)
  }

  private async announce(id: string) { this.others.push({ type: 'project', project: projectView(await this.project(id)) }) }

  /** The project of a folder: the deepest one that contains it, or a new one that only groups the cards of its conversations. */
  async projectOf(host: string, path: string, defaults: Pick<Project, 'coder' | 'reviewer'>): Promise<Project> {
    const inside = (await this.projects(host)).filter(project => project.path === path || path.startsWith(project.path.replace(/\/$/, '') + '/'))
    const found = inside.sort((a, b) => b.path.length - a.path.length)[0]
    if (found) return found
    const id = randomUUID()
    const [row] = await this.query(`insert into kanban.projects (tenant_id, id, host, path, name, available, coder, reviewer) values ($1, $2, $3, $4, $5, false, $6, $7)
      on conflict (tenant_id, host, path) do update set name = excluded.name returning id`,
    [id, host, path, path.split('/').filter(Boolean).at(-1) ?? path, JSON.stringify(defaults.coder), JSON.stringify(defaults.reviewer)])
    await this.announce(row.id)
    return this.project(row.id)
  }

  async discover(host: string, found: Data[], defaults: Pick<Project, 'coder' | 'reviewer'>, agents?: Project['agents']) {
    const changed: Data[] = []
    for (const item of found) {
      changed.push(...await this.query(`insert into kanban.projects as p (tenant_id, id, host, path, name, repo, detected_url, detected_test, target_branch, coder, reviewer, agents)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, coalesce($12::jsonb, '{}'))
        on conflict (tenant_id, host, path) do update set name = excluded.name, repo = excluded.repo, detected_url = excluded.detected_url,
          detected_test = excluded.detected_test, available = true, agents = coalesce($12::jsonb, p.agents)
        where (p.name, p.repo, p.detected_url, p.detected_test, p.available, p.agents)
          is distinct from (excluded.name, excluded.repo, excluded.detected_url, excluded.detected_test, true, coalesce($12::jsonb, p.agents))
        returning id`,
      [randomUUID(), host, item.path, item.name, item.repo, item.url, item.testCommand, item.targetBranch ?? 'main', JSON.stringify(defaults.coder), JSON.stringify(defaults.reviewer),
        agents ? JSON.stringify(agents) : null]))
    }
    changed.push(...await this.query('update kanban.projects set available = false where tenant_id = $1 and host = $2 and available and path <> all($3::text[]) returning id', [host, found.map(item => item.path)]))
    for (const { id } of changed) await this.announce(id)
  }

  private rows(rows: Data[]): Promise<Row[]> {
    return this.ordered(rows.map(row => ({ card: read<Card>(CARD, row), project: read<Project>(PROJECT, row.project) })))
  }

  /** Adds to each card the one it comes after. A card put away without being concluded counts for nothing, and the one before it takes its place. */
  private async ordered(rows: Omit<Row, 'before'>[]): Promise<Row[]> {
    const wanted = rows.filter(({ card }) => card.afterId && ['ideas', 'todo'].includes(card.column)).map(({ card }) => card.id)
    const found = new Map<string, Before>()
    if (wanted.length) {
      const context = await this.context()
      for (const row of await this.query(`with recursive chain(start, id) as (
          select c.id, c.after_id from kanban.cards c where c.tenant_id = $1 and c.id = any($2::uuid[])
          union select chain.start, c.after_id from chain join kanban.cards c on c.tenant_id = $1 and c.id = chain.id where c.archived_at is not null and c.board_column <> 'delivered'
        ) select chain.start, ${list(CARD, 'c')}, to_jsonb(p) as project from chain
          join kanban.cards c on c.tenant_id = $1 and c.id = chain.id and (c.archived_at is null or c.board_column = 'delivered')
          join kanban.projects p on p.tenant_id = c.tenant_id and p.id = c.project_id`, [wanted])) {
        const card = read<Card>(CARD, row), { id, name, host, path } = read<Project>(PROJECT, row.project)
        found.set(row.start, { id: card.id, number: card.number, title: card.title, column: card.column, situation: situationOf(card, read<Project>(PROJECT, row.project), context).situation, project: { id, name, host, path } })
      }
    }
    return rows.map(row => ({ ...row, before: found.get(row.card.id) ?? null }))
  }

  /** The card as it is being changed, with the one it comes after. */
  async withBefore(card: Card, project: Project): Promise<Row> {
    return (await this.ordered([{ card, project }]))[0]
  }

  /** The order of the cards changes one at a time, so two changes never close a circle together. Taken before any card is locked. */
  async serializeOrder() {
    await this.query("select pg_advisory_xact_lock(hashtextextended('kanban-order:' || $1::text, 0))")
  }

  /** Whether a card that did not begin waits for this one, so that concluding it or putting it away would let the other one go. */
  async holds(id: string): Promise<boolean> { return (await this.followers([id])).length > 0 }

  /** Everything that comes before a card, put away or not, the nearest first. */
  async chain(id: string): Promise<{ id: string }[]> {
    return await this.query(`with recursive chain(id) as (select after_id from kanban.cards where tenant_id = $1 and id = $2
      union select c.after_id from chain join kanban.cards c on c.tenant_id = $1 and c.id = chain.id) select id from chain where id is not null`, [id]) as { id: string }[]
  }

  /** The cards that have not begun and come after one of these, also through the ones put away between them. */
  private async followers(ids: string[]): Promise<string[]> {
    return (await this.query(`with recursive next(id, gone, board_column) as (select id, archived_at is not null, board_column from kanban.cards where tenant_id = $1 and after_id = any($2::uuid[])
      union select c.id, c.archived_at is not null, c.board_column from next join kanban.cards c on c.tenant_id = $1 and c.after_id = next.id where next.gone)
      select id from next where not gone and board_column in ('ideas', 'todo')`, [ids])).map(row => row.id as string)
  }

  async board(): Promise<Row[]> {
    const projects = new Map((await this.projects()).map(project => [project.id, project]))
    const rows = await this.query(`select * from (
        select ${list(CARD, 'c')}, row_number() over (partition by c.board_column order by c.updated_at desc) as recent
        from kanban.cards c where c.tenant_id = $1 and c.archived_at is null
      ) c where c.board_column <> 'delivered' or c.recent <= 100 order by c.position, c.number`)
    return this.ordered(rows.map(row => { const card = read<Card>(CARD, row); return { card, project: projects.get(card.projectId)! } }))
  }

  async card(id: string, lock = false): Promise<Row> {
    const [row] = await this.query('select ' + list(CARD, 'c') + ' from kanban.cards c where c.tenant_id = $1 and c.id = $2' + (lock ? ' for update' : ''), [id])
    if (!row) throw new HttpError(404, 'Card não encontrado.')
    const card = read<Card>(CARD, row)
    return this.withBefore(card, await this.project(card.projectId))
  }

  /** Two calls about the same new conversation create one card. */
  async lockSession(host: string, session: string) {
    await this.query("select pg_advisory_xact_lock(hashtextextended('kanban-session:' || $1::text || $2 || ':' || $3, 0))", [host, session])
  }

  /** Card that follows a conversation, archived or not. */
  async bySession(host: string, session: string): Promise<Row | undefined> {
    const [row] = await this.query("select id from kanban.cards where tenant_id = $1 and origin = 'session' and session_host = $2 and session_id = $3", [host, session])
    return row && this.card(row.id, true)
  }

  async create(input: Partial<Card>): Promise<Card> {
    const id = randomUUID()
    const [{ number }] = await this.query('update kanban.tenants set card_number = card_number + 1 where id = $1 returning card_number as number')
    await this.query(`insert into kanban.cards (tenant_id, id, number, title, board_column, stage, position, project_id, created_at, updated_at, origin, session_host, session_id)
      values ($1, $2, $3, $4, $5, 'idle', $6, $7, $8, $8, $9, $10, $11)`,
    [id, number, input.title, input.column, await this.last(input.column!), input.projectId, new Date(this.now), input.origin ?? 'board', input.sessionHost ?? null, input.sessionId ?? null])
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

  /** With "quiet", the change goes only to who is watching now: it is not worth an event of the card. */
  async save(before: Card, after: Card, placed = false, quiet = false): Promise<Card> {
    after = settle(after)
    if (after.column !== before.column && !placed) after = { ...after, position: await this.last(after.column) }
    const entries = CARD.filter(([property]) => !['id', 'number', 'createdAt', 'updatedAt'].includes(property)
      && JSON.stringify(before[property as keyof Card]) !== JSON.stringify(after[property as keyof Card]))
    if (!entries.length) return after
    if (!quiet) after = { ...after, updatedAt: this.now }
    await this.query('update kanban.cards set updated_at = $3, ' + entries.map(([, column], i) => column + ' = $' + (i + 4)).join(', ') + ' where tenant_id = $1 and id = $2',
      [after.id, new Date(after.updatedAt), ...entries.map(([property, , kind]) => write(kind, after[property as keyof Card]))])
    if (entries.some(([property]) => ['column', 'archivedAt', 'title', 'afterId'].includes(property))) this.ahead.add(after.id)
    // Renewing a lease is not news for the board.
    if (entries.every(([property]) => ['leaseUntil', 'fence'].includes(property))) this.checks.add(after.id)
    else (quiet ? this.quiet : this.cards).add(after.id)
    return after
  }

  /** Cards whose state changed by itself: the machine went away, a slot opened, the general stop was turned on. */
  async review() {
    const context = await this.context()
    const projects = new Map((await this.projects()).map(project => [project.id, project]))
    const rows = await this.query('select ' + list(CARD, 'c') + " from kanban.cards c where c.tenant_id = $1 and c.archived_at is null and c.board_column <> 'delivered' order by c.id")
    for (const { card, project, before } of await this.ordered(rows.map(row => { const card = read<Card>(CARD, row); return { card, project: projects.get(card.projectId)! } }))) {
      const { situation, text } = situationOf(card, project, context, before)
      if (situation !== card.situation || text !== card.situationText) this.checks.add(card.id)
    }
  }

  /** Conversations that ended and nobody touched since then. */
  async forgotten(before: number): Promise<Card[]> {
    return (await this.query('select ' + list(CARD, 'c') + ` from kanban.cards c where c.tenant_id = $1 and c.origin = 'session' and c.board_column = 'ready'
      and c.archived_at is null and c.updated_at < $2 order by c.id limit 200 for update of c skip locked`, [new Date(before)])).map(row => read<Card>(CARD, row))
  }

  record(card: string, entries: Entry[]) {
    for (const entry of entries) this.events.push({ card, entry })
  }

  async history(card: string): Promise<Data[]> {
    return (await this.query('select * from (select * from kanban.events where tenant_id = $1 and card_id = $2 order by seq desc limit 1000) e order by seq', [card])).map(event)
  }

  async known(card: string, keys: string[]): Promise<Set<string>> {
    return new Set((await this.query('select key from kanban.events where tenant_id = $1 and card_id = $2 and key = any($3::text[])', [card, keys])).map(row => row.key as string))
  }

  /** What was said about the work: the words of the owner, and the plans, decisions, questions and reviews of the agents. */
  async talk(card: string): Promise<Data[]> {
    return (await this.query(`select * from (select * from kanban.events where tenant_id = $1 and card_id = $2 and ((author = 'user' and kind = 'comment')
      or (author in ('coder', 'reviewer') and kind in ('comment', 'plan', 'decision', 'blocker', 'review'))) order by seq desc limit 80) e order by seq`, [card])).map(event)
  }

  async candidates(host: string, held: { card: string; fence: number }[]): Promise<Row[]> {
    const rows = await this.query(`select ${list(CARD, 'c')}, to_jsonb(p) as project from kanban.cards c
      join kanban.projects p on p.tenant_id = c.tenant_id and p.id = c.project_id
      cross join lateral (select exists (select 1 from unnest($3::uuid[], $4::bigint[]) h(card, fence) where h.card = c.id and h.fence = c.fence) as held) h
      where c.tenant_id = $1 and p.host = $2 and p.enabled and p.available and c.archived_at is null
        and (c.lease_until is null or c.lease_until <= $5 or h.held)
        and c.origin = 'board'
        and (c.hold = 'pending' or (c.hold = 'quota' and c.retry_at <= $5) or (c.flag is null and (
          (c.board_column = 'todo' and (c.released or c.queued or p.auto_start))
          or c.board_column = 'coding'
          or (c.board_column = 'ready' and coalesce(c.auto_review, p.auto_review))
          or (c.board_column = 'review' and (c.stage <> 'waiting_publish' or c.publish_requested or coalesce(c.auto_publish, p.auto_publish))))))
        and (c.board_column <> 'todo' or c.after_id is null or not exists (with recursive chain(id) as (select c.after_id
          union select b.after_id from chain join kanban.cards b on b.tenant_id = $1 and b.id = chain.id where b.archived_at is not null and b.board_column <> 'delivered')
          select 1 from chain join kanban.cards b on b.tenant_id = $1 and b.id = chain.id where b.archived_at is null and b.board_column <> 'delivered'))
      order by case c.board_column when 'review' then 0 when 'coding' then 1 when 'ready' then 2 else 3 end,
        case c.priority when 'high' then 0 when 'normal' then 1 else 2 end, c.position, c.number
      limit 100 for update of c skip locked`, [host, held.map(item => item.card), held.map(item => item.fence), new Date(this.now)])
    return this.rows(rows)
  }

  /** The cards of the board in the projects of this machine that are not over, whoever holds them. Nothing is locked. */
  async ofHost(host: string): Promise<Row[]> {
    return this.rows(await this.query(`select ${list(CARD, 'c')}, to_jsonb(p) as project from kanban.cards c
      join kanban.projects p on p.tenant_id = c.tenant_id and p.id = c.project_id
      where c.tenant_id = $1 and p.host = $2 and c.origin = 'board' and c.archived_at is null and c.board_column in ('todo', 'coding', 'ready', 'review') order by c.position, c.number`, [host]))
  }

  /** The agents of this machine that are at their usage limit now, as the cards that stopped for it know them. */
  async limits(host: string): Promise<Limit[]> {
    return (await this.query(`select c.snapshot -> case when c.board_column = 'review' then 'reviewer' else 'coder' end as who, c.retry_at as at from kanban.cards c
      join kanban.projects p on p.tenant_id = c.tenant_id and p.id = c.project_id
      where c.tenant_id = $1 and p.host = $2 and c.hold = 'quota' and c.retry_at > $3 and c.archived_at is null order by c.retry_at desc`, [host, new Date(this.now)]))
      .flatMap(({ who, at }) => who?.agent ? [{ agent: who.agent as string, model: (who.model ?? null) as string | null, at: at.getTime() as number }] : [])
  }

  /** Repositories with somebody working on them, across every machine, and how many cards this machine already holds. */
  async busy(host: string, except: string[]) {
    const rows = await this.query(`select p.host, coalesce(lower(p.repo), p.id::text) as repo from kanban.cards c
      join kanban.projects p on p.tenant_id = c.tenant_id and p.id = c.project_id
      where c.tenant_id = $1 and c.lease_until > $2 and c.id <> all($3::uuid[])`, [new Date(this.now), except])
    return { repos: new Set(rows.map(row => row.repo as string)), here: rows.filter(row => row.host === host).length }
  }

  /** Reservations of a tenant happen one at a time, so two machines cannot both see the same repository free. */
  async serializeClaims() {
    await this.query("select pg_advisory_xact_lock(hashtextextended('kanban-claim:' || $1::text, 0))")
  }

  async command(host: string, card: string, kind: string, text: string | null = null, images: string[] = []) {
    await this.query('insert into kanban.commands (tenant_id, id, host, card_id, kind, text, created_at, images) values ($1, $2, $3, $4, $5, $6, $7, $8)',
      [randomUUID(), host, card, kind, text, new Date(this.now), images.length ? JSON.stringify(images) : null])
  }

  /** Orders come before messages, so a pile of comments never delays "pause" or "take over". */
  async commands(host: string): Promise<Data[]> {
    return (await this.query(`select id, card_id as card, kind, text, images, created_at from kanban.commands
      where tenant_id = $1 and host = $2 and done_at is null and kind <> 'message' order by kind = 'comment', seq limit 200`, [host]))
      .map(row => ({ ...row, images: row.images ?? undefined, created_at: undefined, at: row.created_at.getTime() }))
  }

  /** What the owner wrote in the cards of conversations, for the machine to put in them. */
  async messages(host: string): Promise<Data[]> {
    return (await this.query(`select m.id, m.card_id as card, c.session_id as session, m.text, m.images from kanban.commands m
      join kanban.cards c on c.tenant_id = m.tenant_id and c.id = m.card_id
      where m.tenant_id = $1 and m.host = $2 and m.done_at is null and m.kind = 'message' order by m.seq limit 50`, [host]))
      .map(row => ({ ...row, images: row.images ?? undefined }))
  }

  /** Conversations of this machine whose card was concluded lately, so that the machine stops saying that something is open in them. */
  async concluded(host: string): Promise<string[]> {
    return (await this.query(`select session_id as session from kanban.cards where tenant_id = $1 and session_host = $2 and origin = 'session' and board_column = 'delivered'
      and updated_at > $3 order by updated_at desc limit 200`, [host, new Date(this.now - 2 * 86_400_000)])).map(row => row.session as string)
  }

  async messageCard(host: string, id: string): Promise<string | undefined> {
    return (await this.query("select card_id as card from kanban.commands where tenant_id = $1 and host = $2 and id = $3 and kind = 'message' and done_at is null", [host, id]))[0]?.card
  }

  async unread(card: string): Promise<Data[]> {
    return (await this.query(`select id, card_id as card, kind, text, images, created_at from kanban.commands
      where tenant_id = $1 and card_id = $2 and done_at is null and kind = 'comment' order by seq limit 200`, [card]))
      .map(row => ({ ...row, images: row.images ?? undefined, created_at: undefined, at: row.created_at.getTime() }))
  }

  /** The work these messages were about is over. */
  async dropMessages(card: string) {
    await this.query("update kanban.commands set done_at = $3 where tenant_id = $1 and card_id = $2 and done_at is null and kind in ('comment', 'message')", [card, new Date(this.now)])
  }

  // ---- Evidence

  async addEvidence(card: Card, picture: Picture, thumb: Picture | null, sha256: string): Promise<{ id: string; fresh: boolean }> {
    const id = randomUUID()
    const [saved] = await this.query(`insert into kanban.evidence (tenant_id, id, card_id, sha256, mime, width, height, bytes, thumb, thumb_width, thumb_height, round, created_at)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) on conflict (tenant_id, card_id, round, sha256) do nothing returning id`,
    [id, card.id, sha256, picture.mime, picture.width, picture.height, picture.data, thumb?.data ?? null, thumb?.width ?? null, thumb?.height ?? null, card.round, new Date(this.now)])
    if (saved) return { id, fresh: true }
    const [known] = await this.query('select id from kanban.evidence where tenant_id = $1 and card_id = $2 and round = $3 and sha256 = $4', [card.id, card.round, sha256])
    return { id: known.id, fresh: false }
  }

  async countEvidence(card: Card): Promise<{ round: number; total: number }> {
    const [row] = await this.query('select count(*) as total, count(*) filter (where round = $3) as round from kanban.evidence where tenant_id = $1 and card_id = $2', [card.id, card.round])
    return { round: Number(row.round), total: Number(row.total) }
  }

  async evidence(id: string, thumb: boolean): Promise<Data> {
    const [row] = await this.query('select e.card_id as card, e.mime, e.width, e.height, e.thumb_width, e.thumb_height, ' + (thumb ? 'coalesce(e.thumb, e.bytes)' : 'e.bytes') +
      ' as bytes, e.thumb is not null as small, p.host from kanban.evidence e join kanban.cards c on c.tenant_id = e.tenant_id and c.id = e.card_id join kanban.projects p on p.tenant_id = c.tenant_id and p.id = c.project_id where e.tenant_id = $1 and e.id = $2', [id])
    if (!row) throw new HttpError(404, 'Imagem não encontrada.')
    const small = thumb && row.small
    return { card: row.card, host: row.host, data: row.bytes.toString('base64'), mime: small ? 'image/jpeg' : row.mime, width: small ? row.thumb_width : row.width, height: small ? row.thumb_height : row.height }
  }

  /** Images of this card, as they go in an event. Anything else is refused, never dropped in silence. */
  async images(card: string, ids: string[]): Promise<Image[]> {
    const rows = await this.query('select id, width, height, mime from kanban.evidence where tenant_id = $1 and card_id = $2 and id = any($3::uuid[])', [card, ids])
    return ids.map(id => {
      const row = rows.find(item => item.id === id)
      if (!row) throw new HttpError(400, 'Anexo desconhecido neste card. Envie a imagem por /evidence antes.')
      return { id, width: row.width, height: row.height, caption: '', mime: row.mime }
    })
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
    for (const set of [this.cards, this.checks, this.quiet, this.ahead]) set.clear()
    this.others = []
  }

  /**
   * Last step of the transaction. The tenant row stays locked until the commit, so sequence order is commit order and a
   * reader that saw number N never misses a smaller one.
   */
  async flush(): Promise<{ news: boolean; quiet: string[] }> {
    const context = this.cards.size || this.checks.size || this.quiet.size ? await this.context() : undefined
    const settled = async (id: string) => {
      const { card, project, before } = await this.card(id)
      const { situation, text } = situationOf(card, project, context!, before)
      if (situation === card.situation && text === card.situationText) return
      await this.query('update kanban.cards set situation = $3, situation_text = $4, situation_at = $5 where tenant_id = $1 and id = $2',
        [id, situation, text, new Date(situation === card.situation ? card.situationAt! : this.now)])
      if (situation === card.situation) this.quiet.add(id)
      else { this.cards.add(id); this.ahead.add(id) }
    }
    for (const id of new Set([...this.cards, ...this.checks, ...this.quiet])) await settled(id)
    // What these cards show of the one before is not in "card.live", so they go whole. How they wait does not change how the next ones see them.
    if (this.ahead.size) for (const id of await this.followers([...this.ahead])) { this.cards.add(id); await settled(id) }
    const quiet = [...this.quiet].filter(id => !this.cards.has(id))
    const total = this.events.length + this.cards.size + this.others.length
    if (!total) return { news: false, quiet }
    const [row] = await this.query('update kanban.tenants set seq = seq + $2 where id = $1 returning seq', [total])
    let seq = Number(row.seq) - total
    const feed: Data[] = []
    for (const { card, entry } of this.events) {
      const [saved] = await this.query(`insert into kanban.events (tenant_id, card_id, seq, key, author, kind, text, url, important, at, images)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict (tenant_id, card_id, key) do nothing returning *`,
      [card, ++seq, entry.key ?? null, entry.author, entry.kind, entry.text, entry.url ?? null, entry.important === true, new Date(this.now),
        entry.images?.length ? JSON.stringify(entry.images) : null])
      if (saved) feed.push({ seq, type: 'card.event', card, event: event(saved) })
    }
    for (const id of this.cards) {
      const { card, project, before } = await this.card(id)
      feed.push({ seq: ++seq, type: 'card', card: { ...cardView(card, project, false, context!, before), ...(card.archivedAt ? { archivedAt: card.archivedAt } : {}) } })
    }
    for (const other of this.others) feed.push({ seq: ++seq, ...other })
    for (const { seq: number, ...payload } of feed) {
      await this.query('insert into kanban.feed (tenant_id, seq, payload) values ($1, $2, $3)', [number, JSON.stringify({ ...payload, at: this.now })])
    }
    await this.query('delete from kanban.feed where tenant_id = $1 and seq <= $2', [seq - FEED_KEEP])
    return { news: feed.length > 0, quiet }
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
  ...(row.images ? { images: row.images } : {}), at: row.at.getTime(), important: row.important,
})
