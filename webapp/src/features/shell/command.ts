import { access, queryClient } from '@/features/auth/access'
import { kanban } from '@/features/kanban/api'
import { github } from '@/features/projects/github'
import { newSession } from '@/features/sessions/NewSession'
import { agentChoice, initialAgent, pcCapability, resolveAgents } from '@/lib/agents'
import { request } from '@/lib/api'
import { drafts, saved } from '@/lib/store'
import type { Board, Card, Device, Inventory, Session } from '@/lib/types'
import { keys } from '@/live/live'
import { pcFilter } from '@/live/hooks'
import { cardPath } from '@/components/CardLink'
import { chooseDialog, confirmDialog, textDialog } from './feedback'
import { chatPath } from './nav'

interface Intent { action: string; machine?: string; project?: string; agent?: string; session?: string; text?: string }
/** O que a IA entendeu de um comando que cria ou muda alguma coisa: a tela mostra e só executa depois de confirmado. */
export interface Proposal {
  title: string
  facts: [label: string, value: string][]
  note?: string
  confirm: string
  run(): Promise<void>
  /** Caminho para mudar os detalhes antes de executar. */
  adjust?: { label: string; run(): void }
}

async function select<T extends object>(values: T[], term: string | undefined, key: keyof T, title: string): Promise<T> {
  const wanted = term?.toLowerCase()
  const found = values.filter(item => !wanted || [(item as { id?: unknown }).id, item[key]].some(v => String(v).toLowerCase().includes(wanted)))
  if (!found.length) throw new Error('Nenhum resultado para o comando.')
  if (found.length === 1) return found[0]!
  const picked = await chooseDialog(title, found.slice(0, 30), item => String(item[key]))
  if (!picked) throw new Error('Seleção cancelada.')
  return picked
}
const inventoryOf = (pc: string) => queryClient.getQueryData<Inventory>(keys.inventory(pc))

/** PC que interpreta o comando: o do filtro, senão o primeiro ligado com a IA de comandos pronta. */
function interpreter(online: Device[]): Device {
  const ready = online.filter(device => pcCapability(inventoryOf(device.id), 'command').ready)
  const device = ready.find(d => d.id === pcFilter.get()) ?? ready[0]
  if (device) return device
  if (!online.length) throw new Error('Nenhum PC ligado para interpretar o comando.')
  throw new Error(pcCapability(inventoryOf(online[0]!.id), 'command').reason || 'O comando por texto não está configurado neste PC.')
}

/**
 * Comando em linguagem natural (escrito ou ditado), interpretado pela IA configurada no PC.
 * Abrir uma tela acontece na hora (devolve null). Iniciar uma conversa ou criar um card volta como proposta, para confirmar.
 */
export async function interpret(text: string, go: (path: string) => void): Promise<Proposal | null> {
  const online = access.get().devices.filter(d => inventoryOf(d.id))
  let device = interpreter(online)
  const intent = await request<Intent & Record<string, unknown>>(device, 'command', { text })
  if (intent.machine) {
    const wanted = intent.machine.toLowerCase()
    const named = online.find(d => { const machine = inventoryOf(d.id)!.machine; return [machine.id, machine.name].some(n => n.toLowerCase().includes(wanted)) })
    if (!named) throw new Error('Nenhum PC ligado com o nome “' + intent.machine + '”.')
    device = named
  }
  const pc = device.id
  const data = inventoryOf(pc)!
  if (intent.action === 'unknown') throw new Error('Não entendi o comando. Diga o que quer fazer e em qual projeto.')
  if (intent.action === 'list_pending') { go('/'); return null }
  if (['open_project', 'start', 'issue_create', 'issue_update', 'card_create', 'issue_start', 'card_start', 'card_move'].includes(intent.action)) {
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
      return {
        title: 'Iniciar uma conversa', confirm: 'Iniciar conversa', adjust: { label: 'Ajustar', run: adjust },
        facts: [['Projeto', where], ['Agente', agent.name], ['Pedido', intent.text.trim()]],
        note: data.settings?.autoCards && data.settings.autoCards !== 'off' ? 'A conversa ganha sozinha um card no Kanban, com um nome dado pela IA.' : undefined,
        run: async () => {
          const result = await request<{ session: Session }>(device, 'start', { project: project.id, agent: agent.id, text: intent.text!.trim() })
          void queryClient.invalidateQueries({ queryKey: keys.inventory(pc) })
          go(chatPath(pc, result.session.id))
        },
      }
    }
    const board = queryClient.getQueryData<Board>(keys.board)
    if (intent.action === 'card_create' && board) {
      const title = intent.text?.trim()
      if (!title) throw new Error('Diga o título do card.')
      const target = board.projects.find(p => p.host === pc && p.name === project.name)
      if (!target) throw new Error(project.name + ' ainda não está no Kanban. Ative o projeto em Projetos.')
      return {
        title: 'Criar um card', confirm: 'Criar card', facts: [['Projeto', where], ['Título', title], ['Coluna', 'Ideias']],
        note: 'Nenhuma IA começa a trabalhar agora: o card fica em Ideias até você mover.',
        run: async () => { const { card } = await kanban<{ card: Card }>('cards', { project: target.id, title, column: 'ideas' }); go(cardPath(card.id)) },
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
  if (intent.action === 'message' && intent.text) drafts.set('otg-draft/' + pc + '/' + session.id, intent.text)
  go(chatPath(pc, session.id))
  if (intent.action === 'interrupt' && await confirmDialog('Interromper?', session.title, 'Interromper', true)) await request(device, 'interrupt', { session: session.id })
  return null
}
