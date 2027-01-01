import { setTimeout as wait } from 'node:timers/promises'
import {
  planColumns, suggestMapping, targetOf, unseen, BOARD_COLUMNS, type Analysis, type BoardColumn, type BoardProject, type BoardSettings, type CardSource, type ColumnMode, type ColumnsPlan, type HubBoard,
  type HubIssue, type HubItem, type HubProblem, type IssueDecision, type LinkedCard, type Mapping,
} from '../../shared/github.ts'
import { digest, HttpError, type Data } from '../common.ts'
import type { Kanban } from '../kanban/index.ts'
import { situationOf, type Agent, type Card, type Change } from '../kanban/domain.ts'
import type { Repository } from '../kanban/repository.ts'
import { clip, mask } from '../kanban/text.ts'
import { HubError, type HubAction } from './hub.ts'
import { begun, closed, follow, hold, reconcile, reopened } from './rules.ts'

/** Asks GitHub, by the account of one machine or of the panel. */
export type Ask = (via: string, action: HubAction, data: Data) => Promise<Data>
type BoardRow = { id: string; owner: string; number: number; via: string; mapping: Mapping; starts: boolean; sync: boolean; confirmed: boolean; syncedAt: number | null; problem: BoardSettings['problem']; retryAt: number | null }
type Tools = Parameters<Parameters<Kanban['together']>[0]>[0]
export type IssueRow = { id: string; project: string; issue: HubItem; decision: IssueDecision | null; decidedAt: number | null; decidedBy: string | null; answeredAt: number | null; analysis: (Omit<Analysis, 'stale'> & { hash: string; job?: string; machine?: string; auto?: boolean }) | null }
export type ProjectRow = BoardProject & { path: string; reviewer: Agent; analyze: boolean; since: number | null; agent: Agent | null }

const MINUTE = 60_000, TITLE = 200
const millis = (date: Date | null) => date ? date.getTime() : null
const boardRow = (row: Data): BoardRow => ({ id: row.id, owner: row.owner, number: row.number, via: row.via, mapping: row.mapping, starts: row.starts, sync: row.sync, confirmed: row.confirmed_at !== null, syncedAt: millis(row.synced_at), problem: row.problem, retryAt: millis(row.retry_at) })
export const FRESH: BoardSettings = { mapping: {}, confirmed: false, sync: true, starts: false, syncedAt: null, problem: null }
const SPEC_MAX = 39_000
/** The words of somebody there, kept whole. What they ask for is decided by who lets the card go. */
const specOf = (item: HubIssue) => mask(clip(item.body.trim(), SPEC_MAX))
const sourceOf = (item: HubItem, board: { title: string; url: string } | null): CardSource => ({ kind: item.kind, title: item.title, url: item.url, repo: item.repo, number: item.number, author: item.author, board })
const sameRepo = (a: string | null, b: string | null) => a !== null && a.toLowerCase() === b?.toLowerCase()

/** What the relay keeps of GitHub, in the same database and in the same transactions of the cards. */
export function createGithubService({ kanban, ask, now = Date.now, onError = () => {}, busy = new Map() }: { kanban: () => Kanban; ask: Ask; now?: () => number; onError?: (error: unknown) => void; /** The same one in every service over the same boards. */ busy?: Map<string, Promise<unknown>> }) {
  const together = <T>(work: (tools: Tools) => Promise<T>) => kanban().together(work)

  // ---------- what is kept

  const findBoard = async (repo: Repository, id: string, lock = false) => { const [row] = await repo.query('select * from kanban.github_boards where tenant_id = $1 and id = $2' + (lock ? ' for update' : ''), [id]); return row && boardRow(row) }
  const settingsOf = (row?: BoardRow): BoardSettings => row ? { mapping: row.mapping, confirmed: row.confirmed, sync: row.sync, starts: row.starts, syncedAt: row.syncedAt, problem: row.problem } : FRESH
  async function projects(repo: Repository): Promise<ProjectRow[]> {
    const kept = new Map((await repo.query('select * from kanban.github_projects where tenant_id = $1')).map(row => [row.project_id as string, row]))
    return (await repo.projects()).map(({ id, name, repo: where, host, available, autoStart, path, reviewer }) => { const own = kept.get(id); return { id, name, repo: where, host, available, autoStart, path, reviewer, analyze: own?.analyze_new === true, since: millis(own?.since ?? null), agent: own?.agent ?? null } })
  }
  async function linked(repo: Repository, contents: string[]): Promise<Map<string, LinkedCard>> {
    const rows = await repo.query(`select l.content_id, l.changed, l.card_id, (select i.note from kanban.github_items i where i.tenant_id = l.tenant_id and i.card_id = l.card_id and i.note is not null limit 1) as note
      from kanban.github_links l where l.tenant_id = $1 and l.content_id = any($2::text[])`, [contents]), context = await repo.context(), found = new Map<string, LinkedCard>()
    for (const row of rows) {
      const { card, project, before } = await repo.card(row.card_id)
      // One put away is not on the board: the item may come in again, and then it is the same card that returns.
      if (!card.archivedAt) found.set(row.content_id, { id: card.id, number: card.number, title: card.title, column: card.column, project: project.id, situation: situationOf(card, project, context, before).situation, changed: row.changed, note: row.note, fresh: !begun(card) })
    }
    return found
  }
  /** The name and the card of a content. A draft that became an issue has another id, and is still the same item of the board. */
  async function cardOf(repo: Repository, content: string, item?: string): Promise<string | undefined> {
    const [row] = await repo.query('select card_id from kanban.github_links where tenant_id = $1 and content_id = $2 union all select card_id from kanban.github_items where tenant_id = $1 and item_id = $3 limit 1', [content, item ?? ''])
    return row?.card_id
  }

  // ---------- a card from GitHub

  /**
   * Makes the card of an issue, a pull request or a draft, or gives back the one it already has. Two requests at once make one: the second waits
   * for the first. It always comes in stopped, whatever the project starts by itself and whatever the column is there.
   */
  async function bring({ repo, apply }: Tools, item: HubIssue, via: string, project: string, place?: { board: HubBoard; row?: BoardRow; item: HubItem }): Promise<{ id: string; fresh: boolean }> {
    await repo.query("select pg_advisory_xact_lock(hashtextextended('kanban-github:' || $1::text || $2, 0))", [item.contentId])
    let id = await cardOf(repo, item.contentId, place?.item.id)
    const made = !id, board = place && { title: place.board.title, url: place.board.url }
    if (!id) {
      const { id: target } = await repo.project(project), todo = place?.row?.confirmed && place.item.option !== null && place.row.mapping[place.item.option] === 'todo'
      const input: Partial<Card> = { title: mask(clip(item.title.trim() || 'Sem título', TITLE)), spec: specOf(item), projectId: target, column: 'ideas', source: sourceOf(item, board ?? null) }
      const card = await repo.create(todo ? hold({ ...input, column: 'todo' as const }) : input)
      id = card.id
      repo.record(id, [{ author: 'user', kind: 'state', text: 'Card criado a partir do GitHub.', url: item.url }])
      await repo.query('insert into kanban.github_links (tenant_id, card_id, content_id, via, hash, state) values ($1, $2, $3, $4, $5, $6)', [id, item.contentId, via, item.hash, item.state])
    } else {
      const row = await repo.card(id, true)
      // Somebody asked for it again after putting it away.
      if (row.card.archivedAt) await apply(row, { card: { ...row.card, archivedAt: null, archivedBy: null, version: row.card.version + 1 }, events: [{ author: 'user', kind: 'state', text: 'Trazido de novo do GitHub.' }] })
      else if (board && !row.card.source?.board) await apply(row, { card: { ...row.card, source: sourceOf(item, board) }, events: [] })
    }
    if (place?.row) await attach(repo, place.row.id, place.item, id)
    await repo.query("update kanban.github_issues set decision = null, decided_at = null, decided_by = null where tenant_id = $1 and id = $2", [item.contentId])
    return { id, fresh: made }
  }
  /** What both sides have now is where they start from: bringing a card changes nothing there. */
  async function attach(repo: Repository, board: string, item: HubItem, card: string) {
    const { column } = (await repo.card(card)).card
    await repo.query(`insert into kanban.github_items (tenant_id, board_id, item_id, card_id, option_id, board_column) values ($1, $2, $3, $4, $5, $6)
      on conflict (tenant_id, item_id) do nothing`, [board, item.id, card, item.option, column])
  }

  // ---------- the board, kept equal on both sides

  /** One at a time for each board, so two looks never cross. */
  function alone<T>(key: string, work: () => Promise<T>): Promise<T> {
    const next = (busy.get(key) ?? Promise.resolve()).then(work, work), ended = next.catch(() => {}).finally(() => { if (busy.get(key) === ended) busy.delete(key) })
    busy.set(key, ended)
    return next
  }

  /** Applies what changed there, and gives back what has to be written there. */
  const compare = (board: HubBoard) => together(async tools => {
    const { repo, apply } = tools, row = await findBoard(repo, board.id, true), pushes: { item: string; option: string; column: BoardColumn }[] = []
    const rows = await repo.query('select * from kanban.github_items where tenant_id = $1 and board_id = $2 order by card_id', [board.id]), items = new Map(board.items.map(item => [item.id, item])), options = board.field?.options ?? []
    // An item already linked that is also in this board: an issue brought by the list of issues, or by another board.
    if (row) {
      const known = new Set(rows.map(item => item.item_id)), others = await repo.query('select content_id, card_id from kanban.github_links where tenant_id = $1 and content_id = any($2::text[])', [board.items.map(item => item.contentId)])
      for (const { content_id: content, card_id: card } of others) for (const item of board.items) if (item.contentId === content && !known.has(item.id)) await attach(repo, board.id, item, card)
    }
    for (const kept of rows) {
      const item = items.get(kept.item_id), note = (text: string | null) => repo.query('update kanban.github_items set note = $3 where tenant_id = $1 and item_id = $2', [kept.item_id, text])
      if (!item) { if (!board.truncated) await note('Este item saiu do quadro do GitHub.'); continue }
      await repo.query(`update kanban.github_links set content_id = $3, state = $4, changed = hash <> $5 where tenant_id = $1 and card_id = $2
        and (content_id = $3 or not exists (select 1 from kanban.github_links o where o.tenant_id = $1 and o.content_id = $3))`, [kept.card_id, item.contentId, item.state, item.hash])
      const line = await repo.card(kept.card_id, true)
      if (!line.card.source || line.card.source.kind !== item.kind || line.card.source.url !== item.url) await apply(line, { card: { ...line.card, source: sourceOf(item, board) }, events: [] })
      if (!row?.confirmed || !row.sync) continue
      const { card } = await repo.card(kept.card_id, true), here = card.column
      if (card.archivedAt) continue
      const step = reconcile({ mapping: row.mapping, options, seen: { option: kept.option_id, column: kept.board_column }, there: item.option, here })
      const agree = (column: BoardColumn, text: string | null) => repo.query('update kanban.github_items set option_id = $3, board_column = $4, note = $5 where tenant_id = $1 and item_id = $2', [kept.item_id, item.option, column, text])
      if (step.kind === 'agree') await agree(here, null)
      else if (step.kind === 'apart') await agree(here, step.why)
      else if (step.kind === 'push') {
        pushes.push({ item: item.id, option: step.option, column: here })
        if (step.conflict) repo.record(card.id, [{ author: 'system', kind: 'state', text: 'O card mudou aqui e no GitHub ao mesmo tempo. Valeu a coluna daqui.' }])
      } else if (step.kind === 'apply') {
        const change = follow(card, step.column, { name: options.find(({ id }) => id === item.option)?.name ?? '?', starts: row.starts, holds: await repo.holds(card.id), now: repo.now })
        if ('refused' in change) await agree(here, change.refused)
        else await agree((await apply({ ...line, card }, change)).card.column, null)
      }
    }
    return pushes
  })

  async function problemIn(id: string, error: unknown) {
    const known = error instanceof HubError, kind: HubProblem = known ? error.kind : 'other', retryAt = known && typeof error.data.retryAt === 'number' ? error.data.retryAt : now() + 5 * MINUTE
    if (!known && !(error instanceof HttpError)) onError(error)
    const problem = { kind, text: error instanceof HttpError ? error.message : 'Falha interna.', retryAt }
    await together(({ repo }) => repo.query('update kanban.github_boards set problem = $3, retry_at = $4 where tenant_id = $1 and id = $2', [id, JSON.stringify(problem), new Date(retryAt)])).catch(onError)
  }
  const read = (via: string, owner: string, number: number) => ask(via, 'hub-board', { owner, number }) as Promise<HubBoard>

  /**
   * Looks at both sides once. What was decided here is written down before anything is sent, and only what GitHub confirmed counts as seen: a
   * failure in the middle, or a restart, leaves the change pending and the next look sends it.
   */
  const sync = (via: string, owner: string, number: number): Promise<HubBoard> => alone(owner.toLowerCase() + '/' + number, async () => {
    const board = await read(via, owner, number), pushes = await compare(board)
    try {
      for (const push of pushes) {
        await ask(via, 'hub-place', { project: board.id, item: push.item, field: board.field!.id, option: push.option })
        const item = board.items.find(({ id }) => id === push.item)!
        item.option = push.option
        await together(({ repo }) => repo.query('update kanban.github_items set option_id = $3, board_column = $4, note = null where tenant_id = $1 and item_id = $2', [push.item, push.option, push.column]))
      }
      await together(({ repo }) => repo.query('update kanban.github_boards set synced_at = $3, title = $4, url = $5, problem = null, retry_at = null where tenant_id = $1 and id = $2', [board.id, new Date(now()), board.title, board.url]))
    } catch (error) { await problemIn(board.id, error) }
    return board
  })

  async function view(via: string, owner: string, number: number) {
    const board = await sync(via, owner, number)
    return together(async ({ repo }) => {
      const row = await findBoard(repo, board.id), all = await projects(repo), cards = await linked(repo, board.items.map(item => item.contentId)), options = board.field?.options ?? []
      return { ...board, settings: settingsOf(row), suggestion: suggestMapping(options), projects: all.map(({ id, name, repo, host, available, autoStart }) => ({ id, name, repo, host, available, autoStart })),
        items: board.items.map(item => { const card = cards.get(item.contentId); return { ...item, projects: all.filter(project => sameRepo(item.repo, project.repo)).map(({ id }) => id), ...(card ? { card } : {}) } }) }
    })
  }

  function mappingInput(value: unknown, board: HubBoard): Mapping {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Correspondência inválida.')
    const options = board.field?.options ?? []
    return Object.fromEntries(Object.entries(value).filter(([id]) => options.some(option => option.id === id)).map(([id, column]) => {
      if (column !== null && !BOARD_COLUMNS.includes(column as BoardColumn)) throw new HttpError(400, 'Correspondência inválida.')
      return [id, column as BoardColumn | null]
    }))
  }
  const store = (repo: Repository, board: HubBoard, via: string, { mapping, starts, sync: on, confirm }: { mapping: Mapping; starts: boolean; sync: boolean; confirm: boolean }) =>
    repo.query(`insert into kanban.github_boards as b (tenant_id, id, owner, number, title, url, via, mapping, starts, sync, confirmed_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      on conflict (tenant_id, id) do update set owner = excluded.owner, number = excluded.number, title = excluded.title, url = excluded.url, via = excluded.via, mapping = excluded.mapping, starts = excluded.starts, sync = excluded.sync, confirmed_at = coalesce(excluded.confirmed_at, b.confirmed_at), problem = null, retry_at = null`,
    [board.id, board.owner, board.number, board.title, board.url, via, JSON.stringify(mapping), starts, on, confirm ? new Date(now()) : null])

  /** From here on the two sides follow each other. What is different now stays as it is: only what changes later moves the other side. */
  async function configure(via: string, body: Data) {
    const board = await read(via, String(body.owner), Number(body.number)), mapping = mappingInput(body.mapping, board)
    if (!board.field) throw new HttpError(409, 'Este quadro do GitHub não tem o campo Status, que faz as colunas.')
    if (unseen(mapping, board.field.options).length) throw new HttpError(400, 'Diga o que é cada coluna, mesmo que seja “não acompanhar”.')
    await together(async ({ repo }) => {
      const was = await findBoard(repo, board.id, true)
      await store(repo, board, via, { mapping, starts: body.starts === true, sync: body.sync !== false, confirm: true })
      const cards = await repo.query('select content_id, card_id from kanban.github_links where tenant_id = $1 and content_id = any($2::text[])', [board.items.map(item => item.contentId)])
      for (const { content_id: content, card_id: card } of cards) for (const item of board.items) if (item.contentId === content) await attach(repo, board.id, item, card)
      // While it was off or unconfirmed things moved apart, and nobody asked for all of that to happen at once now.
      if (!was?.confirmed || !was.sync) for (const item of board.items) await repo.query(`update kanban.github_items i set option_id = $3, board_column = c.board_column, note = null from kanban.cards c where i.tenant_id = $1 and i.item_id = $2 and c.tenant_id = i.tenant_id and c.id = i.card_id`, [item.id, item.option])
    })
  }

  // ---------- the columns there

  async function columns(via: string, body: Data): Promise<{ board: HubBoard; mapping: Mapping; plan: ColumnsPlan; options: Data[] }> {
    const board = await read(via, String(body.owner), Number(body.number)), mode = body.mode as ColumnMode
    if (!board.field) throw new HttpError(409, 'Este quadro do GitHub não tem o campo Status, que faz as colunas.')
    if (mode !== 'missing' && mode !== 'match') throw new HttpError(400, 'Escolha inválida para as colunas.')
    const mapping = mappingInput(body.mapping, board), items: Record<string, number> = {}
    for (const { option } of board.items) if (option) items[option] = (items[option] ?? 0) + 1
    if (body.remove === true && board.truncated) throw new HttpError(409, 'Este quadro tem itens demais para o OTG encerrar colunas com segurança. Encerre no GitHub.')
    const names = Object.fromEntries(BOARD_COLUMNS.flatMap(column => typeof body.names?.[column] === 'string' ? [[column, String(body.names[column]).slice(0, 50)]] : []))
    const { plan, options } = planColumns(board.field.options, mapping, mode, { remove: body.remove === true, names, items })
    return { board, mapping, options, plan: { ...plan, id: digest(JSON.stringify([board.id, board.field.options, mapping, plan])).slice(0, 32) } }
  }
  /** Only what the person saw and said yes to. Columns or items that changed since then ask for another look. */
  const runColumns = (via: string, body: Data) => alone(String(body.owner).toLowerCase() + '/' + body.number, async () => {
    const { board, mapping, plan, options } = await columns(via, body)
    if (body.plan !== plan.id) throw new HttpError(409, 'O quadro mudou no GitHub desde a prévia. Confira de novo.', { changed: true })
    if (!plan.create.length && !plan.rename.length && !plan.remove.length) return
    for (const gone of plan.remove) for (const item of board.items) if (item.option === gone.id) {
      await ask(via, 'hub-place', { project: board.id, item: item.id, field: board.field!.id, option: gone.to })
      await together(({ repo }) => repo.query('update kanban.github_items set option_id = $3 where tenant_id = $1 and item_id = $2 and option_id = $4', [item.id, gone.to, gone.id]))
    }
    await ask(via, 'hub-options', { field: board.field!.id, options })
    const after = await read(via, board.owner, board.number), next = after.field?.options ?? []
    const kept = Object.fromEntries(next.flatMap(({ id, name }): [string, BoardColumn | null][] => {
      const made = plan.create.find(item => item.name === name)
      return id in mapping ? [[id, mapping[id]!]] : made ? [[id, made.column]] : []
    }))
    await together(async ({ repo }) => { const was = await findBoard(repo, board.id, true); await store(repo, after, via, { mapping: kept, starts: was?.starts ?? false, sync: was?.sync ?? true, confirm: false }) })
  })

  // ---------- items

  async function items(via: string, body: Data, reach: (project: ProjectRow) => boolean): Promise<Data> {
    const owner = String(body.owner), number = Number(body.number)
    if (body.action === 'sync') return {}
    const board = await read(via, owner, number), item = (id: unknown) => { const found = board.items.find(item => item.id === id); if (!found) throw new HttpError(404, 'Este item não está mais no quadro.'); return found }
    if (body.action === 'draft') { const title = String(body.title ?? '').trim(); if (!title) throw new HttpError(400, 'Título inválido.'); return ask(via, 'hub-draft', { project: board.id, title }) }
    if (body.action === 'move') {
      const { id } = item(body.item), option = board.field?.options.find(option => option.id === body.option)
      if (!option) throw new HttpError(400, 'Coluna inválida neste quadro.')
      await ask(via, 'hub-place', { project: board.id, item: id, field: board.field!.id, option: option.id })
      return {}
    }
    if (body.action === 'refresh') { const found = item(body.item); return refresh(found.contentId, via, reach) }
    if (body.action !== 'import' || !Array.isArray(body.items) || !body.items.length || body.items.length > 50) throw new HttpError(400, 'Operação inválida.')
    const known = await together(({ repo }) => projects(repo)), cards: string[] = [], chosen = body.items.map((wanted: Data) => {
      const found = item(wanted?.id), same = known.filter(project => sameRepo(found.repo, project.repo) && reach(project))
      const project = wanted.project !== undefined ? known.find(({ id }) => id === wanted.project) : same.length === 1 ? same[0] : undefined
      if (wanted.project === undefined && !project) throw new HttpError(409, 'Escolha o projeto de “' + found.title + '”.', { choose: found.id })
      if (!project || !reach(project)) throw new HttpError(404, 'Projeto não encontrado.')
      return { found, project }
    })
    for (const { found, project } of chosen) {
      const whole = await ask(via, 'hub-item', { id: found.contentId }) as HubIssue
      cards.push((await together(async tools => bring(tools, whole, via, project.id, { board, row: await findBoard(tools.repo, board.id), item: found }))).id)
    }
    return { cards }
  }

  /** The text of there, in a card no AI began yet. It is always somebody who asks: whoever wrote the issue could change it after it was approved. */
  async function refresh(content: string, via: string, reach: (project: ProjectRow) => boolean) {
    const whole = await ask(via, 'hub-item', { id: content }) as HubIssue
    await together(async ({ repo, apply }) => {
      const id = await cardOf(repo, content)
      if (!id) throw new HttpError(404, 'Isto ainda não é um card.')
      const row = await repo.card(id, true)
      if (!reach((await projects(repo)).find(project => project.id === row.card.projectId)!)) throw new HttpError(404, 'Card não encontrado.')
      if (begun(row.card) || row.card.archivedAt) throw new HttpError(409, 'A IA já começou este card. Edite o card, ou comente nele, para mudar o pedido.')
      const spec = specOf(whole), title = mask(clip(whole.title.trim() || row.card.title, TITLE)), card: Card = { ...row.card, title, spec, source: sourceOf(whole, row.card.source?.board ?? null), version: row.card.version + 1, contentVersion: row.card.contentVersion + 1 }
      // Who released it read another text.
      const change: Change = { card: card.column === 'todo' && (card.queued || card.released) ? hold(card) : card, events: [{ author: 'user', kind: 'state', text: 'Texto atualizado com o do GitHub.' }] }
      await apply(row, change)
      await repo.query('update kanban.github_links set hash = $3, changed = false where tenant_id = $1 and card_id = $2', [id, whole.hash])
    })
    return {}
  }

  // ---------- issues

  const issueRow = (row: Data): IssueRow => ({ id: row.id, project: row.project_id, issue: row.issue, decision: row.decision, decidedAt: millis(row.decided_at), decidedBy: row.decided_by, answeredAt: millis(row.answered_at), analysis: row.analysis })
  const issues = async (repo: Repository, project: string[]) => (await repo.query('select * from kanban.github_issues where tenant_id = $1 and project_id = any($2::uuid[])', [project])).map(issueRow)
  const issueOf = async (repo: Repository, id: string, lock = false) => { const [row] = await repo.query('select * from kanban.github_issues where tenant_id = $1 and id = $2' + (lock ? ' for update' : ''), [id]); return row && issueRow(row) }
  /** The parts told here change; the others stay as they were. */
  async function keepIssue(repo: Repository, item: HubItem, project: string, { decision, answered, analysis }: { decision?: { as: 'ignored' | 'closed' | null; by: string | null }; answered?: boolean; analysis?: IssueRow['analysis'] }) {
    const { body: _, comments: __, canClose: ___, ...issue } = item as HubIssue
    await repo.query('insert into kanban.github_issues (tenant_id, id, project_id, issue) values ($1, $2, $3, $4) on conflict (tenant_id, id) do update set issue = excluded.issue, project_id = excluded.project_id', [item.contentId, project, JSON.stringify(issue)])
    if (decision) await repo.query('update kanban.github_issues set decision = $3, decided_at = $4, decided_by = $5 where tenant_id = $1 and id = $2', [item.contentId, decision.as, decision.as && new Date(now()), decision.as && decision.by])
    if (answered) await repo.query('update kanban.github_issues set answered_at = $3 where tenant_id = $1 and id = $2', [item.contentId, new Date(now())])
    if (analysis !== undefined) await repo.query('update kanban.github_issues set analysis = $3 where tenant_id = $1 and id = $2', [item.contentId, analysis && JSON.stringify(analysis)])
  }

  /** An issue closed or opened again there, in the cards that came from one. Nothing is closed there because of what happens here. */
  async function follows(found: HubItem[]) {
    for (const item of found) await together(async ({ repo, apply }) => {
      const [link] = await repo.query('select * from kanban.github_links where tenant_id = $1 and content_id = $2 for update', [item.contentId])
      if (!link) return
      await repo.query('update kanban.github_links set state = $3, changed = hash <> $4 where tenant_id = $1 and card_id = $2', [link.card_id, item.state, item.hash])
      if (item.kind !== 'issue' || link.state === item.state) return
      const row = await repo.card(link.card_id, true), change = item.state === 'closed' ? closed(row.card, item.reason, await repo.holds(row.card.id), repo.now) : reopened(row.card, repo.now)
      if (!change) return
      await apply(row, change)
    })
  }
  async function followIssues() {
    const rows = await together(({ repo }) => repo.query(`select l.content_id, l.via from kanban.github_links l join kanban.cards c on c.tenant_id = l.tenant_id and c.id = l.card_id where l.tenant_id = $1
      and (c.archived_at is null or c.archived_by = 'auto') and c.updated_at > $2 order by c.updated_at desc limit 300`, [new Date(now() - 90 * 86_400_000)]))
    for (const via of new Set(rows.map(row => row.via as string))) {
      const all = rows.filter(row => row.via === via).map(row => row.content_id as string)
      for (let at = 0; at < all.length; at += 100) {
        try { await follows((await ask(via, 'hub-states', { ids: all.slice(at, at + 100) })).items as HubItem[]) } catch (error) { if (!(error instanceof HttpError)) onError(error); break }
      }
    }
  }

  /** The boards somebody confirmed, each one when its time comes. One that fails waits alone. */
  async function pass() {
    const rows = (await together(({ repo }) => repo.query('select * from kanban.github_boards where tenant_id = $1 and sync and confirmed_at is not null and (retry_at is null or retry_at <= $2)', [new Date(now())]))).map(boardRow)
    for (const row of rows) { await sync(row.via, row.owner, row.number).catch(error => problemIn(row.id, error)); await wait(0) }
  }

  return {
    view, configure, columns, runColumns, items, refresh, sync, pass, follows, followIssues, projects: () => together(({ repo }) => projects(repo)), together, bring, linked, issues, issueOf, keepIssue, targetOf,
    /** By which machine this board is read, once somebody configured it. */
    via: (owner: string, number: number) => together(async ({ repo }) => (await repo.query('select via from kanban.github_boards where tenant_id = $1 and lower(owner) = lower($2) and number = $3', [owner, number]))[0]?.via as string | undefined),
    setProject: (id: string, { analyze, agent }: { analyze?: boolean; agent?: Agent | null }) => together(async ({ repo }) => {
      await repo.project(id)
      await repo.query('insert into kanban.github_projects (tenant_id, project_id) values ($1, $2) on conflict do nothing', [id])
      // Only what is opened from now on: turning it on never reads everything that was already there.
      if (analyze !== undefined) await repo.query('update kanban.github_projects set since = case when $3 and not analyze_new then $4 else since end, analyze_new = $3 where tenant_id = $1 and project_id = $2', [id, analyze, new Date(now())])
      if (agent !== undefined) await repo.query('update kanban.github_projects set agent = $3 where tenant_id = $1 and project_id = $2', [id, agent && JSON.stringify(agent)])
    }),
  }
}
export type GithubService = ReturnType<typeof createGithubService>
