import { access, queryClient } from '@/features/auth/access'
import { kanban } from '@/features/kanban/api'
import { actionsFor, canMove, columnLabel, columns, moveBlocked, moveHint } from '@/features/kanban/model'
import { github } from '@/features/projects/github'
import { newSession } from '@/features/sessions/NewSession'
import { agentChoice, initialAgent, pcCapability, pickChoice, resolveAgents, sendMode } from '@/lib/agents'
import { ApiError, request } from '@/lib/api'
import { saved } from '@/lib/store'
import type { Board, Card, Device, Inventory, Session } from '@/lib/types'
import { keys } from '@/live/live'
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
  if (!found.length) throw new Error('Nenhum resultado para o comando.')
  if (found.length === 1) return found[0]!
  const picked = await chooseDialog(title, found.slice(0, 30), item => String(item[key]))
  if (!picked) throw new Error('Seleção cancelada.')
  return picked
}
const inventoryOf = (pc: string) => queryClient.getQueryData<Inventory>(keys.inventory(pc))
/** Ligado é quem respondeu à última consulta: o inventário guardado de um PC que caiu não conta. */
const isOnline = (device: Device) => Boolean(inventoryOf(device.id)) && !queryClient.getQueryState(keys.inventory(device.id))?.error

/** PCs que podem interpretar o comando: o do filtro primeiro, depois os outros ligados com a IA de comandos pronta. */
function interpreters(online: Device[]): Device[] {
  const ready = online.filter(device => pcCapability(inventoryOf(device.id), 'command').ready)
  if (ready.length) return [...ready].sort((a, b) => Number(b.id === pcFilter.get()) - Number(a.id === pcFilter.get()))
  if (!online.length) throw new Error('Nenhum PC ligado para interpretar o comando.')
  throw new Error(pcCapability(inventoryOf(online[0]!.id), 'command').reason || 'O comando por texto não está configurado neste PC.')
}
/** Pede a interpretação ao primeiro PC; se ele acabou de cair ou está sem a IA (503, sem resposta), tenta o seguinte. */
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
    projects: list([...data.flatMap(item => item.projects), ...(board?.projects ?? [])].map(project => project.name)),
    sessions: list(data.flatMap(item => item.sessions).filter(item => !item.archived).sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0)).map(item => item.title)),
    cards: list((board?.cards ?? []).filter(card => card.origin !== 'session' && card.column !== 'delivered').map(cardName)),
  }
}
const IN_PROJECT = ['open_project', 'start', 'issue_create', 'issue_update', 'card_create', 'issue_start', 'card_start', 'card_move']
/** Sem dizer o PC, vale o que tem o projeto ou a conversa citada: quem interpretou a frase é só um deles. */
function owner(online: Device[], first: Device, intent: Intent): Device {
  const look = (device: Device) => { const data = inventoryOf(device.id)!; return IN_PROJECT.includes(intent.action) ? named(data.projects, intent.project, 'name') : named(data.sessions, intent.session, 'title') }
  const all = [first, ...online.filter(device => device.id !== first.id)]
  return all.find(device => look(device).exact.length) ?? all.find(device => look(device).near.length) ?? first
}
/** Programar ou mover um card do Kanban do OTG: sempre uma proposta, nunca na hora. */
async function cardProposal(board: Board, intent: Intent, go: (path: string) => void): Promise<Proposal> {
  const wanted = intent.project?.toLowerCase()
  const pool = board.cards.filter(card => card.origin !== 'session' && card.column !== 'delivered' && (!wanted || [card.project.id, card.project.name].some(name => name.toLowerCase().includes(wanted))))
  const term = String(intent.session ?? '').trim()
  const number = /^#?(\d+)$/.exec(term)?.[1]
  const card = pool.find(item => String(item.number) === number) ?? (await select(pool.map(item => ({ card: item, name: cardName(item) })), term || undefined, 'name', 'Qual card?')).card
  const done = () => { void queryClient.invalidateQueries({ queryKey: ['kanban'] }); go(cardPath(card.id)) }
  const facts: Proposal['facts'] = [['Card', cardName(card)], ['Projeto', card.project.name]]
  if (intent.action === 'card_start') {
    const project = board.projects.find(item => item.id === card.project.id)
    if (!actionsFor(card, project).main.includes('start')) {
      throw new Error(cardName(card) + ' não pode começar agora: ' + (card.column === 'ideas' ? 'está em Ideias. Mova para A fazer primeiro.'
        : card.column !== 'todo' ? 'já está em ' + columnLabel(card.column) + '.' : project?.enabled === false ? 'a automação de ' + card.project.name + ' está desligada.' : 'já está na fila.'))
    }
    return {
      title: 'Programar um card', confirm: 'Programar agora', facts: [...facts, ['Coluna', columnLabel(card.column)]],
      note: 'A IA começa a trabalhar neste card assim que você confirmar.',
      run: async () => { await kanban('cards/' + card.id + '/action', { action: 'start' }); done() },
    }
  }
  const to = await select(columns.filter(column => column.id !== card.column), intent.text, 'label', 'Mover para')
  if (!canMove(card, to.id)) throw new Error(moveBlocked(card, to.id))
  return {
    title: 'Mover um card', confirm: 'Mover card', facts: [...facts, ['De', columnLabel(card.column)], ['Para', to.label]], note: moveHint(card.column, to.id) + '.',
    run: async () => { await kanban('cards/' + card.id + '/move', { column: to.id, version: card.version }); done() },
  }
}

/**
 * Comando em linguagem natural (escrito ou ditado), interpretado pela IA configurada no PC.
 * Abrir uma tela acontece na hora (devolve null). Iniciar uma conversa ou criar um card volta como proposta, para confirmar.
 */
export async function interpret(text: string, go: (path: string) => void): Promise<Proposal | null> {
  const online = access.get().devices.filter(isOnline)
  const board = queryClient.getQueryData<Board>(keys.board)
  const asked = await ask(interpreters(online), text, names(online, board))
  const intent = asked.intent
  let device = asked.device
  if (intent.action === 'unknown') throw new Error('Não entendi o comando. Diga o que quer fazer e em qual projeto.')
  // Os cards são do Kanban do OTG, que o relay guarda: não dependem de escolher PC nem projeto.
  if (board && (intent.action === 'card_start' || intent.action === 'card_move')) return cardProposal(board, intent, go)
  if (intent.machine) {
    const wanted = intent.machine.toLowerCase()
    const chosen = online.find(d => { const machine = inventoryOf(d.id)!.machine; return [machine.id, machine.name].some(n => n.toLowerCase().includes(wanted)) })
    if (!chosen) throw new Error('Nenhum PC ligado com o nome “' + intent.machine + '”.')
    device = chosen
  } else device = owner(online, device, intent)
  const pc = device.id
  const data = inventoryOf(pc)!
  if (intent.action === 'list_pending') { go('/'); return null }
  if (IN_PROJECT.includes(intent.action)) {
    const project = await select(data.projects, intent.project, 'name', 'Qual projeto?')
    if (intent.action === 'open_project') { go('/sessoes?busca=' + encodeURIComponent(project.name)); return null }
    const where = project.name + (online.length > 1 ? ' · ' + data.machine.name : '')
    if (intent.action === 'start') {
      const adjust = () => newSession({ pc, project: project.id, agent: intent.agent, text: intent.text })
      // Sem pedido não há o que iniciar: abre a tela de nova conversa, já no projeto.
      if (!intent.text?.trim()) { adjust(); return null }
      const agents = resolveAgents(data)
      const agent = agents.find(a => a.id === initialAgent(agents, intent.agent ?? saved.get('otg-agent')))
      const choice = agent && agentChoice(agent)
      if (!agent || !choice?.enabled) throw new Error((agent?.name ?? 'O agente') + ': ' + (choice?.reason ?? 'não está disponível neste PC.'))
      // O mesmo modelo e esforço que a pessoa escolheu por último para este agente, como na tela de nova conversa.
      const model = pickChoice(agent.models, saved.get('otg-model/' + agent.id), agent.defaultModel)
      const effort = pickChoice(agent.efforts, saved.get('otg-effort/' + agent.id), agent.defaultEffort)
      const labelOf = (items: { id: string; label: string }[], id: string) => items.find(item => item.id === id)?.label ?? id
      return {
        title: 'Iniciar uma conversa', confirm: 'Iniciar conversa', adjust: { label: 'Ajustar', run: adjust },
        facts: [['Projeto', where], ['Agente', agent.name], ...(model ? [['Modelo', labelOf(agent.models, model)] as [string, string]] : []), ...(effort ? [['Esforço', labelOf(agent.efforts, effort)] as [string, string]] : []), ['Pedido', intent.text.trim()]],
        note: data.settings?.autoCards && data.settings.autoCards !== 'off' ? 'A conversa ganha sozinha um card no Kanban, com um nome dado pela IA.' : undefined,
        run: async () => {
          const result = await request<{ session: Session }>(device, 'start', { project: project.id, agent: agent.id, text: intent.text!.trim(), model: model || undefined, effort: effort || undefined })
          void queryClient.invalidateQueries({ queryKey: keys.inventory(pc) })
          go(chatPath(pc, result.session.id))
        },
      }
    }
    if (intent.action === 'card_create' && board) {
      if (!intent.text?.trim()) throw new Error('Diga o título do card.')
      const target = board.projects.find(p => p.host === pc && p.name === project.name)
      if (!target) throw new Error(project.name + ' ainda não está no Kanban. Ative o projeto em Projetos.')
      const proposed = cardText(intent.text)
      return {
        title: 'Criar um card', confirm: 'Criar card', facts: [['Projeto', where], ['Coluna', 'Ideias']],
        fields: [{ id: 'title', label: 'Título', value: proposed.title, maxLength: 200 }, { id: 'spec', label: 'Descrição', value: proposed.spec, multiline: true }],
        note: 'Nenhuma IA começa a trabalhar agora: o card fica em Ideias até você mover.',
        run: async (values = {}) => {
          const title = (values.title ?? proposed.title).trim(), spec = (values.spec ?? proposed.spec).trim()
          if (!title) throw new Error('Dê um título ao card.')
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
      const item = items.find(i => String(i.number) === number) ?? await select(items, intent.session, 'title', 'Qual issue?')
      newSession({ pc, project: project.id, agent: intent.agent, text: item.title + ' ' + item.url })
      return null
    }
    if (intent.action.startsWith('card_')) {
      const githubBoard = await select((await github<{ items: { number: number; owner: string; title: string }[] }>('boards')).items, undefined, 'title', 'Qual quadro?')
      const place = { board: githubBoard.number, owner: githubBoard.owner }
      if (intent.action === 'card_create') {
        const title = await textDialog({ title: 'Novo card em ' + githubBoard.title, label: 'Título', value: intent.text ?? '', confirm: 'Criar card' })
        if (title) await github('draft', { ...place, title })
        go('/quadro'); return null
      }
      const cards = await github<{ items: { id: string; title: string; content?: { url?: string } }[]; statuses: { id: string; name: string }[] }>('cards', place)
      const item = await select(cards.items, intent.session, 'title', 'Qual card?')
      if (intent.action === 'card_move') {
        const status = await select(cards.statuses, intent.text, 'name', 'Mover para')
        if (await confirmDialog('Mover card?', item.title + ' → ' + status.name, 'Mover')) await github('move', { ...place, item: item.id, status: status.id })
        go('/quadro'); return null
      }
      newSession({ pc, project: project.id, agent: intent.agent, text: (item.title + ' ' + (item.content?.url ?? '')).trim() })
      return null
    }
    const title = await textDialog({ title: (intent.action === 'issue_update' ? 'Renomear issue em ' : 'Nova issue em ') + project.name, label: 'Título', value: intent.text ?? '', confirm: 'Salvar no GitHub' })
    if (!title) return null
    if (intent.action === 'issue_update') {
      const number = Number(String(intent.session ?? '').replace(/^#/, ''))
      if (!Number.isSafeInteger(number) || number < 1) throw new Error('Informe o número da issue.')
      await issues('update', { number, title })
    } else await issues('create', { title })
    go('/issues/' + encodeURIComponent(pc) + '/' + encodeURIComponent(project.id))
    return null
  }
  const session = await select(data.sessions.filter(s => !intent.agent || s.agent === intent.agent), intent.session, 'title', 'Qual sessão?')
  if (intent.action === 'message' && intent.text?.trim()) {
    const proposed = intent.text.trim()
    // Entra depois do que já estava no campo da conversa (aberta ou não), sem apagar o rascunho de lá.
    const review = (text: string) => { sharedToChat.set({ files: [], text, pc, session: session.id }); go(chatPath(pc, session.id)) }
    // Conversa do terminal ou só de histórico não recebe mensagem direto: o texto vai para o campo, e a conversa explica.
    if (sendMode(session) !== 'message') { review(proposed); return null }
    return {
      title: 'Enviar uma mensagem', confirm: 'Enviar', facts: [['Conversa', session.title + (online.length > 1 ? ' · ' + data.machine.name : '')]],
      fields: [{ id: 'text', label: 'Mensagem', value: proposed, multiline: true }],
      adjust: { label: 'Revisar na conversa', run: (values = {}) => review((values.text ?? proposed).trim() || proposed) },
      run: async (values = {}) => {
        const body = (values.text ?? proposed).trim()
        if (!body) throw new Error('Escreva a mensagem.')
        await request(device, 'message', { session: session.id, text: body })
        void queryClient.invalidateQueries({ queryKey: keys.session(pc, session.id) })
        go(chatPath(pc, session.id))
      },
    }
  }
  go(chatPath(pc, session.id))
  if (intent.action === 'interrupt' && await confirmDialog('Interromper?', session.title, 'Interromper', true)) await request(device, 'interrupt', { session: session.id })
  return null
}
