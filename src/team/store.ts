import { randomUUID } from 'node:crypto'
import type { Principal } from '../../shared/contract.ts'
import type { Priority } from '../../shared/resources.ts'
import type { FrontRole, FrontState } from '../../shared/team.ts'
import type { Data } from '../common.ts'
import type { Store } from '../store.ts'

/** What the conversation of a front shows from outside, here or through the panel. */
export interface Seen {
  situation: string; text: string; progress: number | null; paused: boolean
  /** Null while it may still go on by itself. */
  over: 'done' | 'failed' | 'stopped' | null
  reason?: string
  agent: string; model: string | null; effort: string | null
  branch?: string | null; commit?: string | null
  /** Whether the commits and the files are where another machine can get them. */
  pushed?: boolean; dirty?: number; /** The branch has no commit of its own. */ empty?: boolean
  answer?: string
}
export interface Spec {
  agent: string; model: string | null; effort: string | null; mode: string | null; priority?: Priority
  /** The machine somebody chose. Null: the OTG chooses. */
  wanted: { id: string; name: string } | null
  /** The project in this machine, and the repository that finds it in the others. */
  project: string; repo: string | null
  /** Works in the folder of the project, without a branch of its own. */
  shared?: true
}
export interface Front {
  id: string; team: string; position: number; /** What the AI calls it in the plan. */ name: string; title: string; prompt: string; role: FrontRole; spec: Spec; waits: string[]
  state: FrontState; attempt: number; paused: boolean
  machine: { id: string; name: string } | null; session: string | null; project: string | null; branch: string | null; why: string | null; seen: Seen | null
  /** Since when its conversation is over, and since when the machine does not answer. */
  overAt: number | null; lostAt: number | null
  started: number | null; ended: number | null
  /** The last attempt whose fall was already told to who decides, and the one whose silence was. */
  told: number; lostTold: number
}
export interface Team {
  id: string; session: string; title: string; /** Who asked. Kept cut to what the fronts need. */ who: Principal; most: number; /** The conversation is called back at the end. */ wakes: boolean; /** A person stopped everything, and nobody is called for that. */ silent: boolean; created: number; ended: number | null
  /** The message of the queue that wakes the conversation, until it is delivered. */
  wake: string | null
}

const json = <T>(value: unknown, empty: T): T => { try { return typeof value === 'string' ? JSON.parse(value) ?? empty : empty } catch { return empty } }
const frontOf = (row: Data): Front => ({ ...row, paused: Boolean(row.paused), spec: json(row.spec, {}), waits: json(row.waits, []), machine: json(row.machine, null), seen: json(row.seen, null) }) as unknown as Front
const teamOf = (row: Data): Team => ({ ...row, who: json(row.who, {}), wakes: Boolean(row.wakes), silent: Boolean(row.silent) }) as unknown as Team
const JSONS = new Set(['spec', 'waits', 'machine', 'seen', 'who'])
const kept = (name: string, value: unknown) => value === undefined || value === null ? null : JSONS.has(name) ? JSON.stringify(value) : typeof value === 'boolean' ? Number(value) : value as string | number

export type TeamStore = ReturnType<typeof createTeamStore>
export function createTeamStore({ db }: Pick<Store, 'db'>) {
  function write(table: 'teams' | 'fronts', id: string, fields: Data) {
    const names = Object.keys(fields)
    if (names.length) db.prepare(`UPDATE ${table} SET ${names.map(name => name + ' = ?').join(', ')} WHERE id = ?`).run(...names.map(name => kept(name, fields[name])), id)
  }
  const fronts = (team: string) => db.prepare('SELECT * FROM fronts WHERE team = ? ORDER BY position').all(team).map(frontOf)
  return {
    fronts,
    team(id: string): Team | undefined { const row = db.prepare('SELECT * FROM teams WHERE id = ?').get(id); return row && teamOf(row) },
    /** The ones that still have something to do, or whose conversation was not woken yet. */
    open: (): Team[] => db.prepare('SELECT * FROM teams WHERE ended IS NULL OR wake IS NOT NULL ORDER BY created').all().map(teamOf),
    /** The last one of a conversation is the one on the screens. */
    last(session: string): Team | undefined { const row = db.prepare('SELECT * FROM teams WHERE session = ? ORDER BY ended IS NULL DESC, created DESC LIMIT 1').get(session); return row && teamOf(row) },
    sessions: (): string[] => db.prepare('SELECT DISTINCT session FROM teams').all().map(row => String(row.session)),
    addTeam({ session, title, who, most, wakes }: Pick<Team, 'session' | 'title' | 'who' | 'most' | 'wakes'>): Team {
      const id = randomUUID()
      db.prepare('INSERT INTO teams (id, session, title, who, most, wakes, created) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, session, title, JSON.stringify(who), most, Number(wakes), Date.now())
      return this.team(id)!
    },
    addFront(front: Pick<Front, 'id' | 'team' | 'position' | 'name' | 'title' | 'prompt' | 'role' | 'spec' | 'waits' | 'state'>) {
      db.prepare('INSERT INTO fronts (id, team, position, name, title, prompt, role, spec, waits, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(front.id, front.team, front.position, front.name, front.title, front.prompt, front.role, JSON.stringify(front.spec), JSON.stringify(front.waits), front.state)
    },
    saveTeam: (id: string, fields: Partial<Team>) => write('teams', id, fields),
    saveFront: (id: string, fields: Partial<Front>) => write('fronts', id, fields),
  }
}
