import { publicUrl, type Reply, type Request } from '../common.ts'
import type { Api } from './ports.ts'

/** Calls POST /host/<pc>/kanban/<action> with the credential the machine already uses to connect to the relay. */
export function relayApi(relay: string, host: string, token: string, request: typeof fetch = fetch): Api {
  const base = publicUrl(relay) + '/host/' + encodeURIComponent(host) + '/kanban/'
  return {
    async call(action, body, key, signal) {
      const timeout = AbortSignal.timeout(action === 'domains' ? 75_000 : 20_000)
      const response = await request(base + action, {
        method: 'POST', body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
      })
      return { status: response.status, body: await response.json() as Reply['body'] }
    },
  }
}

/** Same process as the Kanban: tests and installations without a relay. */
export function localApi(host: string, handle: (host: string, request: Request) => Promise<Reply>): Api {
  return { call: (action, body, key) => handle(host, { method: 'POST', path: '/host/' + host + '/kanban/' + action, token: '', body: JSON.parse(JSON.stringify(body)), requestId: key }) }
}
