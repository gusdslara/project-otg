import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { MACHINE_ICONS, type MachineIcon, type MachineRole } from '../../shared/contract.ts'
import { digest, HttpError, secret, type Data } from '../common.ts'

/** `previous` still opens until the machine calls with the new credential. */
export type MachineEntry = { id: string; hash: string; previous?: string; name?: string; role?: MachineRole; icon?: MachineIcon; parent?: string }
type Saved = { hash?: string; previous?: string; replaces?: string; name?: string; role?: MachineRole; icon?: MachineIcon; parent?: string; at?: number; removed?: true }
type State = Record<string, Saved>

const HASH = /^[a-f0-9]{64}$/
const ID = /^[a-z0-9][a-z0-9._-]{0,127}$/i
/** The machines marked as production, apart from the entries: version 0.3.1 writes an entry whole when it changes its credential, and keeps every other key. No machine can have this name. */
const PRODUCTION = '@production'
const ROLES: readonly MachineRole[] = ['dev', 'deploy', 'other', 'phone']
/** A credential nobody has: the machine exists and waits for its activation code. */
const nobody = () => digest(secret())

/**
 * The machines this relay knows: the ones of relay.json, which is never written here, plus what the panel changed, kept in hosts.json.
 * Version 0.3.1 ignores the entries that are not in relay.json and keeps them when it writes the file.
 */
export function createMachines(configured: Data, { file, rewrite }: {
  /** hosts.json in OTG_STATE_DIR. Without it nothing can be added, and a new credential goes to relay.json through "rewrite". */
  file?: string
  rewrite?: (id: string, hash: string) => boolean | Promise<boolean>
} = {}) {
  const base = new Map<string, string>()
  for (const [id, hash] of Object.entries(configured)) {
    // One bad entry leaves only that machine out.
    if (ID.test(id) && HASH.test(String(hash))) base.set(id, String(hash))
    else console.error(`Máquina “${id.slice(0, 60)}” ignorada: o nome ou o hash em "hosts" é inválido.`)
  }
  const listeners = new Set<() => void>()
  let production = new Set<string>(), state: State = read()

  function read(): State {
    if (!file) return {}
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'))
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Formato inesperado.')
      if (Array.isArray(saved[PRODUCTION])) production = new Set(saved[PRODUCTION].filter((id: unknown) => typeof id === 'string'))
      return Object.fromEntries(Object.entries<Saved>(saved).filter(([id, entry]) => ID.test(id) && entry && typeof entry === 'object'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
      console.error(`${file} está ilegível e foi ignorado; o que havia nele ficou com o final .ruim.`)
      // The machines added on the panel live only here, so what was in the file is not written over.
      try { renameSync(file, file + '.ruim') } catch { /* It stays where it is until the next change. */ }
      return {}
    }
  }

  /** Written whole before it counts: a change that could not be saved did not happen. */
  function save(next: State, marks = production) {
    if (file) {
      const temporary = file + '.tmp.' + process.pid
      try {
        writeFileSync(temporary, JSON.stringify({ ...next, ...(marks.size ? { [PRODUCTION]: [...marks] } : {}) }, null, 2) + '\n', { mode: 0o600 })
        renameSync(temporary, file)
      } catch { throw new HttpError(503, 'Não foi possível guardar o cadastro de máquinas. Confira o espaço em disco do intermediador.') }
    }
    state = next
    production = marks
    for (const listener of [...listeners]) listener()
  }

  function entryOf(id: string): MachineEntry | undefined {
    const original = base.get(id), saved = Object.hasOwn(state, id) ? state[id] : undefined
    if (!original && !saved) return
    const { name, role, icon, parent } = saved ?? {}
    const facts = { id, ...(typeof name === 'string' && name ? { name } : {}), ...(ROLES.includes(role!) ? { role } : {}), ...(MACHINE_ICONS.includes(icon!) ? { icon } : {}), ...(typeof parent === 'string' ? { parent } : {}) }
    // Somebody who edits the credential in relay.json by hand still wins over what was saved for the old one.
    const stands = original ? saved?.replaces === original : !saved?.replaces
    if (stands && saved?.removed) return
    if (stands && HASH.test(String(saved?.hash))) return { ...facts, hash: saved!.hash!, ...(HASH.test(String(saved!.previous)) ? { previous: saved!.previous } : {}) }
    return original ? { ...facts, hash: original } : undefined
  }

  const get = (id: string) => entryOf(id)
  const known = (id: string): MachineEntry => {
    const entry = entryOf(id)
    if (!entry) throw new HttpError(404, 'Máquina indisponível.')
    return entry
  }
  const change = (id: string, patch: Saved) => {
    const original = base.get(id), { hash, previous } = known(id)
    save({ ...state, [id]: { ...state[id], hash, ...(previous ? { previous } : { previous: undefined }), ...(original ? { replaces: original } : {}), ...patch } })
  }

  return {
    /** Whether what is added or changed here survives a restart. */
    durable: Boolean(file),
    get,
    list: (): MachineEntry[] => [...new Set([...base.keys(), ...Object.keys(state)])].map(entryOf).filter(entry => entry !== undefined),
    /** It answers nothing until an activation code gives it a credential. */
    add({ id, name, role, parent }: { id: string; name: string; role: MachineRole; parent?: string }): MachineEntry {
      if (!file) throw new HttpError(422, 'O intermediador não tem onde guardar máquinas novas. Defina OTG_STATE_DIR no serviço dele e tente de novo.')
      if (!ID.test(id)) throw new HttpError(400, 'Use letras, números, ponto e traço no código da máquina.')
      if (typeof name !== 'string' || !name.trim() || name.length > 60) throw new HttpError(400, 'Nome da máquina inválido.')
      if (!ROLES.includes(role)) throw new HttpError(400, 'Papel da máquina inválido.')
      if (entryOf(id)) throw new HttpError(409, 'Já existe uma máquina com este código.')
      if (parent !== undefined) known(parent)
      const original = base.get(id)
      save({ ...state, [id]: { ...(original ? { replaces: original } : {}), hash: nobody(), name: name.trim(), role, ...(parent ? { parent } : {}), at: Date.now() } })
      return known(id)
    },
    update(id: string, { name, role, icon }: { name?: string; role?: MachineRole; icon?: MachineIcon | null }): MachineEntry {
      if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 60)) throw new HttpError(400, 'Nome da máquina inválido.')
      if (role !== undefined && !ROLES.includes(role)) throw new HttpError(400, 'Papel da máquina inválido.')
      if (icon != null && !MACHINE_ICONS.includes(icon)) throw new HttpError(400, 'Ícone desconhecido.')
      if (!file) throw new HttpError(422, 'O intermediador não tem onde guardar esta mudança. Defina OTG_STATE_DIR no serviço dele e tente de novo.')
      change(id, { ...(name === undefined ? {} : { name: name.trim() }), ...(role === undefined ? {} : { role }), ...(icon === undefined ? {} : { icon: icon ?? undefined }) })
      return known(id)
    },
    /** The mark of production, for the machine without a role chosen here. It stands beside what the machine tells, which a relay that goes back to 0.3.1 forgets. */
    production: (id: string) => production.has(id),
    markProduction(id: string, on: boolean) {
      if (production.has(id) === on) return
      const marks = new Set(production)
      if (on) marks.add(id); else marks.delete(id)
      save(state, marks)
    },
    /** Its credential stops working at once. One of relay.json is only marked, and with a credential nobody has, so an older version refuses it too. */
    remove(id: string) {
      known(id)
      if (!file) throw new HttpError(422, 'Esta máquina está em relay.json. Tire de lá e reinicie o intermediador.')
      const original = base.get(id), { [id]: _, ...rest } = state
      save(original ? { ...rest, [id]: { replaces: original, hash: nobody(), removed: true } } : rest, new Set([...production].filter(item => item !== id)))
    },
    /** A credential that was just given out. The one before it opens until `confirm`. Says whether it was saved. */
    async rotate(id: string, hash: string): Promise<boolean> {
      // The one in use is the last that called. A code redeemed twice before the machine calls does not throw it away.
      const { hash: current, previous: before = current } = known(id)
      if (file) { try { change(id, { hash, previous: before }); return true } catch { /* It stands in memory, as below. */ } }
      const persisted = !file && rewrite ? await Promise.resolve(rewrite(id, hash)).catch(() => false) : false
      state = { ...state, [id]: { ...state[id], hash, previous: before, ...(base.has(id) ? { replaces: base.get(id) } : {}) } }
      for (const listener of [...listeners]) listener()
      return persisted
    },
    /** The machine called with the new credential: the old one opens nothing any more. */
    confirm(id: string) {
      if (!entryOf(id)?.previous) return
      try { change(id, { previous: undefined }) } catch {
        state = { ...state, [id]: { ...state[id], previous: undefined } }
        for (const listener of [...listeners]) listener()
      }
    },
    onChange(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}
export type Machines = ReturnType<typeof createMachines>
