import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { SpaceItem } from '../../shared/contract.ts'
import type { HostContext } from '../modules.ts'
import type { DockerSpace } from './docker.ts'
import type { System } from './system.ts'
import type { Units } from './units.ts'

/** `project` is only here: absent is of the machine, and the answer never has it. */
export type SpaceRow = SpaceItem & { project?: string }
export type Folder = { total: number; redo: number }
/** What the tools of a project make again by themselves. */
const REDO = new Set(['node_modules', 'target', 'dist', 'build', '.next', '.svelte-kit', '.nuxt', '.gradle', '.venv', 'venv', '__pycache__', '.turbo', '.cache', '.parcel-cache', '.angular', 'coverage', '.kotlin'])
const STORES: [string, string][] = [['.cache', 'Cache de programas'], ['.npm', 'Cache do npm'], ['.bun/install/cache', 'Cache do Bun'], ['.gradle/caches', 'Cache do Gradle'], ['.m2/repository', 'Cache do Maven'], ['.cargo/registry', 'Cache do Cargo'], ['go/pkg/mod', 'Cache do Go'], ['.local/share/pnpm/store', 'Cache do pnpm']]
const PACKAGES = ['/var/cache/apt/archives', '/var/cache/dnf', '/var/cache/pacman/pkg', '/var/cache/zypp', '/var/cache/apk']
const DU_MS = 20 * 60_000

/** The lines of "du -k", in which each folder comes after what is inside it. The innermost projects are taken out of the total of the outer one. */
export function parseDu(text: string, root: string): Folder | undefined {
  let total: number | undefined, redo = 0
  const taken: string[] = [], rows = text.split('\n').flatMap(line => { const [, size, path] = /^(\d+)\s+(.+)$/.exec(line) ?? []; return path ? [{ bytes: Number(size) * 1024, path }] : [] })
  for (const { bytes, path } of rows.reverse()) {
    if (path === root) { total = bytes; continue }
    // From the outside in: a "dist" inside "node_modules" is already in the count.
    if (!REDO.has(basename(path)) || taken.some(outer => path.startsWith(outer))) continue
    taken.push(path + '/'); redo += bytes
  }
  return total === undefined ? undefined : { total, redo }
}

export function createSpace(sys: System, context: Pick<HostContext, 'db' | 'projects'>, units: Units) {
  const db: DatabaseSync = context.db
  const save = (project: string, what: string, data: unknown, at: number) => { db.prepare('INSERT OR REPLACE INTO project_facts VALUES (?, ?, ?, ?)').run(project, what, JSON.stringify(data), at) }
  const load = <T>(project: string, what: string): { data: T; at: number } | undefined => {
    const row = db.prepare('SELECT data, at FROM project_facts WHERE project = ? AND what = ?').get(project, what)
    try { return row && { data: JSON.parse(String(row.data)) as T, at: Number(row.at) } } catch { return undefined }
  }

  /** Slowly and out of the way of everything else: the disk of who is working comes first. */
  async function du(path: string, whole = false): Promise<string> {
    const base = ['du', '-x', '-k', ...(whole ? ['-s'] : [])], calm = [...(sys.has('ionice') ? ['ionice', '-c3'] : []), ...(sys.has('nice') ? ['nice', '-n19'] : [])]
    const run = async (more: string[]) => { const [file, ...args] = [...calm, ...base, ...more, path]; return sys.run(file, args, { ms: DU_MS, bytes: 256 * 1024 * 1024 }) }
    // It ends with an error when one folder is closed to this user, and still tells the rest. Small folders do not matter here; not every "du" knows how to skip them.
    const { out } = whole ? await run([]) : await run(['--threshold=1M'])
    return out || (whole ? '' : (await run([])).out)
  }
  async function folder(path: string): Promise<Folder | undefined> {
    if (!existsSync(path)) return
    return parseDu(await du(path), path) ?? parseDu(await du(path, true), path)
  }

  async function project(id: string, path: string): Promise<Folder | undefined> {
    const found = await folder(path)
    if (found) save(id, 'disk', found, sys.now())
    return found
  }

  let running: Promise<void> | undefined
  async function all(measured: (project: string, folder: Folder) => void) {
    for (const item of context.projects()) { const found = await project(item.id, item.path); if (found) measured(item.id, found) }
    const rows: SpaceRow[] = [], docker: DockerSpace | undefined = units.docker.reached() ? await units.docker.space().catch(() => undefined) : await units.helperSpace()
    if (docker) {
      units.setVolumes(docker.volumes)
      const volumes = [...docker.volumes.values()].reduce((sum, bytes) => sum + bytes, 0)
      if (docker.images.bytes) rows.push({ id: 'docker-images', what: { text: 'Imagens do Docker' }, ...docker.images, ...(docker.images.freeable ? { fix: { op: 'space.free', params: { what: ['docker-images'] } } } : {}) })
      if (docker.cache.bytes) rows.push({ id: 'docker-cache', what: { text: 'Cache de construção do Docker' }, ...docker.cache, ...(docker.cache.freeable ? { fix: { op: 'space.free', params: { what: ['docker-cache'] } } } : {}) })
      if (volumes) rows.push({ id: 'docker-volumes', what: { text: 'Volumes do Docker' }, bytes: volumes, freeable: 0 })
    }
    for (const path of PACKAGES.filter(path => sys.list(path).length)) {
      const bytes = parseDu(await du(path, true), path)?.total
      if (bytes) rows.push({ id: 'package-cache', what: { text: 'Pacotes já instalados' }, bytes, freeable: bytes, fix: { op: 'space.free', params: { what: ['package-cache'] } } })
    }
    for (const [name, text] of STORES) { const found = await folder(join(sys.home, name)); if (found && found.total >= 1024 * 1024) rows.push({ id: 'store:' + name, what: { text }, bytes: found.total, freeable: found.total }) }
    if (sys.list('/var/log').length) { const logs = parseDu(await du('/var/log', true), '/var/log')?.total; if (logs) rows.push({ id: 'logs', what: { text: 'Logs do sistema' }, bytes: logs, freeable: 0 }) }
    save('', 'space', rows, sys.now())
  }

  return {
    /** One at a time; asking again while it runs is waiting for the same one. */
    measure: (measured: (project: string, folder: Folder) => void = () => {}) => running ??= all(measured).finally(() => { running = undefined }),
    project,
    disk: (id: string) => load<Folder>(id, 'disk'),
    read(): { measuredAt: number | null; items: SpaceRow[] } {
      const saved = load<SpaceRow[]>('', 'space'), projects = context.projects()
      const folders = projects.map(item => ({ ...item, disk: load<Folder>(item.id, 'disk')?.data })).filter(item => item.disk)
      const mine = folders.map(item => {
        // A project inside another one counts once, in its own line.
        const inside = folders.filter(other => other !== item && other.path.startsWith(item.path.replace(/\/$/, '') + '/') && !folders.some(middle => middle !== item && middle !== other && middle.path.startsWith(item.path.replace(/\/$/, '') + '/') && other.path.startsWith(middle.path.replace(/\/$/, '') + '/')))
        const less = (field: keyof Folder) => Math.max(0, item.disk![field] - inside.reduce((sum, other) => sum + other.disk![field], 0))
        return { id: 'project:' + item.id, what: { text: 'Projeto {{name}}', params: { name: item.name } }, bytes: less('total'), freeable: Math.min(less('redo'), less('total')), project: item.id }
      })
      return { measuredAt: saved?.at ?? null, items: [...mine, ...(Array.isArray(saved?.data) ? saved.data : [])].sort((a, b) => b.bytes - a.bytes) }
    },
  }
}
export type Space = ReturnType<typeof createSpace>
