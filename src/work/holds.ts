import { randomUUID } from 'node:crypto'
import { chmodSync, rmSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import { join } from 'node:path'
import type { Busy } from '../../shared/work.ts'
import { HttpError, object, type Data } from '../common.ts'
import type { HostContext } from '../modules.ts'
import type { Signal } from './signal.ts'
import { givesUp } from './stopping.ts'

/** "Manter ligada" asked at the terminal, by a person or by an AI of the same user of the system. It only holds: neither here nor in the command is there a way to stop anything. */
export type HoldAsked = { action: 'hold'; ms: number; note?: string } | { action: 'during'; command: string } | { action: 'list' }
export type HoldTold = { id?: string; until?: number; items?: Hold[]; error?: string }
export interface Hold { id: string; at: number; until: number; note?: string; /** It lasts while this program runs. */ command?: string }

export const HOLD_LIMIT = 24 * 3_600_000
const KEPT = 'work.holds', MANY = 20
/** Where a path of a socket still fits: the system takes about a hundred letters. */
export const holdDoor = (stateDir: string) => { const path = join(stateDir, 'work.sock'); return path.length < 100 && process.platform !== 'win32' ? path : undefined }

const words = (value: unknown, most: number) => typeof value === 'string' && value.trim() ? value.replace(/\p{Cc}+/gu, ' ').trim().slice(0, most) : undefined

export function createHolds(context: HostContext) {
  let all: Hold[] = [], server: Server | undefined
  const during = new Map<string, () => void>()
  // Whoever ran a command with it asks again as soon as this service is back, and another start of the machine has no such command.
  try { all = (JSON.parse(String(context.db.prepare('SELECT value FROM settings WHERE name = ?').get(KEPT)?.value)) as Hold[]).filter(item => typeof item?.id === 'string' && Number.isFinite(item.until) && !item.command) } catch { /* Nobody asked yet. */ }

  /** A clock that went forward and back does not make one last longer than somebody may ask for. */
  const live = () => { const now = Date.now(); return all.filter(({ until }) => until > now && until <= now + HOLD_LIMIT) }
  function keep(next: Hold[]) {
    all = next
    context.db.prepare('INSERT OR REPLACE INTO settings(name, value) VALUES (?, ?)').run(KEPT, JSON.stringify(all.filter(({ command }) => !command)))
  }
  function add(hold: Omit<Hold, 'id' | 'at'>): Hold {
    if (live().length >= MANY) throw new HttpError(409, 'Já há pedidos demais para manter esta máquina ligada.')
    const made = { id: randomUUID(), at: Date.now(), ...hold }
    keep([...live(), made])
    return made
  }
  function drop(id: string): boolean {
    if (!live().some(item => item.id === id)) return false
    keep(live().filter(item => item.id !== id))
    during.get(id)?.()
    return true
  }
  const signal: Signal = {
    failed: { text: 'Não deu para conferir quem pediu no terminal para a máquina ficar ligada.' },
    read: () => live().map(({ id, at, until, note, command }): Busy => ({
      kind: 'hold', id, project: null, since: at, ...(command ? {} : { until }),
      what: command ? { text: 'Mantida ligada pelo terminal enquanto roda {{command}}', params: { command } } : note ? { text: 'Mantida ligada pelo terminal: {{note}}', params: { note } } : { text: 'Mantida ligada pelo terminal' },
    })),
  }

  /** Whoever asks for the machine to stay on is somebody: a stop by lack of use ends here, as with any request of the panel. The one that a person asked for, and the one that was already sent to the provider, go on. */
  function stay() {
    givesUp.get(context.services)?.()
    if (context.services.work?.quiet()) throw new HttpError(409, 'A máquina está parando.')
  }
  function answer(asked: Data): HoldTold {
    if (asked.action === 'list') return { items: live() }
    if (asked.action !== 'hold') throw new HttpError(400, 'Ação desconhecida.')
    const ms = Number(asked.ms), note = words(asked.note, 80)
    if (!(ms >= 60_000 && ms <= HOLD_LIMIT)) throw new HttpError(400, 'Diga por quanto tempo, de 1 minuto a 24 horas.')
    stay()
    const { id, until } = add({ until: Date.now() + Math.round(ms), ...(note ? { note } : {}) })
    return { id, until }
  }
  return {
    signal, drop,
    open() {
      const path = holdDoor(context.stateDir)
      if (!path || server) return
      const made = createServer((asked, reply) => {
        let text = ''
        asked.setEncoding('utf8').on('data', chunk => { text += chunk; if (text.length > 4000) asked.destroy() }).on('end', () => {
          reply.setHeader('Content-Type', 'application/json')
          try {
            const data = object(JSON.parse(text || '{}'))
            if (data.action !== 'during') { reply.end(JSON.stringify(answer(data))); return }
            stay()
            // It lasts as long as this connection, so a command that is killed does not leave the machine on forever.
            const { id, until } = add({ until: Date.now() + HOLD_LIMIT, command: words(data.command, 40) ?? '?' })
            during.set(id, () => { during.delete(id); reply.end() })
            reply.once('close', () => { during.delete(id); drop(id) })
            reply.write(JSON.stringify({ id, until }) + '\n')
          } catch (error) { reply.end(JSON.stringify({ error: error instanceof HttpError ? error.message : 'Falha desconhecida.' })) }
        })
      })
      const listen = () => made.listen(path, () => { try { chmodSync(path, 0o600) } catch { /* It closed meanwhile. */ } })
      made.on('error', (error: NodeJS.ErrnoException) => {
        // Left by a service that was killed. One that still answers keeps it.
        if (error.code === 'EADDRINUSE') void askHold(path, { action: 'list' }).then(said => { if (!said && server === made) { rmSync(path, { force: true }); made.removeAllListeners('error').on('error', () => {}); listen() } })
      })
      made.unref()
      server = made
      listen()
    },
    close() { const closing = server; server = undefined; closing?.closeAllConnections(); closing?.close() },
  }
}
export type Holds = ReturnType<typeof createHolds>

/** One question to the OTG of this machine. Undefined when it is not on. */
export const askHold = (path: string, asked: HoldAsked) => new Promise<HoldTold | undefined>(done => {
  const call = request({ socketPath: path, method: 'POST', path: '/', timeout: 20_000 }, reply => {
    let text = ''
    reply.setEncoding('utf8').on('data', chunk => { text += chunk }).on('end', () => { try { done(JSON.parse(text)) } catch { done({ error: 'O OTG não respondeu direito.' }) } })
  })
  call.once('error', () => done(undefined)).once('timeout', () => call.destroy()).end(JSON.stringify(asked))
})
/** Holds the machine while it is not ended. told: what the OTG answered, once; gone: it is not on, or it let go. */
export function holdDuring(path: string, command: string, told: (said: HoldTold) => void, gone: () => void): () => void {
  let over = false
  const end = () => { if (!over) { over = true; gone() } }
  const call = request({ socketPath: path, method: 'POST', path: '/' }, reply => {
    let text = ''
    const say = (line: string) => { try { told(JSON.parse(line)) } catch { /* As if it had said nothing. */ } }
    reply.setEncoding('utf8').on('data', chunk => { text += chunk; const at = text.indexOf('\n'); if (at >= 0) { say(text.slice(0, at)); text = '' } })
      .on('end', () => { if (text) say(text); end() }).once('error', end).once('close', end)
  })
  call.once('error', end).end(JSON.stringify({ action: 'during', command }))
  return () => { over = true; call.destroy() }
}
