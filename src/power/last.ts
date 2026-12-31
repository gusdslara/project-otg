import { AsyncResource } from 'node:async_hooks'
import { HISTORY, type History, type Known, type MachineInfo, type Metrics, type Principal, type Range, type Series, type Text, type Unit } from '../../shared/contract.ts'
import type { LastSeen, LastSession } from '../../shared/power.ts'
import { TENANT } from '../cloud/store.ts'
import { within } from '../cloud/text.ts'
import { HttpError, type Data } from '../common.ts'
import type { RelayContext } from '../relay-modules.ts'
import { complain } from './cycle.ts'
import type { Place, ReachCut } from './reach.ts'
import { DAY, HOUR, MINUTE, say } from './rule.ts'
import type { Measures, PowerStore } from './store.ts'

export const lastTiming = { sampleMs: 5 * MINUTE, saveMs: MINUTE, unitsMs: 5 * MINUTE, askMs: 10_000 }
/** The coarser windows join the samples, so that no answer has thousands of points. */
const WINDOWS: Record<Range, { span: number; step: number }> = { '1h': { span: HOUR, step: 5 * MINUTE }, '24h': { span: DAY, step: 5 * MINUTE }, '7d': { span: 7 * DAY, step: 30 * MINUTE }, '30d': { span: 30 * DAY, step: 2 * HOUR }, '1y': { span: 30 * DAY, step: 2 * HOUR } }
const MAX_TALKS = 300, MAX_UNITS = 300, MAX_PROJECTS = 500

type KeptTalk = LastSession & { place: Place }
type KeptUnit = LastSeen['units'][number]
interface Picture { at: number; sessions: KeptTalk[]; units: KeptUnit[]; projects: LastSeen['projects']; agents: LastSeen['agents']; limits: { ram?: number; swap?: number; cores?: number } }
const blank = (): Picture => ({ at: 0, sessions: [], units: [], projects: [], agents: [], limits: {} })

const valueOf = <T>(known: Known<T> | undefined): T | undefined => known && 'value' in known ? known.value : undefined
/** The same numbers that the machine keeps of itself. */
export function measuresOf({ load, cpu, ram, swap, disks, net }: Metrics): Partial<Record<Series, number>> {
  const exchange = valueOf(swap), all = valueOf(disks), traffic = valueOf(net), found = { load: valueOf(load)?.one, cpu: valueOf(cpu), ram: valueOf(ram)?.used, swap: exchange?.total ? exchange.used : undefined, disk: all?.length ? Math.max(...all.map(disk => disk.used / disk.total * 100)) : undefined, 'net.down': traffic?.down, 'net.up': traffic?.up }
  return Object.fromEntries(Object.entries(found).filter(([, value]) => typeof value === 'number' && Number.isFinite(value)))
}
const text = (value: unknown, size = 200) => typeof value === 'string' ? value.slice(0, size) : ''

/** The last picture of each machine and its measures, so that the panel goes on being useful with it off. Titles and states, never a message, a file or a log. */
export function createLast({ context, store, reach }: { context: RelayContext; store: PowerStore; reach: ReachCut }) {
  const { told, profile, secrets, machines } = context, outside = new AsyncResource('retrato')
  const pictures = new Map<string, Picture>(), changed = new Set<string>(), asked = new Map<string, number>(), sums = new Map<string, { slot: number; last: number; of: Map<string, { sum: number; count: number; max: number }> }>()
  let closed = false, timer: NodeJS.Timeout | undefined, saving: Promise<void> | undefined
  const bound = (machine: string) => [TENANT, 'last', machine]

  function talkOf(row: Data, place?: Place): KeptTalk {
    const general = row.kind === 'general' || place?.general === true, project = typeof row.project === 'string' ? row.project : null
    return { id: String(row.id), title: text(row.title), project: general ? null : project, agent: text(row.agent, 40), state: text(row.situation ?? row.state ?? row.status, 40), updatedAt: Number(row.updated) || Date.now(),
      place: { project: general ? null : project, path: place?.path ?? null, owner: place?.owner ?? (typeof row.owner === 'string' ? row.owner : null), ...(general ? { general: true } : {}) } }
  }
  const unitOf = ({ id, kind, name, brand, project, state, urls }: Unit): KeptUnit => ({ id, kind, name, ...(brand ? { brand } : {}), project: project ?? null, state, urls: urls ?? [] })
  async function read(machine: string): Promise<Picture | undefined> {
    const row = await store.last(machine)
    if (!row) return undefined
    try { return { ...blank(), ...JSON.parse(secrets.open('wake', row.body, bound(machine))), at: row.at } } catch { return undefined }
  }
  /** The one of now, or the one that was kept before the relay started again. */
  async function pictureOf(machine: string): Promise<Picture> {
    let found = pictures.get(machine)
    if (!found) { const kept = await read(machine); found = pictures.get(machine) ?? kept ?? blank(); pictures.set(machine, found) }
    return found
  }
  async function noteTalk(machine: string, id: string, talk: Data | null, place?: Place) {
    const picture = await pictureOf(machine), rest = picture.sessions.filter(item => item.id !== id)
    picture.sessions = talk && !talk.archived ? [talkOf(talk, place), ...rest].slice(0, MAX_TALKS) : rest
    changed.add(machine)
  }
  /** Once each time it is heard again, and the services now and then. The conversations of a single person only come by what the machine tells: nobody else asks for them. */
  async function ask(machine: string, talks: boolean) {
    const who = context.system(machine), get = (path: string) => within(context.ask(machine, who, { method: 'GET', path: '/v1/' + path }), lastTiming.askMs)
    const [units, inventory] = await Promise.all([get('machine/units'), talks ? get('inventory') : undefined]), picture = await pictureOf(machine)
    if (units?.status === 200 && Array.isArray(units.body.items)) { picture.units = (units.body.items as Unit[]).slice(0, MAX_UNITS).map(unitOf); changed.add(machine) }
    if (inventory?.status === 200 && Array.isArray(inventory.body.projects)) picture.projects = (inventory.body.projects as Data[]).filter(({ id, available }) => typeof id === 'string' && id !== 'geral' && available !== false).slice(0, MAX_PROJECTS).map(({ id, name }) => ({ id, name: text(name) || id }))
    if (inventory?.status === 200 && Array.isArray(inventory.body.agents)) picture.agents = inventory.body.agents
    if (inventory?.status === 200 && Array.isArray(inventory.body.sessions)) {
      const now = (inventory.body.sessions as Data[]).filter(row => typeof row.id === 'string' && !row.archived).map(row => talkOf(row)), before = new Map(picture.sessions.map(item => [item.id, item]))
      // The place said with a conversation is better than the one read from its line.
      picture.sessions = [...now.map(item => ({ ...item, place: before.get(item.id)?.place ?? item.place })), ...picture.sessions.filter(({ id, place }) => place.general && !now.some(item => item.id === id))].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_TALKS)
      changed.add(machine)
    }
  }

  function measure(machine: string, metrics: Metrics) {
    const slot = Math.floor(metrics.at / lastTiming.sampleMs) * lastTiming.sampleMs
    let now = sums.get(machine)
    if (now?.last === metrics.at) return
    if (now && now.slot !== slot) { void flush(machine, now).catch(complain); now = undefined }
    now ??= { slot, last: 0, of: new Map() }
    now.last = metrics.at
    sums.set(machine, now)
    for (const [series, value] of Object.entries(measuresOf(metrics))) { const one = now.of.get(series) ?? { sum: 0, count: 0, max: -Infinity }; now.of.set(series, { sum: one.sum + value, count: one.count + 1, max: Math.max(one.max, value) }) }
  }
  const flush = async (machine: string, { slot, of }: NonNullable<ReturnType<typeof sums.get>>) => { if (of.size && store.ready()) await store.addSample(machine, slot, Object.fromEntries([...of].map(([series, { sum, count, max }]) => [series, [round(sum / count), round(max)]])) as Measures) }
  const round = (value: number) => Math.round(value * 100) / 100

  /** Only what changed, or the hour of it while the machine is on. */
  function save(): Promise<void> {
    return saving ??= outside.runInAsyncScope(async () => {
      if (!store.ready()) return
      for (const { id } of machines.list()) {
        const seen = told(id), on = seen?.state === 'online', picture = pictures.get(id)
        if (!picture || (!on && !changed.has(id))) continue
        const { ram, swap, load } = profile(id)?.metrics ?? {}
        picture.at = seen?.seenAt ?? picture.at
        picture.limits = { ...picture.limits, ...(valueOf(ram) ? { ram: valueOf(ram)!.total } : {}), ...(valueOf(swap) ? { swap: valueOf(swap)!.total } : {}), ...(valueOf(load) ? { cores: valueOf(load)!.cores } : {}) }
        changed.delete(id)
        await store.saveLast(id, picture.at, secrets.seal('wake', JSON.stringify(picture), bound(id))).catch(error => { changed.add(id); throw error })
      }
    }).finally(() => { saving = undefined })
  }
  const listening = [
    context.onTalk((machine, id, talk, place) => { outside.runInAsyncScope(() => { void noteTalk(machine, id, talk, place).catch(complain) }) }),
    context.onPoll((machine, fresh) => {
      const metrics = profile(machine)?.metrics, before = asked.get(machine)
      if (metrics) measure(machine, metrics)
      if ((told(machine)?.protocol ?? 0) < 3 || !(before === undefined || fresh || Date.now() - before > lastTiming.unitsMs) || !store.ready()) return
      asked.set(machine, Date.now())
      outside.runInAsyncScope(() => { void ask(machine, before === undefined || fresh).catch(complain) })
    }),
  ]

  return {
    async last(machine: string, who: Principal): Promise<LastSeen> {
      const { at, sessions, units, projects, agents } = await pictureOf(machine), info: MachineInfo | undefined = profile(machine)?.info
      if (!at && !sessions.length && !units.length) throw new HttpError(404, 'O painel ainda não guardou nada desta máquina.')
      const mine = units.filter(unit => reach.sees(who, machine, { project: unit.project }))
      return {
        at: told(machine)?.seenAt ?? at, role: machines.get(machine)?.role ?? info?.role ?? 'other',
        // Without "Ver conversas" there is none to tell of, as in the machine itself.
        sessions: who.can.includes('sessions.view') ? sessions.filter(item => reach.sees(who, machine, item.place)).map(({ place: _, ...item }) => item) : [],
        units: mine, sites: [...new Set(mine.flatMap(({ urls }) => urls))],
        projects: projects.filter(({ id }) => reach.sees(who, machine, { project: id })), agents: who.can.includes('sessions.write') ? agents : [],
      }
    },
    async history(machine: string, query: Data, marks: { at: number; what: Text }[]): Promise<History> {
      const { series, range } = query as { series: Series; range: Range }
      if (query.project) throw new HttpError(400, 'Com a máquina parada só há medidas da máquina inteira.')
      if (!HISTORY.machine.series.includes(series) || !HISTORY.machine.ranges.includes(range)) throw new HttpError(400, 'Série ou janela desconhecida.')
      const { span, step } = WINDOWS[range], since = Math.floor((Date.now() - span) / step) * step, rows = await store.samples(machine, series, since), slots = new Map<number, { sum: number; count: number; max: number }>()
      for (const [at, avg, max] of rows) { const slot = Math.floor(at / step) * step, one = slots.get(slot) ?? { sum: 0, count: 0, max: -Infinity }; slots.set(slot, { sum: one.sum + avg, count: one.count + 1, max: Math.max(one.max, max) }) }
      const { limits } = await pictureOf(machine), limit = series === 'ram' ? limits.ram : series === 'swap' ? limits.swap : series === 'cpu' || series === 'disk' ? 100 : series === 'load' ? limits.cores : undefined
      return { series, range, stepMs: step, since, ...(limit ? { limit } : {}), points: [...slots].map(([at, { sum, count, max }]): [number, number, number] => [at, round(sum / count), max]), marks: marks.filter(({ at }) => at >= since) }
    },
    /** Also what is still being added up, for a machine that has just gone away. */
    async flush() { for (const [machine, sum] of sums) { sums.delete(machine); await flush(machine, sum) } await save() },
    open() { outside.runInAsyncScope(() => { timer ??= setInterval(() => { void save().catch(complain) }, lastTiming.saveMs).unref() }) },
    async close() { if (closed) return; closed = true; clearInterval(timer); for (const stop of listening) stop(); await saving?.catch(() => {}); await this.flush().catch(complain) },
  }
}
export const actionMark = ({ action, by }: { action: string; by: { kind: string } }): Text => say(action === 'start' ? 'Ligada' : action === 'restart' ? 'Reiniciada' : by.kind === 'idle' || by.kind === 'schedule' ? 'Parada para economizar' : 'Parada')
