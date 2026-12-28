import { networkInterfaces } from 'node:os'
import type { Port, PublicPort, Unit } from '../../shared/contract.ts'
import { peek } from './places.ts'

export const portOf = (value: string): Port | undefined => {
  const found = /^([1-9]\d{0,4})\/(tcp|udp)$/.exec(value)
  return found && Number(found[1]) <= 65_535 ? value as Port : undefined
}
export const byNumber = (a: { port: Port }, b: { port: Port }) => parseInt(a.port) - parseInt(b.port) || a.port.localeCompare(b.port)

/** The addresses of the networks that only exist inside this machine, such as the ones of Docker. */
function inner(): Set<string> {
  return new Set(Object.entries(networkInterfaces()).flatMap(([name, list]) => /^(lo|docker|br-|veth|virbr|podman|cni|lxc)/.test(name) ? (list ?? []).map(item => item.address) : []))
}
export function answersOutside(address: string, own = inner()): boolean {
  const plain = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/^::ffff:/, '')
  return !/^(127\.|::1$|fe80:|169\.254\.)/i.test(plain) && !own.has(plain)
}

export interface Listener { port: Port; address: string; process: string }
/** Lines of "ss -tulnpH". Without root, the process of another user has no name. */
export function listeners(output: string): Listener[] {
  return output.split('\n').flatMap(line => {
    const cols = line.trim().split(/\s+/), local = cols[4] ?? '', at = local.lastIndexOf(':')
    const port = at > 0 && /^(tcp|udp)$/.test(cols[0]) ? portOf(local.slice(at + 1) + '/' + cols[0]) : undefined
    return port ? [{ port, address: local.slice(0, at), process: /\(\("([^"]+)"/.exec(line)?.[1] ?? '' }] : []
  })
}

export interface Published { port: Port; container: string }
/** Lines of "docker ps" with the name and the ports, such as "web\t0.0.0.0:80->80/tcp, [::]:80->80/tcp". */
export function published(output: string, own = inner()): Published[] {
  const found = output.split('\n').flatMap(line => {
    const [container, ports = ''] = line.split('\t')
    return ports.split(', ').flatMap(entry => {
      const part = /^(.*):(\d+)(?:-(\d+))?->\d+(?:-\d+)?\/(tcp|udp)$/.exec(entry.trim())
      if (!part || !container || !answersOutside(part[1], own)) return []
      const first = Number(part[2]), last = Math.min(Number(part[3] ?? part[2]), first + 200)
      return Array.from({ length: last - first + 1 }, (_, i) => ({ port: portOf(first + i + '/' + part[4]), container })).filter((item): item is Published => Boolean(item.port))
    })
  })
  return [...new Map(found.map(item => [item.port, item])).values()]
}

export interface Firewall { tool: 'ufw' | 'firewalld' | 'none'; active: boolean
  /** Whether somebody from anywhere passes. Undefined when the rules could not be read. */
  allows?: (port: Port) => boolean }

/** The section "firewall" of the helper: "ufw status verbose", or lines "allow 443/tcp" for firewalld. The first rule that fits decides, as in ufw. */
export function firewallFrom(lines: string[]): Firewall {
  const tool = /^tool (ufw|firewalld)$/.exec(lines[0] ?? '')?.[1] as 'ufw' | 'firewalld' | undefined
  if (!tool) return { tool: 'none', active: false }
  const active = lines.some(line => /^Status: active/.test(line))
  const open = lines.some(line => /^Default: allow \(incoming\)/.test(line))
  const rules = lines.flatMap(line => {
    const simple = /^allow (\d+)(?:-(\d+))?\/(tcp|udp)$/.exec(line)
    if (simple) return [{ pass: true, fits: (port: number, kind: string) => kind === simple[3] && port >= Number(simple[1]) && port <= Number(simple[2] ?? simple[1]) }]
    const rule = /^(.+?)\s+(ALLOW|LIMIT|DENY|REJECT) IN\s+(.+?)\s*(?:#.*)?$/.exec(line)
    // A rule for one origin or one interface says nothing about who comes from outside.
    if (!rule || !/^Anywhere( \(v6\))?$/.test(rule[3]) || / on /.test(rule[1])) return []
    const to = rule[1].replace(/ \(v6\)$/, '').replace(/ \(.*\)$/, '').trim(), pass = rule[2] === 'ALLOW' || rule[2] === 'LIMIT'
    if (to === 'Anywhere') return [{ pass, fits: () => true }]
    const part = /^([\d,:]+)(?:\/(tcp|udp))?$/.exec(to)
    if (!part) return []
    const ranges = part[1].split(',').map(range => range.split(':').map(Number))
    return [{ pass, fits: (port: number, kind: string) => (!part[2] || part[2] === kind) && ranges.some(([from, until = from]) => port >= from && port <= until) }]
  })
  return { tool, active, allows: port => { const [number, kind] = port.split('/'); return !active || (rules.find(rule => rule.fits(Number(number), kind))?.pass ?? open) } }
}
/** Without root only this is known: whether the firewall starts with the machine. */
export function firewallHere(found: (name: string) => unknown): Firewall {
  const ufw = peek('/etc/ufw/ufw.conf')
  if (ufw !== undefined) return { tool: 'ufw', active: /^\s*ENABLED=yes/im.test(ufw) }
  return { tool: found('firewall-cmd') ? 'firewalld' : 'none', active: false }
}

/** Every port that answers from outside, once each, with who holds it. `allowed` says whether the firewall lets it pass. */
export function publicPorts({ listening, docker, units = [], allowed }: { listening: Listener[]; docker: Published[]; units?: Unit[]; allowed: (port: Port) => boolean }): PublicPort[] {
  const own = inner(), found = new Map<Port, PublicPort>()
  const holder = (port: Port) => units.find(unit => unit.ports.some(item => item.port === port && item.public))
  for (const { port, address, process } of listening) {
    // The client of DHCP also keeps a port, but nobody is attended there.
    if (!answersOutside(address, own) || port === '68/udp' || port === '546/udp') continue
    const known = found.get(port), unit = holder(port)
    if (!known || (!known.process && process)) found.set(port, { port, process: process || unit?.name || '', ...(unit ? { unit: unit.id } : {}), ...(/^(docker-proxy|rootlessport)$/.test(process) ? { docker: true as const } : {}), allowed: allowed(port) })
  }
  for (const { port, container } of docker) found.set(port, { port, process: container, unit: 'docker:' + container, docker: true, allowed: allowed(port) })
  return [...found.values()].sort(byNumber)
}
