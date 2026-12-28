import { readdirSync, readFileSync, readlinkSync } from 'node:fs'

/** A program of the screen that takes connections from the network. */
export interface Port { name: string; port: number }

const text = (file: string) => { try { return readFileSync(file, 'utf8') } catch { return '' } }
/** The sockets a process has open, by the number the tables of the network use. */
function sockets(pid: number): Set<string> {
  const own = new Set<string>()
  try { for (const name of readdirSync(`/proc/${pid}/fd`)) try { const found = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${name}`)); if (found) own.add(found[1]) } catch { /* Closed meanwhile. */ } } catch { /* It ended, or is of somebody else. */ }
  return own
}
/** Everything that listens on TCP. An address is little endian: 127.0.0.1 is 0100007F. */
const table = (pid: number | 'self') => ['tcp', 'tcp6'].flatMap(kind => text(`/proc/${pid}/net/${kind}`).split('\n').slice(1).flatMap(line => {
  const row = line.trim().split(/\s+/)
  if (row[3] !== '0A') return []
  const [address, port] = row[1].split(':')
  return [{ port: parseInt(port, 16), uid: Number(row[7]), inode: row[9], local: address === '00000000000000000000000001000000' || /^(0{16}FFFF0000)?[\dA-F]{6}7F$/.test(address) }]
}))

/** The TCP ports a process listens on. The server of the screen should have none: whoever reaches the machine by the network never finds it. */
export function listening(pid: number): number[] {
  const own = sockets(pid)
  return own.size ? table(pid).filter(row => own.has(row.inode)).map(row => row.port) : []
}

const pids = () => { try { return readdirSync('/proc').map(Number).filter(Boolean) } catch { return [] } }
/** Whether a process lives in the screen of this key. Each one takes the key from whoever opened it, also when it leaves the group. */
const inside = (key: string) => (pid: number) => text(`/proc/${pid}/environ`).split('\0').includes('XAUTHORITY=' + key)
export const ours = (key: string): number[] => pids().filter(inside(key))

/** The ports open to the network by the chosen processes. The screen itself has none; what somebody opens in it may, and they should know. */
export function reachable(chosen: (pid: number) => boolean): Port[] {
  const me = process.getuid?.(), rows = table('self').filter(row => !row.local && row.uid === me)
  if (!rows.length) return []
  const found = new Map<string, Port>()
  for (const pid of pids()) {
    if (!chosen(pid)) continue
    const own = sockets(pid), name = text(`/proc/${pid}/comm`).trim()
    // The same port in IPv4 and IPv6, or in a program and its children, is told once.
    for (const { inode, port } of rows) if (own.has(inode)) found.set(name + port, { name, port })
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.port - b.port).slice(0, 20)
}
export const portsOf = (key: string) => reachable(inside(key))
