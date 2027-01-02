import type { Capability, Me } from '@/lib/contract'
import { tr } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import type { Detour } from '@/lib/wire'
import { EXAMPLE_TOKEN } from './state'
import { MACHINES, world, type World } from './world'

/**
 * O servidor das máquinas de exemplo, dentro da página. Responde o que as telas leem (GET) com os dados de world.ts, mantém o canal de eventos
 * aberto e calado, e recusa tudo o que mudaria alguma coisa: um pedido de exemplo nunca sai daqui para a rede.
 */
export interface Real { /** A conta de verdade: o exemplo aparece com o nome e o alcance dela. */ me: Me | null | undefined; may(can: Capability): boolean; /** A credencial de verdade, só para o progresso do tutorial. */ token: string; /** Tela estreita: o exemplo menor (world.ts). */ small?: boolean }

export const exampleDevices = (): Device[] => MACHINES.map(({ id, name }) => ({ id, name: tr(name), prefix: '/pc/' + id, token: EXAMPLE_TOKEN, online: true }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
/** Um canal de eventos que abre e não conta nada: os exemplos não mudam sozinhos, e sem evento não há aviso. */
function quiet(signal: AbortSignal | null | undefined) {
  const encoder = new TextEncoder()
  let ping: ReturnType<typeof setInterval> | undefined
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const stop = () => { clearInterval(ping); try { controller.close() } catch { /* já fechado */ } }
      controller.enqueue(encoder.encode('data: ' + JSON.stringify({ type: 'hello', epoch: 'exemplo', seq: 0 }) + '\n\n'))
      ping = setInterval(() => { try { controller.enqueue(encoder.encode(': ping\n\n')) } catch { stop() } }, 15_000)
      if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true })
    },
    cancel() { clearInterval(ping) },
  })
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } })
}

/** O que o exemplo não respondeu (só em desenvolvimento, para quem acrescenta uma tela ao tutorial) e o que ele recusou. */
export const unanswered = new Set<string>(), refused: string[] = []

export function answer(real: Real): Detour {
  let made: World | undefined
  return (url, init) => {
    if (new Headers(init.headers).get('Authorization') !== 'Bearer ' + EXAMPLE_TOKEN) return undefined
    const method = (init.method ?? 'GET').toUpperCase()
    const found = /^(?:\/pc\/([^/]+))?\/v1\/([^?]*)(?:\?(.*))?$/.exec(url)
    const pc = found?.[1] ? decodeURIComponent(found[1]) : '', path = found?.[2] ?? '', query = new URLSearchParams(found?.[3] ?? '')
    // O progresso do tutorial é da pessoa, e é a única coisa que segue para o servidor de verdade.
    if (!pc && path === 'guide') { const headers = new Headers(init.headers); headers.set('Authorization', 'Bearer ' + real.token); return fetch(url, { ...init, headers }) }
    if (method !== 'GET') { refused.push(method + ' ' + path); return Promise.resolve(json({ error: tr('Isto é um exemplo do tutorial: nada foi feito.'), example: true }, 403)) }
    if (path === 'events' || path === 'kanban/events') return Promise.resolve(quiet(init.signal))
    const reply = (made ??= world(real)).read(pc, path, query)
    if (reply === undefined) { if (import.meta.env.DEV) { unanswered.add((pc ? 'pc ' : '') + path); (globalThis as { otgExampleMisses?: Set<string> }).otgExampleMisses = unanswered }; return Promise.resolve(json({ error: tr('O exemplo do tutorial não tem isto.'), example: true }, 404)) }
    return Promise.resolve(json(reply))
  }
}
