import { randomUUID } from 'node:crypto'
import type { Data, Reply } from './common.ts'

export type Item = { seq: number; type: string; at: number } & Data

const MAX_ITEMS = 4000
const MAX_BYTES = 8 * 1024 * 1024

/** Ordered events of one source, with a bounded history so a client can resume from the last one it saw. */
export class EventHub {
  epoch: string
  seq = 0
  private items: { item: Item; size: number }[] = []
  private bytes = 0
  private listeners = new Set<(item: Item | null) => void>()
  private passing = new Set<(event: Data) => void>()

  constructor(epoch: string = randomUUID()) { this.epoch = epoch }

  publish(type: string, data: Data = {}): Item {
    const item = { ...data, seq: this.seq + 1, type, at: Date.now() } as Item
    this.accept(item)
    return item
  }

  /** Keeps the number given by the source; repeated items are ignored. Says whether the item is new. */
  accept(item: Item): boolean {
    if (item.seq <= this.seq) return false
    this.seq = item.seq
    const size = JSON.stringify(item).length
    this.items.push({ item, size })
    this.bytes += size
    while (this.items.length > MAX_ITEMS || (this.bytes > MAX_BYTES && this.items.length > 1)) this.bytes -= this.items.shift()!.size
    for (const listener of [...this.listeners]) listener(item)
    return true
  }

  /** The source restarted: older numbers mean nothing now. */
  restart(epoch: string, seq = 0) {
    this.epoch = epoch
    this.seq = seq
    this.items = []
    this.bytes = 0
    for (const listener of [...this.listeners]) listener(null)
  }

  /** Items after a number, or undefined when the history no longer reaches it. */
  since(after: number, limit = Infinity): Item[] | undefined {
    if (after > this.seq) return undefined
    if (after === this.seq) return []
    const first = this.items[0]?.item.seq
    if (first === undefined || first > after + 1) return undefined
    const result: Item[] = []
    for (const { item } of this.items) {
      if (result.length >= limit) break
      if (item.seq > after) result.push(item)
    }
    return result
  }

  subscribe(listener: (item: Item | null) => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Tells who is listening now. It has no number and is not kept: missing one does no harm. */
  live(event: Data) { for (const listener of [...this.passing]) listener(event) }

  onLive(listener: (event: Data) => void) {
    this.passing.add(listener)
    return () => { this.passing.delete(listener) }
  }

  get listening() { return this.listeners.size }
}

const frame = (data: Data, seq?: number) => (seq === undefined ? '' : 'id: ' + seq + '\n') + 'data: ' + JSON.stringify(data) + '\n\n'

/** What one client sees of an event: nothing, all of it, or the part given back. */
export type View = (item: Data) => boolean | Data

/**
 * Server-sent events for one client. `allowed` is checked again on every ping, so a revoked device is cut off; `cut` receives the function
 * that ends the stream right away, and gives back the one that forgets it.
 */
export function eventStream(hub: EventHub, query: Record<string, string> = {}, allowed: () => boolean = () => true, change: () => void = () => {}, view: View = () => true,
  cut: (end: () => void) => () => void = () => () => {}): Reply {
  const seen = (item: Data): Data | undefined => { const part = view(item); return part === true ? item : part || undefined }
  return {
    status: 200,
    body: {},
    stream: (write, signal) => new Promise<void>(resolve => {
      let sent = 0
      let ended = false
      const greet = () => { write(frame({ type: 'hello', epoch: hub.epoch, seq: hub.seq })) }
      const known = query.epoch === hub.epoch && /^\d{1,15}$/.test(query.after ?? '') ? hub.since(Number(query.after)) : undefined
      greet()
      if (known) {
        for (const item of known) { const part = seen(item); if (part) write(frame(part, item.seq)) }
      } else if (query.epoch) write(frame({ type: 'reset' }))
      sent = hub.seq
      const stop = hub.subscribe(item => {
        if (!item) { greet(); write(frame({ type: 'reset' })); sent = hub.seq; return }
        if (item.seq <= sent) return
        sent = item.seq
        const part = seen(item)
        // A client that cannot keep up reconnects and resumes from its last number.
        if (part && !write(frame(part, item.seq))) end()
      })
      const stopLive = hub.onLive(event => { const part = seen(event); if (part && !write(frame(part))) end() })
      const forget = cut(() => end())
      const ping = setInterval(() => { if (!allowed()) end(); else write(': ping\n\n') }, 15_000)
      function end() {
        if (ended) return
        ended = true
        clearInterval(ping)
        stop()
        stopLive()
        forget()
        signal.removeEventListener('abort', end)
        change()
        resolve()
      }
      signal.addEventListener('abort', end, { once: true })
      change()
      if (signal.aborted) end()
    }),
  }
}
