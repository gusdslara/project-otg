import { reaches, type Principal } from '../../shared/contract.ts'
import type { BoardProject, GithubHome, GithubRoute, HubBoardRef, HubIssue, HubItem, HubProblem, InboxIssue, InboxProject, IssueDecision } from '../../shared/github.ts'
import { HttpError, object, reply, string, type Data, type Reply } from '../common.ts'
import type { Kanban } from '../kanban/index.ts'
import { agentOf, uuid } from '../kanban/domain.ts'
import { clip } from '../kanban/text.ts'
import type { RelayCall, RelayModule, RelayModuleFactory } from '../relay-modules.ts'
import { createHub, HubError, tokenGraphql, type HubAction } from './hub.ts'
import { createGithubService, type IssueRow, type ProjectRow } from './service.ts'

/** The account of relay.json. It is not a name a machine may have. */
export const PANEL = 'painel:'
const MINUTE = 60_000, NEEDS_ALL = 'Os quadros são da conta do GitHub e pedem acesso à máquina inteira.'
/** How many of a project the AI reads by itself in a day, counted by the issues and not by the tries. */
export const DAILY = 10
export type GithubOptions = {
  kanban: () => Kanban | undefined; token?: string; send?: typeof fetch; now?: () => number
  /** Every how long it looks at GitHub with nobody asking. Zero: never, for the tests. */
  every?: number; onError?: (error: unknown) => void
}

/** Projects and issues of GitHub beside the board. The relay keeps what goes with what; the account is the one of each machine. */
export const githubModule = ({ kanban: find, token, send, now = Date.now, every = MINUTE, onError = error => console.error('GitHub:', error instanceof Error ? (error as Data).code ?? error.name : 'erro desconhecido') }: GithubOptions): RelayModuleFactory => (context): RelayModule => {
  const own = token ? createHub(tokenGraphql(token, send)) : undefined
  const kanban = () => { const board = find(); if (!board) throw new HttpError(503, 'O banco do Kanban está fora do ar, ou ainda não foi configurado no painel.'); return board }
  const busy = new Map<string, Promise<unknown>>()
  const online = (machine: string) => context.told(machine)?.state === 'online'

  // ---------- who asks GitHub

  async function machineAsk(machine: string, who: Principal, body: Data): Promise<Data> {
    let answer: Reply
    try { answer = await context.ask(machine, who, { method: 'POST', path: 'github', body }) } catch (error) {
      if (error instanceof HttpError && error.data.offline) throw new HubError(503, 'network', 'A máquina com a conta do GitHub está fora do ar.')
      throw error
    }
    if (answer.status < 300) return answer.body
    const text = String(answer.body.error ?? 'O GitHub recusou a operação.')
    // One from before this answers that it does not know the action.
    if (answer.body.outdated || answer.status === 501 || (answer.status === 404 && /Operação/.test(text)) || (answer.status === 400 && /Ação/.test(text))) throw new HubError(501, 'outdated', 'O OTG desta máquina é antigo e ainda não conversa com o GitHub por aqui. Atualize o OTG dela.')
    if (typeof answer.body.github === 'string') { const { error: _, github, ...more } = answer.body; throw new HubError(answer.status, github as HubProblem, text, more) }
    if (answer.status === 504) throw new HubError(504, 'network', text)
    throw new HttpError(answer.status, text, answer.body.agents || answer.body.busy ? { ...(answer.body.agents ? { agents: answer.body.agents } : {}), ...(answer.body.busy ? { busy: true } : {}) } : {})
  }
  /** who: null is the OTG itself, only for what goes on with nobody asking. */
  const asking = (who: (machine: string) => Principal) => (via: string, action: HubAction, data: Data): Promise<Data> => {
    if (via === PANEL) { if (!own) throw new HubError(409, 'login', 'O painel não tem mais um token do GitHub.'); return own(action, data) }
    return machineAsk(via, who(via), { action, ...data })
  }
  const alone = createGithubService({ kanban, ask: asking(machine => context.system(machine)), now, onError, busy })
  const principal = (call: RelayCall, machine: string): Principal => { const who = context.principal(call.token, machine); if (!who) throw new HttpError(404, 'Máquina indisponível.'); return who }
  const serviceOf = (call: RelayCall, project?: ProjectRow) => createGithubService({ kanban, ask: project ? issuesOf(call, project) : asking(machine => principal(call, machine)), now, onError, busy })
  /** The issues of one project. Who does not have the whole machine names it, and then the machine only answers about it. */
  const issuesOf = (call: RelayCall, project: ProjectRow) => (via: string, action: HubAction, data: Data) => asking(machine => principal(call, machine))(via, action, via === PANEL || all(call, via) ? data : { ...data, project: localId(project) })

  // ---------- who sees what

  const all = (call: RelayCall, machine: string) => context.principal(call.token, machine)?.projects === '*'
  const machinesOf = (call: RelayCall) => context.accounts.machines(call.who!).map(({ id }) => id).filter(id => all(call, id))
  const sees = (call: RelayCall, { host, path }: Pick<ProjectRow, 'host' | 'path'>) => {
    const who = context.principal(call.token, host)
    return Boolean(who) && reaches(who!, { project: context.profile(host)?.projects.find(item => item.path === path)?.id ?? null, path })
  }
  const canManage = (call: RelayCall) => call.can.includes('cards.manage')
  /** The machine by which a board is read: the one that somebody configured it with, or the one the screen chose. */
  async function viaOf(call: RelayCall, { owner, number, via }: Data): Promise<string> {
    if (typeof owner !== 'string' || !/^[\w.-]{1,64}$/.test(owner) || !Number.isSafeInteger(number) || number < 1) throw new HttpError(400, 'Quadro inválido.')
    const kept = await alone.via(owner, number), wanted = kept ?? (typeof via === 'string' && via ? via : own ? PANEL : machinesOf(call).find(online))
    if (!wanted) throw new HubError(409, 'login', 'Nenhuma máquina sua está ligada com a conta do GitHub.')
    if (wanted === PANEL ? !machinesOf(call).length : !all(call, wanted)) throw new HttpError(404, NEEDS_ALL)
    return wanted
  }
  const boardOf = (call: RelayCall) => ({ owner: call.query?.owner, number: Number(call.query?.number), via: call.query?.via })

  async function home(call: RelayCall): Promise<GithubHome> {
    // Without the database the console shows the boards the old way, asked straight to the machine.
    kanban()
    const machines = machinesOf(call), problems: GithubHome['problems'] = []
    if (!machines.length) throw new HttpError(404, NEEDS_ALL)
    const ask = asking(machine => principal(call, machine))
    for (const via of [...own ? [PANEL] : [], ...machines.filter(online)]) {
      try { return { via, boards: (await ask(via, 'hub-boards', {})).boards as HubBoardRef[], problems } } catch (error) {
        if (!(error instanceof HttpError)) throw error
        problems.push({ machine: via === PANEL ? null : via, kind: error instanceof HubError ? error.kind : 'other', text: error.message })
      }
    }
    return { via: null, boards: [], problems }
  }
  async function board(call: RelayCall, wanted: Data): Promise<Reply> {
    const via = await viaOf(call, wanted), found = await serviceOf(call).view(via, wanted.owner, wanted.number)
    const projects = (await alone.projects()).filter(project => sees(call, project)).map(({ id }) => id)
    return reply({ ...found, canManage: canManage(call), projects: found.projects.filter(({ id }: BoardProject) => projects.includes(id)),
      items: found.items.map(item => ({ ...item, projects: item.projects.filter(id => projects.includes(id)) })) })
  }

  // ---------- issues

  const view = ({ path, host, id, name, repo, available, autoStart, analyze, agent, reviewer }: ProjectRow, problem: InboxProject['problem'] = null, truncated = false): InboxProject => ({ id, name, repo, host, available, autoStart, path, analyze, agent: agent ?? reviewer, problem, truncated })
  const isGithub = (repo: string | null) => repo !== null && /^[\w.-]+\/[\w.-]+$/.test(repo)
  const shown = (row: IssueRow | undefined, hash: string): InboxIssue['analysis'] => {
    if (!row?.analysis) return null
    const { state, agent, at, reason, result } = row.analysis
    return { state, agent, at, reason, result, stale: row.analysis.hash !== hash }
  }
  async function inbox(call: RelayCall): Promise<Reply> {
    const service = serviceOf(call), wanted = call.query?.project
    const reached = (await service.projects()).filter(project => isGithub(project.repo) && sees(call, project) && (!wanted || project.id === wanted))
    // The same repository in two machines is one inbox: the one that is on, and where cards already go, comes first.
    const projects = [...new Map(reached.sort((a, b) => Number(online(a.host)) - Number(online(b.host))).map(project => [project.repo!.toLowerCase(), project])).values()].sort((a, b) => a.name.localeCompare(b.name))
    const answers = new Map<string, { issues: HubItem[]; truncated: boolean; problem: { kind: HubProblem; text: string } | null }>()
    const groups = Map.groupBy(projects, project => own ? PANEL : all(call, project.host) ? project.host : project.host + '/' + project.id)
    await Promise.all([...groups.values()].flatMap(list => Array.from({ length: Math.ceil(list.length / 10) }, (_, at) => list.slice(at * 10, at * 10 + 10)).map(async part => {
      const repos = [...new Set(part.map(project => project.repo!))], via = own ? PANEL : part[0].host
      try { for (const item of (await issuesOf(call, part[0])(via, 'hub-inbox', { repos })).repos as Data[]) answers.set(String(item.repo).toLowerCase(), item as never) } catch (error) {
        if (!(error instanceof HttpError)) throw error
        for (const repo of repos) answers.set(repo.toLowerCase(), { issues: [], truncated: false, problem: { kind: error instanceof HubError ? error.kind : 'other', text: error.message } })
      }
    })))
    const open = projects.flatMap(project => answers.get(project.repo!.toLowerCase())?.issues.map(issue => ({ project: project.id, issue })) ?? [])
    const found = await service.together(async ({ repo }) => {
      const kept = new Map((await service.issues(repo, reached.map(({ id }) => id))).map(row => [row.id, row])), listed = new Set(open.map(({ issue }) => issue.contentId))
      // Closed there or not, what was decided here stays in the list.
      const rows = [...open, ...[...kept.values()].filter(row => !listed.has(row.id) && (row.decision || row.analysis)).map(row => ({ project: row.project, issue: row.issue }))], cards = await service.linked(repo, rows.map(({ issue }) => issue.contentId))
      return rows.map(({ project, issue: { ...issue } }): InboxIssue => {
        const row = kept.get(issue.contentId), card = cards.get(issue.contentId), decision: IssueDecision | null = card ? 'card' : row?.decision ?? null
        // Opened again there after it was closed here: it asks for another decision.
        const again = decision === 'closed' && listed.has(issue.contentId) && issue.updatedAt > (row?.decidedAt ?? 0) + MINUTE, { option: _, ...rest } = issue
        return { ...rest, project: projects.some(({ id }) => id === project) ? project : projects.find(item => item.repo!.toLowerCase() === issue.repo?.toLowerCase())?.id ?? project, decision: again ? null : decision, decidedAt: row?.decidedAt ?? null, decidedBy: row?.decidedBy ?? null, answeredAt: row?.answeredAt ?? null, ...(card ? { card } : {}), analysis: shown(row, issue.hash) }
      })
    })
    return reply({ projects: projects.map(project => { const answer = answers.get(project.repo!.toLowerCase()); return view(project, answer?.problem ?? null, answer?.truncated) }), issues: found.sort((a, b) => b.updatedAt - a.updatedAt), canManage: canManage(call) })
  }
  /** The issue, read again by the account of its project. It has to be of the repository of that project: the id alone could be of any other. */
  async function issueIn(call: RelayCall, data: Data) {
    const id = uuid(data.project, 'Projeto'), project = (await alone.projects()).find(item => item.id === id)
    if (!project || !isGithub(project.repo) || !sees(call, project)) throw new HttpError(404, 'Projeto não encontrado.')
    const via = own ? PANEL : project.host, ask = issuesOf(call, project), issue = await ask(via, 'hub-item', { id: string(data.issue, 'Issue', 200) }) as HubIssue
    if (issue.kind !== 'issue' || issue.repo?.toLowerCase() !== project.repo!.toLowerCase()) throw new HttpError(404, 'Esta issue não é deste projeto.')
    return { project, via, ask, issue }
  }
  const localId = (project: ProjectRow) => { const found = context.profile(project.host)?.projects.find(item => item.path === project.path)?.id; if (!found) throw new HttpError(409, 'A pasta deste projeto não está na máquina agora.'); return found }
  /** Only begins it: what the AI says is fetched by the same look that keeps the boards. */
  async function analyze(project: ProjectRow, issue: HubIssue, who: Principal, auto = false) {
    const { title, body, url, author, comments } = issue, local = localId(project), chosen = project.agent ?? undefined
    const job = await machineAsk(project.host, who, { action: 'analyze', project: local, issue: { title, body, url, author, comments }, ...(chosen ? { agent: chosen } : {}) })
    await alone.together(({ repo }) => alone.keepIssue(repo, issue, project.id, { analysis: { state: 'running', agent: job.agent, at: now(), reason: null, result: null, hash: issue.hash, job: job.id, machine: project.host, ...(auto ? { auto } : {}) } }))
  }
  /** Asks the machines how their readings go. One that restarted has none of them any more. */
  async function collect(who: (machine: string) => Principal, only?: string) {
    const rows = await alone.together(({ repo }) => repo.query("select id, project_id, issue, analysis from kanban.github_issues where tenant_id = $1 and analysis->>'state' = 'running' and ($2::text is null or id = $2)", [only ?? null]))
    if (!rows.length) return
    const projects = await alone.projects()
    for (const row of rows) {
      const project = projects.find(({ id }) => id === row.project_id), { analysis } = row
      let next: Data | undefined
      try {
        const job = project ? await machineAsk(analysis.machine, who(analysis.machine), { action: 'analysis', project: localId(project), job: analysis.job }) : { state: 'failed', reason: 'O projeto não existe mais.' }
        if (job.state !== 'running') next = { ...analysis, state: job.state, at: now(), reason: job.reason ?? null, result: job.result ?? null }
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        if (error.status === 404) next = { ...analysis, state: 'failed', at: now(), reason: 'A máquina reiniciou no meio da análise. Peça de novo.' }
        else if (now() - analysis.at > 30 * MINUTE) next = { ...analysis, state: 'failed', at: now(), reason: 'A máquina saiu do ar no meio da análise. Peça de novo.' }
      }
      if (next) await alone.together(({ repo }) => repo.query("update kanban.github_issues set analysis = $3 where tenant_id = $1 and id = $2 and analysis->>'job' = $4", [row.id, JSON.stringify(next), analysis.job]))
    }
  }
  /** The new issues of the projects that asked for it: one at a time in each machine, never more than some a day, and never the ones from before. */
  async function readNew() {
    const projects = (await alone.projects()).filter(project => project.analyze && project.since !== null && isGithub(project.repo) && online(project.host))
    for (const project of projects) try {
      const system = (machine: string) => context.system(machine), via = own ? PANEL : project.host, kept = new Map((await alone.together(({ repo }) => alone.issues(repo, [project.id]))).map(row => [row.id, row]))
      if ([...kept.values()].filter(row => row.analysis?.auto && row.analysis.at > now() - 24 * 60 * MINUTE).length >= DAILY || [...kept.values()].some(row => row.analysis?.state === 'running')) continue
      const found = ((await asking(system)(via, 'hub-inbox', { repos: [project.repo] })).repos[0]?.issues ?? []) as HubItem[], cards = await alone.together(({ repo }) => alone.linked(repo, found.map(item => item.contentId)))
      const next = found.filter(item => item.createdAt >= project.since! && !kept.get(item.contentId)?.analysis && !kept.get(item.contentId)?.decision && !cards.has(item.contentId)).sort((a, b) => a.updatedAt - b.updatedAt)
      if (next[0]) await analyze(project, await asking(system)(via, 'hub-item', { id: next[0].contentId }) as HubIssue, system(project.host), true)
    } catch (error) { if (!(error instanceof HttpError)) onError(error) }
  }

  async function decide(call: RelayCall): Promise<Reply> {
    const data = object(call.body), { project, via, ask, issue } = await issueIn(call, data), by = call.who?.account?.name ?? null, service = serviceOf(call, project)
    const keep = (more: Parameters<typeof service.keepIssue>[3]) => service.together(({ repo }) => service.keepIssue(repo, issue, project.id, more))
    if (data.action === 'card') return reply({ card: (await service.together(tools => service.bring(tools, issue, via, project.id))).id })
    if (data.action === 'ignore') await keep({ decision: { as: 'ignored', by } })
    else if (data.action === 'restore') {
      await service.together(async ({ repo, apply }) => {
        const card = (await service.linked(repo, [issue.contentId])).get(issue.contentId)
        if (card) {
          const row = await repo.card(card.id, true)
          if (!card.fresh || row.card.column !== 'ideas' || row.card.version > 1) throw new HttpError(409, 'Este card já mudou no Kanban. Arquive por lá, se for o caso.')
          await apply(row, { card: { ...row.card, archivedAt: repo.now, archivedBy: 'user', version: row.card.version + 1 }, events: [{ author: 'user', kind: 'state', text: 'Desfeito: a issue voltou para a entrada.' }] })
        }
        await service.keepIssue(repo, issue, project.id, { decision: { as: null, by } })
      })
      if (issue.state === 'closed' && data.reopen === true) await ask(via, 'hub-reopen', { id: issue.contentId })
    } else if (data.action === 'refresh') await service.refresh(issue.contentId, via, item => sees(call, item))
    else if (data.action === 'analyze') await analyze(project, issue, principal(call, project.host))
    else if (data.action === 'reply') {
      const text = string(data.text, 'Resposta', 20_000).trim()
      if (!text) throw new HttpError(400, 'Escreva a resposta.')
      await ask(via, 'hub-reply', { id: issue.contentId, text, key: call.requestId ?? text })
      await keep({ answered: true })
    } else if (data.action === 'close') {
      if (data.reason !== 'completed' && data.reason !== 'not_planned') throw new HttpError(400, 'Diga por que a issue é fechada.')
      if (issue.state === 'open') await ask(via, 'hub-close', { id: issue.contentId, reason: data.reason })
      await keep({ decision: { as: 'closed', by } })
      await service.follows([{ ...issue, state: 'closed', reason: data.reason }])
    } else throw new HttpError(400, 'Operação inválida.')
    return reply({ ok: true })
  }

  // ---------- what goes on with nobody asking

  let timer: NodeJS.Timeout | undefined, running: Promise<void> | undefined, dirty = false, last = 0, lastIssues = 0, stop = () => {}, watching: Kanban | undefined
  /** A card that moved here is sent in seconds, and not at the next look. */
  function listen() {
    const board = find()
    if (!board || board === watching) return
    stop()
    watching = board
    stop = board.subscribe(event => { if (event.type === 'card' && event.card?.source) dirty = true })
  }
  async function round(full: boolean) {
    await alone.pass()
    if (!full) return
    await collect(machine => context.system(machine))
    if (now() - lastIssues < 5 * MINUTE) return
    lastIssues = now()
    await alone.followIssues()
    await readNew()
  }
  const look = (full = true) => running ??= round(full).catch(error => { if (!(error instanceof HttpError)) onError(error) }).finally(() => { running = undefined })
  function tick() {
    listen()
    const due = now() - last >= every
    if (running || !(due || (dirty && now() - last > 4000)) || !find()) return
    last = now(); dirty = false
    void look(due)
  }

  const routes: Record<GithubRoute, (call: RelayCall) => Promise<Reply>> = {
    'GET github': async call => reply({ ...await home(call) }),
    'GET github/board': call => board(call, boardOf(call)),
    'GET github/item': async call => { const wanted = boardOf(call), via = await viaOf(call, wanted); return reply({ ...await asking(machine => principal(call, machine))(via, 'hub-item', { id: call.query?.id }) }) },
    'PATCH github/board': async call => { const body = object(call.body); await serviceOf(call).configure(await viaOf(call, body), body); return board(call, body) },
    'POST github/columns/plan': async call => { const body = object(call.body); return reply({ ...(await serviceOf(call).columns(await viaOf(call, body), body)).plan }) },
    'POST github/columns/run': async call => { const body = object(call.body); await serviceOf(call).runColumns(await viaOf(call, body), body); return board(call, body) },
    'POST github/items': async call => { const body = object(call.body), via = await viaOf(call, body); return reply(await serviceOf(call).items(via, body, project => sees(call, project))) },
    'GET github/issues': inbox,
    'GET github/issues/one': async call => {
      await collect(machine => principal(call, machine), String(call.query?.issue ?? '')).catch(error => { if (!(error instanceof HttpError)) throw error })
      const { project, issue } = await issueIn(call, call.query ?? {}), row = await alone.together(({ repo }) => alone.issueOf(repo, issue.contentId)), card = (await alone.together(({ repo }) => alone.linked(repo, [issue.contentId]))).get(issue.contentId)
      return reply({ ...issue, body: clip(issue.body, 40_000), project: project.id, decision: card ? 'card' : row?.decision ?? null, decidedAt: row?.decidedAt ?? null, decidedBy: row?.decidedBy ?? null, answeredAt: row?.answeredAt ?? null, ...(card ? { card } : {}), analysis: shown(row, issue.hash) })
    },
    'POST github/issues': decide,
    'PATCH github/projects/:id': async call => {
      const body = object(call.body), id = uuid(call.params.id, 'Projeto'), project = (await alone.projects()).find(item => item.id === id)
      if (!project || !sees(call, project)) throw new HttpError(404, 'Projeto não encontrado.')
      if (body.analyze !== undefined && typeof body.analyze !== 'boolean') throw new HttpError(400, 'Diga se a análise fica ligada.')
      await alone.setProject(id, { ...(body.analyze === undefined ? {} : { analyze: body.analyze }), ...(body.agent === undefined ? {} : { agent: body.agent === null ? null : agentOf(body.agent, 'Agente') }) })
      return reply({ project: view((await alone.projects()).find(item => item.id === id)!) })
    },
  }
  return {
    routes,
    async open() { if (every && !timer) { last = now(); timer = setInterval(tick, 2000).unref() } },
    async close() { clearInterval(timer); stop(); await running },
    ...(every ? {} : { look: async () => { lastIssues = 0; await look() } }),
  } as RelayModule
}
