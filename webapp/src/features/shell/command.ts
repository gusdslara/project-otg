import { access, queryClient } from '@/features/auth/access'
import { kanban } from '@/features/kanban/api'
import { actionsFor, canMove, columnLabel, columns, holding, moveBlocked, moveHint, placeOf, waitLine } from '@/features/kanban/model'
import { github } from '@/features/projects/github'
import { change, prefer, priorities } from '@/features/resources/data'
import { newSession } from '@/features/sessions/NewSession'
import { agentIn, nameOf, newRun } from '@/features/chat/model'
import { agentChoice, effortLabel, initialAgent, pcCapability, resolveAgents, sendMode } from '@/lib/agents'
import { lastAgent, lastRun } from '@/lib/lastRun'
import { ApiError, request } from '@/lib/api'
import { tr } from '@/lib/i18n'
import { commonNames, onlyOnce, repoOf } from '@/lib/sameProject'
import { wasSpoken } from '@/lib/spokenText'
import type { Me } from '@/lib/contract'
import type { Board, Card, Device, Inventory, Project, Session } from '@/lib/types'
import { keys } from '@/live/live'
import { meQuery } from '@/live/machines'
import { pcFilter } from '@/live/hooks'
import { cardPath } from '@/components/CardLink'
import { chooseDialog, confirmDialog, textDialog } from './feedback'
import { chatPath } from './nav'
import { sharedToChat } from './share'

interface Intent { action: string; machine?: string; project?: string; agent?: string; session?: string; text?: string }
/** Um texto da proposta que dá para corrigir ali mesmo, antes de confirmar. */
export interface ProposalField { id: string; label: string; value: string; multiline?: boolean; maxLength?: number }
/** O que a IA entendeu de um comando que cria ou muda alguma coisa: a tela mostra e só executa depois de confirmado. */
export interface Proposal {
  title: string
  facts: [label: string, value: string][]
  fields?: ProposalField[]
  note?: string
  confirm: string
  /** values traz os campos como a pessoa os deixou; sem eles valem os valores propostos. */
  run(values?: Record<string, string>): Promise<void>
  /** Caminho para mudar os detalhes antes de executar. */
  adjust?: { label: string; run(values?: Record<string, string>): void }
}

/** Os itens com esse nome ou id; o nome inteiro ganha de quem só o contém. */
function named<T extends object>(values: T[], term: string | undefined, key: keyof T): { exact: T[]; near: T[] } {
  const wanted = term?.trim().toLowerCase()
  const words = (item: T) => [(item as { id?: unknown }).id, item[key]].map(value => String(value).toLowerCase())
  return { exact: wanted ? values.filter(item => words(item).includes(wanted)) : [], near: values.filter(item => !wanted || words(item).some(word => word.includes(wanted))) }
}
async function select<T extends object>(values: T[], term: string | undefined, key: keyof T, title: string): Promise<T> {
  const { exact, near } = named(values, term, key)
  const found = exact.length ? exact : near
  if (!found.length) throw new Error(tr('Nenhum resultado para o comando.'))
  if (found.length === 1) return found[0]!
  const picked = await chooseDialog(title, found.slice(0, 30), item => String(item[key]))
  if (!picked) throw new Error(tr('Seleção cancelada.'))
  return picked
}
const inventoryOf = (pc: string) => queryClient.getQueryData<Inventory>(keys.inventory(pc))
/** Ligado é quem respondeu à última consulta: o inventário guardado de uma máquina que caiu não conta. */
const isOnline = (device: Device) => Boolean(inventoryOf(device.id)) && !queryClient.getQueryState(keys.inventory(device.id))?.error

/** Os projetos de uma máquina com o nome que têm em todas, o do repositório, e cada um uma vez só. */
function projectsIn(pc: string): Project[] {
  const names = commonNames(access.get().devices.flatMap(({ id }) => { const data = inventoryOf(id); return data ? [[id, data] as const] : [] }))
  const all = (inventoryOf(pc)?.projects ?? []).map(project => ({ ...project, name: names[pc + '|' + project.id] ?? project.name }))
  return onlyOnce(all, project => ({ key: project.id, pc, name: project.name, repo: repoOf(project) && project.repos![0], root: project.root, available: project.available })).map(({ places }) => places[0]!)
}
const hasProject = (pc: string, term: string | undefined) => { const { exact, near } = named(projectsIn(pc), term, 'name'); return Boolean(exact.length || near.length) }

/** Máquinas que podem interpretar o comando: o do filtro primeiro, depois os outros ligados com a IA de comandos pronta. */
function interpreters(online: Device[]): Device[] {
  const ready = online.filter(device => pcCapability(inventoryOf(device.id), 'command').ready)
  if (ready.length) return [...ready].sort((a, b) => Number(b.id === pcFilter.get()) - Number(a.id === pcFilter.get()))
  if (!online.length) throw new Error(tr('Nenhuma máquina conectada para interpretar o comando.'))
  throw new Error(pcCapability(inventoryOf(online[0]!.id), 'command').reason || tr('O comando por texto não está configurado nesta máquina.'))
}
/** Pede a interpretação à primeira máquina; se ele acabou de cair ou está sem a IA (503, sem resposta), tenta o seguinte. */
async function ask(candidates: Device[], text: string, names: object): Promise<{ device: Device; intent: Intent }> {
  let first: unknown
  for (const device of candidates) {
    try { return { device, intent: await request<Intent>(device, 'command', { text, names }) } }
    catch (error) {
      if (!(error instanceof ApiError) || (error.status !== 503 && error.status !== 502 && error.status !== 0)) throw error
      first ??= error
    }
  }
  throw first
}

const TITLE = 80
/**
 * Uma fala vira card: curta, é o título. Longa, o título é o começo dela (a primeira frase, até 80 letras) e a fala
 * inteira vai para a descrição, para nada do que foi dito se perder nem passar do limite de 200 do título.
 */
export function cardText(spoken: string): { title: string; spec: string } {
  const text = spoken.trim().replace(/\s+/g, ' ')
  if (text.length <= TITLE) return { title: text, spec: '' }
  const sentence = /^(.{12,}?)[.!?:;](\s|$)/.exec(text)?.[1] ?? text
  const cut = sentence.length <= TITLE ? sentence : sentence.slice(0, TITLE).replace(/\s+\S*$/, '') + '…'
  return { title: cut, spec: spoken.trim() }
}

const cardName = (card: Card) => '#' + card.number + ' ' + card.title
/** Os nomes que estão no console: sem eles, a IA não sabe de quem é um nome dito pela metade ou mal ouvido pelo ditado. */
function names(online: Device[], board: Board | undefined) {
  const data = online.map(device => inventoryOf(device.id)!)
  const list = (all: string[]) => [...new Set(all.filter(Boolean))].slice(0, 60)
  return {
    projects: list([...online.flatMap(({ id }) => projectsIn(id)), ...(board?.projects ?? []).map(({ repo, name }) => ({ name: repo?.split('/').at(-1) ?? name }))].map(project => project.name)),
    sessions: list(data.flatMap(item => item.sessions).filter(item => !item.archived).sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0)).map(item => item.title)),
    cards: list((board?.cards ?? []).filter(card => card.origin !== 'session' && card.column !== 'delivered').map(cardName)),
  }
}
const IN_PROJECT = ['open_project', 'start', 'issue_create', 'issue_update', 'card_create', 'issue_start', 'card_start', 'card_move']
/** Sem dizer a máquina, vale o que tem o projeto ou a conversa citada: quem interpretou a frase é só um deles. */
function owner(online: Device[], first: Device, intent: Intent): Device {
  const look = (device: Device) => { const data = inventoryOf(device.id)!; return IN_PROJECT.includes(intent.action) || (intent.action === 'prioritize' && !intent.session) ? named(projectsIn(device.id), intent.project, 'name') : named(data.sessions, intent.session, 'title') }
  const all = [first, ...online.filter(device => device.id !== first.id)]
  return all.find(device => look(device).exact.length) ?? all.find(device => look(device).near.length) ?? first
}
/** Programar ou mover um card do Kanban do OTG: sempre uma proposta, nunca na hora. */
async function cardProposal(board: Board, intent: Intent, go: (path: string) => void): Promise<Proposal> {
  const wanted = intent.project?.toLowerCase()
  const pool = board.cards.filter(card => card.origin !== 'session' && card.column !== 'delivered' && (!wanted || [card.project.id, card.project.name, card.project.repo ?? ''].some(name => name.toLowerCase().includes(wanted))))
  const term = String(intent.session ?? '').trim()
  const number = /^#?(\d+)$/.exec(term)?.[1]
  const card = pool.find(item => String(item.number) === number) ?? (await select(pool.map(item => ({ card: item, name: cardName(item) })), term || undefined, 'name', tr('Qual card?'))).card
  const done = () => { void queryClient.invalidateQueries({ queryKey: ['kanban'] }); go(cardPath(card.id)) }
  const facts: Proposal['facts'] = [['Card', cardName(card)], [tr('Projeto'), card.project.name]]
  if (intent.action === 'card_start') {
    const project = board.projects.find(item => item.id === card.project.id)
    if (!actionsFor(card, project).main.includes('start')) {
      throw new Error(tr('{{card}} não pode começar agora: {{why}}', { card: cardName(card), why: card.column === 'ideas' ? tr('está em Ideias. Mova para A fazer primeiro.')
        : card.column !== 'todo' ? tr('já está em {{column}}.', { column: columnLabel(placeOf(card)) }) : project?.enabled === false ? tr('a automação de {{project}} está desligada.', { project: card.project.name }) : holding(card) ? waitLine(holding(card)!) : tr('já está na fila.') }))
    }
    return {
      title: tr('Programar um card'), confirm: tr('Programar agora'), facts: [...facts, [tr('Coluna'), columnLabel(placeOf(card))]],
      note: tr('A IA começa a trabalhar neste card assim que você confirmar.'),
      run: async () => { await kanban('cards/' + card.id + '/action', { action: 'start' }); done() },
    }
  }
  const to = await select(columns.filter(column => column.id !== card.column), intent.text, 'label', tr('Mover para'))
  if (!canMove(card, to.id)) throw new Error(moveBlocked(card, to.id))
  return {
    title: tr('Mover um card'), confirm: tr('Mover card'), facts: [...facts, [tr('De'), columnLabel(placeOf(card))], [tr('Para'), to.label]], note: moveHint(card.column, to.id) + '.',
    run: async () => { await kanban('cards/' + card.id + '/move', { column: to.id, version: card.version }); done() },
  }
}

/** Mudar a vez ou pausar: de uma conversa, de um projeto ou de todas as que trabalham. */
async function turnProposal(device: Device, data: Inventory, intent: Intent): Promise<Proposal> {
  if (!data.resources) throw new Error(tr('Atualize o OTG desta máquina para mudar prioridades.'))
  const pc = device.id, machine: [string, string] = [tr('Máquina'), data.machine.name]
  if (intent.action === 'pause') {
    const session = await select(data.sessions.filter(item => item.situation === 'working' && !item.card), intent.session, 'title', tr('Qual sessão?'))
    return { title: tr('Pausar uma conversa'), confirm: tr('Pausar'), facts: [[tr('Conversa'), session.title], machine], note: tr('A IA termina o passo em que está e para. Nada se perde, e ela continua de onde parou quando você quiser.'),
      run: () => change(pc, { action: 'pause', sessions: [session.id] }) }
  }
  const priority = priorities.find(item => item.id === intent.text)
  if (!priority) throw new Error(tr('Diga a prioridade: agora, normal, pode esperar ou à noite.'))
  const session = intent.session ? await select(data.sessions.filter(item => !item.archived), intent.session, 'title', tr('Qual sessão?')) : undefined
  const project = !session && intent.project ? await select(projectsIn(pc), intent.project, 'name', tr('Qual projeto?')) : undefined
  return {
    title: tr('Mudar a prioridade'), confirm: tr('Mudar'), note: tr(priority.hint),
    facts: [[tr('Prioridade'), tr(priority.label)], session ? [tr('Conversa'), session.title] : project ? [tr('Projeto'), project.name] : [tr('Vale para'), tr('Todas as que trabalham agora')], machine],
    run: () => prefer(pc, priority.id, session ? { sessions: [session.id] } : project ? { projects: [project.id] } : { working: true }),
  }
}

/**
 * Comando em linguagem natural (escrito ou ditado), interpretado pela IA configurada na máquina.
 * Abrir uma tela acontece na hora (devolve null). Iniciar uma conversa ou criar um card volta como proposta, para confirmar.
 */
export async function interpret(text: string, go: (path: string) => void): Promise<Proposal | null> {
  const online = access.get().devices.filter(isOnline)
  const board = queryClient.getQueryData<Board>(keys.board)
  // Um comando ditado leva a marca até a conversa: o pedido dentro dele também é uma transcrição.
  const spoken = wasSpoken(text) ? { voice: true } : {}
  const asked = await ask(interpreters(online), text, names(online, board))
  const intent = asked.intent
  let device = asked.device
  if (intent.action === 'unknown') throw new Error(tr('Não entendi o comando. Diga o que quer fazer e em qual projeto.'))
  // Os cards são do Kanban do OTG, que o relay guarda: não dependem de escolher máquina nem projeto.
  if (board && (intent.action === 'card_start' || intent.action === 'card_move')) return cardProposal(board, intent, go)
  if (intent.machine) {
    const wanted = intent.machine.toLowerCase()
    const chosen = online.find(d => { const machine = inventoryOf(d.id)!.machine; return [machine.id, machine.name].some(n => n.toLowerCase().includes(wanted)) })
    if (!chosen) throw new Error(tr('Nenhuma máquina conectada com o nome “{{name}}”.', { name: intent.machine }))
    device = chosen
  } else device = owner(online, device, intent)
  const pc = device.id
  const data = inventoryOf(pc)!
  if (intent.action === 'list_pending') { go('/'); return null }
  if (IN_PROJECT.includes(intent.action)) {
    // Fora desta máquina, o projeto pode estar em outra: a tela de nova conversa mostra onde ele abre ou é baixado antes de começar.
    if (intent.action === 'start' && intent.project && !hasProject(pc, intent.project)) {
      const from = [...online, ...access.get().devices].find(({ id }) => hasProject(id, intent.project))
      if (from) {
        const found = await select(projectsIn(from.id), intent.project, 'name', tr('Qual projeto?'))
        newSession({ pc: from.id, project: found.id, ...(intent.machine ? { on: pc } : {}), agent: intent.agent, text: intent.text })
        return null
      }
    }
    const project = await select(projectsIn(pc), intent.project, 'name', tr('Qual projeto?'))
    if (intent.action === 'open_project') { go('/sessoes?busca=' + encodeURIComponent(project.name)); return null }
    const where = project.name + (online.length > 1 ? ' · ' + data.machine.name : '')
    if (intent.action === 'start') {
      const adjust = () => newSession({ pc, project: project.id, agent: intent.agent, text: intent.text })
      // Sem pedido não há o que iniciar: abre a tela de nova conversa, já no projeto.
      if (!intent.text?.trim()) { adjust(); return null }
      const agents = resolveAgents(data), rows = access.get().devices.flatMap(({ id }) => inventoryOf(id)?.sessions ?? []), me = queryClient.getQueryData<Me | null>(meQuery(access.get().devices[0]).queryKey)?.user.id
      const agent = agents.find(a => a.id === initialAgent(agents, intent.agent ?? lastAgent(rows, me)))
      const choice = agent && agentChoice(agent)
      if (!agent || !choice?.enabled) throw new Error((agent?.name ?? tr('O agente')) + ': ' + (choice?.reason ?? tr('não está disponível nesta máquina.')))
      // O mesmo modelo e esforço que a pessoa escolheu por último para este agente, como na tela de nova conversa.
      const run = newRun(agentIn(agent, data.projects.find(item => item.id === project.id)), lastRun(agent.id, rows, me)), model = run.model?.id, effort = run.effort
      return {
        title: tr('Iniciar uma conversa'), confirm: tr('Iniciar conversa'), adjust: { label: tr('Ajustar'), run: adjust },
        facts: [[tr('Projeto'), where], [tr('Agente'), agent.name], ...(run.model ? [[tr('Modelo'), nameOf(run.model)] as [string, string]] : []), ...(effort ? [[tr('Esforço'), effortLabel(effort)] as [string, string]] : []), [tr('Pedido'), intent.text.trim()]],
        note: data.settings?.autoCards && data.settings.autoCards !== 'off' ? tr('A conversa ganha sozinha um card no Kanban, com um nome dado pela IA.') : undefined,
        run: async () => {
          const result = await request<{ session: Session }>(device, 'start', { project: project.id, agent: agent.id, text: intent.text!.trim(), ...spoken, model: model || undefined, effort: effort || undefined })
          void queryClient.invalidateQueries({ queryKey: keys.inventory(pc) })
          go(chatPath(pc, result.session.id))
        },
      }
    }
    if (intent.action === 'card_create' && board) {
      if (!intent.text?.trim()) throw new Error(tr('Diga o título do card.'))
      const repo = repoOf(project), same = board.projects.filter(p => p.id === project.id || (repo ? p.repo?.toLowerCase() === repo : p.host === pc && p.name === project.name))
      const target = same.find(p => p.host === pc) ?? same[0]
      if (!target) throw new Error(tr('{{project}} ainda não está no Kanban. Ative o projeto em Projetos.', { project: project.name }))
      const proposed = cardText(intent.text)
      return {
        title: tr('Criar um card'), confirm: tr('Criar card'), facts: [[tr('Projeto'), where], [tr('Coluna'), tr('Ideias')]],
        fields: [{ id: 'title', label: tr('Título'), value: proposed.title, maxLength: 200 }, { id: 'spec', label: tr('Descrição'), value: proposed.spec, multiline: true }],
        note: tr('Nenhuma IA começa a trabalhar agora: o card fica em Ideias até você mover.'),
        run: async (values = {}) => {
          const title = (values.title ?? proposed.title).trim(), spec = (values.spec ?? proposed.spec).trim()
          if (!title) throw new Error(tr('Dê um título ao card.'))
          const { card } = await kanban<{ card: Card }>('cards', { project: target.id, title, column: 'ideas', ...(spec ? { spec } : {}) })
          void queryClient.invalidateQueries({ queryKey: ['kanban'] })
          go(cardPath(card.id))
        },
      }
    }
    const issues = <T>(action: string, args: object = {}) => github<T>(action, { project: project.id, ...args }, device)
    if (intent.action === 'issue_start') {
      const { items } = await issues<{ items: { number: number; title: string; url: string }[] }>('issues')
      const number = String(intent.session ?? '').replace(/^#/, '')
      const item = items.find(i => String(i.number) === number) ?? await select(items, intent.session, 'title', tr('Qual issue?'))
      newSession({ pc, project: project.id, agent: intent.agent, text: item.title + ' ' + item.url })
      return null
    }
    if (intent.action.startsWith('card_')) {
      const githubBoard = await select((await github<{ items: { number: number; owner: string; title: string }[] }>('boards')).items, undefined, 'title', tr('Qual quadro?'))
      const place = { board: githubBoard.number, owner: githubBoard.owner }
      if (intent.action === 'card_create') {
        const title = await textDialog({ title: tr('Novo card em {{board}}', { board: githubBoard.title }), label: tr('Título'), value: intent.text ?? '', confirm: tr('Criar card') })
        if (title) await github('draft', { ...place, title })
        go('/quadro'); return null
      }
      const cards = await github<{ items: { id: string; title: string; content?: { url?: string } }[]; statuses: { id: string; name: string }[] }>('cards', place)
      const item = await select(cards.items, intent.session, 'title', tr('Qual card?'))
      if (intent.action === 'card_move') {
        const status = await select(cards.statuses, intent.text, 'name', tr('Mover para'))
        if (await confirmDialog(tr('Mover card?'), item.title + ' → ' + status.name, tr('Mover'))) await github('move', { ...place, item: item.id, status: status.id })
        go('/quadro'); return null
      }
      newSession({ pc, project: project.id, agent: intent.agent, text: (item.title + ' ' + (item.content?.url ?? '')).trim() })
      return null
    }
    const title = await textDialog({ title: intent.action === 'issue_update' ? tr('Renomear issue em {{project}}', { project: project.name }) : tr('Nova issue em {{project}}', { project: project.name }), label: tr('Título'), value: intent.text ?? '', confirm: tr('Salvar no GitHub') })
    if (!title) return null
    if (intent.action === 'issue_update') {
      const number = Number(String(intent.session ?? '').replace(/^#/, ''))
      if (!Number.isSafeInteger(number) || number < 1) throw new Error(tr('Informe o número da issue.'))
      await issues('update', { number, title })
    } else await issues('create', { title })
    go('/issues/' + encodeURIComponent(pc) + '/' + encodeURIComponent(project.id))
    return null
  }
  if (intent.action === 'prioritize' || intent.action === 'pause') return turnProposal(device, data, intent)
  const session = await select(data.sessions.filter(s => !intent.agent || s.agent === intent.agent), intent.session, 'title', tr('Qual sessão?'))
  if (intent.action === 'message' && intent.text?.trim()) {
    const proposed = intent.text.trim()
    // Entra depois do que já estava no campo da conversa (aberta ou não), sem apagar o rascunho de lá.
    const review = (text: string) => { sharedToChat.set({ files: [], text, pc, session: session.id }); go(chatPath(pc, session.id)) }
    // Conversa do terminal ou só de histórico não recebe mensagem direto: o texto vai para o campo, e a conversa explica.
    if (sendMode(session) !== 'message') { review(proposed); return null }
    return {
      title: tr('Enviar uma mensagem'), confirm: tr('Enviar'), facts: [[tr('Conversa'), session.title + (online.length > 1 ? ' · ' + data.machine.name : '')]],
      fields: [{ id: 'text', label: tr('Mensagem'), value: proposed, multiline: true }],
      adjust: { label: tr('Revisar na conversa'), run: (values = {}) => review((values.text ?? proposed).trim() || proposed) },
      run: async (values = {}) => {
        const body = (values.text ?? proposed).trim()
        if (!body) throw new Error(tr('Escreva a mensagem.'))
        await request(device, 'message', { session: session.id, text: body, ...spoken })
        void queryClient.invalidateQueries({ queryKey: keys.session(pc, session.id) })
        go(chatPath(pc, session.id))
      },
    }
  }
  go(chatPath(pc, session.id))
  if (intent.action === 'interrupt' && await confirmDialog(tr('Interromper?'), session.title, tr('Interromper'), true)) await request(device, 'interrupt', { session: session.id })
  return null
}
