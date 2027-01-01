import type { HubBoard, HubBoardRef, HubIssue, HubItem, HubOption, HubProblem } from '../../shared/github.ts'
import { digest, HttpError, string, type Data } from '../common.ts'

/**
 * Projects and issues of GitHub, by GraphQL. Whoever sends the question is the relay, with its token, or a machine, with the account of gh:
 * both use the same questions and read the same answers.
 */
export type Graphql = (query: string, variables?: Data) => Promise<{ data?: Data | null; errors?: Data[] }>

/** What only comes by here. They are of the account, never of a project, so they ask for the whole machine. */
export const HUB_ACTIONS = ['hub-boards', 'hub-board', 'hub-item', 'hub-states', 'hub-inbox', 'hub-place', 'hub-options', 'hub-draft', 'hub-reply', 'hub-close', 'hub-reopen'] as const
export type HubAction = (typeof HUB_ACTIONS)[number]
/** With the name of a project, these reach only its repositories, and so whoever has only that project may use them. */
export const ofProject = (action: unknown) => ['hub-inbox', 'hub-item', 'hub-reply', 'hub-close', 'hub-reopen'].includes(String(action))
export const isHub = (action: unknown): action is HubAction => HUB_ACTIONS.includes(action as HubAction)

export class HubError extends HttpError {
  kind: HubProblem
  constructor(status: number, kind: HubProblem, message: string, more: Data = {}) { super(status, message, { ...more, github: kind }); this.kind = kind }
}
export const SCOPE = 'A conta do GitHub desta máquina não tem a permissão Projects (escopo project).'
const LIMIT = 'O GitHub pediu uma pausa: o limite de consultas da conta acabou.'
const QUARTER = 15 * 60_000

/** From what GitHub or gh say. Never a 401: who asked would be taken out of the console because of it. */
export function hubFailure(text: string, type = '', retryAt?: number): HubError {
  if (type === 'INSUFFICIENT_SCOPES' || /required scopes|scope/i.test(text)) return new HubError(403, 'scope', SCOPE)
  if (type === 'RATE_LIMITED' || /rate limit|abuse detection|HTTP 429/i.test(text)) return new HubError(429, 'limit', LIMIT, { retryAt: retryAt ?? Date.now() + QUARTER })
  if (/gh auth login|not logged in|authentication|HTTP 401|Bad credentials/i.test(text)) return new HubError(409, 'login', 'O GitHub não está conectado nesta máquina, ou o acesso venceu.')
  if (type === 'NOT_FOUND' || /Could not resolve to|HTTP 404/i.test(text)) return new HubError(404, 'missing', 'O GitHub não encontrou isto com a conta desta máquina.')
  if (type === 'FORBIDDEN' || /not accessible|must have .* access|does not have .*permission/i.test(text)) return new HubError(403, 'other', 'A conta do GitHub desta máquina não pode fazer isto neste repositório ou quadro.')
  if (/timed? ?out|Could not resolve host|ENOTFOUND|ECONN|EAI_AGAIN|connection|network|HTTP 5\d\d/i.test(text)) return new HubError(504, 'network', 'Não deu para falar com o GitHub agora.')
  return new HubError(502, 'other', 'O GitHub recusou a operação.')
}

const BOARD = 'id number title closed url owner { ... on User { login } ... on Organization { login } }'
const WORK = 'id title body url number createdAt updatedAt author { login } repository { nameWithOwner } labels(first: 10) { nodes { name } } assignees(first: 5) { nodes { login } }'
const ISSUE = WORK + ' issueState: state stateReason', PULL = WORK + ' pullState: state'
const CONTENT = `content { __typename ... on Issue { ${ISSUE} } ... on PullRequest { ${PULL} } ... on DraftIssue { id title body createdAt updatedAt creator { login } } }`
const ITEM = `id isArchived fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { optionId } } ${CONTENT}`
const PROJECT = `${BOARD} field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name color description } } }
  items(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${ITEM} } }`
const PAGES = 10, EXCERPT = 280, BODY = 40_000

const text = (value: unknown, max: number) => String(value ?? '').slice(0, max)
/** Everything here was written by somebody there: cut to a size and passed on as text. */
function itemOf(content: Data, { id = content.id, option = null as string | null } = {}): HubItem {
  const kind = content.__typename === 'PullRequest' ? 'pr' : content.__typename === 'DraftIssue' ? 'draft' : 'issue', body = String(content.body ?? '')
  const state = String(content.issueState ?? content.pullState ?? 'OPEN').toLowerCase()
  return {
    id, option, kind, contentId: String(content.id), title: text(content.title, 256), excerpt: body.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim().slice(0, EXCERPT), hash: digest(content.title + '\n' + body).slice(0, 24),
    url: content.url ?? null, repo: content.repository?.nameWithOwner ?? null, number: content.number ?? null, author: content.author?.login ?? content.creator?.login ?? null,
    state: state === 'merged' ? 'merged' : state === 'closed' ? 'closed' : 'open', reason: kind === 'issue' && state === 'closed' ? ['NOT_PLANNED', 'DUPLICATE'].includes(content.stateReason) ? 'not_planned' : 'completed' : null,
    labels: ((content.labels?.nodes ?? []) as Data[]).map(item => text(item.name, 60)), assignees: ((content.assignees?.nodes ?? []) as Data[]).map(item => text(item.login, 60)), createdAt: Date.parse(content.createdAt) || 0, updatedAt: Date.parse(content.updatedAt) || 0,
  }
}
const refOf = (item: Data, login = ''): HubBoardRef => ({ id: item.id, number: item.number, owner: item.owner?.login ?? login, title: text(item.title, 200), url: item.url })
const nodeId = (value: unknown, label = 'Item') => { const id = string(value, label, 200); if (!/^[\w=-]+$/.test(id)) throw new HttpError(400, label + ' inválido.'); return id }
const ids = (value: unknown, most: number) => { if (!Array.isArray(value) || value.length > most) throw new HttpError(400, 'Lista inválida.'); return value.map(item => nodeId(item)) }

export function createHub(graphql: Graphql) {
  async function ask(query: string, variables: Data = {}, partial = false): Promise<Data> {
    const { data, errors } = await graphql(query, variables)
    if (errors?.length && !(partial && data)) throw hubFailure(errors.map(error => error.message).join(' '), String(errors[0].type ?? ''))
    if (!data) throw new HubError(502, 'other', 'O GitHub recusou a operação.')
    return data
  }
  const boards = async (): Promise<{ boards: HubBoardRef[]; login: string }> => {
    // An organization that refuses this account does not hide the boards of the person.
    const { viewer } = await ask(`query { viewer { login projectsV2(first: 50) { nodes { ${BOARD} } } organizations(first: 20) { nodes { login projectsV2(first: 20) { nodes { ${BOARD} } } } } } }`, {}, true)
    if (!viewer?.projectsV2) throw new HubError(403, 'scope', SCOPE)
    const all = [...viewer.projectsV2.nodes ?? [], ...((viewer.organizations?.nodes ?? []) as Data[]).flatMap(org => org?.projectsV2?.nodes ?? [])].filter(item => item && !item.closed) as Data[]
    return { login: viewer.login, boards: [...new Map(all.map(item => [item.id, refOf(item, viewer.login)])).values()] }
  }
  async function board(data: Data): Promise<HubBoard> {
    const owner = string(data.owner, 'Dono do quadro', 64), { number } = data
    if (!/^[\w.-]+$/.test(owner)) throw new HttpError(400, 'Dono do quadro inválido.')
    if (!Number.isSafeInteger(number) || number < 1) throw new HttpError(400, 'Quadro inválido.')
    const items: HubItem[] = []
    let project: Data | undefined, more = false
    for (let after: string | null = null, page = 0; page < PAGES; page++) {
      const found: Data = await ask(`query($owner: String!, $number: Int!, $after: String) { repositoryOwner(login: $owner) { ... on ProjectV2Owner { projectV2(number: $number) { ${PROJECT} } } } }`, { owner, number, after })
      project = found.repositoryOwner?.projectV2
      if (!project) throw new HubError(404, 'missing', 'O GitHub não encontrou este quadro com a conta desta máquina.')
      for (const node of (project.items.nodes ?? []) as Data[]) if (node?.content?.id && !node.isArchived) items.push(itemOf(node.content, { id: node.id, option: node.fieldValueByName?.optionId ?? null }))
      more = project.items.pageInfo.hasNextPage === true
      if (!more) break
      after = project.items.pageInfo.endCursor
    }
    const options = (project!.field?.options ?? []) as Data[]
    return { ...refOf(project!, owner), field: project!.field?.id ? { id: project!.field.id, options: options.map(({ id, name, color, description }) => ({ id, name, color, description: description ?? '' })) } : null, items, truncated: more }
  }
  /** One issue, pull request or draft, with the whole text. */
  async function item(data: Data): Promise<HubIssue> {
    const { node } = await ask(`query($id: ID!) { node(id: $id) { __typename
      ... on Issue { ${ISSUE} viewerCanUpdate comments(last: 20) { nodes { body createdAt author { login } } } } ... on PullRequest { ${PULL} } ... on DraftIssue { id title body createdAt updatedAt creator { login } } } }`, { id: nodeId(data.id) })
    if (!node?.id) throw new HubError(404, 'missing', 'Isto não existe mais no GitHub.')
    return { ...itemOf(node), body: text(node.body, BODY), canClose: node.viewerCanUpdate === true, comments: ((node.comments?.nodes ?? []) as Data[]).map(({ author, body, createdAt }) => ({ author: author?.login ?? null, text: text(body, 8000), at: Date.parse(createdAt) || 0 })) }
  }
  /** What became of these. One that is gone, or that the account does not see any more, is just not in the answer. */
  async function states(data: Data): Promise<{ items: HubItem[] }> {
    const list = ids(data.ids, 100)
    if (!list.length) return { items: [] }
    const { nodes } = await ask(`query($ids: [ID!]!) { nodes(ids: $ids) { __typename ... on Issue { ${ISSUE} } ... on PullRequest { ${PULL} } } }`, { ids: list }, true)
    return { items: (nodes as (Data | null)[]).flatMap(node => node?.id ? [itemOf(node)] : []) }
  }
  /** The open issues of some repositories. One that fails says why and does not hide the others. */
  async function inbox(data: Data): Promise<{ repos: { repo: string; issues: HubItem[]; truncated: boolean; problem: { kind: HubProblem; text: string } | null }[] }> {
    if (!Array.isArray(data.repos) || data.repos.length > 20) throw new HttpError(400, 'Lista inválida.')
    const repos = data.repos.map(name => { const repo = string(name, 'Repositório', 200); if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new HttpError(400, 'Repositório inválido.'); return repo })
    return { repos: await Promise.all(repos.map(async repo => {
      const [owner, name] = repo.split('/')
      try {
        const { repository } = await ask(`query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { issues(first: 100, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }) { pageInfo { hasNextPage } nodes { __typename ${ISSUE} } } } }`, { owner, name })
        return { repo, issues: (repository.issues.nodes as Data[]).filter(node => node?.id).map(node => itemOf(node)), truncated: repository.issues.pageInfo.hasNextPage === true, problem: null }
      } catch (error) {
        if (!(error instanceof HubError)) throw error
        return { repo, issues: [], truncated: false, problem: { kind: error.kind, text: error.message } }
      }
    })) }
  }
  async function place(data: Data) {
    await ask(`mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) { updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) { projectV2Item { id } } }`,
      { project: nodeId(data.project, 'Quadro'), item: nodeId(data.item), field: nodeId(data.field, 'Campo'), option: nodeId(data.option, 'Coluna') })
    return { ok: true }
  }
  /** The whole list, always: GitHub ends the ones left out. The id of each one that stays goes along, or its items would lose their column. */
  async function options(data: Data) {
    if (!Array.isArray(data.options) || !data.options.length || data.options.length > 50) throw new HttpError(400, 'Lista inválida.')
    const list = data.options.map(({ id, name, color, description }: HubOption) => ({ ...(id ? { id: nodeId(id, 'Coluna') } : {}), name: string(name, 'Nome da coluna', 100), color: /^[A-Z]{3,10}$/.test(color) ? color : 'GRAY', description: text(description, 1000) }))
    await ask(`mutation($field: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]!) { updateProjectV2Field(input: { fieldId: $field, singleSelectOptions: $options }) { projectV2Field { ... on ProjectV2SingleSelectField { id } } } }`, { field: nodeId(data.field, 'Campo'), options: list })
    return { ok: true }
  }
  async function draft(data: Data) {
    const made = await ask('mutation($project: ID!, $title: String!) { addProjectV2DraftIssue(input: { projectId: $project, title: $title }) { projectItem { id } } }', { project: nodeId(data.project, 'Quadro'), title: string(data.title, 'Título', 256) })
    return { id: made.addProjectV2DraftIssue.projectItem.id as string }
  }
  /** key: the same answer sent again is not written twice. */
  async function reply(data: Data) {
    const id = nodeId(data.id), body = string(data.text, 'Resposta', 20_000), mark = '<!-- otg:' + digest(string(data.key, 'Chave', 200)).slice(0, 24) + ' -->'
    const { node } = await ask('query($id: ID!) { node(id: $id) { ... on Issue { comments(last: 30) { nodes { body } } } } }', { id })
    if (((node?.comments?.nodes ?? []) as Data[]).some(comment => String(comment.body).includes(mark))) return { ok: true }
    await ask('mutation($id: ID!, $body: String!) { addComment(input: { subjectId: $id, body: $body }) { clientMutationId } }', { id, body: body + '\n\n' + mark })
    return { ok: true }
  }
  async function close(data: Data) {
    await ask('mutation($id: ID!, $reason: IssueClosedStateReason!) { closeIssue(input: { issueId: $id, stateReason: $reason }) { issue { id } } }', { id: nodeId(data.id), reason: data.reason === 'not_planned' ? 'NOT_PLANNED' : 'COMPLETED' })
    return { ok: true }
  }
  async function reopen(data: Data) { await ask('mutation($id: ID!) { reopenIssue(input: { issueId: $id }) { issue { id } } }', { id: nodeId(data.id) }); return { ok: true } }

  const actions: Record<HubAction, (data: Data) => Promise<object>> = { 'hub-boards': boards, 'hub-board': board, 'hub-item': item, 'hub-states': states, 'hub-inbox': inbox, 'hub-place': place, 'hub-options': options, 'hub-draft': draft, 'hub-reply': reply, 'hub-close': close, 'hub-reopen': reopen }
  return (action: HubAction, data: Data): Promise<Data> => actions[action](data) as Promise<Data>
}

/** With a token, straight to the API. */
export const tokenGraphql = (token: string, send: typeof fetch = fetch): Graphql => async (query, variables = {}) => {
  let response: Response
  try {
    response = await send('https://api.github.com/graphql', { method: 'POST', signal: AbortSignal.timeout(14_000), body: JSON.stringify({ query, variables }),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'User-Agent': 'project-otg' } })
  } catch { throw hubFailure('timeout') }
  const body = await response.json().catch(() => ({})) as Data
  if (response.ok || body.errors) return body
  const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000, after = Number(response.headers.get('retry-after')) * 1000
  const limited = response.status === 429 || (response.status === 403 && (response.headers.get('x-ratelimit-remaining') === '0' || after > 0))
  throw hubFailure('HTTP ' + response.status + ' ' + (body.message ?? ''), limited ? 'RATE_LIMITED' : '', after ? Date.now() + after : reset || undefined)
}
/** With the account of gh. run gives the output even when gh ends badly, because the reason of GraphQL comes in it. */
export const cliGraphql = (run: (args: string[], input: string) => Promise<{ out: string; err: string }>): Graphql => async (query, variables = {}) => {
  const { out, err } = await run(['api', 'graphql', '--input', '-'], JSON.stringify({ query, variables }))
  try { const body = JSON.parse(out) as Data; if (body.data || body.errors) return body; throw hubFailure(String(body.message ?? '') + ' ' + err) } catch (error) {
    if (error instanceof HubError) throw error
    throw hubFailure(err || 'sem resposta')
  }
}
