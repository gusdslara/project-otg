/**
 * GitHub Projects and issues beside the board of the OTG: the contract of the routes and the rules that say which column there is which
 * column here. Pure and with no dependency, so the relay, the console and the tests use the same ones.
 */
import type { Rule } from './contract.ts'
import type { Situation } from './sequence.ts'

export const BOARD_COLUMNS = ['ideas', 'todo', 'coding', 'ready', 'review', 'delivered'] as const
export type BoardColumn = (typeof BOARD_COLUMNS)[number]
/** The names of the columns here, for the ones that are created there. */
export const COLUMN_NAMES: Record<BoardColumn, string> = { ideas: 'Ideias', todo: 'A fazer', coding: 'Em andamento', ready: 'Pronto', review: 'Review', delivered: 'Concluído' }

/** A column of a board there: one option of its Status field. */
export interface HubOption { id: string; name: string; color: string; description: string }
export type HubKind = 'issue' | 'pr' | 'draft'
export interface HubItem {
  id: string; option: string | null; kind: HubKind
  /** Of the issue, the pull request or the draft. The same issue in two boards has the same one. */
  contentId: string
  title: string; excerpt: string
  /** Of the title and the text, to know that somebody changed them there. */
  hash: string
  url: string | null; repo: string | null; number: number | null; author: string | null
  state: 'open' | 'closed' | 'merged'
  /** Only of a closed issue. */
  reason: 'completed' | 'not_planned' | null
  labels: string[]; assignees: string[]; createdAt: number; updatedAt: number
}
export interface HubBoardRef { id: string; number: number; owner: string; title: string; url: string }
export interface HubBoard extends HubBoardRef {
  /** The Status field. Null in a board without one, which has no columns. */
  field: { id: string; options: HubOption[] } | null
  items: HubItem[]
  /** There are more items than the OTG reads. */
  truncated: boolean
}
export interface HubIssue extends HubItem { body: string; comments: { author: string | null; text: string; at: number }[]; canClose: boolean }
/** What a person has to do about GitHub, and not only a sentence. */
export type HubProblem = 'scope' | 'login' | 'limit' | 'network' | 'outdated' | 'missing' | 'other'

/** option of there → column of here. Null: looked at and left without a pair. Absent: nobody looked at it yet. */
export type Mapping = Record<string, BoardColumn | null>

const plain = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
/** In the order they are tried: "In review" is not "In progress", and "Ready for review" is not "Ready". */
const WORDS: [BoardColumn, RegExp][] = [
  ['delivered', /\b(done|closed|complete[d]?|shipped|released|feito|conclu\w+|entregue|finaliz\w+|hecho|termin\w+|fait|livre)\b/],
  ['review', /\b(review|reviewing|revis\w+|qa|test\w*|valida\w+|homolog\w+|relecture)\b/],
  ['coding', /\b(in progress|progress|doing|wip|working|andamento|fazendo|en curso|en cours|desenvolv\w+|develop\w+|execu\w+)\b/],
  ['ideas', /\b(backlog|idea[s]?|ideia[s]?|idee[s]?|icebox|triage|triagem|inbox|later|someday|futuro|no status|new|novo[s]?)\b/],
  ['todo', /\b(to ?do|a fazer|por hacer|a faire|next|up next|ready|selected|planned|priori\w+|pendente[s]?|pendiente[s]?|fila|queue[d]?)\b/],
  ['ready', /\b(pronto|listo|pret|finished|merged|deploy\w*)\b/],
]
/** Only a guess by the name. A person confirms it before anything follows it. */
export function suggestMapping(options: Pick<HubOption, 'id' | 'name'>[]): Mapping {
  return Object.fromEntries(options.map(({ id, name }) => {
    const text = plain(name), own = BOARD_COLUMNS.find(column => plain(COLUMN_NAMES[column]) === text)
    return [id, own ?? WORDS.find(([, words]) => words.test(text))?.[0] ?? null]
  }))
}
/** Where a card of this column goes there: the first column of there that means it, in the order of the board. */
export const targetOf = (mapping: Mapping, options: Pick<HubOption, 'id'>[], column: BoardColumn) => options.find(({ id }) => mapping[id] === column)?.id
/** Columns of here with nothing there that means them. */
export const uncovered = (mapping: Mapping, options: Pick<HubOption, 'id'>[]) => BOARD_COLUMNS.filter(column => targetOf(mapping, options, column) === undefined)
/** Columns of there that nobody paired or left out on purpose. */
export const unseen = (mapping: Mapping, options: HubOption[]) => options.filter(({ id }) => mapping[id] === undefined)

const COLORS: Record<BoardColumn, string> = { ideas: 'GRAY', todo: 'BLUE', coding: 'YELLOW', ready: 'ORANGE', review: 'PURPLE', delivered: 'GREEN' }
export const COLUMN_MODES = ['missing', 'match'] as const
export type ColumnMode = (typeof COLUMN_MODES)[number]
export interface ColumnsPlan {
  mode: ColumnMode
  /** Of these columns as they are now. The change only happens when it is still the same. */
  id: string
  create: { column: BoardColumn; name: string }[]
  rename: { id: string; from: string; to: string }[]
  /** Only when asked for: the items go to "to" first, and then the column ends. */
  remove: { id: string; name: string; to: string; items: number }[]
  /** Left over in "match", and kept because nobody asked to remove them. */
  extra: { id: string; name: string }[]
}
type Draft = Omit<HubOption, 'id'> & { id?: string }
/**
 * What changes there to have the columns of here. "missing" only creates. "match" also gives the names of here and, only when asked for,
 * ends the ones left over. A column without a pair is never touched: nobody said where its items would go.
 */
export function planColumns(options: HubOption[], mapping: Mapping, mode: ColumnMode, { remove = false, names = {}, items = {} }: { remove?: boolean; names?: Partial<Record<BoardColumn, string>>; items?: Record<string, number> } = {}) {
  const nameOf = (column: BoardColumn) => names[column]?.trim() || COLUMN_NAMES[column], rank = (id: string) => mapping[id] ? BOARD_COLUMNS.indexOf(mapping[id]!) : -1
  const first = new Map(BOARD_COLUMNS.flatMap(column => { const id = targetOf(mapping, options, column); return id ? [[column, id] as const] : [] }))
  const create = BOARD_COLUMNS.filter(column => !first.has(column)).map(column => ({ column, name: nameOf(column) }))
  const rename = mode === 'match' ? [...first].flatMap(([column, id]) => { const from = options.find(item => item.id === id)!.name, to = nameOf(column); return from === to ? [] : [{ id, from, to }] }) : []
  const spare = mode === 'match' ? options.filter(({ id }) => ![...first.values()].includes(id)) : []
  const gone = remove ? spare.filter(({ id }) => mapping[id]) : []
  const plan: Omit<ColumnsPlan, 'id'> = { mode, create, rename, remove: gone.map(({ id, name }) => ({ id, name, to: first.get(mapping[id]!)!, items: items[id] ?? 0 })), extra: spare.filter(item => !gone.includes(item)).map(({ id, name }) => ({ id, name })) }
  const next: Draft[] = options.filter(item => !gone.includes(item)).map(item => ({ ...item, name: rename.find(({ id }) => id === item.id)?.to ?? item.name }))
  // Each new one goes after the last that comes before it here, so the board reads in the same order.
  for (const { column, name } of create) {
    const at = next.findLastIndex(item => item.id ? rank(item.id) >= 0 && rank(item.id) < BOARD_COLUMNS.indexOf(column) : BOARD_COLUMNS.some(other => nameOf(other) === item.name && BOARD_COLUMNS.indexOf(other) < BOARD_COLUMNS.indexOf(column)))
    next.splice(at + 1, 0, { name, color: COLORS[column], description: '' })
  }
  return { plan, options: next }
}

/** Where a card came from. It is shown with the icon of GitHub and a link to there. */
export interface CardSource { kind: HubKind; title: string; url: string | null; repo: string | null; number: number | null; author: string | null; board: { title: string; url: string } | null }

export interface LinkedCard {
  id: string; number: number; title: string; column: BoardColumn; project: string; situation: Situation
  /** The text changed there since it was copied. It only comes when a person asks. */
  changed: boolean
  /** Why the two sides are not in the same column, in a sentence of the server. */
  note: string | null
  /** It may still receive the text of there: no AI began it. */
  fresh: boolean
}
export interface BoardItem extends HubItem { card?: LinkedCard; /** The projects of the OTG with this repository. Without one, or with many, a person chooses. */ projects: string[] }
export interface BoardProject { id: string; name: string; repo: string | null; host: string; available: boolean; autoStart: boolean }
export interface BoardSettings {
  mapping: Mapping
  /** Nobody confirmed the columns yet: nothing follows them, and every card comes in stopped, in Ideias. */
  confirmed: boolean
  sync: boolean
  /** A card that enters A fazer there may begin by itself here. Off until somebody turns it on. */
  starts: boolean
  syncedAt: number | null; problem: { kind: HubProblem; text: string; retryAt: number | null } | null
}
export interface BoardView extends Omit<HubBoard, 'items'> { items: BoardItem[]; projects: BoardProject[]; settings: BoardSettings; suggestion: Mapping; canManage: boolean }
export interface GithubHome { via: string | null; boards: HubBoardRef[]; /** The machines that were asked and why each one could not answer. */ problems: { machine: string | null; kind: HubProblem; text: string }[] }

// ---------- issues

export const ANALYSIS_KINDS = ['bug', 'improvement', 'question', 'other'] as const
export const ANALYSIS_VERDICTS = ['confirmed', 'likely', 'not_found', 'worth', 'not_worth', 'unsure'] as const
export const LEVELS = ['low', 'medium', 'high'] as const
export type Level = (typeof LEVELS)[number]
export interface AnalysisPlace { file: string; line: number | null; why: string; /** The file and the line exist in the project. Said by the machine, not by the AI. */ found: boolean }
export interface AnalysisResult {
  kind: (typeof ANALYSIS_KINDS)[number]; verdict: (typeof ANALYSIS_VERDICTS)[number]; summary: string
  places: AnalysisPlace[]; reproduce: string[]; effort: Level; risk: Level
  /** An answer to who wrote it. Nothing is sent without a person. */
  reply: string
  commit: string | null
}
export interface Analysis {
  state: 'queued' | 'running' | 'done' | 'failed'; agent: string | null; at: number; reason: string | null; result: AnalysisResult | null
  /** The issue changed after it was read. */
  stale: boolean
}
export type IssueDecision = 'card' | 'ignored' | 'closed'
export interface InboxIssue extends Omit<HubItem, 'option'> {
  project: string
  decision: IssueDecision | null; decidedAt: number | null; decidedBy: string | null; answeredAt: number | null
  card?: LinkedCard; analysis: Analysis | null
}
export interface InboxProject extends BoardProject { path: string; analyze: boolean; agent: { agent: string; model: string | null; effort: string | null }; problem: { kind: HubProblem; text: string } | null; truncated: boolean }
export interface Inbox { projects: InboxProject[]; issues: InboxIssue[]; canManage: boolean }

const see: Rule = { can: 'cards.view' }, change: Rule = { can: 'cards.manage' }
/** After /v1/, like RELAY_ROUTES. Each one also checks, by itself, whether this person reaches the board or the project. */
export const GITHUB_ROUTES = {
  'GET github': see,
  /** ?owner=&number= */
  'GET github/board': see,
  'GET github/item': see,
  'PATCH github/board': change,
  'POST github/columns/plan': change,
  'POST github/columns/run': { ...change, audit: true },
  'POST github/items': change,
  /** ?project= */
  'GET github/issues': see,
  'GET github/issues/one': see,
  'POST github/issues': { ...change, audit: true },
  'PATCH github/projects/:id': { ...change, audit: true },
} satisfies Record<string, Rule>
export type GithubRoute = keyof typeof GITHUB_ROUTES
export interface GithubInput {
  'PATCH github/board': { owner: string; number: number; mapping: Mapping; starts: boolean; sync: boolean }
  'POST github/columns/plan': { owner: string; number: number; mode: ColumnMode; mapping: Mapping; remove?: boolean; names?: Partial<Record<BoardColumn, string>> }
  'POST github/columns/run': GithubInput['POST github/columns/plan'] & { plan: string }
  'POST github/items': { owner: string; number: number } & (
    | { action: 'import'; items: { id: string; project?: string }[] } | { action: 'move'; item: string; option: string }
    | { action: 'refresh'; item: string } | { action: 'draft'; title: string } | { action: 'sync' })
  'POST github/issues': { project: string; issue: string } & (
    | { action: 'card' | 'ignore' | 'analyze' | 'refresh' } | { action: 'restore'; /** Closed from here by mistake: opens it there again too. */ reopen?: boolean } | { action: 'reply'; text: string } | { action: 'close'; reason: 'completed' | 'not_planned' })
  'PATCH github/projects/:id': { analyze?: boolean; agent?: { agent: string; model: string | null; effort: string | null } | null }
}
