import { existsSync, readFileSync, statSync } from 'node:fs'

/** Where the system keeps its files. The tests point it to a pretend system; nothing that comes from outside changes it. */
export const places = { root: '', helper: '/usr/local/lib/otg/otg-admin', updater: '' }
export const at = (path: string) => places.root + path

/** The waits of the operations, which the tests shorten. */
export const timing = { planMs: 5 * 60_000, keepMs: 60_000, taskMs: 30 * 60_000, idleMs: 6 * 3_600_000, idleStepMs: 15_000, watchMs: 1000, detachedMs: 20 * 60_000, loginMs: 15 * 60_000, loginStepMs: 400, cacheMs: 60_000, spaceMs: 10 * 60_000, standMs: 1500 }

/** A system file, or undefined when it is missing or closed to this user. */
export function peek(path: string): string | undefined {
  try { return readFileSync(at(path), 'utf8') } catch { return undefined }
}
export const present = (path: string) => existsSync(at(path))
export const touchedAt = (path: string) => statSync(at(path), { throwIfNoEntry: false })?.mtimeMs
