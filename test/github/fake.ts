import type { Data } from '../../src/common.ts'
import type { Graphql } from '../../src/github/hub.ts'

type Issue = { id: string; kind: 'Issue' | 'PullRequest' | 'DraftIssue'; title: string; body: string; repo: string; number: number; state: string; stateReason: string | null; comments: string[]; createdAt: string; updatedAt: string }
type Board = { id: string; owner: string; number: number; title: string; options: Data[]; items: { id: string; content: string; option: string | null }[]; field: boolean }

/** O GitHub em memória, por trás das mesmas perguntas de GraphQL que o OTG faz. Cada escrita fica em "writes". */
export function fakeGithub() {
  const issues = new Map<string, Issue>(), boards: Board[] = [], writes: { what: string; input: Data }[] = []
  const state = { scope: true, fail: undefined as undefined | ((query: string) => Data | Error | undefined), asked: 0 }
  let count = 0
  const node = (issue: Issue) => issue.kind === 'DraftIssue'
    ? { __typename: 'DraftIssue', id: issue.id, title: issue.title, body: issue.body, createdAt: issue.createdAt, updatedAt: issue.updatedAt, creator: { login: 'alguem' } }
    : { __typename: issue.kind, id: issue.id, title: issue.title, body: issue.body, number: issue.number, url: 'https://github.com/' + issue.repo + '/issues/' + issue.number, createdAt: issue.createdAt, updatedAt: issue.updatedAt,
      author: { login: 'alguem' }, repository: { nameWithOwner: issue.repo }, labels: { nodes: [{ name: 'bug' }] }, assignees: { nodes: [] }, issueState: issue.state, stateReason: issue.stateReason, viewerCanUpdate: true, comments: { nodes: issue.comments.map(body => ({ body, createdAt: issue.updatedAt, author: { login: 'outro' } })) } }
  const ref = (board: Board) => ({ id: board.id, number: board.number, title: board.title, closed: false, url: 'https://github.com/users/' + board.owner + '/projects/' + board.number, owner: { login: board.owner } })
  const find = (id: string) => boards.find(board => board.id === id)!
  const graphql: Graphql = async (query, variables = {}) => {
    state.asked++
    const broken = state.fail?.(query)
    if (broken instanceof Error) throw broken
    if (broken) return broken
    const v = variables, write = (what: string) => { writes.push({ what, input: v }) }
    if (!state.scope && /projectV2|projectsV2|ProjectV2/.test(query)) return { data: null, errors: [{ type: 'INSUFFICIENT_SCOPES', message: "Your token has not been granted the required scopes to execute this query. The 'projectV2' field requires one of the following scopes: ['read:project']" }] }
    if (query.includes('viewer {')) return { data: { viewer: { login: 'dono', projectsV2: { nodes: boards.map(ref) }, organizations: { nodes: [null] } } } }
    if (query.includes('updateProjectV2ItemFieldValue')) {
      write('place')
      const board = find(v.project), item = board.items.find(item => item.id === v.item)!
      if (!board.options.some(option => option.id === v.option)) return { errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a node' }] }
      item.option = v.option
      return { data: { ok: {} } }
    }
    if (query.includes('updateProjectV2Field')) {
      write('options')
      const board = boards.find(board => 'F' + board.id === v.field)!, before = board.options
      board.options = v.options.map((option: Data) => ({ ...option, id: option.id ?? 'novo' + ++count }))
      // Como lá: coluna que sai da lista leva junto o valor dos itens dela.
      for (const item of board.items) if (before.some(option => option.id === item.option) && !board.options.some(option => option.id === item.option)) item.option = null
      return { data: { ok: {} } }
    }
    if (query.includes('addProjectV2DraftIssue')) { write('draft'); const made = add({ kind: 'DraftIssue', title: v.title, body: '' }); find(v.project).items.push({ id: 'I' + made.id, content: made.id, option: null }); return { data: { addProjectV2DraftIssue: { projectItem: { id: 'I' + made.id } } } } }
    if (query.includes('addComment')) { write('reply'); issues.get(v.id)!.comments.push(v.body); return { data: { ok: {} } } }
    if (query.includes('closeIssue')) { write('close'); Object.assign(issues.get(v.id)!, { state: 'CLOSED', stateReason: v.reason }); return { data: { ok: {} } } }
    if (query.includes('reopenIssue')) { write('reopen'); Object.assign(issues.get(v.id)!, { state: 'OPEN', stateReason: 'REOPENED' }); return { data: { ok: {} } } }
    if (query.includes('repositoryOwner')) {
      const board = boards.find(board => board.owner.toLowerCase() === String(v.owner).toLowerCase() && board.number === v.number)
      if (!board) return { data: { repositoryOwner: { projectV2: null } } }
      const from = Number(v.after ?? 0), page = board.items.slice(from, from + 100)
      return { data: { repositoryOwner: { projectV2: { ...ref(board), field: board.field ? { id: 'F' + board.id, options: structuredClone(board.options) } : null,
        items: { pageInfo: { hasNextPage: from + 100 < board.items.length, endCursor: String(from + 100) }, nodes: page.map(item => ({ id: item.id, isArchived: false, fieldValueByName: item.option ? { optionId: item.option } : null, content: node(issues.get(item.content)!) })) } } } } }
    }
    if (query.includes('repository(owner')) {
      const repo = v.owner + '/' + v.name, list = [...issues.values()].filter(issue => issue.kind === 'Issue' && issue.repo.toLowerCase() === repo.toLowerCase() && issue.state === 'OPEN')
      if (repo === 'dono/sumiu') return { data: { repository: null }, errors: [{ type: 'NOT_FOUND', message: "Could not resolve to a Repository with the name 'dono/sumiu'." }] }
      return { data: { repository: { issues: { pageInfo: { hasNextPage: false }, nodes: list.map(node) } } } }
    }
    if (query.includes('nodes(ids')) return { data: { nodes: v.ids.map((id: string) => issues.has(id) ? node(issues.get(id)!) : null) } }
    if (query.includes('node(id')) return { data: { node: issues.has(v.id) ? node(issues.get(v.id)!) : null } }
    throw new Error('pergunta desconhecida: ' + query)
  }
  function add(more: Partial<Issue> = {}): Issue {
    const number = ++count, at = new Date(1_800_000_000_000 + number * 1000).toISOString()
    const issue: Issue = { id: 'C' + number, kind: 'Issue', title: 'Issue ' + number, body: 'Corpo ' + number, repo: 'dono/app', number, state: 'OPEN', stateReason: null, comments: [], createdAt: at, updatedAt: at, ...more }
    issues.set(issue.id, issue)
    return issue
  }
  /** Um quadro com as três colunas de todo quadro novo do GitHub. */
  function board(names: string[] = ['Todo', 'In Progress', 'Done'], more: Partial<Board> = {}) {
    const made: Board = { id: 'P' + ++count, owner: 'dono', number: count, title: 'Quadro', options: names.map((name, at) => ({ id: 'o' + (at + 1), name, color: 'GRAY', description: '' })), items: [], field: true, ...more }
    boards.push(made)
    return made
  }
  const place = (board: Board, issue: Issue, option: string | null = 'o1') => { const item = { id: 'I' + issue.id, content: issue.id, option }; board.items.push(item); return item }
  return { graphql, issues, boards, writes, state, add, board, place }
}
export type FakeGithub = ReturnType<typeof fakeGithub>
