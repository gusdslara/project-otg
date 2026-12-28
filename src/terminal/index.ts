import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { bootId } from '../always/boot.ts'
import type { Principal, TerminalArea, TerminalLayout, TerminalTarget } from '../../shared/contract.ts'
import { HttpError, object, reply, type Data } from '../common.ts'
import { isLocal, type ModuleFactory, type OpenTerminal } from '../modules.ts'
import { tr } from '../i18n.ts'
import { wholeMachine } from '../scope.ts'
import { createSsh } from '../system/ssh.ts'
import { createTerminals, holding, PER_MACHINE, PER_PERSON, SESSION, sizeOf, type Seen } from './tmux.ts'

const NAME = 60, AREAS = 12, LAYOUT_BYTES = 256 * 1024
const GONE = 'O terminal não está mais aberto.', LOST = 'O lugar deste terminal saiu do seu acesso. Dá para encerrar, não para ler.'
type Row = { id: string; owner: string | null; name: string | null; target: TerminalTarget; created: number }

function nameOf(value: unknown): string {
  const name = typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim() : ''
  if (!name || name.length > NAME) throw new HttpError(400, 'Nome de terminal inválido.')
  return name
}

/** Only what the screens need to put the areas back: the grid is opaque, and nothing here is ever run. */
function layoutOf(value: unknown): TerminalLayout {
  const bad = () => new HttpError(400, 'Arranjo de terminais inválido.')
  const { version, active, areas } = object(value)
  if (!Number.isSafeInteger(version) || version < 0 || !Array.isArray(areas) || areas.length > AREAS) throw bad()
  if (active !== undefined && (typeof active !== 'string' || active.length > 40)) throw bad()
  const seen = new Set<string>()
  const clean: TerminalArea[] = areas.map(item => {
    const { id, name, terminals, grid } = object(item)
    if (typeof id !== 'string' || !/^[\w-]{1,40}$/.test(id) || seen.has(id) || !Array.isArray(terminals) || terminals.length > PER_MACHINE) throw bad()
    if (terminals.some(terminal => typeof terminal !== 'string' || !SESSION.test(terminal))) throw bad()
    if (grid !== null && grid !== undefined && typeof grid !== 'object') throw bad()
    seen.add(id)
    return { id, name: nameOf(name), terminals: [...new Set(terminals as string[])], grid: grid ?? null }
  })
  const layout = { version, ...(active === undefined ? {} : { active }), areas: clean }
  if (Buffer.byteLength(JSON.stringify(layout)) > LAYOUT_BYTES) throw new HttpError(413, 'O arranjo de terminais ficou grande demais.')
  return layout
}

/**
 * Who opened each terminal is kept in the table "terminals": only that person reads and types in it. An administrator lists and closes
 * the terminals of the others, without reading them.
 */
export const terminalModule: ModuleFactory = ({ db, stateDir, folder, publish, watched, projects, services }) => {
  let closed = false, announcing: NodeJS.Timeout | undefined
  const ssh = createSsh({ db, stateDir }), started = new Map<string, string>(), withheld = new Set<string>()
  const owner = (id: unknown) => typeof id === 'string' ? db.prepare('SELECT owner FROM terminals WHERE id = ?').get(id)?.owner as string | null | undefined ?? null : null
  // A terminal outlives the service: what it says while this one stops has nobody to hear it, and the database is already closed.
  const terminals = createTerminals((type, data) => {
    if (closed) return
    if (type === 'terminal') { if (watched() && !withheld.has(data.id)) publish(type, data, { owner: owner(data.id) }); return }
    const whose = owner(data.id)
    forget(data.id)
    publish(type, data, { owner: whose })
  }, { dir: join(stateDir, 'terminal'), legacy: process.env.OTG_TMUX_LEGACY === '' ? false : process.env.OTG_TMUX_LEGACY || 'otg' })

  const rowOf = (row: Data): Row => ({ id: String(row.id), owner: row.owner as string | null ?? null, name: row.name as string | null ?? null, target: JSON.parse(String(row.target)), created: Number(row.created) })
  const rows = () => new Map(db.prepare('SELECT id, owner, name, target, created FROM terminals').all().map(row => [String(row.id), rowOf(row)]))
  const mine = (who: Principal, row: Pick<Row, 'owner'>) => isLocal(who) || (row.owner ? row.owner === who.id : who.role === 'admin')
  const changed = (whose: string | null) => { if (!closed) publish('terminal.layout', { version: Number(db.prepare('SELECT version FROM terminal_layouts WHERE owner = ?').get(whose ?? 'local')?.version ?? 0) }, { owner: whose }) }

  /**
   * Up to this version every host of the same Linux user kept its terminals in one tmux server, and the oldest had no table. What is
   * still open there and started inside the home folder or a project of this host becomes of the administrators, once.
   */
  function adopt(items: Seen[], known: Map<string, Row>) {
    if (db.prepare("SELECT 1 FROM settings WHERE name = 'terminal.adopted'").get()) return
    const roots = [homedir(), ...projects().map(project => project.path)].map(path => { try { return realpathSync(path) } catch { return path } })
    for (const item of items) {
      if (!item.legacy || known.has(item.id) || !roots.some(root => item.start === root || item.start.startsWith(root + sep))) continue
      const target: TerminalTarget = { machine: true }
      db.prepare('INSERT OR IGNORE INTO terminals(id, owner, target, created) VALUES (?, NULL, ?, ?)').run(item.id, JSON.stringify(target), item.created)
      known.set(item.id, { id: item.id, owner: null, name: null, target, created: item.created })
    }
    db.prepare("INSERT OR REPLACE INTO settings(name, value) VALUES ('terminal.adopted', '1')").run()
  }

  /**
   * Where each terminal began, and the ones that ended with the machine and not by anybody's wish. tmux knows both only while it runs, and
   * the machine takes it along when it restarts.
   */
  const PLACES = 'terminal.places'
  const places: { boot?: string; folders: Record<string, string>; fallen: string[] } = { folders: {}, fallen: [], ...(() => { try { return JSON.parse(String(db.prepare('SELECT value FROM settings WHERE name = ?').get(PLACES)?.value ?? '{}')) } catch { return {} } })() }
  let written = ''
  function keep() {
    const text = JSON.stringify(places)
    if (closed || text === written) return
    db.prepare('INSERT OR REPLACE INTO settings(name, value) VALUES (?, ?)').run(PLACES, text)
    written = text
  }
  const now = bootId()
  if (now && places.boot && now !== places.boot) places.fallen = [...rows().keys()]
  if (now) places.boot = now
  keep()
  function forget(id: string) {
    db.prepare('DELETE FROM terminals WHERE id = ?').run(id)
    places.fallen = places.fallen.filter(item => item !== id)
    delete places.folders[id]
    keep()
  }

  /** Every terminal of this host that is open, whoever it belongs to. "surely": for who decides by it, a tmux that did not answer is not an empty list. */
  async function open(surely = false): Promise<OpenTerminal[]> {
    const { items, sure, missing } = await terminals.sessions(), known = rows()
    if (surely && !sure && !missing && known.size) throw new Error('O tmux não respondeu.')
    if (sure) adopt(items, known)
    const alive = new Set(items.map(item => item.id))
    for (const { id, start } of items) { started.set(id, start); if (known.has(id)) places.folders[id] = start }
    places.fallen = places.fallen.filter(id => known.has(id) && !alive.has(id))
    // One that has just been written may not be in tmux yet.
    if (sure) for (const row of known.values()) if (!alive.has(row.id) && !places.fallen.includes(row.id) && Date.now() - row.created > 15_000) forget(row.id)
    keep()
    // It opens again when somebody looks at it, and until then only its place is known.
    const waiting = places.fallen.map(id => ({ id, created: known.get(id)!.created, cwd: places.folders[id] ?? '', command: 'sh' }))
    return [...items, ...waiting].filter(item => known.has(item.id)).map(({ id, created, cwd, command, pid }: Pick<Seen, 'id' | 'created' | 'cwd' | 'command' | 'pid'>) => { const { name, target, owner } = known.get(id)!; return { id, name, created, cwd, command: 'ssh' in target ? 'ssh' : command, target, owner, ...(pid ? { pid } : {}) } })
  }

  /** Where a new terminal starts. Whatever came in the request only chooses among what is registered here. */
  function place(value: unknown, who: Principal): { target: TerminalTarget; cwd: string; command?: string[] } {
    const { machine, project, session, ssh: remote } = object(value)
    if (remote === undefined) {
      const target: TerminalTarget = machine === true ? { machine: true } : typeof project === 'string' ? { project } : typeof session === 'string' ? { session } : (() => { throw new HttpError(400, 'Destino de terminal inválido.') })()
      return { target, cwd: folder(target, who) }
    }
    // Another machine is outside every project: it asks for the same as the terminal of this whole machine.
    const cwd = folder({ machine: true }, who)
    const row = typeof remote === 'string' ? ssh.get(remote) : undefined
    if (!row) throw new HttpError(404, 'Este destino de ssh não está cadastrado nesta máquina.')
    const { user, address, port } = row
    if (!/^[a-z_][a-z0-9_.-]{0,63}$/i.test(user) || !/^[a-z0-9][a-z0-9.:-]{0,252}$/i.test(address) || !Number.isSafeInteger(port) || port < 1 || port > 65535) throw new HttpError(409, 'O cadastro deste destino de ssh está incompleto.')
    // The same arguments of the check made when it was registered, with the key of the server kept then. ssh stands by the first value it
    // reads: here there is a person to answer, so it may ask for the password of a key.
    return { target: { ssh: row.id }, cwd, command: holding(tr(who.language, 'Aperte Enter para fechar este terminal.'), ['ssh', '-o', 'BatchMode=no', '-o', 'ServerAliveInterval=30', ...ssh.argsOf(row)]) }
  }

  const opening = new Map<string, Promise<unknown>>()
  /** The machine restarted and took the program along: the terminal opens again in the same folder, and says it. */
  function reopen(row: Row, data: Data, who: Principal): Promise<unknown> {
    const current = opening.get(row.id)
    if (current) return current
    const work = (async () => {
      const { cwd, command } = place(row.target, who), last = places.folders[row.id]
      const folderOf = () => { try { return last ? realpathSync(last) : cwd } catch { return cwd } }
      await terminals.create(sizeOf(data), command ? cwd : folderOf(), command, { id: row.id,
        say: tr(who.language, 'A máquina reiniciou, e o programa que estava neste terminal terminou. Este é um terminal novo, na mesma pasta.'),
        ...(command ? { key: tr(who.language, 'Aperte Enter para conectar de novo.') } : {}) })
      places.fallen = places.fallen.filter(item => item !== row.id)
      keep()
    })().finally(() => opening.delete(row.id))
    opening.set(row.id, work)
    return work
  }

  /**
   * Whether the person still reaches the place where the terminal was opened: the grant may have changed since. A conversation that was
   * deleted takes nothing from whoever still has the project of its folder.
   */
  async function reached(row: Row, who: Principal): Promise<boolean> {
    if (wholeMachine(who)) return true
    if ('ssh' in row.target || 'machine' in row.target) return false
    const has = (target: TerminalTarget) => { try { folder(target, who); return true } catch (error) { return error instanceof HttpError && error.status === 409 } }
    if (has(row.target)) return true
    if ('project' in row.target) return false
    if (!started.has(row.id)) await open()
    const start = started.get(row.id) ?? places.folders[row.id] ?? ''
    return projects().some(project => { const path = (() => { try { return realpathSync(project.path) } catch { return project.path } })(); return (start === path || start.startsWith(path + sep)) && has({ project: project.id }) })
  }

  function layout(who: Principal): TerminalLayout {
    const row = db.prepare('SELECT layout, version FROM terminal_layouts WHERE owner = ?').get(who.id)
    return row ? { ...JSON.parse(String(row.layout)), version: Number(row.version) } : { version: 0, areas: [] }
  }

  async function action(data: Data, who: Principal): Promise<Data> {
    const whose = isLocal(who) ? null : who.id
    switch (data.action) {
      case 'list': return { items: (await open()).filter(item => who.role === 'admin' || mine(who, item)).map(({ pid: _pid, ...item }) => item) }
      case 'layout': return { layout: layout(who) }
      case 'save-layout': {
        const next = layoutOf(data.layout), current = layout(who)
        // Two devices do not write over each other: the one with the old version gets what is saved and adopts it.
        if (next.version !== current.version) throw new HttpError(409, 'O arranjo mudou em outro aparelho.', { layout: current })
        const saved = { ...next, version: current.version + 1 }, { version, ...rest } = saved
        db.prepare('INSERT OR REPLACE INTO terminal_layouts(owner, layout, version, updated) VALUES (?, ?, ?, ?)').run(who.id, JSON.stringify(rest), version, Date.now())
        changed(whose)
        return { layout: saved }
      }
    }
    if (data.action === 'open' && data.id === undefined) {
      const size = sizeOf(data), name = data.name === undefined ? null : nameOf(data.name), { target, cwd, command } = place(data.target, who)
      const all = await open()
      if (all.filter(item => item.owner === whose).length >= PER_PERSON) throw new HttpError(429, PER_PERSON + ' terminais abertos. Feche um para abrir outro.', { limit: PER_PERSON })
      if (all.length >= PER_MACHINE) throw new HttpError(429, 'Esta máquina chegou ao limite de ' + PER_MACHINE + ' terminais abertos.', { limit: PER_MACHINE })
      const id = await terminals.create(size, cwd, command)
      db.prepare('INSERT INTO terminals(id, owner, name, target, created) VALUES (?, ?, ?, ?, ?)').run(id, whose, name, JSON.stringify(target), Date.now())
      places.folders[id] = cwd
      keep()
      return terminals.snapshot(id)
    }
    if (typeof data.id !== 'string' || !SESSION.test(data.id)) throw new HttpError(400, 'Terminal inválido.')
    const found = db.prepare('SELECT id, owner, name, target, created FROM terminals WHERE id = ?').get(data.id), row = found && rowOf(found)
    // One that is of another person does not exist for whoever is not an administrator.
    if (!row || (!mine(who, row) && who.role !== 'admin')) throw new HttpError(409, GONE)
    if (data.action === 'close') { await close(row.id); return { ok: true } }
    if (!mine(who, row)) throw new HttpError(403, 'Este terminal é de outra pessoa. Pelo painel, você só pode encerrar.')
    // Until the person has the place back, nothing more of it goes out either.
    if (!await reached(row, who)) { withheld.add(row.id); throw new HttpError(409, LOST) }
    withheld.delete(row.id)
    if (places.fallen.includes(row.id) && ['open', 'snapshot', 'resize', 'input'].includes(data.action)) {
      await reopen(row, data, who)
      // It was typed for the program that ended, and a new shell would run it.
      if (data.action === 'input') return { ok: true }
    }
    switch (data.action) {
      case 'open': case 'snapshot': return terminals.snapshot(row.id)
      case 'resize': return { ok: true, ...await terminals.resize(row.id, data) }
      case 'input': await terminals.input(row.id, data.data); return { ok: true }
      case 'rename':
        db.prepare('UPDATE terminals SET name = ? WHERE id = ?').run(nameOf(data.name), row.id)
        changed(row.owner)
        return { ok: true }
    }
    throw new HttpError(400, 'Ação de terminal desconhecida.')
  }

  async function close(id: string) {
    if (!places.fallen.includes(id)) return terminals.close(id)
    const whose = owner(id)
    forget(id)
    publish('terminal.closed', { id }, { owner: whose })
  }

  services.terminals = { list: () => open(true), close }
  return {
    routes: { 'POST terminal': async ({ body, principal }) => reply(await action(object(body), principal)) },
    start() {
      // The screens that were open before this service started again are still following the old count.
      const tell = () => { if (watched()) { clearInterval(announcing); terminals.announce([...rows().keys()]) } }
      announcing = setInterval(tell, 500)
      announcing.unref()
    },
    close() { closed = true; clearInterval(announcing); terminals.stop() },
  }
}
