import type { DatabaseSync } from 'node:sqlite'
import type { Unit } from '../../shared/contract.ts'
import type { AlwaysUnit } from '../../shared/always.ts'

type Row = Record<string, any>
const read = (row: Row): AlwaysUnit => ({
  unit: row.unit, name: row.name, project: row.project ?? null, on: { by: row.onBy ?? null, at: row.onAt }, ...(row.stoppedAt ? { stopped: { by: row.stoppedBy ?? null, at: row.stoppedAt } } : {}),
})
/** The services that a person wants on, and the ones among them that a person stopped: those stay stopped. */
export const createMarks = (db: DatabaseSync) => ({
  list: (): AlwaysUnit[] => db.prepare('SELECT * FROM always_units ORDER BY name').all().map(read),
  on({ id, name, project }: Pick<Unit, 'id' | 'name' | 'project'>, by: string | null, alive: boolean) {
    const now = Date.now()
    db.prepare('INSERT OR REPLACE INTO always_units VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, name, project ?? null, by, now, null, alive ? null : now)
  },
  off: (unit: string) => { db.prepare('DELETE FROM always_units WHERE unit = ?').run(unit) },
  /** False when there was nothing to change. */
  stopped: (unit: string, by: string | null) => db.prepare('UPDATE always_units SET stoppedBy = ?, stoppedAt = ? WHERE unit = ? AND stoppedAt IS NULL').run(by, Date.now(), unit).changes > 0,
  started: (unit: string) => db.prepare('UPDATE always_units SET stoppedBy = NULL, stoppedAt = NULL WHERE unit = ? AND stoppedAt IS NOT NULL').run(unit).changes > 0,
})
export type Marks = ReturnType<typeof createMarks>
