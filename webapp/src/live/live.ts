import type { QueryClient } from '@tanstack/react-query'
import type { Aside } from '../../../shared/slash'
import { request, rootRequest, sessionExpired } from '@/lib/api'
import { msg } from '@/lib/i18n'
import { createStore } from '@/lib/store'
import type { HostReply, Machine, MachineAlert, TaskDetail } from '@/lib/contract'
import type { Board, Card, CardEvent, Device, HostEvent, Inventory, SessionDetail } from '@/lib/types'
import type { LiveMetrics } from './machines'
import { EventLink, type LinkState } from './link'
import { addCardEvent, liveCard, mergeSnapshot, normalizeDetail, reduceBoard, reduceInventory, reduceSession } from './reduce'

/** O projeto reservado das conversas gerais, que a máquina manda junto com os de verdade. */
export const GENERAL_PROJECT = 'geral'
export const keys = {
  inventory: (pc: string) => ['inventory', pc] as const,
  session: (pc: string, id: string) => ['session', pc, id] as const,
  /** Perguntas à parte de uma conversa. */
  asides: (pc: string, id: string) => ['asides', pc, id] as const,
  board: ['kanban', 'board'] as const,
  card: (id: string) => ['kanban', 'card', id] as const,
  /** Tudo o que se lê de uma máquina e um evento manda reler: keys.machine(pc, 'units'), 'projects', 'tools', 'alerts', 'desktop', 'layout', 'dev'. */
  machine: (pc: string, what: string) => ['machine', pc, what] as const,
  tasks: (pc: string) => ['tasks', pc] as const,
  task: (pc: string, id: string) => ['tasks', pc, id] as const,
}
export interface PcStatus { link: LinkState; lastSync: number; error?: string }
/** O erro de quando o relay responde que a máquina caiu. Os outros (demora, falha de rede) não dizem isso. */
export const GONE = msg('sem conexão')
type Listener = (event: HostEvent) => void

/** Guarda os eventos recentes para reaplicar os que chegaram enquanto uma leitura estava a caminho. */
class Recent {
  private items: { mark: number; event: HostEvent }[] = []
  private counter = 0
  mark() { return this.counter }
  push(events: HostEvent[]) {
    for (const event of events) this.items.push({ mark: ++this.counter, event })
    if (this.items.length > 2000) this.items = this.items.slice(-1000)
  }
  since(mark: number, seq?: number) {
    return this.items.filter(item => item.mark > mark && !(seq !== undefined && 'seq' in item.event && (item.event.seq ?? 0) <= seq)).map(item => item.event)
  }
}

/**
 * A lista das máquinas vem do relay e não tem número: quando um fluxo abre ou volta, ela é lida de novo, e o que mudou antes disso não espera a
 * releitura de 30 s. Com várias máquinas os fluxos abrem juntos, e uma leitura serve a todas.
 */
const listing = new WeakMap<QueryClient, ReturnType<typeof setTimeout>>()
function relist(queries: QueryClient) {
  clearTimeout(listing.get(queries))
  listing.set(queries, setTimeout(() => void queries.invalidateQueries({ queryKey: ['machines'] }), 60))
}
/** Lida antes de o fluxo abrir: o que aconteceu entre uma coisa e outra não está nela nem vai chegar. */
const missed = (opened: number | undefined, seq: number | undefined) => opened !== undefined && (seq ?? -1) < opened

export function fold(detail: SessionDetail, events: HostEvent[]): SessionDetail | 'gap' {
  let current = detail
  for (const event of events) {
    const next = reduceSession(current, event)
    if (next === 'gap') return 'gap'
    current = next
  }
  return current
}

export class HostLive {
  readonly device: Device
  readonly status = createStore<PcStatus>({ link: 'connecting', lastSync: 0 })
  /** As medidas do último machine.live. Não têm número nem histórico: perder uma não faz falta. */
  readonly live = createStore<LiveMetrics | undefined>(undefined)
  /** Diferença entre o relógio da máquina e o deste aparelho. */
  skew = 0
  private queries: QueryClient
  private link: EventLink
  private recent = new Recent()
  private listeners = new Set<Listener>()
  /** O número em que o fluxo começou a contar. */
  private opened: number | undefined

  constructor(device: Device, queries: QueryClient) {
    this.device = device
    this.queries = queries
    this.link = new EventLink({
      url: device.prefix + '/v1/events', token: device.token,
      onEvents: events => this.apply(events),
      onReset: () => {
        void queries.invalidateQueries({ queryKey: keys.inventory(device.id) })
        void queries.invalidateQueries({ queryKey: ['session', device.id] })
        // A máquina recomeçou e o que ela avisou nesse meio-tempo se perdeu: projetos, unidades, avisos e tarefas são lidos de novo.
        void queries.invalidateQueries({ queryKey: ['machine', device.id] })
        void queries.invalidateQueries({ queryKey: keys.tasks(device.id) })
      },
      onOpen: ({ seq, first }) => {
        relist(queries)
        if (!first) return
        this.opened = seq
        const had = { predicate: ({ state }: { state: { data: unknown } }) => state.data !== undefined }
        if (missed(seq, queries.getQueryData<Inventory>(keys.inventory(device.id))?.seq)) void queries.invalidateQueries({ queryKey: keys.inventory(device.id), ...had })
        for (const [queryKey, detail] of queries.getQueriesData<SessionDetail>({ queryKey: ['session', device.id] })) if (detail && missed(seq, detail.seq)) void queries.invalidateQueries({ queryKey })
        for (const queryKey of [['machine', device.id], keys.tasks(device.id)]) void queries.invalidateQueries({ queryKey, ...had })
      },
      onState: state => {
        const before = this.status.get()
        this.status.set({ ...before, link: state, ...(state === 'live' ? { error: undefined } : {}) })
        if (state === 'live' && before.error) void queries.invalidateQueries({ queryKey: keys.inventory(device.id) })
        // O fluxo de eventos para de tentar no 401; sem este aviso a tela ficaria em "Nenhuma máquina conectada".
        if (state === 'unauthorized') sessionExpired(device)
      },
    }).start()
  }
  close() { this.link.close() }
  nudge() { this.link.nudge() }
  /** O relay contou que a máquina caiu. O fluxo daqui vai só até ele e continua de pé, então quem responde é uma leitura nova. */
  doubt() { const { link, error } = this.status.get(); if (link === 'live' && !error) void this.queries.invalidateQueries({ queryKey: keys.inventory(this.device.id) }) }
  on(listener: Listener) { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }

  private apply(all: HostEvent[]) {
    this.status.set(current => ({ ...current, lastSync: Date.now() }))
    const events = all.filter(event => event.type !== 'machine.live')
    for (const event of all) this.machine(event)
    if (!events.length) return
    this.recent.push(events)
    this.queries.setQueryData<Inventory>(keys.inventory(this.device.id), current => current && events.reduce(reduceInventory, current))
    for (const [key, detail] of this.queries.getQueriesData<SessionDetail>({ queryKey: ['session', this.device.id] })) {
      if (!detail) continue
      const next = fold(detail, events)
      if (next === 'gap') void this.queries.invalidateQueries({ queryKey: key })
      else if (next !== detail) this.queries.setQueryData(key, next)
    }
    for (const event of events) for (const listener of [...this.listeners]) listener(event)
  }

  /** Os eventos da v3 sobre a máquina: as medidas vão para a tela, e o que mudou é relido por quem estiver mostrando. */
  private machine(event: HostEvent) {
    const pc = this.device.id
    const again = (what: string) => void this.queries.invalidateQueries({ queryKey: keys.machine(pc, what) })
    const listed = (change: (machine: Machine) => Machine) => this.queries.setQueriesData<Machine[] | null>({ queryKey: ['machines'] }, list => list && list.map(machine => machine.id === pc ? change(machine) : machine))
    switch (event.type) {
      case 'machine.live': this.live.set({ metrics: event.metrics, projects: event.projects }); break
      // O nome e o papel são os do cadastro no relay: o resto é da máquina.
      case 'machine': listed(machine => ({ ...machine, ...event.machine, id: machine.id, name: machine.name, role: machine.role })); break
      case 'machine.alerts': listed(machine => ({ ...machine, alerts: event.alerts satisfies MachineAlert[] }))
        // A leitura guardada também muda: se a releitura falhar, um aviso resolvido não fica na tela.
        this.queries.setQueryData<HostReply['GET machine']>(keys.machine(pc, 'alerts'), current => current && { ...current, alerts: event.alerts }); again('alerts'); break
      // Quem sabe da parada sozinha é o relay, e cada pessoa lê a parte dela.
      case 'aside': this.queries.setQueryData<Aside[] | null>(keys.asides(pc, event.session), list => list && (list.some(item => item.id === event.aside.id) ? list.map(item => item.id === event.aside.id ? event.aside : item) : [...list, event.aside])); break
      case 'machine.power': relist(this.queries); break
      case 'machine.units': again('units'); break
      case 'projects': again('projects'); break
      case 'tools': again('tools'); break
      case 'always': again('always'); break
      case 'resources': again('resources'); break
      case 'dev': again('dev'); break
      case 'terminal.layout': again('layout'); break
      case 'desktop': this.queries.setQueryData(keys.machine(pc, 'desktop'), { desktop: event.desktop }); break
      case 'task': {
        this.queries.setQueryData<TaskDetail>(keys.task(pc, event.task.id), // O evento traz a tarefa inteira, menos a saída. Sem asks é porque a pergunta acabou.
          current => ({ output: '', ...current, asks: undefined, ...event.task }))
        void this.queries.invalidateQueries({ queryKey: keys.tasks(pc), exact: true })
        break
      }
      case 'task.output': this.queries.setQueryData<TaskDetail>(keys.task(pc, event.id), current => current && { ...current, output: (current.output + event.text).slice(-200_000) })
    }
  }

  /** O fluxo abriu com a leitura a caminho, e ela é de antes: lê mais uma vez. */
  private async after<T extends { seq?: number }>(read: () => Promise<T>): Promise<T> {
    const early = this.opened === undefined, first = await read()
    return early && missed(this.opened, first.seq) ? read() : first
  }

  async fetchInventory(signal?: AbortSignal): Promise<Inventory> {
    this.link.flush()
    const mark = this.recent.mark()
    try {
      const inventory = await this.after(() => request<Inventory>(this.device, 'inventory', undefined, { signal }))
      // As conversas gerais vêm num projeto reservado, que não é uma pasta: nenhuma lista de projetos o mostra.
      inventory.projects = inventory.projects.filter(project => project.id !== GENERAL_PROJECT)
      this.link.flush()
      if (typeof inventory.now === 'number') this.skew = inventory.now - Date.now()
      const back = this.status.get().link === 'offline'
      this.status.set(current => ({ link: back ? 'connecting' : current.link, lastSync: Date.now() }))
      if (back) this.link.nudge()
      return this.recent.since(mark, inventory.seq).reduce(reduceInventory, inventory)
    } catch (error) {
      if (!signal?.aborted) this.status.set(current => ({ ...current, error: (error as { status?: number }).status === 503 ? GONE : (error as Error).message }))
      throw error
    }
  }

  async fetchSession(id: string, signal?: AbortSignal): Promise<SessionDetail> {
    this.link.flush()
    const mark = this.recent.mark()
    const raw = await this.after(() => request<SessionDetail>(this.device, 'sessions/' + encodeURIComponent(id) + '?full=1', undefined, { signal }))
    this.link.flush()
    if (typeof raw.now === 'number') this.skew = raw.now - Date.now()
    const detail = mergeSnapshot(this.queries.getQueryData<SessionDetail>(keys.session(this.device.id, id)), normalizeDetail(raw))
    const next = fold(detail, this.recent.since(mark, raw.seq))
    return next === 'gap' ? detail : next
  }
}

/** Kanban: uma conexão só, do relay, para todas as máquinas. */
export class KanbanLive {
  readonly status = createStore<LinkState>('connecting')
  private link: EventLink
  private recent = new Recent()
  private opened: number | undefined
  private device: Device
  constructor(device: Device, queries: QueryClient) {
    this.device = device
    this.link = new EventLink({
      url: '/v1/kanban/events', token: device.token,
      onState: state => { this.status.set(state); if (state === 'unauthorized') sessionExpired({ prefix: '', token: device.token }) },
      onReset: () => void queries.invalidateQueries({ queryKey: ['kanban'] }),
      onOpen: ({ seq, first }) => {
        if (!first) return
        this.opened = seq
        if (missed(seq, queries.getQueryData<Board>(keys.board)?.seq)) void queries.invalidateQueries({ queryKey: ['kanban'], predicate: ({ state }) => state.data !== undefined })
      },
      onEvents: events => {
        this.recent.push(events)
        queries.setQueryData<Board>(keys.board, current => current && events.reduce(reduceBoard, current))
        for (const event of events) {
          if (event.type === 'card') {
            const open = queries.getQueryData<{ card: Card; events: CardEvent[] }>(keys.card(event.card.id))
            if (open) queries.setQueryData(keys.card(event.card.id), { ...open, card: { ...open.card, ...event.card } })
            // O evento é um resumo, sem a descrição: numa versão nova o card aberto é lido de novo.
            if (open && open.card.version !== event.card.version) void queries.invalidateQueries({ queryKey: keys.card(event.card.id) })
          }
          if (event.type === 'card.event') queries.setQueryData<{ card: Card; events: CardEvent[] }>(keys.card(event.card), c => c && { ...c, events: addCardEvent(c.events, event.event) })
          if (event.type === 'card.live') queries.setQueryData<{ card: Card; events: CardEvent[] }>(keys.card(event.card), c => c && { ...c, card: liveCard(c.card, event) })
        }
      },
    }).start()
  }
  close() { this.link.close() }
  nudge() { this.link.nudge() }
  async fetchBoard(signal?: AbortSignal): Promise<Board> {
    this.link.flush()
    const mark = this.recent.mark()
    const early = this.opened === undefined
    let board = await rootRequest<Board>(this.device, 'kanban/board', undefined, { signal })
    if (early && missed(this.opened, board.seq)) board = await rootRequest<Board>(this.device, 'kanban/board', undefined, { signal })
    this.link.flush()
    return this.recent.since(mark, board.seq).reduce(reduceBoard, board)
  }
  fetchCard = (id: string, signal?: AbortSignal) => rootRequest<{ card: Card; events: CardEvent[] }>(this.device, 'kanban/cards/' + encodeURIComponent(id), undefined, { signal })
}
