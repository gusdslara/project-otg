import { uptime } from 'node:os'
import { OTHERS, reaches, type Principal } from '../../shared/contract.ts'
import type { Busy, StopReply, WorkInfo, WorkReport } from '../../shared/work.ts'
import { bootId } from '../always/boot.ts'
import { HttpError, reply, type Data } from '../common.ts'
import type { HostContext, HostModule, WorkService } from '../modules.ts'
import type { Signal } from './signal.ts'
import { givesUp, STOPPING } from './stopping.ts'
import { createHolds, type Holds } from './holds.ts'
import { agents } from './signals/agents.ts'
import { cards } from './signals/cards.ts'
import { desktop, screens } from './signals/desktop.ts'
import { dev } from './signals/dev.ts'
import { inhibitors } from './signals/inhibitors.ts'
import { actedNow, acts, person } from './signals/person.ts'
import { processes } from './signals/processes.ts'
import { backups, packages, ssh } from './signals/programs.ts'
import { publications } from './signals/publications.ts'
import { sites } from './signals/sites.ts'
import { talks } from './signals/talks.ts'
import { tasks } from './signals/tasks.ts'
import { terminals } from './signals/terminals.ts'
import { uploads } from './signals/uploads.ts'

/** Everything that is looked at, in the order the screens show it. A kind of work that is in none of these does not hold the machine: test/work/sinais.test.ts goes through the whole list. */
export const signalsOf = (holds: Holds): Signal[] => [talks, cards, publications, tasks, uploads, agents(), terminals, ssh, desktop, screens, processes(), packages, backups, holds.signal, inhibitors, person, dev, sites]

/** "ready" is how long an answer stands, "prepared" how long the machine waits quiet to hear again, "sent" the same once the provider was called: from there on the relay may be gone and the machine turning off. */
export const workTiming = { tickMs: 5000, readMs: 20_000, readyMs: 30_000, preparedMs: 2 * 60_000, sentMs: 10 * 60_000 }
export { STOPPING }
const KEPT = 'work.quiet'
/** What starts something that a stop would cut in the middle. The conversations and the operations refuse it themselves, because they also start without anybody asking. */
const BEGINS: Record<string, (body: Data) => boolean> = {
  'POST uploads': () => true, 'POST terminal': ({ action, id }) => action === 'open' && id === undefined, 'POST desktop': ({ action }) => action === 'open',
  'POST devices/adb': ({ action }) => action !== 'close',
  'POST runtime': ({ action }) => action === 'start-dev' || action === 'container' || action === 'tunnel-open', 'POST dev': ({ action }) => action === 'up' || action === 'restart',
}
/** Every request that was accepted passes here before it is answered, so this is also where a person is seen doing something. While the provider was not called, what a person asks for stands over a stop that nobody did. */
export function refuseLeaving(route: string, body: Data | undefined, services: HostContext['services']) {
  if (acts(route, body)) { actedNow(services); givesUp.get(services)?.() }
  if (BEGINS[route]?.(body ?? {}) && services.work?.quiet()) throw new HttpError(409, STOPPING)
}

/** How long the machine has been on. The hour of the clock may be corrected in the middle, and a stop of two minutes would become one of an hour, or of nothing. The tests move it. */
export const workClock = { now: () => uptime() * 1000 }
/** ends: by workClock, which is the same for the service that starts after this one. */
type Quiet = { id: string; ends: number; sent: boolean; boot?: string; /** Nobody asked for this stop: it was the lack of use. */ idle?: true }
type Reading = { at: number; list: Busy[]; work?: Promise<void> }
const holds = (item: Busy) => item.holds !== false

/** What goes with a poll has a size the relay takes. What does not fit is left out, first what holds nothing; idleSince goes on telling the truth about all of it. */
export function forPoll({ busy, idleSince }: WorkInfo, limit = 60_000): WorkInfo {
  let left = limit
  const fits = (item: Busy) => { const size = JSON.stringify(item).length + 1; if (size > left) return false; left -= size; return true }
  return { busy: [...busy.filter(holds), ...busy.filter(item => !holds(item))].filter(fits), idleSince }
}

export function createWork(context: HostContext, given?: Signal[]): HostModule {
  const kept = createHolds(context), signals = given ?? signalsOf(kept)
  const readings = new Map<Signal, Reading>(), listeners = new Set<() => void>()
  let idleSince: number | null = null, closed = false, timer: NodeJS.Timeout | undefined, ending: NodeJS.Timeout | undefined, quiet = restored()

  const unknown = ({ failed }: Signal): Busy[] => [{ kind: 'unknown', what: failed, project: null }]
  /** Only for the signals that ask the system. A reading that hangs is not waited for: the machine counts as busy until it answers. */
  function look(signal: Signal): Promise<void> {
    const reading = readings.get(signal) ?? { at: -Infinity, list: [] }
    readings.set(signal, reading)
    return reading.work ??= (async () => {
      let late: NodeJS.Timeout | undefined
      const limit = new Promise<never>((_, reject) => { late = setTimeout(() => reject(new Error('Tempo esgotado.')), workTiming.readMs) })
      try { reading.list = await Promise.race([Promise.resolve().then(() => signal.read(context)), limit]) } catch { reading.list = unknown(signal) } finally { clearTimeout(late); reading.at = performance.now(); reading.work = undefined }
    })()
  }
  const slow = signals.filter(signal => signal.everyMs), fast = signals.filter(signal => !signal.everyMs)
  const direct = (signal: Signal): Busy[] => { try { return signal.read(context) as Busy[] } catch { return unknown(signal) } }
  const read = (signal: Signal) => signal.everyMs ? readings.get(signal)?.list ?? unknown(signal) : direct(signal)

  function measured(): Busy[] {
    const list = [...fast, ...slow].flatMap(read), now = Date.now()
    if (list.some(holds)) idleSince = null
    // A clock that went back would tell of a rest that has not begun yet.
    else if (idleSince === null || idleSince > now) idleSince = now
    return list
  }
  /** Everything asked again, for who is about to decide. */
  const measureNow = async () => { await Promise.all(slow.map(look)); return measured() }

  const pathOf = (project: string | null | undefined) => project ? context.projects().find(item => item.id === project)?.path : null
  const sees = (who: Principal, { project = null, owner = null }: Busy) => reaches(who, project === 'geral' ? { general: true, owner } : { project, path: pathOf(project), owner })
  /** What is out of reach goes on counting, without saying what it is. */
  const cut = (list: Busy[], who?: Principal): Busy[] => list.map(item => !who || sees(who, item) ? item : { kind: item.kind, what: { text: OTHERS.name }, ...(holds(item) ? {} : { holds: false }) })

  /** A machine that is turning off may lose this service first, and the one that comes back in the same start must not take work. */
  function restored(): Quiet | undefined {
    try {
      const kept = JSON.parse(String(context.db.prepare('SELECT value FROM settings WHERE name = ?').get(KEPT)?.value)) as Quiet, left = kept.ends - workClock.now()
      return typeof kept.id === 'string' && kept.boot !== undefined && kept.boot === bootId() && left > 0 && left <= workTiming.sentMs ? kept : undefined
    } catch { return undefined }
  }
  const isQuiet = () => quiet !== undefined && quiet.ends > workClock.now()
  function keep() {
    if (closed) return
    if (quiet?.sent) context.db.prepare('INSERT OR REPLACE INTO settings(name, value) VALUES (?, ?)').run(KEPT, JSON.stringify(quiet))
    else context.db.prepare('DELETE FROM settings WHERE name = ?').run(KEPT)
  }
  function release() {
    if (!quiet) return
    clearTimeout(ending)
    quiet = undefined
    keep()
    for (const listener of [...listeners]) listener()
  }
  function arm() {
    clearTimeout(ending)
    if (quiet) ending = setTimeout(() => { if (isQuiet()) arm(); else release() }, Math.min(60_000, Math.max(0, quiet.ends - workClock.now()))).unref()
  }

  /** Which stop is in course, for who may end it even though somebody else began it. */
  const inCourse = (who?: Principal): Pick<StopReply, 'held'> => isQuiet() && who?.can.includes('machines.manage') ? { held: quiet!.id } : {}

  const service: WorkService = {
    now() {
      // Until everything was looked at once nobody knows, and the relay takes silence as busy.
      if (slow.some(signal => !Number.isFinite(readings.get(signal)?.at ?? -Infinity))) return
      const busy = measured()
      return { busy, idleSince }
    },
    async prepare({ id, sent, reason }, who): Promise<StopReply> {
      if (closed) throw new HttpError(503, 'O OTG desta máquina está encerrando.')
      if (isQuiet() && quiet!.id !== id) throw new HttpError(409, 'Outra parada desta máquina já está sendo preparada.', inCourse(who))
      const gone = isQuiet() && quiet!.id === id && quiet!.sent
      // Quiet first and look afterwards: nothing begins between the look and the answer.
      quiet = { id, ...(reason === 'idle' ? { idle: true as const } : {}), sent: Boolean(sent || gone), ends: workClock.now() + (sent || gone ? workTiming.sentMs : workTiming.preparedMs), boot: bootId() }
      keep(); arm()
      context.save()
      const busy = await measureNow()
      if (quiet?.id !== id) return { ready: false, busy: cut(busy, who) }
      // Nobody asked for a stop by lack of use, so anything at all prevents it. A person may cut everything, except what does not go on by itself.
      const waits = reason === 'idle' ? busy.some(holds) : busy.some(({ kind }) => kind === 'publishing') || slow.concat(fast).some(signal => signal.firm && read(signal).some(({ kind }) => kind === 'unknown'))
      // By lack of use, also at the moment of the call: what began since the last answer is still in time.
      if (waits && (!quiet.sent || (reason === 'idle' && !gone))) {
        if (reason === 'idle') release()
        return { ready: false, busy: cut(busy, who) }
      }
      return { ready: true, until: Date.now() + Math.min(quiet.ends - workClock.now(), workTiming.readyMs), busy: cut(busy, who) }
    },
    async cancel(id, who) {
      // One id or the other: the preparation of a stop, or a "Manter ligada" of the terminal, which somebody who takes care of the machine lets go.
      const mine = quiet?.id === id, released = mine || (!who || who.can.includes('machines.manage') ? kept.drop(id) : false)
      if (mine) release()
      return { ready: false, busy: [], released, ...(released ? {} : inCourse(who)) }
    },
    quiet: isQuiet,
    leaving: () => isQuiet() && quiet!.sent,
    onCalm(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
  context.services.work = service
  givesUp.set(context.services, () => { if (isQuiet() && quiet!.idle && !quiet!.sent) release() })

  return {
    routes: {
      'GET machine/work': async ({ principal: who }) => {
        const all = await measureNow(), busy = all.filter(item => sees(who, item))
        return reply({ at: Date.now(), busy, others: all.length - busy.length, idleSince } satisfies WorkReport)
      },
    },
    start() {
      arm()
      kept.open()
      const turn = () => { for (const signal of slow) if (performance.now() - (readings.get(signal)?.at ?? -Infinity) >= signal.everyMs!) void look(signal) }
      turn()
      timer = setInterval(() => { turn(); measured() }, workTiming.tickMs)
      timer.unref()
    },
    close() { closed = true; kept.close(); clearInterval(timer); clearTimeout(ending); listeners.clear() },
  }
}
export const workModule = (context: HostContext) => createWork(context)
