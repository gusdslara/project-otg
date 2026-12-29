import type { Port } from '../../shared/contract.ts'
import { isPublic, type Address } from './docker.ts'
import type { System } from './system.ts'

export type Service = {
  id: string; scope: 'system' | 'user'; name: string; state: 'running' | 'stopped' | 'failed' | 'starting'; since?: number
  pid: number; cgroup: string; folder?: string; enabled: boolean; oneshot: boolean
  /** Written by who takes care of the machine, and not brought by the system. */
  own: boolean
  /** One command that systemd-run named by itself, like a run of tests. */
  passing?: boolean
}
const FIELDS = 'Id,ActiveState,SubState,Type,MainPID,ControlGroup,FragmentPath,WorkingDirectory,UnitFileState,ActiveEnterTimestamp,InactiveEnterTimestamp'

const moment = (text: string | undefined) => { const [, day, hour] = /(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)/.exec(text ?? '') ?? []; return day ? Date.parse(day + 'T' + hour + 'Z') : undefined }

export function parseServices(text: string, scope: Service['scope']): Service[] {
  return text.split(/\n\s*\n/).map(block => Object.fromEntries(block.split('\n').filter(line => line.includes('=')).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))).filter(row => row.Id?.endsWith('.service')).map(row => {
    const state = row.ActiveState === 'failed' ? 'failed' : row.ActiveState === 'active' || row.ActiveState === 'reloading' ? 'running' : row.ActiveState === 'activating' ? 'starting' : 'stopped'
    // The mark at the start only says that a missing folder is not an error.
    const folder = row.WorkingDirectory?.replace(/^[!-]+/, ''), since = moment(state === 'running' ? row.ActiveEnterTimestamp : row.InactiveEnterTimestamp)
    return {
      id: scope + ':' + row.Id, scope, name: row.Id.slice(0, -8), state, ...(since ? { since } : {}), pid: Number(row.MainPID) || 0, cgroup: row.ControlGroup ?? '',
      ...(folder?.startsWith('/') && folder !== '/' ? { folder } : {}), enabled: row.UnitFileState === 'enabled', oneshot: row.Type === 'oneshot',
      own: Boolean(row.FragmentPath) && !/^(\/usr)?\/lib\/|^\/run\/systemd\/generator/.test(row.FragmentPath),
      ...(/^run-(u\d+|r[0-9a-f]+|p\d+-i\d+)\.service$/.test(row.Id) && /^\/run\/(user\/\d+\/)?systemd\/transient\//.test(row.FragmentPath ?? '') ? { passing: true } : {}),
    }
  })
}

/** Undefined for a manager that does not answer; without systemd, none does. */
export async function readServices(sys: System): Promise<{ system?: Service[]; user?: Service[] }> {
  if (!sys.has('systemctl')) return sys.env.PREFIX && sys.has('sv') ? { user: await readRunit(sys, sys.env.PREFIX + '/var/service/') } : {}
  const [system, user] = await Promise.all([['system', []] as const, ['user', ['--user']] as const].map(async ([scope, more]) => {
    const { code, out } = await sys.run('systemctl', [...more, 'show', '*.service', '--no-pager', '-p', FIELDS])
    return code === 0 ? parseServices(out, scope) : undefined
  }))
  return { ...(system ? { system } : {}), ...(user ? { user } : {}) }
}

/** Of termux-services. The one of the OTG itself stays out: stopping it from here would close the way back. */
async function readRunit(sys: System, root: string): Promise<Service[]> {
  const names = sys.list(root).filter(name => /^[A-Za-z0-9][A-Za-z0-9@:._-]*$/.test(name) && name !== 'otg-host')
  if (!names.length) return []
  // The code says how many are down, which is not a failure of the question.
  const { out } = await sys.run('sv', ['status', ...names.map(name => root + name)])
  return names.map((name): Service => {
    const [, state, pid, seconds] = new RegExp('^(run|down|finish): \\S*?' + name.replace(/[.+]/g, '\\$&') + ': (?:\\(pid (\\d+)\\) )?(\\d+)s', 'm').exec(out) ?? []
    return { id: 'user:' + name + '.service', scope: 'user', name, state: state === 'run' ? 'running' : 'stopped', ...(seconds ? { since: sys.now() - Number(seconds) * 1000 } : {}), pid: Number(pid) || 0, cgroup: '', enabled: !sys.list(root + name).includes('down'), oneshot: false, own: true }
  })
}

export type Listening = Address & { pid?: number; process?: string; cgroup?: string }
export function parseSockets(text: string): Listening[] {
  return text.split('\n').flatMap(line => {
    const fields = line.trim().split(/\s+/), [protocol, state, , , local] = fields
    if (!local || !['tcp', 'udp'].includes(protocol) || !['LISTEN', 'UNCONN'].includes(state)) return []
    const cut = local.lastIndexOf(':'), port = Number(local.slice(cut + 1)), address = local.slice(0, cut).replace(/%[^\]]*/, '')
    // A door of UDP that is only the answer of a request, or the one of the network address, is not something published.
    if (!Number.isSafeInteger(port) || port < 1 || (protocol === 'udp' && [68, 546, 5353].includes(port))) return []
    const [, process, pid] = /\("([^"]*)",pid=(\d+)/.exec(line) ?? [], cgroup = /\scgroup:(\S+)/.exec(line)?.[1]
    return [{ port: `${port}/${protocol}` as Port, address, public: isPublic(address), ...(pid ? { pid: Number(pid), process } : {}), ...(cgroup ? { cgroup } : {}) }]
  })
}
/** Undefined when the system does not tell, which is not the same as having no port open. */
export async function readSockets(sys: System): Promise<Listening[] | undefined> {
  // The control group tells whose a port is even when the process belongs to somebody else. Older versions do not have it.
  for (const more of [['--cgroup'], []]) { const { code, out } = await sys.run('ss', ['-tulnpH', ...more], { ms: 4000 }); if (code === 0) return parseSockets(out) }
  return undefined
}
