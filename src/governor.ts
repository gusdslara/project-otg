import { readFileSync, readdirSync, statfsSync } from 'node:fs'
import { availableParallelism, homedir } from 'node:os'
import { HttpError, object, type Data } from './common.ts'
import { parseMeminfo } from './machine/metrics.ts'
import { HELPER_FAMILIES, isPriority, PRIORITIES, RESOURCE_RULES, type Hold, type HoldWhy, type Level, type Priority, type Readings, type ResourceRules } from '../shared/resources.ts'
import type { Store } from './store.ts'

const GB = 1024 ** 3
/** Every variable the programs of a conversation carry, so what each one uses can be told. */
export const TALK_MARK = 'OTG_TALK'

const readText = (path: string) => { try { return readFileSync(path, 'utf8') } catch { return undefined } }
/** What the machine has now. It is read here, and not taken from the measures of the screens: those come each 30 s when nobody looks, and without swap memory ends in less. */
export function readMachine(folder = homedir()): Readings {
  // For who runs the OTG beside something that manages the machine by itself, and for the tests, which cannot depend on what else runs here.
  if (process.env.OTG_RESOURCES === 'off') return { at: Date.now() }
  const memory = parseMeminfo(readText('/proc/meminfo') ?? ''), one = Number(readText('/proc/loadavg')?.split(' ')[0] ?? NaN)
  let disk: Readings['disk']
  try { const { bavail, blocks, bsize } = statfsSync(folder); disk = { free: bavail * bsize, total: blocks * bsize } } catch { /* Not told. */ }
  return { at: Date.now(), ...(memory.ram ? { ram: memory.ram } : {}), ...(Number.isFinite(one) ? { load: { one, cores: availableParallelism() } } : {}), ...(disk ? { disk } : {}), ...(memory.swap ? { swap: memory.swap.total > 0 } : {}) }
}

export type Use = { ram: number; cpu: number }
/** Memory and processor of everything each conversation opened. Two readings are needed to tell the processor. */
export function createUse(now = Date.now) {
  let before = new Map<string, number>(), at = 0, last = new Map<string, Use>()
  const scan = (): Map<string, Use> => {
    const elapsed = (now() - at) / 1000, ticks = new Map<string, number>(), found = new Map<string, Use>()
    let pids: string[] = []
    try { pids = readdirSync('/proc').filter(name => /^\d+$/.test(name)) } catch { /* Not Linux. */ }
    for (const pid of pids) {
      const talk = readText('/proc/' + pid + '/environ')?.split('\0').find(item => item.startsWith(TALK_MARK + '='))?.slice(TALK_MARK.length + 1)
      if (!talk) continue
      const fields = readText('/proc/' + pid + '/stat')?.split(') ').at(-1)?.split(' '), own = /^RssAnon:\s+(\d+)/m.exec(readText('/proc/' + pid + '/status') ?? '')?.[1]
      const spent = fields ? Number(fields[11]) + Number(fields[12]) : 0, key = pid + ':' + fields?.[19], use = found.get(talk) ?? { ram: 0, cpu: 0 }
      ticks.set(key, spent)
      use.ram += Number(own ?? 0) * 1024
      if (before.has(key) && elapsed > 0) use.cpu += Math.max(0, spent - before.get(key)!) / elapsed
      found.set(talk, use)
    }
    before = ticks; at = now(); last = found
    return found
  }
  return (fresh = 4000) => now() - at > fresh ? scan() : last
}

export type Over = { level: Level; why: ('ram' | 'cpu' | 'disk')[] }
/** How near the end each resource is. One that already crossed a line only leaves it with some room, so nothing goes back and forth. */
export function levelOf(readings: Readings, rules: ResourceRules, was: Over = { level: 'ok', why: [] }): Over {
  if (!rules.on) return { level: 'ok', why: [] }
  const found: { of: 'ram' | 'cpu' | 'disk'; at: 1 | 2 }[] = []
  const look = (of: 'ram' | 'cpu' | 'disk', value: number | undefined, [hold, pause]: [number, number], room: (limit: number) => number, over: (value: number, limit: number) => boolean) => {
    if (value === undefined) return
    const before = was.why.includes(of) ? was.level : 'ok'
    if (over(value, before === 'critical' ? room(pause) : pause)) found.push({ of, at: 2 })
    else if (over(value, before === 'ok' ? hold : room(hold))) found.push({ of, at: 1 })
  }
  const more = (value: number, limit: number) => value >= limit, less = (value: number, limit: number) => value <= limit
  look('ram', readings.ram && readings.ram.used / readings.ram.total * 100, rules.ram, limit => limit - 5, more)
  look('cpu', readings.load && readings.load.one / readings.load.cores, rules.cpu, limit => limit * 0.8, more)
  look('disk', readings.disk && readings.disk.free / GB, rules.disk, limit => limit * 1.2, less)
  const worst = Math.max(0, ...found.map(item => item.at))
  return { level: worst === 2 ? 'critical' : worst === 1 ? 'tight' : 'ok', why: found.filter(item => item.at === worst).map(item => item.of) }
}

/** The window may go through midnight. The same hour twice is no window at all: what was left for the night goes at any hour. */
export function isNight([from, to]: [number, number], at = new Date()): boolean {
  const hour = at.getHours()
  return from === to || (from < to ? hour >= from && hour < to : hour >= from || hour < to)
}

/** What is needed of a conversation to give it its turn. */
export type Worker = { id: string; priority: Priority; /** From 0 to 100. */ progress: number | null; since: number; ram?: number; cpu?: number }
const near = (item: Worker) => (item.progress ?? 0) >= 70
/** Who goes first: the wish of the person, then who is about to finish, then who came first. */
export const inOrder = (a: Worker, b: Worker) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || Number(near(b)) - Number(near(a)) || a.since - b.since || a.id.localeCompare(b.id)
/** Who stops first: the last in priority, never who is about to finish while there is another, and among equals the one that frees more. */
export function victim(running: Worker[], why: 'ram' | 'cpu' | 'disk'): Worker | undefined {
  const uses = (item: Worker) => (why === 'cpu' ? item.cpu : item.ram) ?? 0
  return [...running].sort((a, b) => PRIORITIES.indexOf(b.priority) - PRIORITIES.indexOf(a.priority) || Number(near(a)) - Number(near(b)) || uses(b) - uses(a) || b.since - a.since)[0]
}

const range = (value: unknown, before: [number, number], name: string, min: number, max: number, order: 'up' | 'down' | 'any', whole = false): [number, number] => {
  if (value === undefined) return before
  const pair = Array.isArray(value) && value.length === 2 ? value.map(Number) as [number, number] : undefined
  if (!pair || pair.some(item => !Number.isFinite(item) || item < min || item > max || (whole && !Number.isInteger(item))) || (order === 'up' && pair[0] >= pair[1]) || (order === 'down' && pair[0] <= pair[1])) throw new HttpError(400, 'Limite inválido: ' + name + '.')
  return pair
}
const count = (value: unknown, before: number, max: number, name: string) => {
  if (value === undefined) return before
  if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > max) throw new HttpError(400, 'Limite inválido: ' + name + '.')
  return Number(value)
}
/** What came from the screen over what was there. */
export function mergeRules(before: ResourceRules, value: unknown): ResourceRules {
  const data = object(value), helpers = data.helpers === undefined ? {} : object(data.helpers)
  if ([data.on, data.move].some(item => item !== undefined && typeof item !== 'boolean')) throw new HttpError(400, 'Opção inválida.')
  if (helpers.effort !== undefined && !['low', 'medium', 'high', 'xhigh', 'max'].includes(helpers.effort)) throw new HttpError(400, 'Esforço inválido.')
  return {
    on: data.on ?? before.on, ram: range(data.ram, before.ram, 'memória', 30, 99, 'up'), cpu: range(data.cpu, before.cpu, 'processador', 0.2, 20, 'up'), disk: range(data.disk, before.disk, 'disco', 0, 10_000, 'down'),
    most: count(data.most, before.most, 100, 'conversas ao mesmo tempo'), night: range(data.night, before.night, 'noite', 0, 23, 'any', true), children: count(data.children, before.children, 50, 'sub-sessões'),
    move: data.move ?? before.move,
    helpers: { ...Object.fromEntries(HELPER_FAMILIES.map(name => [name, count(helpers[name], before.helpers[name], 100, 'subagentes')])), effort: helpers.effort ?? before.helpers.effort } as ResourceRules['helpers'],
  }
}

export type GovernorTiming = { /** Between two looks. */ beat: number; /** After pausing one, before pausing another: what it used takes a while to come back. */ settle: number; /** Between two that go on. */ gap: number; /** How long a step may take before the pause does not wait for it. */ patience: number }
export const GOVERNOR_TIMING: GovernorTiming = { beat: 3000, settle: 12_000, gap: 6000, patience: 45_000 }
type Pausing = { why: HoldWhy; until: number }
type Options = {
  store: Store; timing?: Partial<GovernorTiming>
  read?: () => Readings
  /** Only of the ones at work. */
  use?: (ids: string[]) => Map<string, Use>
  /** The conversations at work now. "free": may be paused; a card and one that waits for an answer may not. */
  running: () => (Omit<Worker, 'priority'> & { free: boolean })[]
  worker: (id: string) => Omit<Worker, 'priority'> | undefined
  project: (id: string) => string | undefined
  /** Whether it is between two steps, where stopping loses nothing. */
  between: (id: string) => boolean
  stop: (id: string) => void
  /** Makes it work. It throws when it could not. */
  go: (id: string, hold: Hold) => Promise<void>
  /** The line of the conversation has to be told again. */
  tell: (id: string) => void
  changed: () => void
  /** Nothing begins while the machine is about to stop. */
  quiet: () => boolean
  now?: () => number
}

/** Who works now, who waits and who stops for the others, so that the machine never runs out of memory, processor or disk. */
export function createGovernor({ store, timing: times, read = readMachine, use, running, worker, project, between, stop, go, tell, changed, quiet, now = Date.now }: Options) {
  const timing = { ...GOVERNOR_TIMING, ...times }
  const saved = <T>(name: string, fallback: T): T => { try { return JSON.parse(store.setting(name) || '') ?? fallback } catch { return fallback } }
  let rules: ResourceRules = (() => { try { return mergeRules(RESOURCE_RULES, saved<Data>('resources', {})) } catch { return RESOURCE_RULES } })()
  const chosen = saved<{ sessions: Record<string, Priority>; projects: Record<string, Priority> }>('priorities', { sessions: {}, projects: {} })
  const holds = new Map<string, Hold>(saved<[string, Hold][]>('holds', []))
  const pausing = new Map<string, Pausing>(), going = new Set<string>()
  let readings = read(), over = levelOf(readings, rules), pausedAt = -Infinity, wentAt = -Infinity, closed = false, told = ''
  const own = (id: string): Priority | null => chosen.sessions[id] ?? null
  const ofProject = (id: string | undefined): Priority => (id !== undefined && chosen.projects[id]) || 'normal'
  const priority = (id: string): Priority => own(id) ?? ofProject(project(id))
  const keep = () => store.configure('holds', holds.size ? JSON.stringify([...holds]) : '')
  const brief = () => ({ level: over.level, why: over.why, held: holds.size, full: rules.on && (over.level !== 'ok' || [...holds.values()].some(item => item.why === 'turn')), move: rules.move })
  const announce = () => { const text = JSON.stringify(brief()); if (text !== told) { told = text; changed() } }
  const look = () => { readings = read(); over = levelOf(readings, rules, over) }
  const ready = <T extends Omit<Worker, 'priority'>>(item: T) => ({ ...item, priority: priority(item.id) })

  /** Why it cannot begin now. "besides" is one that already counts as at work. */
  function why(id: string, besides?: string): HoldWhy | undefined {
    if (!rules.on) return
    const first = priority(id)
    if (first === 'now') return
    if (first === 'night' && !isNight(rules.night, new Date(now()))) return 'night'
    const others = running().filter(item => item.id !== id && item.id !== besides && !pausing.has(item.id))
    if (over.level === 'critical') return over.why[0]
    // With nothing at work, waiting would never free anything: one goes.
    if (over.level === 'tight' && others.length + going.size) return over.why[0]
    if (rules.most && others.length + [...going].filter(item => item !== id).length >= rules.most) return 'turn'
    if (first === 'later' && others.some(item => priority(item.id) === 'now')) return 'turn'
  }

  function hold(id: string, reason: HoldWhy, started: boolean) {
    holds.set(id, { why: reason, at: now(), started })
    pausing.delete(id)
    keep(); tell(id); announce()
  }
  function drop(id: string): Hold | undefined {
    const was = holds.get(id)
    if (was) { holds.delete(id); keep(); tell(id); announce() }
    pausing.delete(id)
    return was
  }

  /** The reason is told right away, and the stop waits for the end of the step. */
  function pause(id: string, reason: HoldWhy, patience = timing.patience) {
    if (pausing.has(id)) return
    pausing.set(id, { why: reason, until: now() + patience })
    tell(id)
    step(id)
  }
  function step(id: string) {
    const asked = pausing.get(id)
    if (asked && (between(id) || now() >= asked.until)) stop(id)
  }

  /** Somebody gave up the pause before it came. */
  const keepOn = (id: string) => pausing.delete(id)

  async function begin(id: string, force = false) {
    const was = holds.get(id)
    if (!was || going.has(id) || (!force && why(id))) return
    going.add(id)
    wentAt = now()
    drop(id)
    try { await go(id, was) } finally { going.delete(id) }
  }

  function beat() {
    if (closed) return
    look()
    for (const [id, { why: reason }] of [...pausing]) {
      if (!running().some(item => item.id === id)) pausing.delete(id)
      // There is room again before it stopped.
      else if (over.level === 'ok' && reason !== 'person' && reason !== 'night') { pausing.delete(id); tell(id) }
      else step(id)
    }
    const all = running(), free = all.filter(item => item.free && !pausing.has(item.id)).map(ready)
    // The time of one left for the night ended, or it was only left for it now.
    if (rules.on && !isNight(rules.night, new Date(now()))) for (const item of free) if (item.priority === 'night') pause(item.id, 'night')
    const still = free.filter(item => !pausing.has(item.id)), left = all.length - pausing.size
    // The last one is never paused: alone, it frees nothing for anybody, and the work would never end.
    const yields = over.level === 'critical' ? still : over.level === 'tight' && still.some(item => item.priority === 'now') ? still.filter(item => item.priority === 'later') : []
    if (rules.on && yields.length && left > 1 && now() - pausedAt >= timing.settle) {
      const spent = use?.(yields.map(item => item.id))
      const chosenOne = victim(yields.map(item => ({ ...item, ...spent?.get(item.id) })), over.why[0]!)
      if (chosenOne) {
        pausedAt = now()
        // Nearly full, there is no time to wait for a long step.
        const urgent = readings.ram && readings.ram.used / readings.ram.total * 100 >= Math.min(97, rules.ram[1] + 5)
        pause(chosenOne.id, over.why[0]!, urgent ? 0 : timing.patience)
      }
    }
    if (!quiet()) for (const { id } of [...holds].flatMap(([id]) => { const item = worker(id); if (!item) holds.delete(id); return item ? [ready({ ...item, since: holds.get(id)!.at })] : [] }).sort(inOrder)) {
      const was = holds.get(id)!
      if (was.why === 'person') continue
      const reason = why(id)
      if (reason) { if (reason !== was.why) { holds.set(id, { ...was, why: reason }); keep(); tell(id) }; continue }
      if (now() - wentAt < timing.gap && priority(id) !== 'now') break
      void begin(id)
      if (priority(id) !== 'now') break
    }
    announce()
  }
  const timer = setInterval(beat, timing.beat)
  timer.unref()

  return {
    beat, brief, priority, own, ofProject, why, hold, drop, pause, keepOn, begin, step,
    rules: () => rules,
    readings: () => readings,
    over: () => over,
    night: () => isNight(rules.night, new Date(now())),
    holdOf: (id: string) => holds.get(id),
    pausingOf: (id: string) => pausing.get(id),
    held: () => [...holds.keys()],
    /** New cards do not begin while the machine is short of something. */
    tight: () => over.level === 'critical' || (over.level === 'tight' && running().length > 0),
    order: <T extends { id: string }>(items: T[], as: (item: T) => Omit<Worker, 'priority'>) => items.map(item => ({ item, by: ready(as(item)) })).sort((a, b) => inOrder(a.by, b.by)).map(({ item }) => item),
    setRules(value: unknown) {
      rules = mergeRules(rules, value)
      store.configure('resources', JSON.stringify(rules))
      over = levelOf(readings, rules)
      beat()
    },
    /** null goes back to what the project has, and a project to the usual. */
    prefer(what: { sessions?: string[]; projects?: string[] }, value: Priority | null) {
      if (value !== null && !isPriority(value)) throw new HttpError(400, 'Prioridade inválida.')
      const put = (map: Record<string, Priority>, id: string, none: boolean) => { delete map[id]; if (value && !none) map[id] = value }
      for (const id of what.sessions ?? []) put(chosen.sessions, id, false)
      for (const id of what.projects ?? []) put(chosen.projects, id, value === 'normal')
      const ids = Object.keys(chosen.sessions)
      for (const id of ids.slice(0, Math.max(0, ids.length - 2000))) delete chosen.sessions[id]
      store.configure('priorities', JSON.stringify(chosen))
      // One that was going to pause for the others may not have to any more.
      for (const [id, { why: reason }] of [...pausing]) if (reason !== 'person' && priority(id) === 'now') pausing.delete(id)
      for (const id of what.sessions ?? []) tell(id)
      changed()
      beat()
    },
    close() { closed = true; clearInterval(timer) },
  }
}
export type Governor = ReturnType<typeof createGovernor>

/** What the screens say of one that does not work now. */
export const HELD_TEXT: Record<HoldWhy, [waiting: string, paused: string]> = {
  ram: ['Esperando memória livre na máquina para começar.', 'Pausada para a máquina não ficar sem memória. Continua sozinha.'],
  cpu: ['Esperando o processador da máquina aliviar para começar.', 'Pausada para aliviar o processador da máquina. Continua sozinha.'],
  disk: ['Esperando espaço em disco na máquina para começar.', 'Pausada porque o disco da máquina está quase cheio. Continua sozinha.'],
  turn: ['Esperando a vez: há outras conversas na frente.', 'Pausada para dar a vez a outras conversas. Continua sozinha.'],
  night: ['Deixada para a noite. Começa sozinha.', 'Deixada para a noite. Continua sozinha.'],
  person: ['Pausada por você.', 'Pausada por você. Continua quando você quiser.'],
}
