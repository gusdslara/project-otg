// GitHub Projects e a entrada de issues, pelas rotas do relay. As regras de colunas são as de shared/github.ts; o resto só imita o servidor.
import { planColumns, suggestMapping, targetOf, type BoardColumn, type BoardSettings, type ColumnMode, type HubItem, type Mapping } from '../../../shared/github.ts'
import { Fail, world, type Part } from '../core'
import { cardRow, type Row } from '../data'
import { shared } from './contas'
import { nextNumber, note, place, save, view } from './kanban'

interface Kept { decision: string | null; decidedAt: number | null; decidedBy: string | null; answeredAt: number | null; analysis: Row | null }
interface Hub { problem: { kind: string; text: string } | null; options: Row[]; items: HubItem[]; settings: BoardSettings; links: Map<string, { card: string; option: string | null; column: string; note: string | null; changed: boolean }>; kept: Map<string, Kept>; auto: Map<string, { analyze: boolean; agent: Row | null }>; replies: Row[] }
let hub: Hub
const MIN = 60_000, BOARD = { id: 'PVT_exemplo', number: 1, owner: 'exemplo', title: 'Roteiro', url: 'https://github.com/users/exemplo/projects/1' }
const SCOPE = 'A conta do GitHub desta máquina não tem a permissão Projects (escopo project).'
const item = (number: number | null, title: string, option: string | null, more: Partial<HubItem> = {}): HubItem => ({ id: 'PVTI_' + (number ?? 'r'), option, kind: number ? 'issue' : 'draft', contentId: 'I_' + (number ?? 'r'), title, excerpt: title, hash: 'h1', url: number ? 'https://github.com/exemplo/project-otg/issues/' + number : null, repo: number ? 'exemplo/project-otg' : null, number, author: 'ana-exemplo', state: 'open', reason: null, labels: [], assignees: [], createdAt: Date.now() - 900 * MIN, updatedAt: Date.now() - (number ?? 1) * 37 * MIN, ...more })
const loja = (number: number) => ({ id: 'PVTI_l' + number, contentId: 'I_l' + number, repo: 'exemplo/lojamodelo', url: 'https://github.com/exemplo/lojamodelo/issues/' + number })
const result = (more: Row): Row => ({ kind: 'bug', verdict: 'likely', summary: 'A altura do terminal é medida antes de a tela terminar de girar, e fica em zero. Medir de novo no fim da rotação deve resolver.', places: [{ file: 'webapp/src/features/terminal/TerminalPage.tsx', line: 88, why: 'Mede a altura uma vez só, ao abrir.', found: true }, { file: 'src/tela.ts', line: 12, why: 'Citado pela IA.', found: false }], reproduce: ['Abra o terminal no celular.', 'Gire a tela duas vezes.'], effort: 'low', risk: 'low', reply: 'Obrigado pelo aviso. Encontramos o que pode causar isso e vamos corrigir.', commit: 'a1b2c3d', ...more })
const empty = (): Kept => ({ decision: null, decidedAt: null, decidedBy: null, answeredAt: null, analysis: null })
const github = (repo: string | null) => Boolean(repo) && /^[\w.-]+\/[\w.-]+$/.test(repo!)
const projects = () => (world.board.projects as Row[]).filter(project => github(project.repo))
const brief = ({ id, name, repo, host, available, autoStart }: Row) => ({ id, name, repo, host, available, autoStart })
const matches = (repo: string | null) => projects().filter(project => repo && project.repo.toLowerCase() === repo.toLowerCase()).map(project => project.id as string)
const cardOf = (content: string): Row | undefined => { const link = hub.links.get(content); return link && (world.board.cards as Row[]).find(card => card.id === link.card) }
const canManage = (token: string) => !world.tokens.get(token)!.account || shared().includes('cards.manage')
function linked(content: string) {
  const card = cardOf(content), link = hub.links.get(content)
  return card && link ? { id: card.id, number: card.number, title: card.title, column: card.column, project: card.project.id, situation: view(card).situation, changed: link.changed, note: link.note, fresh: ['ideas', 'todo'].includes(card.column) } : undefined
}
const open = () => { if (hub.problem) throw new Fail(hub.problem.kind === 'scope' ? 403 : 504, hub.problem.text, { github: hub.problem.kind }) }
/** O que mudou de um lado vai para o outro, como o relay faz: os dois mudaram, vale o daqui. */
function sync() {
  const { settings } = hub
  if (!settings.confirmed || !settings.sync) return
  for (const found of hub.items) {
    const link = hub.links.get(found.contentId), card = cardOf(found.contentId)
    if (!link || !card) continue
    const meant = found.option ? settings.mapping[found.option] : undefined
    if (card.column !== link.column) { const option = targetOf(settings.mapping, hub.options as never, card.column); if (option) found.option = option; link.note = option ? null : 'Nenhuma coluna do GitHub corresponde a “' + ({ ideas: 'Ideias', todo: 'A fazer', coding: 'Em andamento', ready: 'Pronto', review: 'Review', delivered: 'Concluído' } as Row)[card.column] + '”.' }
    else if (found.option !== link.option && meant && meant !== card.column) {
      const name = hub.options.find(option => option.id === found.option)!.name
      if (!['ideas', 'todo', 'delivered'].includes(meant) || !['ideas', 'todo', 'delivered'].includes(card.column)) link.note = 'No GitHub está em “' + name + '”. Aqui só a IA leva um card até essa coluna.'
      else { save(card, { column: meant, position: place(meant), ...(meant === 'todo' && !settings.starts ? HELD : {}) }); note(card, 'system', 'state', 'Movido no GitHub para “' + name + '”.'); link.note = null }
    }
    Object.assign(link, { option: found.option, column: card.column })
  }
  settings.syncedAt = Date.now()
}
const HELD = { flag: 'paused', flagReason: 'Veio do GitHub e espera você liberar.', hold: 'paused' }
function bring(found: HubItem, project: string, board: boolean): string {
  const known = cardOf(found.contentId)
  if (known) return known.id
  const owner = (world.board.projects as Row[]).find(item => item.id === project)
  if (!owner) throw new Fail(404, 'Projeto não encontrado.')
  const todo = board && hub.settings.confirmed && found.option !== null && hub.settings.mapping[found.option] === 'todo', column = todo ? 'todo' : 'ideas'
  const card = cardRow(owner, nextNumber(), Date.now(), { id: crypto.randomUUID(), version: 0, title: found.title, spec: bodyOf(found), column, position: place(column), ...(todo ? HELD : {}), source: { kind: found.kind, title: found.title, url: found.url, repo: found.repo, number: found.number, author: found.author, board: board ? { title: BOARD.title, url: BOARD.url } : null } })
  world.board.cards.push(card); world.board.events[card.id] = []
  note(card, 'user', 'state', 'Card criado a partir do GitHub.')
  save(card, {})
  hub.links.set(found.contentId, { card: card.id, option: found.option, column, note: null, changed: false })
  return card.id
}
const bodyOf = (found: HubItem) => found.kind === 'draft' ? '' : found.title + '.\n\nAconteceu no **celular**, ao usar o painel deitado.\n\n- abri o terminal\n- girei a tela'
const boardView = (token: string) => { sync(); return { ...BOARD, field: { id: 'PVTSSF_exemplo', options: hub.options }, truncated: false, settings: hub.settings, suggestion: suggestMapping(hub.options as never), canManage: canManage(token), projects: projects().map(brief),
  items: hub.items.map(found => { const card = linked(found.contentId); return { ...found, projects: matches(found.repo), ...(card ? { card } : {}) } }) } }
const issueView = (found: HubItem): Row => {
  const kept = hub.kept.get(found.contentId) ?? empty(), card = linked(found.contentId), issue: Row = { ...found }
  delete issue.option
  if (kept.analysis?.state === 'running' && Date.now() - kept.analysis.at > Number(process.env.OTG_MOCK_STEP ?? 45) * 40) Object.assign(kept.analysis, { state: 'done', at: Date.now(), result: result({ kind: 'improvement', verdict: 'worth', summary: 'Vale a pena: o menu já tem onde entrar e a mudança é pequena.', places: [], reproduce: [], reply: '' }) })
  return { ...issue, project: matches(found.repo)[0]!, ...kept, decision: card ? 'card' : kept.decision, ...(card ? { card } : {}) }
}
const issues = () => hub.items.filter(found => found.kind === 'issue' && matches(found.repo).length)
const one = (id: unknown) => { const found = hub.items.find(issue => issue.contentId === id); if (!found) throw new Fail(404, 'Isto não existe mais no GitHub.'); return found }
const columns = ({ mode, mapping, remove, names }: Row) => {
  const items: Record<string, number> = {}
  for (const { option } of hub.items) if (option) items[option] = (items[option] ?? 0) + 1
  const made = planColumns(hub.options as never, mapping as Mapping, mode as ColumnMode, { remove, names, items })
  return { ...made, plan: { ...made.plan, id: Bun.hash(JSON.stringify([hub.options, mapping, made.plan])).toString(36) } }
}

export const quadrosGithub: Part = {
  relay: {
    'GET github': () => hub.problem ? { via: null, boards: [], problems: [{ machine: 'casa', ...hub.problem }] } : { via: 'casa', boards: [BOARD, { ...BOARD, id: 'PVT_outro', number: 2, title: 'Ideias soltas' }], problems: [] },
    'GET github/board': ({ token }) => { open(); return boardView(token) },
    'GET github/item': ({ url }) => { open(); const found = one(url.searchParams.get('id')); return { ...found, body: bodyOf(found), comments: [], canClose: true } },
    'PATCH github/board': ({ body, token }) => { open(); Object.assign(hub.settings, { mapping: body.mapping, starts: body.starts, sync: body.sync, confirmed: true }); for (const found of hub.items) { const link = hub.links.get(found.contentId), card = cardOf(found.contentId); if (link && card) Object.assign(link, { option: found.option, column: card.column }) } return boardView(token) },
    'POST github/columns/plan': ({ body }) => { open(); return columns(body).plan as unknown as Row },
    'POST github/columns/run': ({ body, token }) => {
      const { plan, options } = columns(body)
      if (plan.id !== body.plan) throw new Fail(409, 'O quadro mudou no GitHub desde a prévia. Confira de novo.', { changed: true })
      for (const gone of plan.remove) for (const found of hub.items) if (found.option === gone.id) found.option = gone.to
      hub.options = options.map(option => ({ ...option, id: option.id ?? 'n-' + crypto.randomUUID().slice(0, 6) }))
      hub.settings.mapping = Object.fromEntries(hub.options.map(option => [option.id, body.mapping[option.id] ?? plan.create.find(made => made.name === option.name)?.column ?? null])) as Record<string, BoardColumn | null>
      return boardView(token)
    },
    'POST github/items': ({ body }) => {
      open()
      const at = (id: unknown) => { const found = hub.items.find(entry => entry.id === id); if (!found) throw new Fail(404, 'Este item não está mais no quadro.'); return found }
      if (body.action === 'import') return { cards: (body.items as Row[]).map(wanted => bring(at(wanted.id), wanted.project, true)) }
      if (body.action === 'move') { at(body.item).option = body.option; sync() }
      if (body.action === 'draft') hub.items.push({ ...item(null, body.title, null), id: 'PVTI_' + crypto.randomUUID(), contentId: 'DI_' + crypto.randomUUID() })
      if (body.action === 'refresh') { const found = at(body.item), card = cardOf(found.contentId)!; save(card, { title: found.title }); hub.links.get(found.contentId)!.changed = false }
      return {}
    },
    'GET github/issues': ({ token }) => ({ projects: projects().map(project => ({ ...brief(project), path: project.path, analyze: false, agent: project.reviewer, problem: null, truncated: false, ...hub.auto.get(project.id) })), issues: issues().map(issueView).sort((a, b) => b.updatedAt - a.updatedAt), canManage: canManage(token) }),
    'GET github/issues/one': ({ url }) => { const found = one(url.searchParams.get('issue')); return { ...issueView(found), body: bodyOf(found), comments: found.number === 12 ? [{ author: 'bruno-exemplo', text: 'Aqui acontece também, no tablet.', at: Date.now() - 50 * MIN }, ...hub.replies] : hub.replies.filter(reply => reply.issue === found.contentId), canClose: true } },
    'POST github/issues': ({ body }) => {
      const found = one(body.issue), kept = hub.kept.get(found.contentId) ?? empty(), decide = (decision: string | null) => Object.assign(kept, { decision, decidedAt: decision ? Date.now() : null, decidedBy: decision ? 'Ana Souza' : null })
      hub.kept.set(found.contentId, kept)
      if (body.action === 'card') return { card: bring(found, body.project, false) }
      if (body.action === 'ignore') decide('ignored')
      if (body.action === 'restore') { const card = cardOf(found.contentId); if (card) { world.board.cards = world.board.cards.filter((entry: Row) => entry !== card); hub.links.delete(found.contentId); world.boardHub.publish('board', {}) } decide(null); if (body.reopen) found.state = 'open' }
      if (body.action === 'close') { found.state = 'closed'; found.reason = body.reason; decide('closed') }
      if (body.action === 'reply') { hub.replies.push({ issue: found.contentId, author: 'ana-exemplo', text: body.text, at: Date.now() }); kept.answeredAt = Date.now() }
      if (body.action === 'analyze') kept.analysis = { state: 'running', agent: 'claude', at: Date.now(), reason: null, result: null, stale: false }
      return { ok: true }
    },
    'PATCH github/projects/:id': ({ id, body }) => { hub.auto.set(id, { ...hub.auto.get(id) ?? { analyze: false, agent: null }, ...body } as never); return { ok: true } },
  },
  control: {
    /** problem: scope, network ou null. hub: muda um item como se alguém o tivesse movido lá. */
    github: body => {
      if (body.problem !== undefined) hub.problem = body.problem === null ? null : body.problem === 'scope' ? { kind: 'scope', text: SCOPE } : { kind: 'network', text: 'Não deu para falar com o GitHub agora.' }
      if (body.move) hub.items.find(found => found.number === body.move)!.option = body.to
      if (body.edit) { const found = hub.items.find(entry => entry.number === body.edit)!; found.title = body.title; const link = hub.links.get(found.contentId); if (link) link.changed = true }
    },
  },
  reset() {
    hub = {
      problem: null, links: new Map(), auto: new Map(), replies: [], settings: { mapping: {}, confirmed: false, sync: true, starts: false, syncedAt: null, problem: null },
      options: [{ id: 'st1', name: 'Todo', color: 'GRAY', description: '' }, { id: 'st2', name: 'In Progress', color: 'YELLOW', description: '' }, { id: 'st3', name: 'Done', color: 'GREEN', description: '' }],
      items: [
        item(12, 'Terminal some ao girar o celular', 'st1', { labels: ['bug'] }), item(9, 'Publicar no hub de apps', 'st1'), item(11, 'Exportar a conversa em PDF', 'st2', { labels: ['enhancement', 'ajuda bem-vinda'], assignees: ['ana-exemplo'] }),
        item(4, 'Busca não acha loja com acento', 'st1', { ...loja(4), labels: ['bug'] }), item(3, 'Ícone novo', 'st3', { state: 'closed', reason: 'completed' }), item(null, 'Pensar no nome do plano pago', null),
      ],
      kept: new Map([['I_12', { ...empty(), analysis: { state: 'done', agent: 'claude', at: Date.now() - 20 * MIN, reason: null, result: result({}), stale: false } }]]),
    }
  },
}
