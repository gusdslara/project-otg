import { HttpError, string, type Data } from './common.ts'

// Account boards served straight from the GitHub API, so the relay answers them without any machine online.
// The replies mirror the shapes the host produces with the GitHub CLI.

const boardFields = 'id number title closed url owner { ... on User { login } ... on Organization { login } }'
const cardFields = `id
  fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
  content { __typename
    ... on Issue { title number url repository { nameWithOwner } }
    ... on PullRequest { title number url repository { nameWithOwner } }
    ... on DraftIssue { title } }`
const projectFields = `id
  field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } }
  items(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${cardFields} } }`

export function createGithub(token: string, send: typeof fetch = fetch) {
  async function graphql(query: string, variables: Data = {}): Promise<Data> {
    let response: Response
    try {
      response = await send('https://api.github.com/graphql', {
        method: 'POST', signal: AbortSignal.timeout(14_000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'User-Agent': 'project-otg' },
        body: JSON.stringify({ query, variables }),
      })
    } catch { throw new HttpError(504, 'O GitHub demorou demais para responder.') }
    // Not a 401: who asked would be taken out of the console because of it.
    if (response.status === 401) throw new HttpError(409, 'O token do GitHub salvo na VPS expirou ou foi revogado.')
    const body = await response.json().catch(() => ({})) as Data
    const errors = (body.errors ?? []) as Data[]
    if (errors.some(error => error.type === 'INSUFFICIENT_SCOPES' || /scope/i.test(String(error.message)))) {
      throw new HttpError(403, 'O token do GitHub salvo na VPS não tem a permissão Projects (escopo project).')
    }
    if (errors.some(error => error.type === 'NOT_FOUND')) throw new HttpError(404, 'O GitHub não encontrou este quadro com a conta da VPS.')
    if (!response.ok || errors.length || !body.data) throw new HttpError(502, 'O GitHub recusou a operação.')
    return body.data
  }

  async function board(data: Data, owner: string) {
    if (!Number.isSafeInteger(data.board) || data.board < 1) throw new HttpError(400, 'Quadro inválido.')
    const items: Data[] = []
    let project: Data | undefined
    for (let after: string | null = null, page = 0; page < 3; page++) {
      const result: Data = owner === '@me'
        ? await graphql(`query($number: Int!, $after: String) { viewer { projectV2(number: $number) { ${projectFields} } } }`, { number: data.board, after })
        : await graphql(`query($owner: String!, $number: Int!, $after: String) { repositoryOwner(login: $owner) { ... on ProjectV2Owner { projectV2(number: $number) { ${projectFields} } } } }`,
          { owner, number: data.board, after })
      project = (result.viewer ?? result.repositoryOwner)?.projectV2
      if (!project) throw new HttpError(404, 'O GitHub não encontrou este quadro com a conta da VPS.')
      for (const node of (project.items.nodes ?? []) as Data[]) {
        const content = node.content ?? {}
        const repo = content.repository?.nameWithOwner
        items.push({
          id: node.id, title: content.title ?? '', status: node.fieldValueByName?.name ?? '',
          content: { type: content.__typename ?? 'DraftIssue', title: content.title ?? '', ...(content.number ? { number: content.number, url: content.url, repository: repo } : {}) },
          ...(repo ? { repository: 'https://github.com/' + repo } : {}),
        })
      }
      if (!project.items.pageInfo.hasNextPage) break
      after = project.items.pageInfo.endCursor
    }
    return { id: project!.id as string, field: project!.field?.id as string | undefined, statuses: (project!.field?.options ?? []) as Data[], items }
  }

  return async function github(data: Data) {
    const owner = data.owner === undefined ? '@me' : string(data.owner, 'Dono do quadro', 64)
    if (owner !== '@me' && !/^[\w.-]+$/.test(owner)) throw new HttpError(400, 'Dono do quadro inválido.')
    if (data.action === 'boards') {
      const { viewer } = await graphql(`query { viewer { login projectsV2(first: 50) { nodes { ${boardFields} } }
        organizations(first: 20) { nodes { login projectsV2(first: 20) { nodes { ${boardFields} } } } } } }`)
      const seen = new Set<string>()
      const all = [...(viewer.projectsV2?.nodes ?? []), ...((viewer.organizations?.nodes ?? []) as Data[]).flatMap(org => org?.projectsV2?.nodes ?? [])] as Data[]
      const items = all.filter(item => item && !item.closed && !seen.has(item.id) && seen.add(item.id))
        .map(item => ({ id: item.id, number: item.number, title: item.title, url: item.url, closed: false, owner: item.owner?.login ?? viewer.login }))
      return { repos: [], items }
    }
    if (data.action === 'cards') {
      const { items, statuses } = await board(data, owner)
      return { repos: [], items, statuses }
    }
    if (data.action === 'move') {
      const { id, field, items, statuses } = await board(data, owner)
      if (!field || !items.some(item => item.id === data.item) || !statuses.some(status => status.id === data.status)) throw new HttpError(400, 'Card ou status inválido neste quadro.')
      await graphql(`mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
        updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) { projectV2Item { id } } }`,
      { project: id, item: data.item, field, option: data.status })
      return { ok: true }
    }
    if (data.action === 'draft') {
      const title = string(data.title, 'Título', 256)
      const { id } = await board(data, owner)
      const result = await graphql(`mutation($project: ID!, $title: String!) { addProjectV2DraftIssue(input: { projectId: $project, title: $title }) { projectItem { id } } }`, { project: id, title })
      return { item: { id: result.addProjectV2DraftIssue.projectItem.id, title } }
    }
    throw new HttpError(400, 'Ação GitHub inválida.')
  }
}
