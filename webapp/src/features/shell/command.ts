import { access, queryClient } from '@/features/auth/access'
import { github } from '@/features/projects/github'
import { newSession } from '@/features/sessions/NewSession'
import { request } from '@/lib/api'
import { drafts } from '@/lib/store'
import type { Inventory } from '@/lib/types'
import { keys } from '@/live/live'
import { pcFilter } from '@/live/hooks'
import { chooseDialog, confirmDialog, textDialog } from './feedback'
import { chatPath } from './nav'

interface Intent { action: string; machine?: string; project?: string; agent?: string; session?: string; text?: string }

async function select<T extends object>(values: T[], term: string | undefined, key: keyof T, title: string): Promise<T> {
  const wanted = term?.toLowerCase()
  const found = values.filter(item => !wanted || [(item as { id?: unknown }).id, item[key]].some(v => String(v).toLowerCase().includes(wanted)))
  if (!found.length) throw new Error('Nenhum resultado para o comando.')
  if (found.length === 1) return found[0]!
  const picked = await chooseDialog(title, found.slice(0, 30), item => String(item[key]))
  if (!picked) throw new Error('Seleção cancelada.')
  return picked
}

/** Comando em linguagem natural (texto ou ditado do teclado), interpretado pela IA configurada no PC. */
export async function runCommand(initial: string, go: (path: string) => void) {
  const text = await textDialog({ title: 'Comando rápido', label: 'O que você quer fazer?', value: initial, multiline: true, confirm: 'Interpretar',
    hint: 'Ex.: “abrir o Project OTG”, “iniciar Codex no site com: corrigir o menu”. Você pode usar o ditado do teclado.' })
  if (!text) return
  const online = access.get().devices.filter(d => queryClient.getQueryData(keys.inventory(d.id)))
  let device = online.find(d => d.id === pcFilter.get()) ?? online[0]
  if (!device) throw new Error('Nenhum PC online.')
  const intent = await request<Intent & Record<string, unknown>>(device, 'command', { text })
  const nameOf = (id: string) => queryClient.getQueryData<Inventory>(keys.inventory(id))!.machine
  if (intent.machine) {
    const wanted = intent.machine.toLowerCase()
    device = online.find(d => [nameOf(d.id).id, nameOf(d.id).name].some(n => n.toLowerCase().includes(wanted)))
    if (!device) throw new Error('Nenhum PC online com o nome “' + intent.machine + '”.')
  }
  const pc = device.id
  const data = queryClient.getQueryData<Inventory>(keys.inventory(pc))!
  if (intent.action === 'unknown') throw new Error('Comando não identificado.')
  if (intent.action === 'list_pending') return go('/')
  if (['open_project', 'start', 'issue_create', 'issue_update', 'card_create', 'issue_start', 'card_start', 'card_move'].includes(intent.action)) {
    const project = await select(data.projects, intent.project, 'name', 'Qual projeto?')
    if (intent.action === 'open_project') return go('/sessoes?busca=' + encodeURIComponent(project.name))
    if (intent.action === 'start') return newSession({ pc, project: project.id, agent: intent.agent, text: intent.text })
    const issues = <T>(action: string, args: object = {}) => github<T>(action, { project: project.id, ...args }, device)
    if (intent.action === 'issue_start') {
      const { items } = await issues<{ items: { number: number; title: string; url: string }[] }>('issues')
      const number = String(intent.session ?? '').replace(/^#/, '')
      const item = items.find(i => String(i.number) === number) ?? await select(items, intent.session, 'title', 'Qual issue?')
      return newSession({ pc, project: project.id, agent: intent.agent, text: item.title + ' ' + item.url })
    }
    if (intent.action.startsWith('card_')) {
      const board = await select((await github<{ items: { number: number; owner: string; title: string }[] }>('boards')).items, undefined, 'title', 'Qual quadro?')
      const where = { board: board.number, owner: board.owner }
      if (intent.action === 'card_create') {
        const title = await textDialog({ title: 'Novo card em ' + board.title, label: 'Título', value: intent.text ?? '', confirm: 'Criar card' })
        if (title) await github('draft', { ...where, title })
        return go('/quadro')
      }
      const cards = await github<{ items: { id: string; title: string; content?: { url?: string } }[]; statuses: { id: string; name: string }[] }>('cards', where)
      const item = await select(cards.items, intent.session, 'title', 'Qual card?')
      if (intent.action === 'card_move') {
        const status = await select(cards.statuses, intent.text, 'name', 'Mover para')
        if (await confirmDialog('Mover card?', item.title + ' → ' + status.name, 'Mover')) await github('move', { ...where, item: item.id, status: status.id })
        return go('/quadro')
      }
      return newSession({ pc, project: project.id, agent: intent.agent, text: (item.title + ' ' + (item.content?.url ?? '')).trim() })
    }
    const title = await textDialog({ title: (intent.action === 'issue_update' ? 'Renomear issue em ' : 'Nova issue em ') + project.name, label: 'Título', value: intent.text ?? '', confirm: 'Salvar no GitHub' })
    if (!title) return
    if (intent.action === 'issue_update') {
      const number = Number(String(intent.session ?? '').replace(/^#/, ''))
      if (!Number.isSafeInteger(number) || number < 1) throw new Error('Informe o número da issue.')
      await issues('update', { number, title })
    } else await issues('create', { title })
    return go('/issues/' + encodeURIComponent(pc) + '/' + encodeURIComponent(project.id))
  }
  const session = await select(data.sessions.filter(s => !intent.agent || s.agent === intent.agent), intent.session, 'title', 'Qual sessão?')
  if (intent.action === 'message' && intent.text) drafts.set('otg-draft/' + pc + '/' + session.id, intent.text)
  go(chatPath(pc, session.id))
  if (intent.action === 'interrupt' && await confirmDialog('Interromper?', session.title, 'Interromper', true)) await request(device, 'interrupt', { session: session.id })
}
