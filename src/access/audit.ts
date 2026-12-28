import type { AuditEntry } from '../../shared/contract.ts'
import type { Data } from '../common.ts'
import { network } from './credentials.ts'
import type { Directory } from './directory.ts'

export type AuditInput = Omit<AuditEntry, 'id' | 'at'>

/** Only these fields of a request are ever written. A key, a code, a password, the text of a message and the content of a file are not here. */
const FIELDS = ['action', 'op', 'plan', 'project', 'session', 'machine', 'other', 'path', 'name', 'unit', 'tool', 'tools', 'version', 'only', 'enabled', 'agent', 'method', 'port', 'localPort',
  'domain', 'host', 'user', 'address', 'role', 'state', 'device', 'branch', 'what', 'when', 'login', 'sizeMb', 'take', 'clipboard', 'id', 'kind', 'step', 'capability', 'language', 'organization', 'column', 'toSession', 'groups', 'members', 'parent',
  'provider', 'account', 'instance', 'policy', 'minutes', 'until', 'label', 'sent'] as const
const LONG = 200

export function auditParams(body: Data | undefined): Data | undefined {
  const plain = (value: unknown): unknown => typeof value === 'string' ? value.slice(0, LONG) : typeof value === 'number' || typeof value === 'boolean' ? value : undefined
  const found: [string, unknown][] = [body ?? {}, body?.params ?? {}, body?.target ?? {}].flatMap(part => FIELDS.flatMap((name): [string, unknown][] => {
    const value = Object.hasOwn(part, name) ? part[name] : undefined
    const kept = Array.isArray(value) ? value.slice(0, 20).map(plain).filter(item => item !== undefined) : plain(value)
    return kept === undefined ? [] : [[name, kept]]
  }))
  if (Array.isArray(body?.grants)) found.push(['grants', body.grants.slice(0, 20).map(grantLine)])
  return found.length ? Object.fromEntries(found.reverse()) : undefined
}

/** One access in one line, without words, so it reads the same in every language: "casa: /srv/loja, /home/ana terminal.open". */
const grantLine = ({ machine, projects, folders, extras }: Data) => [machine + ':', projects === '*' ? '*' : [...(Array.isArray(projects) ? projects.map(item => item?.path) : []), ...(Array.isArray(folders) ? folders : [])].join(', '),
  ...(Array.isArray(extras) ? extras : [])].join(' ').slice(0, 2 * LONG)

/** How long the refusals of a stranger are added up, and from how many addresses each one still has a line of its own. */
const DOOR_MS = 5 * 60_000, ADDRESSES = 10

/**
 * The log can never be erased, and anybody may be refused as many times as they want. So the first refusal of each address is written at
 * once, and what follows it becomes one line with the number of attempts; from many addresses, all that is left over becomes one line too.
 * `about`: what is being tried. It is never something the stranger made up, or each new word would open another count.
 */
export function createDoorLog(write: (entry: AuditInput) => void, { every = DOOR_MS, addresses = ADDRESSES } = {}) {
  type Count = { entry: AuditInput; attempts: number }
  const doors = new Map<string, { from: Map<string, Count>; rest?: Count }>()
  let timer: NodeJS.Timeout | undefined
  const add = (count: Count, entry: AuditInput) => { count.entry = entry; count.attempts++ }
  const tell = ({ entry, attempts }: Count) => { if (attempts) write({ ...entry, params: { ...entry.params, attempts } }) }
  function flush() {
    clearTimeout(timer)
    timer = undefined
    const all = [...doors.values()]
    doors.clear()
    for (const { from, rest } of all) { for (const count of from.values()) tell(count); if (rest) tell(rest) }
  }
  return {
    refused(entry: AuditInput, about: string) {
      const door = doors.get(about) ?? { from: new Map<string, Count>() }, ip = network(entry.ip ?? undefined), seen = door.from.get(ip)
      doors.set(about, door)
      if (!timer) { timer = setTimeout(flush, every); timer.unref() }
      if (seen) return add(seen, entry)
      if (door.from.size < addresses) { door.from.set(ip, { entry, attempts: 0 }); return write(entry) }
      add(door.rest ??= { entry, attempts: 0 }, { ...entry, ip: null })
    },
    flush,
  }
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const LIMIT = 1000

/**
 * One line for each marked request, also when it was refused. While the database is out the last lines wait in memory; a request never
 * waits for this. Without a database there is no log.
 */
export function createAudit(directory: Pick<Directory, 'transaction' | 'writable'>, { retry = 5000 } = {}) {
  const waiting: (AuditInput & { at: number })[] = []
  let lost = 0, working: Promise<void> | undefined, timer: NodeJS.Timeout | undefined

  async function flush() {
    while (waiting.length && directory.writable()) {
      const batch = waiting.slice(0, 100)
      await directory.transaction(async query => {
        for (const { at, user, ip, machine, action, target, params, result, detail } of batch) {
          await query('insert into access.audit (tenant_id, at, user_id, user_name, ip, machine, action, target, params, result, detail) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
            [new Date(at), user && UUID.test(user.id) ? user.id : null, user?.name ?? null, ip, machine, action, target ?? null, params ? JSON.stringify(params) : null, result, detail?.slice(0, 500) ?? null])
        }
      })
      waiting.splice(0, batch.length)
    }
    if (lost) { console.error(`Registro: ${lost} linhas se perderam enquanto o banco esteve fora.`); lost = 0 }
  }
  function soon() {
    working ??= flush().catch(error => { console.error('Registro:', (error as Data)?.code ?? 'erro desconhecido') }).finally(() => {
      working = undefined
      if (waiting.length) { clearTimeout(timer); timer = setTimeout(soon, retry); timer.unref() }
    })
  }

  return {
    write(entry: AuditInput) {
      waiting.push({ ...entry, at: Date.now() })
      if (waiting.length > LIMIT) { waiting.shift(); lost++ }
      soon()
    },
    /** Waits until what was written is in the database. */
    async settled() { while (working) await working },
    async close() { clearTimeout(timer); await working },
  }
}
export type Audit = ReturnType<typeof createAudit>
