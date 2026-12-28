import { spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readdirSync, readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'
import { HttpError } from '../common.ts'
import { refusal } from '../names/text.ts'
import { carrying, identify, living, signalTo, type Identity } from '../processes.ts'
import { run, which } from '../system/exec.ts'

/** Where the system shows the processes of a unit and that it is systemd that runs it, and how long a program has to leave. The tests move them. */
export const unitPlaces = { cgroup: '/sys/fs/cgroup', system: '/run/systemd/system', stopMs: 10_000 }
const PREFIX = 'otg-dev-', UNIT = /^otg-dev-([a-z0-9]{6,32})\.service$/

export interface Launch { id: string; name: string; cwd: string; args: string[]; env: Record<string, string>; memory: number; log: string }
/** systemd is here and did not answer now. What it takes care of may be running, so nobody may conclude that it ended. */
export class Silent extends HttpError { constructor() { super(502, 'O systemd não respondeu.') } }
/** pids: everything that is part of it, children included. */
export interface Seen { alive: boolean; pids: number[] }

/** The whole group of the unit, with the groups inside it. */
function pidsIn(group: string): number[] {
  if (!group || group === '/') return []
  const walk = (folder: string): number[] => {
    let inside: string[] = []
    try { inside = readdirSync(folder, { withFileTypes: true }).filter(item => item.isDirectory()).map(item => item.name) } catch { return [] }
    let own: number[] = []
    try { own = readFileSync(folder + '/cgroup.procs', 'utf8').split('\n').filter(Boolean).map(Number) } catch { /* It ended meanwhile. */ }
    return [...own, ...inside.flatMap(name => walk(folder + '/' + name))]
  }
  return walk(unitPlaces.cgroup + group)
}

/** Every process of the group or of the session that this one opened. */
function groupOf(leader: number): Identity[] {
  let pids: string[] = []
  try { pids = readdirSync('/proc').filter(name => /^\d+$/.test(name)) } catch { /* Not shown here: the mark is what there is. */ }
  // After the name, which may have spaces: the state, the parent, the group and the session.
  const inside = (pid: string) => { try { return readFileSync('/proc/' + pid + '/stat', 'utf8').split(') ').at(-1)!.split(' ').slice(2, 4).includes(String(leader)) } catch { return false } }
  return [leader, ...pids.filter(inside).map(Number).filter(pid => pid !== leader)].flatMap(pid => identify(pid) ?? [])
}

/**
 * Keeps each server apart from this service, so that it goes on when the OTG restarts and ends whole. With systemd it is a unit of the user; without
 * it, a process with a session of its own, known by its number and by when it started, so a number that now belongs to another program is never touched.
 */
export function createUnits(db: DatabaseSync) {
  let version: number | undefined
  /** The manager of the user, which only exists while systemd takes care of the session. */
  const manager = () => existsSync((process.env.XDG_RUNTIME_DIR || '/run/user/' + process.getuid?.()) + '/systemd') || existsSync('/run/user/' + process.getuid?.() + '/systemd')
  /** Only reads. False only by what can be seen to be missing: a systemd that does not answer now is not a machine without one. */
  async function managed(): Promise<boolean> {
    if (process.platform !== 'linux' || process.env.TERMUX_VERSION || !which('systemd-run') || !which('systemctl') || !existsSync(unitPlaces.system) || !manager()) return false
    if (version) return true
    const { code, out } = await run('systemctl', ['--user', 'show', '--property=Version', '--value'])
    if (code) throw new Silent()
    version = Number(/\d+/.exec(out)?.[0]) || 1
    return true
  }

  const keyOf = (id: string) => 'dev.process:' + id
  const kept = (id: string): Identity | undefined => { try { return JSON.parse(String(db.prepare('SELECT value FROM settings WHERE name = ?').get(keyOf(id))?.value)) } catch { return undefined } }
  const forget = (id: string) => { db.prepare('DELETE FROM settings WHERE name = ?').run(keyOf(id)) }
  /** The ones seen with each server while its main process lived. After it ended, the number of the group may come to be of somebody else. */
  const seen = new Map<string, Map<number, Identity>>()
  /** With what it opened and left behind: the ones that carry the mark it was born with, and the ones of its group or session, which may have got an environment of their own. */
  function family(id: string, who: Identity): Identity[] {
    const all = seen.get(id) ?? new Map<number, Identity>()
    seen.set(id, all)
    for (const one of [...carrying('OTG_DEV', id), ...living(who) ? groupOf(who.pid) : []]) all.set(one.pid, one)
    for (const [pid, one] of all) if (!living(one)) all.delete(pid)
    return [...all.values()]
  }

  async function show(ids: string[]): Promise<Map<string, Seen>> {
    const found = new Map<string, Seen>()
    if (!ids.length || !await managed()) return found
    const { code, out } = await run('systemctl', ['--user', 'show', '--property=Id,ActiveState,ControlGroup', ...ids.map(id => PREFIX + id + '.service')])
    // Not hearing from the system is not the same as being stopped.
    if (code) throw new Silent()
    for (const block of out.split(/\n\s*\n/)) {
      const value = (name: string) => new RegExp('^' + name + '=(.*)$', 'm').exec(block)?.[1] ?? '', id = UNIT.exec(value('Id'))?.[1]
      if (id) found.set(id, { alive: ['active', 'activating', 'reloading', 'deactivating'].includes(value('ActiveState')), pids: pidsIn(value('ControlGroup')) })
    }
    return found
  }

  async function startUnit({ id, name, cwd, args, env, memory, log }: Launch) {
    // Before 254 there is no option for it, and a dollar sign is written twice to stay as it is.
    const plain = version! >= 254, words = plain ? args : args.map(word => word.replaceAll('$', '$$$$'))
    const { code, err } = await run('systemd-run', [
      '--user', '--quiet', '--collect', '--unit=' + PREFIX + id, '--description=OTG: ' + name, ...(plain ? ['--expand-environment=no'] : []), '--working-directory=' + cwd,
      '--property=MemoryMax=' + memory, '--property=TimeoutStopSec=' + Math.ceil(unitPlaces.stopMs / 1000), '--property=StandardOutput=append:' + log, '--property=StandardError=append:' + log,
      // The manager of the session has variables of its own, such as the way to the ssh keys: the program starts from nothing.
      '--', '/usr/bin/env', '-i', ...Object.entries(env).map(([key, value]) => key + '=' + (plain ? value : value.replaceAll('$', '$$$$'))), ...words,
    ], { timeout: 20_000 })
    if (code) throw new Error(err.trim().split('\n').at(-1) || 'O systemd não abriu o servidor.')
  }
  async function startProcess({ id, cwd, args, env, log }: Launch) {
    const out = openSync(log, 'a', 0o600)
    try {
      const child = spawn(args[0]!, args.slice(1), { cwd, env, detached: true, stdio: ['ignore', out, out] })
      await new Promise<void>((done, fail) => { child.once('spawn', done); child.once('error', fail) })
      child.on('error', () => {})
      child.unref()
      const who = identify(child.pid!)
      if (who) db.prepare('INSERT OR REPLACE INTO settings(name, value) VALUES (?, ?)').run(keyOf(id), JSON.stringify(who))
    } finally { closeSync(out) }
  }

  const units = {
    managed,
    /** Which ones run, by what the system says now. */
    async look(ids: string[]): Promise<Map<string, Seen>> {
      const own = ids.flatMap(id => { const who = kept(id); return who ? [[id, who] as const] : [] }), names = new Set(own.map(([id]) => id))
      const found = await show(ids.filter(id => !names.has(id)))
      for (const [id, who] of own) { const all = family(id, who); found.set(id, { alive: living(who), pids: all.map(({ pid }) => pid) }) }
      return found
    },
    async start(launch: Launch) {
      // What an earlier start left behind would hold the port.
      await units.stop(launch.id)
      if (await managed()) await startUnit(launch)
      else await startProcess(launch)
    },
    /** Whole, with the children: nothing of it stays. */
    async stop(id: string) {
      const who = kept(id)
      if (who) {
        const group = process.platform !== 'win32', ask = (signal: NodeJS.Signals) => { const all = family(id, who); signalTo(who, signal, group); for (const one of all) signalTo(one, signal) }
        ask('SIGTERM')
        for (const end = performance.now() + unitPlaces.stopMs; family(id, who).length && performance.now() < end;) await wait(50)
        if (family(id, who).length) { ask('SIGKILL'); for (let turn = 0; turn < 40 && family(id, who).length; turn++) await wait(50) }
        seen.delete(id)
        forget(id)
      } else if (await managed()) {
        if (!(await show([id])).get(id)?.alive) return
        const { code, err } = await run('systemctl', ['--user', 'stop', PREFIX + id + '.service'], { timeout: unitPlaces.stopMs + 15_000 })
        if (code && (await show([id])).get(id)?.alive) throw refusal(502, 'O sistema não parou o servidor: {{reason}}', { reason: err.trim().split('\n').at(-1) ?? '' })
      }
    },
    /** Every server left on this machine, also by an OTG that lost its database. */
    async list(): Promise<string[]> {
      const own = db.prepare("SELECT name FROM settings WHERE name LIKE 'dev.process:%'").all().map(row => String(row.name).slice('dev.process:'.length))
      if (!await managed()) return own
      const { code, out } = await run('systemctl', ['--user', 'list-units', PREFIX + '*.service', '--all', '--plain', '--no-legend', '--no-pager', '--full'])
      if (code) throw new Silent()
      return [...own, ...out.split('\n').flatMap(line => UNIT.exec(line.trim().split(/\s+/)[0] ?? '')?.[1] ?? [])]
    },
    own: (id: string) => kept(id)?.pid,
  }
  return units
}
export type Units = ReturnType<typeof createUnits>
