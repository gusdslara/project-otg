import { isAsleep } from '@/features/cloud/moment'
import { heard } from '@/lib/heard'
import { msg, tr } from '@/lib/i18n'
import { cardSituation } from '@/lib/situations'
import { clock } from '@/lib/time'
import type { Board, Card, KanbanProject, Situation } from '@/lib/types'
import type { MachineView } from '@/live/machines'
import { holding, sortCards, waitLine } from './model'

/** moving: a IA trabalha; line: segue sozinho; you: espera uma pessoa; stopped: algo o segura; over: não há card para pegar. */
export type Pace = 'moving' | 'line' | 'you' | 'stopped' | 'over'
/** O retrato de um projeto em uma linha: se anda e, quando não, por quê e onde se resolve. */
export interface Standing { pace: Pace; text: string; go?: { label: string; to: string }; /** Parado pela automação desligada: dá para ligar ali mesmo. */ off?: true }
export const paces: Record<Pace, string> = { moving: msg('Andando'), line: msg('Na fila'), you: msg('Espera você'), stopped: msg('Parado'), over: msg('Fila vazia') }
/** Primeiro o que depende de alguém. */
const order: Pace[] = ['stopped', 'you', 'moving', 'line', 'over']

/** O endereço do quadro só com este projeto; open abre os ajustes dele ou um card novo. */
export const boardOf = (id: string, open?: 'ajustes' | 'novo') => '/kanban?projeto=' + encodeURIComponent(id) + (open ? '&' + open + '=' + (open === 'novo' ? '1' : encodeURIComponent(id)) : '')
/**
 * Até quando a fila espera o limite de uso achado por um card de outro projeto, pela conta do servidor (limits e limited, em src/kanban): ele vale
 * para a máquina, o agente e o modelo, e só segura o que começaria sozinho. Se um card da fila usa outra IA, a fila anda e não há o que esperar.
 */
function limitOf(project: KanbanProject, queued: Card[], all: Card[], now: number): number | undefined {
  const limits = all.flatMap(card => card.hold === 'quota' && (card.retryAt ?? 0) > now && !card.archivedAt && card.project.host === project.host ? [{ who: card.column === 'review' ? card.reviewer : card.coder, at: card.retryAt! }] : [])
  const ends = queued.map(card => {
    // Um relay antigo não diz se alguém mandou começar já: lá, só o ajuste do projeto fazia um card esperar a vez.
    const needs = card.column === 'todo' && (card.release === undefined ? project.autoStart : card.release === 'turn') ? card.coder : card.column === 'ready' ? card.reviewer : undefined
    return Math.max(0, ...limits.filter(({ who }) => who && needs && who.agent === needs.agent && (who.model ?? null) === (needs.model ?? null)).map(limit => limit.at))
  })
  return Math.min(...ends) || undefined
}
const waits = (card: Card) => card.origin !== 'session' && card.column !== 'ideas' && card.column !== 'delivered'

/**
 * Só do que o quadro e a lista de máquinas já dizem. A ordem é a do que segura mais: a parada geral e a máquina seguram o projeto inteiro,
 * a pergunta de um card não segura os outros. Um card de conversa conta quando trabalha ou espera resposta: a fila não é dele.
 */
export function standingOf(project: KanbanProject, cards: Card[], controls: Board['controls'], machine?: Pick<MachineView, 'name' | 'state' | 'power'>, now = Date.now()): Standing {
  const mine = sortCards(cards.filter(card => card.project.id === project.id && !card.archivedAt)), board = mine.filter(waits)
  const are = (list: Card[], ...situations: Situation[]) => list.filter(card => situations.includes(cardSituation(card)))
  const settings = { label: tr('Configurar'), to: boardOf(project.id, 'ajustes') }
  const at = (card: Card, label = tr('Abrir o card')) => ({ label, to: '/kanban/' + encodeURIComponent(card.id) })
  if (controls.paused) return { pace: 'stopped', text: tr('A automação está parada em todos os projetos.'), go: { label: tr('Abrir o Kanban'), to: '/kanban' } }
  const working = are(mine, 'working')
  const off = project.enabled ? '' : project.pausedReason ? heard(project.pausedReason) : tr('A automação deste projeto está desligada: a IA não pega cards dele.')
  // Uma conversa anda mesmo com a automação desligada: as duas coisas são ditas.
  if (working.length) return { pace: 'moving', text: [tr('A IA trabalha em {{count}} cards.', { count: working.length }), off].filter(Boolean).join(' '), ...(off ? { go: settings, off: true } : {}) }
  if (board.length && machine && (machine.state === 'offline' || isAsleep(machine))) return { pace: 'stopped', text: isAsleep(machine) ? tr('{{machine}} não está ligada agora.', { machine: machine.name }) : tr('{{machine}} está sem conexão.', { machine: machine.name }), ...(project.host ? { go: { label: tr('Ver a máquina'), to: '/maquinas/' + encodeURIComponent(project.host) } } : {}) }
  if (off) return { pace: 'stopped', text: off, go: settings, off: true }
  if (project.available === false && board.length) return { pace: 'stopped', text: tr('A pasta deste projeto não pode ser lida nesta máquina.') }
  // Com um pedido aberto a conversa continua com a vez dela na pasta: nada mais começa até a resposta.
  const answers = are(mine, 'permission', 'question'), asking = answers.filter(card => card.hold === 'pending' && card.origin !== 'session')
  const answer = (list: Card[]): Standing => ({ pace: 'you', text: list.length > 1 ? tr('{{count}} cards esperam a sua resposta.', { count: list.length }) : tr('O card #{{number}} espera a sua resposta.', { number: list[0]!.number }), go: at(list[0]!, tr('Responder')) })
  if (asking.length) return answer(asking)
  const limit = board.filter(card => card.hold === 'quota' && (card.retryAt ?? 0) > now).sort((a, b) => a.retryAt! - b.retryAt!)[0]
  const line = are(board, 'queued'), queued = line.filter(card => !holding(card)), until = limit?.retryAt ?? (queued.length ? limitOf(project, queued, cards, now) : undefined)
  if (until) return { pace: 'line', text: tr('A IA chegou ao limite de uso. A fila continua sozinha às {{time}}.', { time: clock(until) }) }
  if (queued.length) return { pace: 'line', text: tr('{{count}} cards na fila: a IA pega o próximo sozinha.', { count: line.length }) }
  // Só sobrou quem espera outro card: o que segura todos é o que não está, ele mesmo, esperando a vez.
  const stuck = line.find(card => !line.some(other => other.id === holding(card)!.id)), before = stuck && holding(stuck)
  if (before) {
    const text = tr('{{count}} cards esperam a vez.', { count: line.length }) + ' ' + waitLine(before), moving = before.situation === 'working' || before.situation === 'queued'
    return { pace: moving ? 'line' : before.situation === 'paused' || before.situation === 'offline' ? 'stopped' : 'you', text, ...(before.title === null ? {} : { go: { label: tr('Abrir o card'), to: '/kanban/' + encodeURIComponent(before.id) } }) }
  }
  if (answers.length) return answer(answers)
  const one = (situations: Situation[], pace: Pace, say: (number: number) => string): Standing | undefined => { const [card] = are(board, ...situations); return card && { pace, text: say(card.number), go: at(card) } }
  const held = one(['blocked', 'error', 'interrupted', 'offline'], 'you', number => tr('O card #{{number}} parou e precisa de uma decisão sua.', { number }))
    ?? one(['publish'], 'you', number => tr('O card #{{number}} espera você publicar.', { number }))
    ?? one(['review'], 'you', number => tr('O card #{{number}} espera a sua review.', { number }))
    ?? one(['paused'], 'stopped', number => tr('O card #{{number}} está pausado.', { number }))
  if (held) return held
  const todo = board.filter(card => card.column === 'todo')
  if (todo.length) return { pace: 'you', text: tr('{{count}} cards em A fazer esperam você liberar. “Pegar cards sozinha” está desligado.', { count: todo.length }), go: settings }
  return { pace: 'over', text: tr('A fila acabou: não há card em A fazer.'), go: { label: tr('Novo card'), to: boardOf(project.id, 'novo') } }
}

export interface ProjectStanding { project: KanbanProject; standing: Standing }
/** Os projetos que a automação toca: os ligados e os que têm card do quadro em aberto. Os outros não estão parados, só não usam a fila. */
export function standings({ projects, cards, controls }: Board, machines: Pick<MachineView, 'id' | 'name' | 'state' | 'power'>[]): ProjectStanding[] {
  return projects.filter(project => project.enabled || cards.some(card => card.project.id === project.id && waits(card)))
    .map(project => ({ project, standing: standingOf(project, cards, controls, machines.find(machine => machine.id === project.host)) }))
    .sort((a, b) => order.indexOf(a.standing.pace) - order.indexOf(b.standing.pace) || a.project.name.localeCompare(b.project.name))
}
