import type { IncomingMessage, Server as HttpServer } from 'node:http'
import type { Server as HttpsServer } from 'node:https'
import type { Duplex } from 'node:stream'

export type Upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => void

export function refuseUpgrade(socket: Duplex, status: number, message: string) {
  if (!socket.writable || socket.destroyed) return void socket.destroy()
  socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`)
}

/** The only listener of "upgrade" of a server: each path has one owner, and a path nobody asked for is closed with 404. */
export function routeUpgrades(server: HttpServer | HttpsServer, routes: Record<string, Upgrade>) {
  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Without this, a client that leaves in the middle of the greeting would take the whole service down.
    socket.on('error', () => socket.destroy())
    let path: string
    try { path = new URL(request.url ?? '/', 'http://otg.invalid').pathname } catch { return refuseUpgrade(socket, 400, 'Bad Request') }
    const owner = Object.hasOwn(routes, path) ? routes[path] : undefined
    if (!owner) return refuseUpgrade(socket, 404, 'Not Found')
    try { owner(request, socket, head) } catch (error) {
      console.error('Canal:', error instanceof Error ? error.name : 'erro desconhecido')
      refuseUpgrade(socket, 500, 'Internal Server Error')
    }
  })
}
