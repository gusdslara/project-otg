import { createConnection, createServer } from 'node:net'
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { request } from 'node:http'
import { run } from '../system/exec.ts'

/** Between the ports people choose by hand and the ones the system lends to who asks for any. */
export const PORTS = { first: 24_000, last: 24_999 }
const TABLES = ['/proc/net/tcp', '/proc/net/tcp6'], LISTEN = '0A'

/** This machine only: 127.x.x.x, also inside IPv6, or ::1. The system writes each group of four bytes backwards. */
const LOOPBACK = /^(?:(?:0{16}FFFF0000)?[0-9A-F]{6}7F|0{24}01000000)$/, EVERYWHERE = /^0+$/, ITSELF = /^(?:0{16}FFFF0000)?0100007F$/
interface Listening { port: number; inode: string; address: string }
/** Who listens, by the number of the socket. Undefined where the system does not show it, as in Android. */
function sockets(): Listening[] | undefined {
  let shown = false
  const list = TABLES.flatMap(path => {
    let text: string
    try { text = readFileSync(path, 'utf8') } catch { return [] }
    shown = true
    return text.split('\n').slice(1).flatMap(line => {
      const fields = line.trim().split(/\s+/)
      return fields[3] === LISTEN && fields[1] ? [{ port: parseInt(fields[1].split(':').at(-1)!, 16), inode: fields[9]!, address: fields[1].split(':')[0]! }] : []
    })
  })
  return shown ? list : undefined
}
const held = (pids: number[]) => new Set(pids.flatMap(pid => {
  try { return readdirSync('/proc/' + pid + '/fd').flatMap(fd => { try { return /^socket:\[(\d+)\]$/.exec(readlinkSync('/proc/' + pid + '/fd/' + fd))?.[1] ?? [] } catch { return [] } }) } catch { return [] }
}))

/** The ports these processes opened. Undefined when nobody can tell. */
export function portsOf(pids: number[]): number[] | undefined {
  const all = sockets()
  if (!all) return
  const own = held(pids)
  return [...new Set(all.filter(({ inode }) => own.has(inode)).map(({ port }) => port))].sort((a, b) => a - b)
}
export type Owner = 'ours' | /** Ours, and whoever reaches the machine reaches it too, without passing by the door. */ 'open' | 'other' | 'free' | 'unknown'
/**
 * Who answers at 127.0.0.1 on this port, which is where the web server goes. "unknown" only where the system hides it: the port was free right before
 * the start, and that is all there is.
 */
export function ownerOf(port: number, pids: number[]): Owner {
  const all = sockets()
  if (!all) return 'unknown'
  const there = all.filter(item => item.port === port), exact = there.filter(({ address }) => ITSELF.test(address)), who = exact.length ? exact : there.filter(({ address }) => EVERYWHERE.test(address)), own = held(pids)
  if (there.some(({ inode, address }) => own.has(inode) && !LOOPBACK.test(address))) return 'open'
  if (!who.length) return 'free'
  return who.every(({ inode }) => own.has(inode)) ? 'ours' : 'other'
}
type Publisher = { URL?: string; PublishedPort?: number }
/** Tries it for real, on every address of this machine that a server could take. */
export async function free(port: number): Promise<boolean> {
  const open = (host: string) => new Promise<boolean>(done => {
    const server = createServer()
    // A machine without IPv6 has nobody there.
    server.once('error', (error: NodeJS.ErrnoException) => done(error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT'))
    server.listen({ port, host, exclusive: true }, () => server.close(() => done(true)))
  })
  if (sockets()?.some(item => item.port === port)) return false
  return await open('127.0.0.1') && await open('::1')
}
/** Whether it answers as a site. Any answer counts: a page of error is also of the program. */
export const answers = (port: number, timeout = 5000) => new Promise<boolean>(done => {
  const asked = request({ host: '127.0.0.1', port, path: '/', headers: { Host: 'localhost:' + port, Accept: 'text/html,*/*' }, timeout, agent: false }, reply => { done(true); reply.destroy() })
  asked.once('timeout', () => asked.destroy()).once('error', () => done(false)).end()
})
export const reachable = (port: number, timeout = 2000) => new Promise<boolean>(done => {
  const socket = createConnection({ port, host: '127.0.0.1', timeout }), end = (value: boolean) => { socket.destroy(); done(value) }
  socket.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false))
})

/** A container belongs to Docker and not to the unit that asked for it, so its port is confirmed by Docker itself. It says the address too: Docker opens the firewall by itself for the ones that are not of this machine only. */
export async function publishedBy(command: string[], cwd: string, port: number): Promise<Owner | undefined> {
  const file = command.indexOf('-f'), { code, out } = await run('docker', ['compose', ...(file > 0 ? ['-f', command[file + 1]!] : []), 'ps', '--format', 'json'], { cwd, timeout: 8000, env: { PORT: String(port) } })
  if (code) return
  try {
    const rows = out.trim().startsWith('[') ? JSON.parse(out) : out.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    const mine = rows.flatMap((row: { Publishers?: Publisher[] }) => row.Publishers ?? []).filter((one: Publisher) => one.PublishedPort === port) as Publisher[]
    return mine.length ? mine.every(({ URL: at }) => /^(127\.[\d.]+|::1|\[::1\])$/.test(at ?? '')) ? 'ours' : 'open' : undefined
  } catch { return }
}
