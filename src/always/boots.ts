import type { DatabaseSync } from 'node:sqlite'
import { uptime, userInfo } from 'node:os'
import type { BootReport } from '../../shared/always.ts'
import type { Place, Text } from '../../shared/contract.ts'
import { run, which } from '../system/exec.ts'
import { peek, touchedAt } from '../system/places.ts'
import { detectEnvironment } from '../setup.ts'
import { bootId } from './boot.ts'
import { keeperOf } from './keeper.ts'

/** Past this, the OTG came up because somebody opened it, and that proves nothing. */
export const PROOF_MS = 10 * 60_000
/** What is kept of a start besides what the screens get. tried: already asked to start once, whatever happens to this service meanwhile. */
export type Kept = Pick<BootReport, 'checkedAt' | 'units' | 'sessions' | 'cards' | 'alone'> & { tried?: Record<string, Text | null>; expected?: { unit: string; project: string | null }[]; first?: true
  /** Of what sessions and cards count, so each person counts only what they reach. */
  went?: Record<'sessions' | 'back' | 'asking', Pick<Place, 'project' | 'owner' | 'general'>[]> }
export type Boot = { boot: string; machineAt: number; otgAt: number; kept: Kept }

export const machineAt = () => { const at = Number(/^btime (\d+)$/m.exec(peek('/proc/stat') ?? '')?.[1]) * 1000; return at > 0 ? at : Math.round(Date.now() - uptime() * 1000) }

export function createBoots(db: DatabaseSync) {
  const read = (row: Record<string, any>): Boot => ({ boot: row.boot, machineAt: row.machineAt, otgAt: row.otgAt, kept: (() => { try { return JSON.parse(row.report ?? '{}') } catch { return {} } })() })
  const last = (): Boot | undefined => { const row = db.prepare('SELECT * FROM boots ORDER BY otgAt DESC LIMIT 1').get(); return row && read(row) }
  return {
    last,
    /** The start of the machine this service is in, written down the first time it sees it. */
    enter(): Boot {
      const on = machineAt(), before = last(), id = bootId() ?? (before && Math.abs(before.machineAt - on) < 120_000 ? before.boot : 'partida-' + on)
      // The start in which it was installed proves nothing: who opened it was the installation.
      db.prepare('INSERT OR IGNORE INTO boots VALUES (?, ?, ?, ?)').run(id, on, Date.now(), before ? null : '{"first":true}')
      db.prepare('DELETE FROM boots WHERE boot NOT IN (SELECT boot FROM boots ORDER BY otgAt DESC LIMIT 50)').run()
      return read(db.prepare('SELECT * FROM boots WHERE boot = ?').get(id)!)
    },
    keep(boot: Boot) { db.prepare('UPDATE boots SET report = ? WHERE boot = ?').run(JSON.stringify(boot.kept), boot.boot) },
  }
}
/** It came back soon after a restart. Whether it was by itself is another question. */
export const returned = (boot: Boot | undefined): boot is Boot => boot !== undefined && !boot.kept.first && boot.otgAt - boot.machineAt <= PROOF_MS

/**
 * True when it is the machine that opened the OTG, and not a person. Coming back soon after a restart is not enough: somebody may have entered
 * and opened it by hand, or have made the service of the user start by entering. Undefined where nothing tells.
 */
export async function byItself({ machineAt }: Pick<Boot, 'machineAt'>, env: NodeJS.ProcessEnv = process.env): Promise<true | undefined> {
  // The line of the cron and the script of the Termux:Boot say so themselves.
  if (env.OTG_PARTIDA === '1') return true
  if (detectEnvironment(env) === 'termux') return
  // systemd starts the services of who has "linger" with the machine, whoever enters it later.
  const since = touchedAt('/var/lib/systemd/linger/' + userInfo().username)
  if (since !== undefined && since < machineAt && peek('/proc/' + process.ppid + '/comm')?.trim() === 'systemd') {
    const keeper = await keeperOf()
    if (keeper.kind === 'systemd' && keeper.enabled) return true
  }
  return await nobodyHere() || undefined
}

/** True when nobody had entered the machine; undefined where the system does not tell. The list of "who" is empty where nobody keeps it, so it proves nothing. */
async function nobodyHere(): Promise<boolean | undefined> {
  if (!which('loginctl')) return
  const { code, out } = await run('loginctl', ['list-sessions', '--no-legend', '--no-pager'])
  if (code !== 0) return
  const ids = out.split('\n').flatMap(line => /^\s*([\w-]+)\s/.exec(line)?.[1] ?? [])
  if (!ids.length) return true
  const told = await run('loginctl', ['show-session', ...ids, '-p', 'Class'])
  return told.out.trim() ? !/^Class=user/m.test(told.out) : undefined
}
