import { chmodSync, renameSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { Range, Series } from '../../shared/contract.ts'

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** From the finest to the coarsest, with how long each one is kept. The coarsest is only of the machine. */
const STEPS = [{ ms: MINUTE, keep: DAY }, { ms: 10 * MINUTE, keep: 7 * DAY }, { ms: HOUR, keep: 30 * DAY }, { ms: 6 * HOUR, keep: 365 * DAY, machine: true }] as const
const WINDOWS: Record<Range, { span: number; step: number }> = {
  '1h': { span: HOUR, step: MINUTE }, '24h': { span: DAY, step: MINUTE }, '7d': { span: 7 * DAY, step: 10 * MINUTE }, '30d': { span: 30 * DAY, step: HOUR }, '1y': { span: 365 * DAY, step: 6 * HOUR },
}
type Point = [at: number, avg: number, max: number]
type Minute = { project: string; series: string; at: number; sum: number; count: number; max: number }
/** What waits for a disk that does not take it now: some hours of a machine with many projects. */
const WAITING = 50_000
/** SQLITE_CORRUPT and SQLITE_NOTADB. A full disk or a busy file says nothing against what is saved. */
const damaged = (error: unknown) => [11, 26].includes(Number((error as { errcode?: number }).errcode) & 0xff)

function open(file: string): DatabaseSync {
  const start = () => {
    const db = new DatabaseSync(file)
    try {
      db.exec(`PRAGMA busy_timeout = 2000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
        CREATE TABLE IF NOT EXISTS points (
          project TEXT NOT NULL DEFAULT '', series TEXT NOT NULL, step INTEGER NOT NULL, at INTEGER NOT NULL, avg REAL NOT NULL, max REAL NOT NULL,
          PRIMARY KEY (project, series, step, at)
        ) STRICT, WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS condensed (step INTEGER PRIMARY KEY, until INTEGER NOT NULL) STRICT;`)
      // Damage often shows only when the rows are read.
      db.prepare('SELECT count(DISTINCT series) FROM points').get(); db.prepare('SELECT count(until) FROM condensed').get()
      return db
    } catch (error) { db.close(); throw error }
  }
  if (file === ':memory:') return start()
  // A damaged file is put aside and another starts. For any other reason the file stays as it is, with all it has, and the service goes on without it.
  const aside = (error: unknown) => { console.error('Medidas da máquina: o histórico não abriu e fica só na memória até o OTG reiniciar: ' + (error instanceof Error ? error.message.slice(0, 200) : 'motivo desconhecido')); return open(':memory:') }
  let db: DatabaseSync
  try { db = start() } catch (error) {
    if (!damaged(error)) return aside(error)
    try {
      renameSync(file, file + '.estragado')
      for (const end of ['-wal', '-shm']) rmSync(file + end, { force: true })
      db = start()
      console.error('Medidas da máquina: o arquivo do histórico estava estragado. Ele ficou guardado em metrics.db.estragado e outro começou.')
    } catch (again) { return aside(again) }
  }
  try { chmodSync(file, 0o600) } catch { /* A disk without permissions. */ }
  return db
}

/** What each measure was, minute by minute, and then with less and less detail. */
export function createHistory(file: string) {
  const db = open(file)
  const put = db.prepare('INSERT OR REPLACE INTO points VALUES (?, ?, ?, ?, ?, ?)')
  // Numbers go to SQLite with decimals, and a division between them would not fall on the step.
  const condense = db.prepare(`INSERT OR REPLACE INTO points
    SELECT project, series, @step, at / CAST(@step AS INTEGER) * CAST(@step AS INTEGER) AS slot, avg(avg), max(max) FROM points WHERE project = @project AND series = @series AND step = @finer AND at >= @from AND at < @to GROUP BY slot`)
  const drop = db.prepare('DELETE FROM points WHERE project = ? AND series = ? AND step = ? AND at < ?')
  const read = db.prepare('SELECT at, avg, max FROM points WHERE project = ? AND series = ? AND step = ? AND at >= ? AND at <= ? ORDER BY at')
  const recent = db.prepare('SELECT at / CAST(@step AS INTEGER) * CAST(@step AS INTEGER) AS slot, avg(avg) AS avg, max(max) AS max FROM points WHERE project = @project AND series = @series AND step = 60000 AND at >= @from AND at <= @to GROUP BY slot ORDER BY slot')
  const lastAt = db.prepare('SELECT max(at) AS at FROM points WHERE step = ? AND at <= ?')
  const oldest = db.prepare('SELECT min(at) AS at FROM points WHERE project = ? AND series = ? AND step = ?')
  const lines = new Map(db.prepare('SELECT DISTINCT project, series FROM points').all().map(row => [row.project + ' ' + row.series, { project: String(row.project), series: String(row.series) }]))
  const until = new Map(db.prepare('SELECT step, until FROM condensed').all().map(row => [Number(row.step), Number(row.until)]))
  /** The minutes still being measured. */
  const minutes = new Map<string, Minute>()
  /** The ones that ended and are not saved yet. */
  let waiting: Minute[] = []
  let cleaned: number | undefined, ticked = -Infinity

  function all(work: () => void) {
    db.exec('BEGIN')
    try { work(); db.exec('COMMIT') } catch (error) { try { db.exec('ROLLBACK') } catch { /* A full disk may have undone it already. */ } throw error }
  }
  function save(minute: Minute) {
    put.run(minute.project, minute.series, MINUTE, minute.at, minute.sum / minute.count, minute.max)
    lines.set(minute.project + ' ' + minute.series, { project: minute.project, series: minute.series })
  }

  return {
    /** Only keeps it: what may fail is `tick`. */
    add(project: string, series: Series, value: number, at: number) {
      if (!Number.isFinite(value)) return
      const key = project + ' ' + series, minute = Math.floor(at / MINUTE) * MINUTE, current = minutes.get(key)
      if (current?.at === minute) { current.sum += value; current.count++; current.max = Math.max(current.max, value); return }
      if (current) waiting.push(current)
      minutes.set(key, { project, series, at: minute, sum: value, count: 1, max: value })
    },
    /** Once a minute: writes what ended, joins it in larger steps and takes out what is too old. */
    tick(now: number) {
      for (const [key, minute] of minutes) if (minute.at + MINUTE <= now || minute.at > now + MINUTE) { waiting.push(minute); minutes.delete(key) }
      // What was measured while the clock was ahead has no place in the line.
      waiting = waiting.filter(minute => minute.at <= now + MINUTE).slice(-WAITING)
      const ahead = STEPS.slice(1).filter(({ ms }) => (until.get(ms) ?? 0) > now + ms), joined = new Map<number, number>()
      // The last step before the jump may have been closed in the middle, so it is joined again.
      const back = (ms: number) => Number(lastAt.get(ms, now)?.at ?? 0)
      const due = STEPS.slice(1).filter(step => ahead.includes(step) || Math.floor(now / step.ms) * step.ms > (until.get(step.ms) ?? 0))
      // A clock that has just jumped may jump back, and until then everything looks too old: it only cleans after an hour of steady time.
      if (cleaned === undefined || now < cleaned || now - ticked > 2 * HOUR) cleaned = now
      ticked = now
      const clean = now - cleaned >= HOUR
      if (!waiting.length && !due.length && !clean) return
      all(() => {
        for (const minute of waiting) save(minute)
        if (ahead.length) db.prepare('DELETE FROM points WHERE at > ?').run(now + MINUTE)
        for (const step of due) {
          const since = ahead.includes(step) ? back(step.ms) : until.get(step.ms) ?? 0
          const to = Math.floor(now / step.ms) * step.ms, finer = STEPS[STEPS.indexOf(step) - 1].ms
          for (const { project, series } of lines.values()) if (!project || !('machine' in step)) condense.run({ step: step.ms, project, series, finer, from: since, to })
          db.prepare('INSERT OR REPLACE INTO condensed VALUES (?, ?)').run(step.ms, to)
          joined.set(step.ms, to)
        }
        if (clean) for (const { project, series } of lines.values()) for (const { ms, keep } of STEPS) drop.run(project, series, ms, now - keep)
      })
      // Only what was really saved counts: a disk without space undoes the whole turn, and the next one tries again.
      waiting = []
      for (const [ms, to] of joined) until.set(ms, to)
      if (clean) cleaned = now
    },
    /** `since` is where the window starts, or the first measure when there is nothing older. */
    points(project: string, series: Series, range: Range, now: number): { stepMs: number; since: number; points: Point[] } {
      const { span, step } = WINDOWS[range], start = Math.floor((now - span) / step) * step
      const rows = read.all(project, series, step, start, now)
      // The step still open is not joined yet, so it comes from the minutes.
      if (step > MINUTE) rows.push(...recent.all({ project, series, step, from: Math.max(until.get(step) ?? 0, start), to: now }).map(row => ({ ...row, at: row.slot })))
      const first = Math.min(...STEPS.map(({ ms }) => oldest.get(project, series, ms)?.at).filter(at => at !== null && at !== undefined).map(Number))
      const tidy = (value: unknown) => Math.round(Number(value) * 100) / 100
      return { stepMs: step, since: Number.isFinite(first) ? Math.max(start, first) : start, points: rows.map(row => [Number(row.at), tidy(row.avg), tidy(row.max)]) }
    },
    /** A project taken out of the panel leaves nothing behind. */
    forget(project: string) {
      if (!project || ![...lines.values(), ...minutes.values(), ...waiting].some(line => line.project === project)) return
      db.prepare('DELETE FROM points WHERE project = ?').run(project)
      for (const [key, line] of [...lines]) if (line.project === project) lines.delete(key)
      for (const [key, line] of [...minutes]) if (line.project === project) minutes.delete(key)
      waiting = waiting.filter(line => line.project !== project)
    },
    size: () => Number(db.prepare('SELECT count(*) AS count FROM points').get()!.count),
    close() { try { all(() => { for (const minute of [...waiting, ...minutes.values()]) save(minute) }) } catch { /* The last minute is not worth a failure. */ } db.close() },
  }
}
export type History = ReturnType<typeof createHistory>
