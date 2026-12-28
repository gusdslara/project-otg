import { connect } from 'node:net'
import { join } from 'node:path'
import { reaches, type MachineAlert, type Place, type Principal, type Text, type Unit } from '../../shared/contract.ts'
import type { AlwaysCheck, AlwaysReport, AlwaysUnit, BootReport } from '../../shared/always.ts'
import { reply, type Data } from '../common.ts'
import type { HostContext, HostModule, ModuleFactory } from '../modules.ts'
import { WENT_ON } from '../retries.ts'
import { run } from '../system/exec.ts'
import { helperOf } from '../system/helper.ts'
import { commandFor } from '../system/units.ts'
import { endingsIn, watchdogRules } from '../watchdog.ts'
import { createBoots, byItself, returned, type Boot } from './boots.ts'
import { checksOf } from './checks.ts'
import { createMarks } from './marks.ts'
import { fateOf, policiesOf } from './policy.ts'

/** After a start of the machine: the first look, the pause between two, when what did not come back is asked to start, and when it is over. */
export const alwaysTiming = { firstMs: 20_000, stepMs: 15_000, tryMs: 90_000, restMs: 60_000, endMs: 5 * 60_000, lookMs: 2 * 60_000, freshMs: 20_000 }

const up = ({ state }: Unit) => state === 'running'
const canStart = (unit: Unit | undefined) => unit !== undefined && !up(unit) && unit.actions.includes('start')

const SEEN = 'always.seen'
/** Whether somebody answers at one of the ports of a unit. Without a port of TCP, running is all there is to see. */
async function answers({ ports }: Unit): Promise<boolean> {
  const doors = ports.filter(({ port }) => port.endsWith('/tcp')).slice(0, 4)
  if (!doors.length) return true
  return (await Promise.all(doors.map(({ port, address }) => new Promise<boolean>(done => {
    const plain = address.replace(/^\[|\]$|%.*$/g, ''), socket = connect({ port: parseInt(port), host: ['', '*', '0.0.0.0'].includes(plain) ? '127.0.0.1' : plain === '::' ? '::1' : plain, timeout: 2000 })
    const end = (value: boolean) => { socket.destroy(); done(value) }
    socket.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false))
  })))).some(Boolean)
}

/** What makes the OTG and the services come back by themselves after a restart, and the proof that they did. */
export function createAlways(context: HostContext) {
  const marks = createMarks(context.db), boots = createBoots(context.db)
  /** Seen running since the machine started, also by the service before this one, and the ones that were stopped at the last look. */
  const seen = new Set<string>(), still = new Set<string>()
  let boot: Boot | undefined, checking = false, closed = false, timer: NodeJS.Timeout | undefined, fallen: { id: string; name: string; project: string | null; startable: boolean; unsure?: true }[] = [], unmarked = new Set<string>(), known: { at: number; checks: Promise<AlwaysCheck[]> } | undefined

  const tell = () => { if (!closed) context.publish('always', {}) }
  const changed = () => { known = undefined; tell() }
  const listed = async () => await context.services.units?.list() ?? []

  /** Kept, because a restart of the OTG between the two looks would forget that somebody stopped it. */
  function saw(unit: string) {
    if (seen.has(unit) || !boot) return
    seen.add(unit)
    context.db.prepare('INSERT OR REPLACE INTO settings(name, value) VALUES (?, ?)').run(SEEN, JSON.stringify({ boot: boot.boot, units: [...seen] }))
  }
  function remember({ boot }: Boot) {
    seen.clear()
    try { const kept = JSON.parse(String(context.db.prepare('SELECT value FROM settings WHERE name = ?').get(SEEN)?.value)); if (kept.boot === boot) for (const unit of kept.units) seen.add(unit) } catch { /* Nothing was seen yet. */ }
  }

  /** Asks once. The reason stays with the report when it did not work. */
  async function begin(unit: Unit): Promise<Text | undefined> {
    try {
      const { command, root } = await commandFor(unit, 'start', context)
      const missing = root ? await helperOf(context).missing() : undefined
      if (missing) return missing
      const { code, err, out } = await run(command.file, command.args, { timeout: 60_000 })
      return code === 0 ? undefined : { text: '{{line}}', params: { line: (err.trim() || out.trim()).split('\n').at(-1)?.slice(0, 200) || 'O comando terminou com erro.' } }
    } catch (error) { return { text: '{{line}}', params: { line: error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida' } } }
  }

  /** What went on, for who sees all of these. */
  const counted = ({ sessions, back, asking }: NonNullable<Boot['kept']['went']>, mine: (place: Place) => boolean = () => true): Pick<BootReport, 'sessions' | 'cards'> => {
    const [talks, on, waits] = [sessions, back, asking].map(list => list.filter(mine).length)
    return { ...(talks ? { sessions: talks } : {}), ...(on || waits ? { cards: { back: on!, asking: waits! } } : {}) }
  }

  /** Whether one of the marked came back, and what is told about it when it did not. After some time without it, it is asked to start, once. */
  async function judge(boot: Boot, mark: AlwaysUnit, listed: Unit | undefined, late: boolean): Promise<true | { why: Text; unsure?: true }> {
    const { kept } = boot, fate = listed ? undefined : await fateOf(mark.unit, context)
    if (fate === 'gone') return { why: { text: 'Não está mais nesta máquina.' } }
    // One that is there and is not listed is stopped, when it is of systemd. Of Docker, only the list knows how it is.
    const docker = mark.unit.startsWith('docker:'), unit = listed ?? (fate === 'hidden' ? { id: mark.unit, kind: docker ? 'container' as const : 'service' as const, name: mark.name, ports: [], urls: [], state: 'stopped' as const, actions: ['start' as const] } : undefined)
    if (unit && up(unit) && await answers(unit)) return true
    if (unit && !up(unit) && unit.state !== 'starting' && late && kept.tried?.[mark.unit] === undefined) {
      // Written before it is tried: a fall in the middle does not ask a second time.
      kept.tried = { ...kept.tried, [mark.unit]: null }
      boots.keep(boot)
      kept.tried[mark.unit] = await begin(unit) ?? null
      boots.keep(boot)
    }
    if (!unit || (!listed && docker)) return { why: { text: docker ? 'Não deu para conferir: o Docker não respondeu.' : 'Não deu para conferir: o sistema não respondeu.' }, unsure: true }
    const said = kept.tried?.[mark.unit]
    return { why: up(unit) ? { text: 'Está rodando, mas a porta dele não responde.' } : said ?? { text: said === null ? 'O OTG tentou ligá-lo uma vez, e ele não ficou no ar.' : 'Não voltou sozinho.' } }
  }

  /** The look after a start of the machine. True when it is over. */
  async function verify(boot: Boot): Promise<boolean> {
    const { kept } = boot, since = Date.now() - boot.otgAt, wanted = marks.list().filter(({ stopped }) => !stopped), units = await listed(), missing: NonNullable<BootReport['units']>['missing'] = []
    const back = new Set<string>()
    for (const mark of wanted) {
      const found = await judge(boot, mark, units.find(({ id }) => id === mark.unit), since >= alwaysTiming.tryMs)
      if (found === true) { back.add(mark.unit); saw(mark.unit) } else missing.push({ unit: mark.unit, name: mark.name, ...found })
    }
    if (closed) return true
    if (since < alwaysTiming.endMs && (missing.length || since < alwaysTiming.restMs)) return false
    const resumed = context.db.prepare('SELECT project, owner, kind FROM sessions WHERE id IN (SELECT session FROM messages WHERE role = ? AND text = ? AND at >= ?)').all('system', WENT_ON.restart, boot.otgAt)
    const went = {
      sessions: resumed.map(({ project, owner, kind }) => kind === 'general' ? { general: true, owner: owner as string | null } : { project: String(project), owner: owner as string | null }),
      back: (context.services.cards?.running() ?? []).map(({ project }) => ({ project })),
      asking: context.activity().talks.filter(({ card, state }) => card && state === 'asking').map(({ project, owner, general }) => ({ project, owner, general })),
    }
    Object.assign(kept, {
      checkedAt: Date.now(), ...(wanted.length ? { units: { total: wanted.length, back: back.size, missing }, expected: wanted.map(({ unit, project }) => ({ unit, project: project ?? null })) } : {}),
      went, ...counted(went),
    })
    boots.keep(boot)
    fallen = missing.map(({ unit, name, unsure }) => ({ id: unit, name, project: wanted.find(mark => mark.unit === unit)?.project ?? null, startable: canStart(units.find(({ id }) => id === unit)), ...(unsure ? { unsure } : {}) }))
    return true
  }

  /** What could not be seen when the look was over, as with a Docker that took long to open, has its answer as soon as there is one. */
  async function settle(boot: Boot, wanted: AlwaysUnit[], units: Unit[]) {
    const { units: told } = boot.kept, open = told?.missing.filter(({ unsure }) => unsure) ?? []
    let news = false
    for (const item of open) {
      const mark = wanted.find(({ unit }) => unit === item.unit), before = boot.kept.tried?.[item.unit]
      if (!mark || mark.stopped) continue
      const found = await judge(boot, mark, units.find(({ id }) => id === item.unit), true)
      // Just asked to start: the next look is the one that sees how it ended.
      if (closed || (found !== true && (found.unsure || boot.kept.tried?.[item.unit] !== before))) continue
      news = true
      if (found === true) { told!.missing.splice(told!.missing.indexOf(item), 1); told!.back++; saw(item.unit) } else { delete item.unsure; item.why = found.why }
      fallen = fallen.flatMap(one => one.id !== item.unit ? [one] : found === true ? [] : [{ id: one.id, name: one.name, project: one.project, startable: one.startable }])
    }
    if (news) boots.keep(boot)
    return news
  }

  /** On an ordinary day: who was stopped outside of the OTG stays stopped, and a mark that the system lost is told. */
  async function watch() {
    const wanted = marks.list()
    if (!wanted.length) { fallen = []; unmarked = new Set(); return }
    const units = await listed(), policies = await policiesOf(units.filter(({ id }) => wanted.some(({ unit }) => unit === id)), context)
    let news = boot && returned(boot) ? await settle(boot, wanted, units) : false
    for (const mark of wanted) {
      const unit = units.find(({ id }) => id === mark.unit)
      if (!unit) continue
      if (up(unit)) { saw(mark.unit); still.delete(mark.unit); news = marks.started(mark.unit) || news; continue }
      // Twice in a row, because a machine that is turning off also stops everything, and there it was nobody.
      if (unit.state !== 'stopped' || !(seen.has(mark.unit) || mark.on.at >= (boot?.otgAt ?? Infinity)) || mark.stopped) still.delete(mark.unit)
      else if (still.has(mark.unit)) { still.delete(mark.unit); news = marks.stopped(mark.unit, null) || news }
      else still.add(mark.unit)
    }
    const gone = new Set(wanted.filter(({ unit }) => policies.get(unit)?.on === false).map(({ unit }) => unit)), before = fallen.length
    news ||= [...gone].sort().join() !== [...unmarked].sort().join()
    unmarked = gone
    const down = await Promise.all(fallen.map(async one => {
      const unit = units.find(({ id }) => id === one.id), mark = wanted.find(item => item.unit === one.id)
      return mark && !mark.stopped && !(unit && up(unit) && await answers(unit)) ? [{ ...one, startable: canStart(unit) }] : []
    }))
    fallen = down.flat()
    if (news || fallen.length !== before) changed()
  }

  function later(ms: number) {
    clearTimeout(timer)
    if (closed) return
    timer = setTimeout(() => {
      void (async () => {
        if (checking && boot) { if (await verify(boot)) { checking = false; changed() } } else await watch()
      })().catch(error => { if (!closed) console.error('Sempre ligado:', error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida') }).finally(() => later(checking ? alwaysTiming.stepMs : alwaysTiming.lookMs))
    }, ms)
    timer.unref()
  }

  const checks = () => { if (!known || Date.now() - known.at > alwaysTiming.freshMs) known = { at: Date.now(), checks: checksOf(context, returned(boot) && boot.kept.alone === true) }; return known.checks }
  async function report(): Promise<AlwaysReport> {
    const [found, units] = await Promise.all([checks(), listed().catch(() => undefined)])
    return {
      at: Date.now(), checks: found, units: await Promise.all(marks.list().map(async (mark): Promise<AlwaysUnit> => {
        const fate = units && !units.some(({ id }) => id === mark.unit) ? await fateOf(mark.unit, context).catch(() => 'unknown' as const) : undefined
        return { ...mark, ...(unmarked.has(mark.unit) ? { lost: true } : {}), ...(fate && (fate !== 'hidden' || mark.unit.startsWith('docker:')) ? { absent: fate === 'gone' ? 'gone' : 'unknown' } : {}) }
      })),
      boot: returned(boot) ? (({ machineAt, otgAt, kept: { checkedAt, units, sessions, cards, alone } }): BootReport => ({ machineAt, otgAt, ...(checkedAt ? { checkedAt } : {}), ...(units ? { units } : {}), ...(sessions ? { sessions } : {}), ...(cards ? { cards } : {}), ...(alone ? { alone } : {}) }))(boot) : null,
    }
  }

  /** What a person sees: the services, the conversations and the cards out of their reach are neither named nor counted. */
  function cut(whole: AlwaysReport, who: Principal): AlwaysReport {
    const paths = new Map(context.projects().map(project => [project.id, project.path])), sees = ({ project = null, owner, general }: Place) => reaches(who, { project, path: project ? paths.get(project) : null, owner, general }), mine = (project: string | null | undefined) => sees({ project })
    const expected = (boot?.kept.expected ?? []).filter(({ project }) => mine(project)), ids = new Set(expected.map(({ unit }) => unit)), units = whole.boot?.units, missing = units?.missing.filter(({ unit }) => ids.has(unit)) ?? []
    const { units: _all, sessions: _talks, cards: _cards, ...rest } = whole.boot ?? {} as BootReport
    return { ...whole, units: whole.units.filter(({ project }) => mine(project)), boot: whole.boot && { ...rest, ...(boot?.kept.went ? counted(boot.kept.went, sees) : {}), ...(units && expected.length ? { units: { total: expected.length, back: expected.length - missing.length, missing } } : {}) } }
  }

  context.services.always = {
    report, changed,
    alerts(): MachineAlert[] {
      const stuck = endingsIn(join(context.stateDir, 'watchdog.json')).length
      return [
        ...fallen.map(({ id, name, project, startable, unsure }): MachineAlert => ({ id: 'always:' + id, level: unsure ? 'warn' : 'danger', what: { text: unsure ? 'Não deu para conferir se {{name}} voltou depois do reinício.' : '{{name}} não voltou depois do reinício.', params: { name } }, project, ...(startable ? { fix: { op: 'unit.start', params: { unit: id } } } : {}) })),
        ...marks.list().filter(({ unit }) => unmarked.has(unit)).map(({ unit, name, project }): MachineAlert => ({ id: 'mark:' + unit, level: 'warn', what: { text: '{{name}} deixou de voltar sozinho: o sistema perdeu a marca.', params: { name } }, project: project ?? null, fix: { op: 'unit.always', params: { unit, on: true } } })),
        ...(stuck >= watchdogRules.endings ? [{ id: 'watchdog', level: 'danger' as const, what: { text: 'O OTG travou {{n}} vezes em meia hora e não será mais encerrado sozinho.', params: { n: stuck } } }] : []),
      ]
    },
    touched(unit, action, by) {
      const news = action === 'stop' ? marks.stopped(unit, by) : marks.started(unit)
      if (action !== 'stop') fallen = fallen.filter(({ id }) => id !== unit)
      if (news) changed()
    },
  }

  return {
    cut,
    start() {
      boot = boots.enter()
      remember(boot)
      const fresh = returned(boot) && !boot.kept.checkedAt
      // What had not come back is still told by the service that starts after this one.
      fallen = returned(boot) ? (boot.kept.units?.missing ?? []).map(({ unit, name, unsure }) => ({ id: unit, name, project: boot!.kept.expected?.find(item => item.unit === unit)?.project ?? null, startable: false, ...(unsure ? { unsure } : {}) })) : []
      checking = fresh && Date.now() - boot.otgAt < alwaysTiming.endMs * 2
      if (fresh && boot.kept.alone === undefined && Date.now() - boot.otgAt < 60_000) void byItself(boot).then(alone => { if (alone && !closed && boot) { boot.kept.alone = true; boots.keep(boot); changed() } }).catch(() => {})
      // Said to this service, and not to what it opens.
      delete process.env.OTG_PARTIDA
      later(checking ? alwaysTiming.firstMs : alwaysTiming.lookMs)
    },
    close() { closed = true; clearTimeout(timer) },
  }
}

export const alwaysModule: ModuleFactory = (context): HostModule => {
  const always = createAlways(context)
  return {
    routes: { 'GET machine/always': async call => reply(always.cut(await context.services.always!.report(), call.principal) as unknown as Data) },
    start: always.start, close: always.close,
  }
}
