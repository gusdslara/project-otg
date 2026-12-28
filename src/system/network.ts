import { readdirSync } from 'node:fs'
import { reaches, OTHERS, type Port, type Principal, type PublicPort, type Unit } from '../../shared/contract.ts'
import type { HostContext } from '../modules.ts'
import { run, which } from './exec.ts'
import { helperOf, sections } from './helper.ts'
import { at, peek } from './places.ts'
import { firewallFrom, firewallHere, listeners, portOf, published, type Firewall, type Listener, type Published } from './ports.ts'

export const UNREAD = 'Não deu para conferir as portas: falta o programa ss, do pacote iproute2, ou ele falhou.'
export interface Ssh { ports: number[]; passwords?: boolean; root?: string }
export interface Network { listening: Listener[]; docker: Published[]; firewall: Firewall; ssh?: Ssh
  /** Docker is here, but this user cannot ask it what it publishes. */
  dockerHidden: boolean
  /** The program that lists the ports is missing or failed: an empty list says nothing. */
  unread: boolean }

/** The values of sshd as it reads them: the first one wins, and what is inside "Match" is for some people only. Undefined when a file is closed to this user. */
export function sshConfig(): Ssh | undefined {
  const values = new Map<string, string[]>()
  let closed = false
  const read = (file: string, depth = 0) => {
    const content = peek(file)
    if (content === undefined) { closed = true; return }
    for (const raw of content.split('\n')) {
      const [name = '', ...rest] = raw.trim().replace(/^(\w+)\s*=\s*/, '$1 ').split(/\s+/), key = name.toLowerCase()
      if (!key || key.startsWith('#')) continue
      if (key === 'match') return
      if (key === 'include' && depth < 4) {
        for (const pattern of rest) {
          const full = pattern.startsWith('/') ? pattern : '/etc/ssh/' + pattern, cut = full.lastIndexOf('/'), folder = full.slice(0, cut)
          const wanted = new RegExp('^' + full.slice(cut + 1).replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.') + '$')
          let names: string[] = []
          try { names = readdirSync(at(folder)).filter(item => wanted.test(item)).sort() } catch { /* An include without files is normal. */ }
          for (const item of names) read(folder + '/' + item, depth + 1)
        }
      } else values.set(key, [...values.get(key) ?? [], rest.join(' ').replace(/^"|"$/g, '')])
    }
  }
  read('/etc/ssh/sshd_config')
  if (closed) return undefined
  const first = (key: string) => values.get(key)?.[0]?.toLowerCase()
  return {
    ports: (values.get('port') ?? ['22']).map(Number).filter(port => portOf(port + '/tcp')),
    passwords: (first('passwordauthentication') ?? 'yes') !== 'no' || (first('kbdinteractiveauthentication') ?? first('challengeresponseauthentication') ?? 'yes') !== 'no',
    root: first('permitrootlogin') ?? 'prohibit-password',
  }
}
function sshFrom(lines: string[]): Ssh | undefined {
  const values = lines.map(line => line.split(' ')), first = (key: string) => values.find(([name]) => name === key)?.[1]
  if (!values.length) return undefined
  return { ports: values.filter(([name]) => name === 'port').map(([, value]) => Number(value)), passwords: first('passwordauthentication') === 'yes' || first('kbdinteractiveauthentication') === 'yes', root: first('permitrootlogin') }
}

/** What listens, what Docker publishes, the firewall and the ssh server. With the reading of root everything has a name. */
export async function readNetwork(context: HostContext): Promise<Network> {
  const helper = helperOf(context)
  if (helper && await helper.level() !== 'none') {
    const found = sections(await helper.read('check').catch(() => ''))
    if (found.helper) {
      const ports = found.ports ?? []
      // A helper from before "unread" keeps quiet about a missing ss.
      return { unread: ports.includes('unread') || (!ports.length && !which('ss')), listening: listeners(ports.join('\n')), docker: published((found.docker ?? []).join('\n')), firewall: firewallFrom(found.firewall ?? []), ssh: sshFrom(found.sshd ?? []), dockerHidden: false }
    }
  }
  const [socket, docker] = await Promise.all([run('ss', ['-tulnpH']), which('docker') ? run('docker', ['ps', '--format', '{{.Names}}\t{{.Ports}}']) : undefined])
  const ssh = which('sshd') || peek('/etc/ssh/sshd_config') !== undefined ? sshConfig() : { ports: [] }
  return { unread: socket.code !== 0, listening: listeners(socket.out), docker: docker?.code === 0 ? published(docker.out) : [], firewall: firewallHere(which), ssh, dockerHidden: Boolean(docker && docker.code !== 0) }
}
export const sshPorts = ({ ssh, listening }: Network): Port[] => {
  const listed = [...(ssh?.ports ?? []).map(port => port + '/tcp'), ...listening.filter(item => /^sshd/.test(item.process)).map(item => item.port)].flatMap(port => portOf(port) ?? [])
  // Without a way to know, the usual one stays open rather than locking everybody out.
  return listed.length || ssh ? [...new Set(listed)] : ['22/tcp']
}

/** Who holds a port is only told to whoever reaches it. The port itself is of the machine. */
export function portsFor(who: Principal, ports: PublicPort[], units: Unit[], context: HostContext): PublicPort[] {
  const paths = new Map(context.projects().map(project => [project.id, project.path]))
  return ports.map(item => {
    const project = units.find(unit => unit.id === item.unit)?.project ?? null
    if (reaches(who, { project, path: project ? paths.get(project) : null })) return item
    const { unit: _unit, ...rest } = item
    return { ...rest, process: OTHERS.name }
  })
}
