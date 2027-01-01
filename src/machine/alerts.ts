import type { DatabaseSync } from 'node:sqlite'
import { LOW_SPACE, type AlertLimits, type MachineAlert, type Metrics, type Remedy } from '../../shared/contract.ts'
import { valueOf, type System } from './system.ts'
import type { Piece } from './units.ts'

type Level = MachineAlert['level']
const DAY = 86_400_000, GB = 1024 ** 3
/** Once told, it only goes away a little below the limit: a value that dances around it is not news each time. */
const SLACK = 0.97
const VALUE_MS = 30_000
/** Free space that is already urgent, whatever the percentage says: one log out of control fills it in hours. A small disk never had it, and goes by the percentage alone. */
const LOW_FREE = 10 * GB, ROOMY = 40 * GB

/** The size to suggest: a quarter of the memory, between 2 and 8 GB, and never more than a tenth of what is free on the disk. */
export function swapSize(ram: number, free: number): number {
  const wanted = Math.min(8, Math.max(2, Math.ceil(ram / GB / 4)))
  return Math.max(1, Math.min(wanted, Math.floor(free / GB / 10))) * 1024
}

export function createAlerts(sys: System, db: DatabaseSync) {
  const before = new Map<string, Level>()
  const termux = Boolean(sys.env.TERMUX_VERSION)
  let current: MachineAlert[] = []

  function level(id: string, value: number, [warn, danger]: readonly [number, number]): Level | undefined {
    const last = before.get(id)
    return value >= danger * (last === 'danger' ? SLACK : 1) ? 'danger' : value >= warn * (last ? SLACK : 1) ? 'warn' : undefined
  }

  function find({ metrics, limits, pieces, security, freeable, always = [] }: { metrics: Metrics; limits: AlertLimits; pieces: Piece[]; security?: number; freeable: string[]; always?: MachineAlert[] }): MachineAlert[] {
    const found: MachineAlert[] = [], load = valueOf(metrics.load), ram = valueOf(metrics.ram), swap = valueOf(metrics.swap), disks = valueOf(metrics.disks) ?? [], battery = valueOf(metrics.battery)
    const percent = (used: number, total: number) => used / Math.max(1, total) * 100
    const say = (id: string, value: number, limit: readonly [number, number], text: string, fix?: Remedy, params: Record<string, string> = {}, shown = Math.round(value) + '%') => {
      const how = level(id, value, limit)
      if (how) found.push({ id, level: how, what: { text, params: { ...params, value: shown } }, value: shown, ...(fix ? { fix } : {}) })
    }
    if (ram) say('ram', percent(ram.used, ram.total), limits.ram, 'RAM em {{value}}.', { open: 'sessions' })
    if (swap?.total) say('swap', percent(swap.used, swap.total), limits.swap, 'Swap em {{value}}: a RAM não está dando conta.', { open: 'sessions' })
    if (swap && !swap.total) {
      const root = disks.find(disk => disk.mount === '/') ?? disks[0]
      found.push({ id: 'no-swap', level: 'warn', what: { text: 'Sem swap: se a RAM acabar, programas fecham.' }, ...(termux || !ram ? {} : { fix: { op: 'swap.create', params: { sizeMb: swapSize(ram.total, root ? root.total - root.used : Infinity) } } }) })
    }
    for (const { mount, used, total } of disks) {
      const fix: Remedy | undefined = freeable.length ? { op: 'space.free', params: { what: freeable } } : undefined, id = LOW_SPACE + mount, free = Math.max(0, total - used)
      // One alert for each disk: this one says more than the percentage, and is the one that rings.
      if (total >= ROOMY && free < LOW_FREE * (before.has(id) ? 2 - SLACK : 1)) {
        const value = (free / GB).toFixed(1).replace('.', ',') + ' GB'
        found.push({ id, level: 'danger', what: { text: 'Pouco espaço no disco {{mount}}: {{value}} livres.', params: { mount, value } }, value, ...(fix ? { fix } : {}) })
      } else say('disk:' + mount, percent(used, total), limits.disk, 'Disco {{mount}} em {{value}}.', fix, { mount })
    }
    if (load) say('load', load.five / Math.max(1, load.cores), limits.load, 'Carga de {{value}} para {{cores}} núcleos.', { open: 'sessions' }, { cores: String(load.cores) }, load.five.toFixed(1).replace('.', ','))
    // Upside down: the less there is, the worse it is.
    if (battery && !battery.plugged && battery.percent <= 20) found.push({ id: 'battery', level: battery.percent <= 10 ? 'danger' : 'warn', what: { text: 'Bateria em {{value}} e fora da tomada.', params: { value: Math.round(battery.percent) + '%' } }, value: Math.round(battery.percent) + '%' })
    for (const { unit, fell, unhealthy } of pieces) {
      const project = unit.project ?? null, params = { name: unit.name }, fix: Remedy = { op: 'unit.restart', params: { unit: unit.id } }
      if (fell) found.push({ id: 'down:' + unit.id, level: 'danger', what: { text: '{{name}} caiu.', params }, fix: unit.state === 'failed' && unit.actions.includes('start') ? { op: 'unit.start', params: { unit: unit.id } } : fix, project })
      else if (unhealthy) found.push({ id: 'sick:' + unit.id, level: 'warn', what: { text: '{{name}} está no ar, mas não responde à própria conferência.', params }, fix, project })
    }
    // A service that fell and also did not come back after the restart is one alert only.
    for (const alert of always) if (!found.some(({ id }) => id === alert.id.replace(/^always:/, 'down:'))) found.push(alert)
    if (security) found.push({ id: 'updates', level: 'warn', what: { text: 'Correções de segurança esperando: {{count}}.', params: { count: security } }, value: String(security), fix: { op: 'updates.install', params: { only: 'security' } } })
    if (sys.read('/var/run/reboot-required') !== undefined || sys.read('/run/reboot-required') !== undefined) found.push({ id: 'reboot', level: 'warn', what: { text: 'Falta reiniciar para terminar uma atualização.' }, fix: { op: 'machine.reboot', params: { when: 'idle' } } })
    return found
  }

  const snoozed = () => new Set(db.prepare('SELECT id FROM snoozed_alerts WHERE until > ?').all(sys.now()).map(row => String(row.id)))
  const told = () => { const quiet = snoozed(); return current.filter(alert => !quiet.has(alert.id + '@' + alert.level)) }
  const signature = (list: MachineAlert[]) => list.map(alert => alert.id + alert.level).sort().join(' ')
  const values = (list: MachineAlert[]) => JSON.stringify(list)
  let last = signature([]), shown = values([]), shownAt = -Infinity
  return {
    list: told,
    /** True when the screens should hear about it. What came, went or changed level goes at once; a value that only moved, at most twice a minute. */
    update(state: Parameters<typeof find>[0]): boolean {
      current = find(state)
      before.clear()
      for (const alert of current) before.set(alert.id, alert.level)
      const list = told(), now = signature(list), text = values(list), changed = now !== last || (text !== shown && sys.now() - shownAt >= VALUE_MS)
      last = now
      if (changed) { shown = text; shownAt = sys.now() }
      return changed
    },
    /** New limits count from now on, with no memory of the ones before. */
    reset: () => before.clear(),
    /** Hides it for a while. The same alert getting worse is another matter, and shows up again. */
    dismiss(alert: MachineAlert, until: number | undefined) {
      db.prepare('DELETE FROM snoozed_alerts WHERE until <= ?').run(sys.now())
      const put = db.prepare('INSERT OR REPLACE INTO snoozed_alerts VALUES (?, ?)')
      for (const how of alert.level === 'danger' ? ['danger', 'warn'] : ['warn']) put.run(alert.id + '@' + how, until ?? sys.now() + 7 * DAY)
      last = signature(told()); shown = values(told())
    },
  }
}

/** How many corrections of security wait, where the distribution tells them apart. Undefined is "not known", never zero. */
export async function securityUpdates(sys: System): Promise<number | undefined> {
  if (!sys.has('apt-get') || sys.env.TERMUX_VERSION) return
  const { code, out } = await sys.run('apt-get', ['-s', '-o', 'Debug::NoLocking=true', 'dist-upgrade'], { ms: 60_000 })
  return code === 0 ? out.split('\n').filter(line => /^Inst .*(-security|Debian-Security)/.test(line)).length : undefined
}
