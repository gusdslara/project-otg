import type { HostEvent } from '@/lib/types'
import { wire } from '@/lib/wire'
import { parseSse } from './sse'

export type LinkState = 'connecting' | 'live' | 'reconnecting' | 'offline' | 'unsupported' | 'unauthorized'
export interface LinkOptions {
  url: string
  token: string
  onEvents(events: HostEvent[]): void
  /** A época mudou ou o histórico não alcança: buscar tudo de novo. */
  onReset(): void
  /** O fluxo abriu e conta daqui em diante, a partir de "seq". first: é a primeira vez, e o que foi lido antes pode ter perdido o que aconteceu no meio. */
  onOpen?(at: { seq: number; first: boolean }): void
  onState(state: LinkState): void
  /** Sem eventos nem ping por este tempo, a conexão é refeita. */
  silence?: number
  backoff?: (attempt: number) => number
}

/** Conexão de eventos com retomada por seq/epoch. Um item repetido (seq já visto) é ignorado. */
export class EventLink {
  epoch: string | undefined
  seq: number | undefined
  private options: LinkOptions
  private closed = false
  private controller: AbortController | undefined
  private wake: (() => void) | undefined
  private queue: HostEvent[] = []
  private flushTimer: ReturnType<typeof setTimeout> | undefined
  private wasLive = false

  constructor(options: LinkOptions) { this.options = options }

  start() { void this.loop(); return this }
  close() { this.closed = true; this.controller?.abort(); this.wake?.(); clearTimeout(this.flushTimer) }
  /** Tenta já, sem esperar o intervalo (voltou a rede ou a aba). */
  nudge() { this.wake?.() }

  flush = () => {
    clearTimeout(this.flushTimer)
    this.flushTimer = undefined
    if (!this.queue.length) return
    const batch = this.queue
    this.queue = []
    this.options.onEvents(batch)
  }

  receive(event: HostEvent) {
    if (event.type === 'hello') {
      const first = this.epoch === undefined, changed = !first && this.epoch !== event.epoch
      if (this.seq === undefined || changed) this.seq = event.seq
      this.epoch = event.epoch
      if (changed) { this.queue = []; this.options.onReset() }
      this.options.onOpen?.({ seq: event.seq, first })
      return
    }
    if (event.type === 'reset') {
      this.queue = []
      if (typeof event.seq === 'number') this.seq = event.seq
      this.options.onReset()
      return
    }
    // card.live chega sem seq: é só o instante atual, não move o cursor.
    if ('seq' in event && typeof event.seq === 'number') {
      if (this.seq !== undefined && event.seq <= this.seq) return
      this.seq = event.seq
    }
    this.queue.push(event)
    // Rascunhos chegam em rajada: junta por alguns milissegundos para a tela desenhar uma vez só.
    this.flushTimer ??= setTimeout(this.flush, 40)
  }

  private async loop() {
    let attempt = 0
    while (!this.closed) {
      this.options.onState(attempt === 0 && !this.wasLive ? 'connecting' : 'reconnecting')
      const outcome = await this.connect(() => { attempt = 0 })
      this.flush()
      if (this.closed) return
      if (outcome === 'unauthorized') { this.options.onState('unauthorized'); return }
      if (outcome === 'unsupported') this.options.onState('unsupported')
      else if (outcome === 'offline') this.options.onState('offline')
      const delay = outcome === 'unsupported' ? 60_000 : (this.options.backoff ?? backoff)(attempt++)
      await new Promise<void>(resolve => {
        const timer = setTimeout(done, delay)
        function done() { clearTimeout(timer); resolve() }
        this.wake = done
      })
      this.wake = undefined
    }
  }

  private async connect(onLive: () => void): Promise<'dropped' | 'offline' | 'unsupported' | 'unauthorized'> {
    const controller = this.controller = new AbortController()
    let watchdog: ReturnType<typeof setTimeout> | undefined
    const alive = () => { clearTimeout(watchdog); watchdog = setTimeout(() => controller.abort(), this.options.silence ?? 40_000) }
    try {
      alive()
      // v=3 pede os eventos novos (medidas, tarefas, terminal). Um relay ou host antigo ignora o parâmetro.
      const query = '?v=3' + (this.seq === undefined ? '' : '&after=' + this.seq + (this.epoch ? '&epoch=' + encodeURIComponent(this.epoch) : ''))
      const response = await wire(this.options.url + query, {
        headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + this.options.token }, signal: controller.signal, cache: 'no-store',
      })
      if (response.status === 401) return 'unauthorized'
      if (response.status === 404 || response.status === 405 || response.status === 501) return 'unsupported'
      if (response.status === 503) return 'offline'
      if (!response.ok || !response.body || !(response.headers.get('content-type') ?? '').includes('text/event-stream')) return response.ok ? 'unsupported' : 'dropped'
      onLive()
      this.wasLive = true
      this.options.onState('live')
      for await (const item of parseSse(response.body, alive)) {
        let event: HostEvent
        try { event = JSON.parse(item.data) as HostEvent } catch { continue }
        if (event && typeof event.type === 'string') this.receive(event)
      }
      return 'dropped'
    } catch { return 'dropped' }
    finally { clearTimeout(watchdog); controller.abort() }
  }
}

export const backoff = (attempt: number) => Math.min(12_000, 500 * 2 ** attempt) * (1 + Math.random() / 2)
