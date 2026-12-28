import { readdirSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { at } from '../system/places.ts'

export interface Program { pid: number; name: string; /** What an interpreter runs, without its folder. */ script?: string; /** As the system shows it: some write a phrase in the place of their command. */ line: string }

const read = (path: string) => { try { return readFileSync(at(path), 'utf8') } catch { return '' } }
/** The fields after the name, which is between parentheses and may have anything inside. */
const fields = (pid: number) => { const stat = read('/proc/' + pid + '/stat'); return stat.slice(stat.lastIndexOf(')') + 2).split(' ') }
const plain = (path: string) => basename(path).replace(/\.(m|c)?[jt]s$|\.py$/, '')
const RUNNER = /^(node|nodejs|bun|python[\d.]*|sh|bash|dash)$/

let last: { at: number; list: Program[] } | undefined
/** What runs on the machine, of any user. It throws where the system does not show it: nobody knows then, and that is not "nothing". Several signals ask at once, so one look serves all of them. */
export function programs(): Program[] {
  if (last && performance.now() - last.at < 3000) return last.list
  const pids = readdirSync(at('/proc')).filter(name => /^\d+$/.test(name)).map(Number)
  const list = pids.flatMap(pid => {
    const text = read('/proc/' + pid + '/cmdline'), args = text.split('\0').filter(Boolean)
    if (!args[0]) return []
    const name = plain(args[0].split(' ')[0]!), script = RUNNER.test(name) ? args.slice(1).find(arg => !arg.startsWith('-')) : undefined
    return [{ pid, name, line: text.replace(/\0/g, ' ').trim(), ...(script ? { script: plain(script) } : {}) }]
  })
  last = { at: performance.now(), list }
  return list
}

/** What keeps a conversation open, which has its own signal. */
const AGENT = /(?:^| )(?:acp|app-server|stream-json)(?: |$)/
const ofOtg = (group: string) => /\/otg-host\.service$/.test(group)
const AGENTS: Record<string, string> = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', antigravity: 'Antigravity' }
export const isAgent = (name: string) => Object.hasOwn(AGENTS, name)
/** The agents somebody opened outside the panel, of any user: in a tmux of their own, in an editor, by ssh. The ones the OTG keeps for its conversations are told by the conversations. */
export function agentsOpen(): { pid: number; name: string }[] {
  const own = groupOf(process.pid)
  return programs().flatMap(({ pid, name, script, line }) => {
    const known = AGENTS[name] ?? AGENTS[script ?? ''] ?? (/claude-code\/cli\./.test(line) ? AGENTS.claude : undefined)
    if (!known) return []
    const group = groupOf(pid)
    return AGENT.test(line) && (ofOtg(group) || (group !== '' && group === own) || up(pid).includes(process.pid)) ? [] : [{ pid, name: known }]
  }).filter(({ pid }, _, all) => !up(pid).slice(1).some(one => all.some(other => other.pid === one)))
}
/** The processor time of a program with everything it opened, also what already ended. */
export function treeTicks(pid: number): number | undefined {
  const own = fields(pid), sum = Number(own[11]) + Number(own[12]) + Number(own[13]) + Number(own[14])
  if (!Number.isFinite(sum)) return
  return programs().filter(item => item.pid !== pid && up(item.pid).includes(pid)).reduce((total, item) => total + (ticksOf(item.pid) ?? 0), sum)
}
/** In which login of the system it runs. */
export const loginOf = (pid: number) => /\/session-(\w+)\.scope/.exec(groupOf(pid))?.[1]
/** What it read and wrote so far: on the disks, and by any way at all, which includes the network and what was already in memory. Only of this user: the system does not tell it of the programs of the others. */
export function movedBy(pid: number): { disk: number; all: number } | undefined {
  const text = read('/proc/' + pid + '/io'), of = (name: string) => Number(new RegExp('^' + name + ': (\\d+)', 'm').exec(text)?.[1]), disk = of('read_bytes') + of('write_bytes'), all = of('rchar') + of('wchar')
  return Number.isFinite(disk) ? { disk, all: Number.isFinite(all) ? all : 0 } : undefined
}
/** A service, and of which user when it is not one of the system. */
export interface Unit { name: string; user?: number }
/** Containers: the service of Docker or Podman tells about them, and a site in one of them is not work. */
const CONTAINER = /docker|containerd|libpod|kubepods/
function serviceOf(group: string): Unit | undefined {
  const parts = group.split('/'), name = parts.findLast(part => /\.(service|scope)$/.test(part)), user = /^user@(\d+)\.service$/.exec(parts.find(part => part.startsWith('user@')) ?? '')?.[1]
  return name?.endsWith('.service') ? { name, ...(user && name !== 'user@' + user + '.service' ? { user: Number(user) } : {}) } : undefined
}
export interface Running extends Program { /** The service it belongs to: whoever asks decides whether that service is a job or something that is always on. */ unit?: Unit }
/**
 * What runs outside the panel, of any user: a copy made by root is work as much as a compilation of whoever uses the OTG. The containers and the
 * systemd itself stay out. The service of the OTG does not count as one: there stays what an AI left working, such as a training of hours.
 * "told" are the ones that somebody else already tells about: the servers with everything they opened, the agents only by themselves, because
 * what they opened may work while they wait.
 */
export function mine({ servers = [], agents = [] }: { servers?: number[]; agents?: number[] } = {}): Running[] {
  const own = groupOf(process.pid)
  return programs().flatMap((item): Running[] => {
    const { pid, line } = item
    if (pid === 1 || pid === process.pid || agents.includes(pid) || (servers.length && up(pid).some(one => servers.includes(one)))) return []
    const group = groupOf(pid)
    if (group && (ofOtg(group) || group === own)) return AGENT.test(line) ? [] : [item]
    if (CONTAINER.test(group) || /(^|\/)init\.scope$/.test(group)) return []
    const unit = serviceOf(group)
    return [{ ...item, ...(unit ? { unit } : {}) }]
  })
}
/** Whether it opened something that still runs: then that is what works. */
export const waitsForAnother = (pid: number) => programs().some(item => item.pid !== pid && fields(item.pid)[1] === String(pid))

const CLIENT = /^(docker|podman|nerdctl|docker-compose|podman-compose)$/
/** The options that take the next word along. */
const TAKES = /^(-[HclfpLn]|--(host|context|config|log-level|file|project-name|project-directory|profile|env-file|tls\w+|url|connection|identity|root|namespace|ansi|progress|parallel))$/
/** "docker run", "docker build" and the like, while whoever asked waits for it: the work is inside a container or in the service of Docker, and here there is only this one, that spends nothing. */
export function container({ line }: Program): string | undefined {
  const words = line.split(' '), tool = basename(words[0]!)
  if (!CLIENT.test(tool)) return
  const next = (from: number) => { let at = from; while (words[at]?.startsWith('-')) at += TAKES.test(words[at]!) ? 2 : 1; return at }
  let at = next(1)
  while (/^(compose|container|image|builder|buildx)$/.test(words[at] ?? '')) at = next(at + 1)
  return /^(run|build|bake|exec|pull|push)$/.test(words[at] ?? '') ? tool + ' ' + words[at] : undefined
}
/** The process and the ones that opened it. */
function up(pid: number): number[] {
  const found = [pid]
  for (let one = Number(fields(pid)[1]); one > 1 && !found.includes(one); one = Number(fields(one)[1])) found.push(one)
  return found
}
const groupOf = (pid: number) => read('/proc/' + pid + '/cgroup').trim().split('::').at(-1) ?? ''

const SHELL = /^-?(ba|z|fi|da|a|k|c|tc)?sh$/
/** What a shell keeps beside it to draw its line and to hold keys. */
const BESIDE = /^(gitstatusd.*|ssh-agent|gpg-agent|dbus-.*)$/
export const isShell = (name: string) => SHELL.test(name)
/**
 * What works inside the shell of a terminal, what is in front first; nothing when it only waits for a command, and undefined when what was opened
 * there is no shell. A shell also runs scripts and holds what was left in the background, and the name of the terminal goes on being the one of
 * the shell. It throws when the system does not show it.
 */
export function inside(shell: number): { pid: number; name: string }[] | undefined {
  // A terminal opened a moment ago is not in the look of before.
  if (!programs().some(({ pid }) => pid === shell)) last = undefined
  const list = programs(), own = list.find(({ pid }) => pid === shell), [, , group, session, , front] = fields(shell), named = ({ pid, name, script }: Program) => ({ pid, name: script ?? name }), waits = (item: Program) => SHELL.test(item.name) && !item.script
  if (!own || !(Number(group) > 0)) throw new Error('Processo fora de vista.')
  if (!SHELL.test(own.name)) return
  if (own.script) return [named(own)]
  const leader = Number(front) > 0 && front !== group ? list.find(({ pid }) => String(pid) === front && pid !== shell) : undefined
  const left = list.filter(item => item !== leader && fields(item.pid)[1] === String(shell) && !BESIDE.test(item.name) && !(waits(item) && fields(item.pid)[3] !== session && !list.some(({ pid }) => fields(pid)[1] === String(item.pid))))
  // A shell inside the other may also be only waiting.
  return [...leader ? waits(leader) ? inside(leader.pid) ?? [] : [named(leader)] : [], ...left.map(named)]
}
/** Processor time spent, in hundredths of a second. */
export function ticksOf(pid: number): number | undefined {
  const all = fields(pid), sum = Number(all[11]) + Number(all[12])
  return Number.isFinite(sum) ? sum : undefined
}

let boot: number | undefined
/** When a process began, from the hour the machine started. Linux counts in hundredths of a second in every architecture. */
export function startedAt(pid: number): number | undefined {
  boot ??= Number(/^btime (\d+)/m.exec(read('/proc/stat'))?.[1]) * 1000
  const ticks = Number(fields(pid)[19])
  return boot && Number.isFinite(ticks) ? boot + ticks * 10 : undefined
}
export const forget = () => { last = undefined; boot = undefined }
