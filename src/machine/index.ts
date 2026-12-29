import { join } from 'node:path'
import { arch } from 'node:os'
import { HISTORY, OPERATIONS, OTHERS, type Range, type Series, type Text } from '../../shared/contract.ts'
import { HttpError, id, object, reply, string } from '../common.ts'
import { devOf } from '../dev/index.ts'
import type { Call, HostContext, HostModule, MetricService, ModuleFactory } from '../modules.ts'
import { confirmedWithin, FRESH_MS as PASSWORD_MS, leavingDeploy, unavailable } from '../routes.ts'
import { alertsFor } from '../scope.ts'
import { createAlerts, securityUpdates } from './alerts.ts'
import { createHistory } from './history.ts'
import { createIdentity } from './identity.ts'
import { readLogs } from './logs.ts'
import { createMeter } from './metrics.ts'
import { createSpace } from './space.ts'
import { createSystem, valueOf, type System } from './system.ts'
import { createUnits, projectIn } from './units.ts'
import { consumersFor, marksFor, reachOf, spaceFor, unitFor, type Mark } from './view.ts'

/** How often: with somebody at the screen, and with nobody. */
const BEAT_MS = 5000, IDLE_MS = 30_000, SCAN_MS = 30_000, SCAN_IDLE_MS = 60_000
const SPACE_MS = 6 * 3_600_000, UPDATES_MS = 12 * 3_600_000, /** While corrections wait: they may be installed outside of the OTG. */ WAITING_MS = 10 * 60_000, CALM_MS = 10 * 60_000
/** The list is made again for who asks, but not at each request when that means running programs as root. */
const FRESH_MS = 1000, FRESH_ROOT_MS = 15_000

/** More than MetricService asks for: the projects have their disk measured here, one folder at a time. */
export interface MachineMeasures extends MetricService { measureDisk(project: string): Promise<{ total: number; redo: number } | undefined>; disk(project: string): { data: { total: number; redo: number }; at: number } | undefined }

export function createMachine(context: HostContext, sys: System = createSystem()): HostModule {
  const meter = createMeter(sys), units = createUnits(sys, context, () => context.watched()), history = createHistory(context.stateDir === ':memory:' ? ':memory:' : join(context.stateDir, 'metrics.db'))
  const space = createSpace(sys, context, units), alerts = createAlerts(sys, context.db), identity = createIdentity(sys, context.db, context.config)
  const cared = () => alerts.list().map(alert => { const care = context.services.care?.of(alert.id); return care ? { ...alert, care } : alert })
  const pathOf = (project: string) => context.projects().find(item => item.id === project)?.path
  const reach = (call: Call) => reachOf(call.principal, pathOf)
  let ended = false, security: number | undefined, sampledAt = -Infinity, spaceAt = sys.now() + CALM_MS, updatesAt = sys.now() + CALM_MS, heard: string | undefined, listening = false, told = '', unsaved = false, settledAt = sys.now()

  /** A part that fails is tried again at the next turn, and the others go on. */
  const quietly = (work: Promise<unknown>) => { void work.catch(error => { if (!ended) console.error('Medidas da máquina: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida')) }) }

  /** A disk without space cannot stop the measures and the warnings, which is when they matter most. */
  function saving(work: () => void) {
    try { work() } catch (error) {
      if (!unsaved) console.error('Medidas da máquina: o histórico parou de gravar e tenta de novo a cada medida: ' + (error instanceof Error ? error.message.slice(0, 200) : 'motivo desconhecido'))
      unsaved = true
    }
  }

  function record() {
    const { at, load, cpu, ram, swap, disks, net } = meter.now(), put = (series: Series, value: number | undefined) => { if (value !== undefined) history.add('', series, value, at) }
    const traffic = valueOf(net)
    put('load', valueOf(load)?.one); put('cpu', valueOf(cpu)); put('ram', valueOf(ram)?.used); put('net.down', traffic?.down); put('net.up', traffic?.up)
    const exchange = valueOf(swap)
    if (exchange?.total) put('swap', exchange.used)
    const all = valueOf(disks)
    // The fullest, which is the one the screen shows.
    if (all?.length) put('disk', Math.max(...all.map(disk => disk.used / disk.total * 100)))
    for (const { id } of context.projects()) {
      const usage = units.usage(id), flow = valueOf(usage?.net), memory = valueOf(usage?.ram), work = valueOf(usage?.cpu)
      if (work !== undefined) history.add(id, 'cpu', work, at)
      if (memory) history.add(id, 'ram', memory.used, at)
      if (flow) { history.add(id, 'net.down', flow.down, at); history.add(id, 'net.up', flow.up, at) }
    }
    saving(() => { history.tick(at); unsaved = false })
  }

  let freeable: string[] = []
  /** What the button of a full disk can clean, from the last time the space was measured. */
  const weigh = () => { freeable = [...new Set(space.read().items.flatMap(item => item.freeable > 100 * 1024 * 1024 && item.fix && 'op' in item.fix && item.fix.op === 'space.free' ? item.fix.params?.what as string[] : []))] }
  function check() {
    if (alerts.update({ metrics: meter.now(), limits: identity.limits(), pieces: units.pieces(), security, freeable, always: [...context.services.always?.alerts() ?? [], ...devOf(context.services)?.servers.alerts() ?? []] })) context.publish('machine.alerts', { alerts: cared() })
  }
  /** Tells the screens when the machine changed, and not at each measure. */
  function announce() {
    const info = context.machine(), now = JSON.stringify(info)
    if (told && now !== told) context.publish('machine', { machine: info })
    told = now
  }

  async function sample() {
    sampledAt = sys.now()
    await meter.sample()
    if (units.scannedAt()) await units.measure()
    if (ended) return
    record()
    check()
    if (!context.watched()) return
    const projects = Object.fromEntries(context.projects().flatMap(({ id }) => { const usage = units.usage(id); return usage ? [[id, usage]] : [] }))
    context.live({ type: 'machine.live', metrics: meter.now(), projects })
  }

  async function scan() {
    await units.scan()
    if (ended) return
    identity.guess((units.sites() ?? []).length > 0)
    const now = JSON.stringify(units.pieces().map(({ unit }) => [unit.id, unit.state, unit.urls, unit.ports, unit.project, unit.actions]))
    if (heard !== undefined && now !== heard) context.publish('machine.units', {})
    heard = now
    saving(() => { for (const row of context.db.prepare('SELECT id FROM panel_projects WHERE hidden = 1').all()) history.forget(String(row.id)) })
    check()
    announce()
    follow()
  }
  /** Docker tells when something starts or falls, so nobody waits for the next look around. */
  function follow() {
    if (listening || !units.docker.reached() || ended) return
    listening = true
    let soon: NodeJS.Timeout | undefined
    void units.docker.follow(() => { units.refreshSites(); soon ??= setTimeout(() => { soon = undefined; if (!ended) quietly(scan()) }, 1000); soon.unref() }).catch(() => {}).finally(() => { listening = false })
  }

  function measureSpace() {
    spaceAt = sys.now() + SPACE_MS
    return space.measure((project, { total }) => { if (!ended) history.add(project, 'disk', total, sys.now()) }).then(() => { if (!ended) { weigh(); check(); context.publish('projects', {}) } })
  }

  /** What the OTG has just done may have ended an alert, or started one: it is looked at now, and not at the next turn of each measure. */
  function settle() {
    const rows = context.db.prepare('SELECT op, ended FROM tasks WHERE ended > ?').all(settledAt)
    if (!rows.length) return
    settledAt = Math.max(...rows.map(({ ended }) => Number(ended)))
    const ops = rows.map(({ op }) => String(op))
    if (ops.some(op => op.startsWith('updates.') || op === 'package.install')) updatesAt = 0
    if (ops.includes('space.free')) spaceAt = 0
    quietly(sample().then(scan))
  }

  function beat() {
    settle()
    const now = sys.now(), watched = context.watched()
    if (now - sampledAt >= (watched ? BEAT_MS : IDLE_MS) - 100) quietly(sample())
    if (now - units.scannedAt() >= (watched ? SCAN_MS : SCAN_IDLE_MS)) quietly(scan())
    if (now >= spaceAt) quietly(measureSpace())
    if (now >= updatesAt) { updatesAt = now + UPDATES_MS; quietly(securityUpdates(sys).then(found => { if (!ended) { security = found; if (found) updatesAt = Math.min(updatesAt, sys.now() + WAITING_MS); check() } })) }
  }

  /** The first person to ask does not wait for the next turn. */
  const ready = async () => { if (!meter.now().at) await sample(); if (!units.scannedAt()) { await scan(); await sample() } }
  /** What the OTG did to a service or to a project after the last look, or is still doing. */
  const touched = () => context.db.prepare("SELECT 1 FROM tasks WHERE (op LIKE 'unit.%' OR op LIKE 'project.%') AND ((ended IS NULL AND started > ?) OR ended >= ?) LIMIT 1").get(sys.now() - 3_600_000, units.lookedAt()) !== undefined
  /** Who asks for the list has just changed something, or was told that something changed. An operation never works with an old list. */
  const fresh = async (working = false) => {
    await ready()
    const age = sys.now() - units.scannedAt()
    if (age > (units.viaHelper() && !working && !touched() ? FRESH_ROOT_MS : FRESH_MS)) await scan()
  }
  const found = (call: Call, id: unknown) => {
    const wanted = string(id, 'Unidade', 4200), piece = units.pieces().find(item => item.unit.id === wanted)
    // The same answer for what does not exist and for what is of somebody else.
    if (!piece || !reach(call)(piece.unit.project ?? null)) throw new HttpError(404, 'Isso não está mais nesta máquina.')
    return piece
  }

  /** Only what the OTG itself did, from its own record. */
  function marks(since: number): Mark[] {
    const rows = context.db.prepare("SELECT op, title, params, started, ended FROM tasks WHERE state = 'done' AND coalesce(ended, started) >= ? ORDER BY started DESC LIMIT 200").all(since)
    const read = (text: unknown): Record<string, any> => { try { const value = JSON.parse(String(text)); return value && typeof value === 'object' ? value : {} } catch { return {} } }
    return rows.map(row => {
      const params = read(row.params), title = read(row.title), what: Text = typeof title.text === 'string' ? { text: title.text, ...(title.params ? { params: title.params } : {}) } : { text: String(row.title) }, op = String(row.op)
      const project = op.startsWith('unit.') ? units.pieces().find(item => item.unit.id === params.unit)?.unit.project ?? null
        : op.startsWith('project.') ? typeof params.project === 'string' ? params.project : projectIn(context.projects(), typeof params.path === 'string' ? params.path : undefined)?.id ?? null
        // These carry the name of a person or of another machine.
        : ['machine.user', 'remote.install'].includes(op) || !Object.hasOwn(OPERATIONS, op) ? null : undefined
      return { at: Number(row.ended ?? row.started), what, ...(project === undefined ? {} : { project }) }
    })
  }

  const service: MachineMeasures = {
    now: () => meter.now(), alerts: cared, usage: units.usage,
    consumers: async of => { await ready(); return consumersFor(units.rows(), of, () => true) },
    async measureDisk(project) { const path = pathOf(project), folder = path === undefined ? undefined : await space.project(project, path); if (folder && !ended) history.add(project, 'disk', folder.total, sys.now()); return folder },
    disk: space.disk,
  }
  context.services.metrics = service
  context.services.units = { list: async () => { await fresh(); return units.pieces().map(({ unit }) => unit) }, get: async id => { await fresh(true); return units.pieces().find(({ unit }) => unit.id === id)?.unit } }

  let timer: NodeJS.Timeout | undefined
  const later: NodeJS.Timeout[] = []
  return {
    routes: {
      'GET machine': async call => { await fresh(); if (sys.now() - sampledAt >= BEAT_MS) await sample(); return reply({ machine: context.machine(), metrics: meter.full(), alerts: alertsFor(call.principal, cared(), pathOf) }) },
      'GET machine/history': call => {
        const { series, range, project } = call.query ?? {}, allowed = HISTORY[project ? 'project' : 'machine']
        if (!(allowed.series as readonly string[]).includes(series) || !(allowed.ranges as readonly string[]).includes(range)) throw new HttpError(400, 'Série ou janela desconhecida.')
        if (project && (pathOf(project) === undefined || !reach(call)(project))) throw new HttpError(404, 'Projeto não encontrado.')
        const data = history.points(project ?? '', series as Series, range as Range, sys.now()), { ram, swap } = meter.now()
        const limit = series === 'ram' ? valueOf(ram)?.total : series === 'swap' ? valueOf(swap)?.total : series === 'cpu' || (series === 'disk' && !project) ? 100 : series === 'load' ? sys.os.cores() : undefined
        const all = marksFor(marks(data.since).filter(mark => !project || mark.project === project), reach(call))
        return reply({ series, range, ...(project ? { project } : {}), ...data, ...(limit ? { limit } : {}), marks: all })
      },
      'GET machine/consumers': async call => {
        const of = call.query?.of
        if (of !== 'ram' && of !== 'cpu' && of !== 'net') throw new HttpError(400, 'Escolha RAM, CPU ou rede.')
        await ready()
        return reply({ items: consumersFor(units.rows(), of, reach(call)) })
      },
      'GET machine/space': call => { const { measuredAt, items } = space.read(); return reply({ measuredAt, items: spaceFor(items, reach(call)) }) },
      'GET machine/units': async call => {
        await fresh()
        const mine = reach(call), whole = call.principal.can.includes('machines.view')
        return reply({ items: units.pieces().filter(({ unit }) => mine(unit.project ?? null)).map(({ unit }) => unitFor(unit, whole)) })
      },
      'GET machine/logs': async call => { await ready(); return reply({ ...await readLogs(sys, units, context.services.helper, found(call, call.query?.unit), call.query ?? {}) }) },
      'POST machine': async call => {
        const body = object(call.body)
        if (body.action === 'prepare-stop' || body.action === 'cancel-stop') {
          const { work } = context.services, action = id(body.id, 'Ação')
          if (!work) return unavailable()
          return reply({ ...body.action === 'cancel-stop' ? await work.cancel(action, call.principal) : await work.prepare({ id: action, ...(body.sent === true ? { sent: true } : {}), ...(body.reason === 'person' || body.reason === 'idle' ? { reason: body.reason } : {}) }, call.principal) })
        }
        if (body.action === 'configure') {
          // Without the time of a password there is no relay with people, and the dispatch already asked for what there is to ask.
          leavingDeploy(context.machine(), body, () => call.principal.confirmedAt === undefined || confirmedWithin(call.principal.confirmedAt, PASSWORD_MS, call.at))
          identity.configure(body)
          alerts.reset()
          check()
          const machine = context.machine()
          told = JSON.stringify(machine)
          context.publish('machine', { machine })
        } else if (body.action === 'dismiss-alert') {
          const alert = alerts.list().find(item => item.id === body.id), until = body.until
          if (until !== undefined && (!Number.isSafeInteger(until) || until <= sys.now())) throw new HttpError(400, 'Escolha uma hora que ainda não passou.')
          if (!alert || alert.id === OTHERS.id || (alert.project !== undefined && !reach(call)(alert.project))) throw new HttpError(404, 'Este aviso não existe mais.')
          alerts.dismiss(alert, until)
          context.publish('machine.alerts', { alerts: cared() })
        } else quietly(measureSpace())
        return reply({ machine: context.machine() })
      },
    },
    start() {
      weigh()
      quietly(identity.start())
      quietly(sample())
      // Processor and network only exist as a difference between two readings.
      later.push(setTimeout(() => quietly(sample()), 1000).unref(), setTimeout(() => quietly(scan().then(sample)), 2000).unref())
      const saved = space.read().measuredAt
      if (saved) spaceAt = Math.max(spaceAt, saved + SPACE_MS)
      timer = setInterval(beat, BEAT_MS).unref()
    },
    close() {
      ended = true
      clearInterval(timer)
      for (const one of later) clearTimeout(one)
      sys.close()
      history.close()
    },
    info: () => identity.info(arch()),
    features: () => ({ ...units.features(), metrics: ['load', 'cpu', 'ram', 'disks', 'net'].some(name => 'value' in meter.now()[name as 'cpu']) ? { ready: true } : meter.now().at ? { ready: false, reason: 'Este sistema não deixa ler as medidas.' } : { ready: false, reason: 'Ainda medindo.' } }),
  }
}

export const machineModule: ModuleFactory = context => createMachine(context)
