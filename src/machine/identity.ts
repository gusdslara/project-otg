import { isIP } from 'node:net'
import type { DatabaseSync } from 'node:sqlite'
import { isPort } from '../../shared/commands.ts'
import { ALERT_LIMITS, MACHINE_ICONS, type AlertLimits, type MachineIcon, type MachineInfo, type MachineRole } from '../../shared/contract.ts'
import { HttpError, type Data } from '../common.ts'
import { sshConfig } from '../system/network.ts'
import { isPublic } from './docker.ts'
import { isVirtual } from './metrics.ts'
import type { System } from './system.ts'

const ADDRESSES_MS = 30_000

export function parseRelease(text: string): { id: string; name: string; version?: string } | undefined {
  const row = Object.fromEntries([...text.matchAll(/^([A-Z_]+)=(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(.*))$/gm)].map(([, name, double, single, bare]) => [name, double ?? single ?? bare]))
  if (!row.ID) return
  return { id: row.ID, name: row.NAME?.replace(/ (GNU\/)?Linux$/, '') || row.ID, ...(row.VERSION_ID ? { version: row.VERSION_ID } : {}) }
}

/** Public addresses first and then the ones of the local network. Nobody outside is asked: a machine behind a router does not know its public address. */
export function addressesOf(interfaces: ReturnType<System['os']['interfaces']>): string[] {
  const found = Object.entries(interfaces).flatMap(([name, items]) => (items ?? []).filter(item => !item.internal && !(item.family === 'IPv6' && /^(fe80|f[cd])/i.test(item.address))).map(item => ({ address: item.address, order: (isVirtual(name) ? 4 : 0) + (isPublic(item.address) ? 0 : 1) + (item.family === 'IPv6' ? 2 : 0) })))
  // A bridge of containers says nothing about how to reach the machine; a private network such as WireGuard does.
  return [...new Set(found.filter(({ address, order }) => order < 4 || !/^172\.(1[7-9]|2\d|3[01])\./.test(address)).sort((a, b) => a.order - b.order).map(item => item.address))].slice(0, 12)
}

/** Where the ssh of this machine answers, when that can be read without asking another program. In the Termux nobody may see who listens, and its sshd has a port of its own. */
export function sshPortOf(sys: System, ports: () => number[] | undefined = () => sshConfig()?.ports): number | undefined {
  if (sys.env.TERMUX_VERSION) return sys.has('sshd') ? Number(/^[ \t]*port[ \t=]+(\d{1,5})\b/im.exec(sys.read((sys.env.PREFIX ?? '/data/data/com.termux/files/usr') + '/etc/ssh/sshd_config') ?? '')?.[1] ?? 8022) : undefined
  const open = new Set(['tcp', 'tcp6'].flatMap(name => (sys.read('/proc/net/' + name) ?? '').split('\n').flatMap(line => {
    const [, address = '', port = '', state] = /^\s*\d+: ([0-9A-F]+):([0-9A-F]{4}) \S+ ([0-9A-F]{2})/.exec(line) ?? []
    // Listening (0A), and not only for the machine itself.
    return state === '0A' && !/^(.{6}7F|0{24}01000000$)/.test(address) ? [parseInt(port, 16)] : []
  })))
  return (ports() ?? [22]).find(port => open.has(port))
}

/** What the person chose for this machine stands over what it finds out by itself. */
export function createIdentity(sys: System, db: DatabaseSync, config: Data) {
  const setting = (name: string) => db.prepare('SELECT value FROM settings WHERE name = ?').get('machine:' + name)?.value as string | undefined
  const save = (name: string, value: string | null) => { if (value === null) db.prepare('DELETE FROM settings WHERE name = ?').run('machine:' + name); else db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run('machine:' + name, value) }
  let addresses: { at: number; list: string[]; port?: number } = { at: -Infinity, list: [] }, os: Pick<MachineInfo['os'], 'id' | 'name' | 'version'> | undefined, guessed: MachineRole | undefined
  const agents = () => ['claude', 'codex', 'agy'].some(name => sys.has(name))

  function limits(): AlertLimits {
    try { return { ...ALERT_LIMITS, ...JSON.parse(setting('limits') ?? '{}') } } catch { return ALERT_LIMITS }
  }
  /** Reading the name of the system is asked to another program only where there is no file with it. */
  async function start() {
    const found = parseRelease(sys.read('/etc/os-release') ?? '')
    if (sys.env.TERMUX_VERSION) { const { code, out } = await sys.run('getprop', ['ro.build.version.release'], { ms: 3000 }); os = { id: 'android', name: 'Android', ...(code === 0 && out.trim() ? { version: out.trim() } : {}) } }
    else if (sys.platform === 'darwin') { const { code, out } = await sys.run('sw_vers', ['-productVersion'], { ms: 3000 }); os = { id: 'macos', name: 'macOS', ...(code === 0 && out.trim() ? { version: out.trim() } : {}) } }
    else os = found
  }

  return {
    start, limits,
    /** With something published and no agent to work with, it is a machine where projects go live. */
    guess(published: boolean) { guessed = published && !agents() ? 'deploy' : 'dev' },
    info(arch: string): Partial<MachineInfo> {
      if (sys.now() - addresses.at > ADDRESSES_MS) addresses = { at: sys.now(), list: addressesOf(sys.os.interfaces()), port: sshPortOf(sys) }
      const chosen = setting('address'), list = chosen && !addresses.list.includes(chosen) ? [chosen, ...addresses.list] : addresses.list, name = setting('name'), role = setting('role') as MachineRole | undefined, icon = setting('icon') as MachineIcon | undefined, port = Number(setting('sshPort')) || addresses.port
      const phone = Boolean(sys.env.TERMUX_VERSION), fixed = role ?? (['dev', 'deploy', 'other'].includes(config.role) ? config.role as MachineRole : undefined)
      return {
        ...(name ? { name } : {}), ...(icon ? { icon } : {}), ...(phone ? { role: 'phone' as const } : fixed ? { role: fixed } : guessed ? { role: guessed } : {}), ...(os ? { os: { ...os, arch } } : {}),
        ...(chosen || list.length ? { address: chosen ?? list[0] } : {}), addresses: list, ...(isPort(port) ? { sshPort: port } : {}), limits: limits(),
      }
    },
    configure(body: Data) {
      const { name, role, icon, address, sshPort, limits: wanted } = body, writes: (() => void)[] = []
      if (name !== undefined) {
        if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) throw new HttpError(400, 'Dê um nome de até 60 letras.')
        writes.push(() => save('name', name.trim()))
      }
      if (role !== undefined) {
        if (!['dev', 'deploy', 'other'].includes(role)) throw new HttpError(400, 'Papel desconhecido.')
        writes.push(() => save('role', role))
      }
      if (icon !== undefined) {
        if (icon !== null && !MACHINE_ICONS.includes(icon)) throw new HttpError(400, 'Ícone desconhecido.')
        writes.push(() => save('icon', icon))
      }
      if (address !== undefined) {
        if (address !== null && (typeof address !== 'string' || !(isIP(address) || /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(address)))) throw new HttpError(400, 'Escreva só o IP ou o domínio da máquina.')
        writes.push(() => save('address', address))
      }
      if (sshPort !== undefined) {
        if (sshPort !== null && !isPort(sshPort)) throw new HttpError(400, 'A porta é um número de 1 a 65535.')
        writes.push(() => save('sshPort', sshPort === null ? null : String(sshPort)))
      }
      if (wanted !== undefined) {
        const next: Data = {}
        if (!wanted || typeof wanted !== 'object' || Array.isArray(wanted)) throw new HttpError(400, 'Limites inválidos.')
        for (const [key, pair] of Object.entries(wanted)) {
          const low = key === 'load' ? 0.1 : 1
          if (!Object.hasOwn(ALERT_LIMITS, key) || !Array.isArray(pair) || pair.length !== 2 || !pair.every(value => typeof value === 'number' && value >= low && value <= 100) || pair[0] > pair[1]) throw new HttpError(400, 'Cada limite tem dois números: o de atenção e o crítico, que não pode ser menor.')
          next[key] = pair
        }
        writes.push(() => save('limits', JSON.stringify({ ...limits(), ...next })))
      }
      if (!writes.length) throw new HttpError(400, 'Nada para mudar.')
      // Everything was checked before the first one is saved.
      for (const write of writes) write()
    },
  }
}
