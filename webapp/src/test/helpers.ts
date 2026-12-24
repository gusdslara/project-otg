import { vi } from 'vitest'
import type { Card, HostEvent, Session, SessionDetail } from '@/lib/types'

export const session = (change: Partial<Session> = {}): Session => ({ id: 's1', project: 'p1', agent: 'claude', title: 'Conversa', status: 'em execução', ...change })
export const detail = (change: Partial<SessionDetail> = {}): SessionDetail => ({ session: session(), messages: [], before: null, running: true, draft: null, activity: null, pending: [], queue: [], ...change })
export const card = (change: Partial<Card> = {}): Card => ({ id: 'c1', number: 1, version: 1, title: 'Card', priority: 'normal', column: 'todo', stage: 'idle', flag: null, position: 1, project: { id: 'p1', name: 'OTG' }, createdAt: 1, updatedAt: 1, ...change })
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Uma resposta text/event-stream que o teste alimenta. */
export function feed() {
  const encoder = new TextEncoder()
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c } })
  return {
    response: new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
    raw: (text: string) => controller.enqueue(encoder.encode(text)),
    send: (event: HostEvent | object) => controller.enqueue(encoder.encode('data: ' + JSON.stringify(event) + '\n\n')),
    close: () => controller.close(),
  }
}
export const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
