import { chmodSync, rmSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import { join } from 'node:path'
import type { DevServer } from '../../shared/dev.ts'
import { HttpError, object } from '../common.ts'
import type { HostContext } from '../modules.ts'
import type { Servers } from './servers.ts'

/** What the terminal may ask. An AI of the same user of the system reaches it too, so the command, the policy and the access are not here. */
export type Asked = { action: 'up' | 'status' | 'logs' | 'down'; folder: string; name?: string; lines?: number }
export type Told = { items?: DevServer[]; lines?: string[]; error?: string }
/** Where a path of a socket still fits: the system takes about a hundred letters. */
export const doorOf = (stateDir: string) => { const path = join(stateDir, 'dev.sock'); return path.length < 100 && process.platform !== 'win32' ? path : undefined }

/** One question to the OTG of this machine. Undefined when it is not on. */
export const knock = (path: string, asked: Asked) => new Promise<Told | undefined>(done => {
  const call = request({ socketPath: path, method: 'POST', path: '/', timeout: 60_000 }, reply => {
    let text = ''
    reply.setEncoding('utf8').on('data', chunk => { text += chunk }).on('end', () => { try { done(JSON.parse(text)) } catch { done({ error: 'O OTG não respondeu direito.' }) } })
  })
  call.once('error', () => done(undefined)).once('timeout', () => call.destroy()).end(JSON.stringify(asked))
})

/** A socket in the folder of the OTG, which only this user opens. */
export function createCliDoor(context: HostContext, servers: Servers) {
  let server: Server | undefined
  async function answer(asked: Partial<Asked>): Promise<Told> {
    const project = typeof asked.folder === 'string' ? servers.projectAt(asked.folder) : undefined, name = asked.name ?? 'web'
    if (!project) throw new HttpError(404, 'Esta pasta não é de nenhum projeto do OTG.')
    if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(name)) throw new HttpError(400, 'Nome de servidor inválido.')
    const own = () => servers.rows().filter(row => row.project === project.id && !row.card), row = own().find(item => item.name === name)
    if (asked.action === 'status') return { items: own().map(servers.view) }
    if (asked.action === 'up') {
      if (context.services.work?.quiet()) throw new HttpError(409, 'A máquina está parando.')
      return { items: [servers.up((row ?? await servers.ensure({ project, name })).id)] }
    }
    if (!row) throw new HttpError(404, 'Este projeto não tem o servidor ' + name + '.')
    if (asked.action === 'down') return { items: [await servers.down(row.id)] }
    if (asked.action === 'logs') return { lines: servers.lines(row.id, Math.min(1000, Math.max(1, Number(asked.lines) || 100))) }
    throw new HttpError(400, 'Ação desconhecida.')
  }
  return {
    open() {
      const path = doorOf(context.stateDir)
      if (!path || server) return
      const made = createServer((asked, reply) => {
        let text = ''
        asked.setEncoding('utf8').on('data', chunk => { text += chunk; if (text.length > 20_000) asked.destroy() }).on('end', () => {
          void (async () => answer(object(JSON.parse(text || '{}'))))().catch((error): Told => ({ error: error instanceof HttpError ? error.message : 'Falha desconhecida.' })).then(said => { reply.setHeader('Content-Type', 'application/json'); reply.end(JSON.stringify(said)) })
        })
      })
      const listen = () => made.listen(path, () => { try { chmodSync(path, 0o600) } catch { /* It closed meanwhile. */ } })
      made.on('error', (error: NodeJS.ErrnoException) => {
        // Left by a service that was killed. One that still answers keeps it.
        if (error.code === 'EADDRINUSE') void knock(path, { action: 'status', folder: '/' }).then(said => { if (!said && server === made) { rmSync(path, { force: true }); made.removeAllListeners('error').on('error', () => {}); listen() } })
      })
      made.unref()
      server = made
      listen()
    },
    close() { const closing = server; server = undefined; closing?.closeAllConnections(); closing?.close() },
  }
}
