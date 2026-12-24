import type { QueryClient } from '@tanstack/react-query'
import { request, rootRequest, sessionExpired } from '@/lib/api'
import { createStore } from '@/lib/store'
import type { Board, Card, CardEvent, Device, HostEvent, Inventory, SessionDetail } from '@/lib/types'
import { EventLink, type LinkState } from './link'
import { addCardEvent, liveCard, mergeSnapshot, normalizeDetail, reduceBoard, reduceInventory, reduceSession } from './reduce'

export const keys = {
  inventory: (pc: string) => ['inventory', pc] as const,
  session: (pc: string, id: string) => ['session', pc, id] as const,
  board: ['kanban', 'board'] as const,
  card: (id: string) => ['kanban', 'card', id] as const,
}
export interface PcStatus { link: LinkState; lastSync: number; error?: string }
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
  /** Diferença entre o relógio do PC e o deste aparelho. */
  skew = 0
  private queries: QueryClient
  private link: EventLink
  private recent = new Recent()
  private listeners = new Set<Listener>()

  constructor(device: Device, queries: QueryClient) {
    this.device = device
    this.queries = queries
    this.link = new EventLink({
      url: device.prefix + '/v1/events', token: device.token,
      onEvents: events => this.apply(events),
      onReset: () => {
        void queries.invalidateQueries({ queryKey: keys.inventory(device.id) })
        void queries.invalidateQueries({ queryKey: ['session', device.id] })
      },
      onState: state => {
        const before = this.status.get()
        this.status.set({ ...before, link: state, ...(state === 'live' ? { error: undefined } : {}) })
        if (state === 'live' && before.error) void queries.invalidateQueries({ queryKey: keys.inventory(device.id) })
        // O fluxo de eventos para de tentar no 401; sem este aviso a tela ficaria em "Nenhum PC conectado".
        if (state === 'unauthorized') sessionExpired(device)
      },
    }).start()
  }
  close() { this.link.close() }
  nudge() { this.link.nudge() }
  on(listener: Listener) { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }

  private apply(events: HostEvent[]) {
    this.recent.push(events)
    this.status.set(current => ({ ...current, lastSync: Date.now() }))
    this.queries.setQueryData<Inventory>(keys.inventory(this.device.id), current => current && events.reduce(reduceInventory, current))
    for (const [key, detail] of this.queries.getQueriesData<SessionDetail>({ queryKey: ['session', this.device.id] })) {
      if (!detail) continue
      const next = fold(detail, events)
      if (next === 'gap') void this.queries.invalidateQueries({ queryKey: key })
      else if (next !== detail) this.queries.setQueryData(key, next)
    }
    for (const event of events) for (const listener of [...this.listeners]) listener(event)
  }

  async fetchInventory(signal?: AbortSignal): Promise<Inventory> {
    this.link.flush()
    const mark = this.recent.mark()
    try {
      const inventory = await request<Inventory>(this.device, 'inventory', undefined, { signal })
      this.link.flush()
      if (typeof inventory.now === 'number') this.skew = inventory.now - Date.now()
      const back = this.status.get().link === 'offline'
      this.status.set(current => ({ link: back ? 'connecting' : current.link, lastSync: Date.now() }))
      if (back) this.link.nudge()
      return this.recent.since(mark, inventory.seq).reduce(reduceInventory, inventory)
    } catch (error) {
      if (!signal?.aborted) this.status.set(current => ({ ...current, error: (error as { status?: number }).status === 503 ? 'PC offline' : (error as Error).message }))
      throw error
    }
  }

  async fetchSession(id: string, signal?: AbortSignal): Promise<SessionDetail> {
    this.link.flush()
    const mark = this.recent.mark()
    const raw = await request<SessionDetail>(this.device, 'sessions/' + encodeURIComponent(id) + '?full=1', undefined, { signal })
    this.link.flush()
    if (typeof raw.now === 'number') this.skew = raw.now - Date.now()
    const detail = mergeSnapshot(this.queries.getQueryData<SessionDetail>(keys.session(this.device.id, id)), normalizeDetail(raw))
    const next = fold(detail, this.recent.since(mark, raw.seq))
    return next === 'gap' ? detail : next
  }
}

/** Kanban: uma conexão só, do relay, para todos os PCs. */
export class KanbanLive {
  readonly status = createStore<LinkState>('connecting')
  private link: EventLink
  private recent = new Recent()
  private device: Device
  constructor(device: Device, queries: QueryClient) {
    this.device = device
    this.link = new EventLink({
      url: '/v1/kanban/events', token: device.token,
      onState: state => { this.status.set(state); if (state === 'unauthorized') sessionExpired({ prefix: '', token: device.token }) },
      onReset: () => void queries.invalidateQueries({ queryKey: ['kanban'] }),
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
    const board = await rootRequest<Board>(this.device, 'kanban/board', undefined, { signal })
    this.link.flush()
    return this.recent.since(mark, board.seq).reduce(reduceBoard, board)
  }
  fetchCard = (id: string, signal?: AbortSignal) => rootRequest<{ card: Card; events: CardEvent[] }>(this.device, 'kanban/cards/' + encodeURIComponent(id), undefined, { signal })
}
