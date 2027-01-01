import { setTimeout as wait } from 'node:timers/promises'
import type { AdbDevice, AdbEnd, AdbFacts, AdbKind, Principal, Ready, Text } from '../../shared/contract.ts'
import { CLOSED } from '../channel/codes.ts'
import { dialRelay, relayOf } from '../channel/dial.ts'
import { HttpError, id, object, reply, type Data, type Reply } from '../common.ts'
import { tr } from '../i18n.ts'
import type { Call, ModuleFactory } from '../modules.ts'
import { needsPassword } from '../routes.ts'
import { createAdb } from './adb.ts'
import { addressOf, createBridge, openDoor, type Bridge, type Door } from './bridge.ts'

/** The waits, which the tests shorten. */
export const devicesTiming = { hourMs: 3_600_000, arriveMs: 45_000, pairMs: 30_000, connectMs: 20_000, readyMs: 20_000, stepMs: 500, adbMs: 5000, dialMs: 8000, checkMs: 1000, aliveMs: 30_000 }
export const FIRST_PORT = 25_500, LAST_PORT = 25_599
const PORTS = Array.from({ length: LAST_PORT - FIRST_PORT + 1 }, (_, index) => FIRST_PORT + index)
const SAVED = 'adb-devices'

const MISSING = 'Falta o adb nesta máquina. Instale o pacote adb (platform-tools do Android).'
const FAILED = {
  pair: 'O código não foi aceito ou já venceu. Gere outro no aparelho.',
  connect: 'O adb não conectou ao aparelho. Pareie de novo.',
  key: 'O aparelho não aceitou a chave desta máquina. Pareie de novo.',
  silent: 'O aparelho conectou e não respondeu ao adb.',
}

type By = AdbDevice['by']
interface Facts { id: string; name: string; model?: string; kind: AdbKind }
/** What was allowed by a person, and until when. This is what outlives a restart. */
interface Period extends Facts { port: number; by: By; since: number; until: number | null }
/** One channel of a device. work: what adb is doing with it. */
interface Run { bridge: Bridge; stop: AbortController; work: Promise<void> }
interface Held { period: Period; state: Exclude<AdbDevice['state'], 'pairing'>; error?: Text; door?: Door; /** Only while the channel is open. */ run?: Run; /** The newest, also when it is over. */ last?: Run
  /** adb lets go of the address before it is connected again. */
  clean: Promise<void> }
interface Pairing { facts: Facts; by: By; since: number; until: number; run: Run }

function factsOf(body: Data): Facts {
  const text = (value: unknown, label: string) => {
    const clean = typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim() : ''
    if (!clean || clean.length > 80) throw new HttpError(400, label)
    return clean
  }
  const { device, name, model, kind = 'phone' } = body as AdbFacts
  if (!['phone', 'watch', 'tv'].includes(kind)) throw new HttpError(400, 'Tipo de aparelho inválido.')
  return { id: id(device, 'Aparelho'), name: text(name, 'Nome do aparelho inválido.'), ...(model === undefined || model === '' ? {} : { model: text(model, 'Modelo do aparelho inválido.') }), kind }
}

/**
 * Android devices this machine reaches by adb, through the app: each one gets a port of 127.0.0.1 tied to its channel, and adb connects
 * there. Who may, the password and the lock are checked in the dispatch. See docs/aparelhos-adb.md.
 */
export const devicesModule: ModuleFactory = context => {
  const adb = createAdb(context.config), held = new Map<string, Held>(), pairings = new Map<string, Pairing>()
  /** The port each device had last, the oldest first. */
  const ports = new Map<string, number>()
  /** Where adb was told to connect and not yet to disconnect. It is kept, so a fall leaves nothing behind. */
  const joined = new Set<number>()
  /** Ports of periods that ended, while adb lets go of them: the same device coming back waits for its own. */
  const freeing = new Map<number, Promise<unknown>>()
  let closed = false, ready: Promise<unknown> = Promise.resolve()

  // ---------- what is kept and what is told ----------

  function save() {
    if (!closed) context.db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(SAVED, JSON.stringify({ ports: [...ports], joined: [...joined], periods: [...held.values()].map(({ period }) => period) }))
  }
  function saved(): { ports: [string, number][]; joined: number[]; periods: Period[] } | undefined {
    try { return JSON.parse(String(context.db.prepare('SELECT value FROM settings WHERE name = ?').get(SAVED)!.value)) } catch { /* Nothing was ever connected here. */ }
  }
  const list = (): AdbDevice[] => [
    ...[...held.values()].map(({ period: { port, ...rest }, state, error }) => ({ ...rest, address: addressOf(port), state, ...(error ? { error } : {}) })),
    ...[...pairings.values()].filter(({ facts }) => !held.has(facts.id)).map(({ facts, by, since, until }) => ({ ...facts, address: null, state: 'pairing' as const, by, since, until })),
  ]
  const tell = (ended?: AdbEnd) => { if (!closed) context.publish('devices', { devices: list(), ...(ended ? { ended } : {}) }) }

  // ---------- ports ----------

  /** The port this device had, or one that no other had, or the one of who has been away the longest. Pairing starts from the end, for it lasts a moment. */
  async function reserve(device?: string): Promise<Door> {
    const own = device === undefined ? undefined : ports.get(device)
    if (own !== undefined) await freeing.get(own)
    const others = [...ports.values()].filter(port => port !== own), free = PORTS.filter(port => port !== own && !others.includes(port))
    const busy = new Set([...joined, ...[...held.values()].filter(({ period }) => period.id !== device).map(({ period }) => period.port)])
    for (const port of [...(own === undefined ? [] : [own]), ...(device === undefined ? free.reverse() : free), ...others]) {
      if (busy.has(port)) continue
      const door = await openDoor(port)
      if (!door) continue
      if (closed) { door.close(); throw new HttpError(503, 'O OTG desta máquina está reiniciando.') }
      if (device !== undefined) {
        for (const [name, kept] of ports) if (name === device || kept === port) ports.delete(name)
        ports.set(device, port)
      }
      return door
    }
    throw new HttpError(409, 'Não há porta livre para mais um aparelho nesta máquina (de 25500 a 25599). Desligue um e tente de novo.')
  }

  // ---------- one device ----------

  const leave = async (port: number) => { if (!joined.has(port)) return; await adb.disconnect(addressOf(port), { timeout: devicesTiming.adbMs }); joined.delete(port); save() }
  /** After the channel is gone, adb forgets the address: it would go on trying, and take the next channel before its time. */
  const clean = (item: Held, run?: Run) => item.clean = item.clean.then(async () => { await run?.work; await leave(item.period.port) })

  async function connect(item: Held, run: Run, before: Promise<void>, language: string) {
    const { bridge, stop: { signal } } = run, address = addressOf(item.period.port)
    await before
    // adb only waits some seconds for an answer, so it is called when there is somebody to give one.
    if (signal.aborted || !await bridge.arrived(devicesTiming.arriveMs)) return bridge.close(CLOSED.lost)
    if (signal.aborted) return
    joined.add(item.period.port)
    save()
    let problem: string | undefined
    if (!await adb.connect(address, { timeout: devicesTiming.connectMs, signal })) problem = FAILED.connect
    else {
      let state: string | undefined
      for (const end = Date.now() + devicesTiming.readyMs; !signal.aborted; await wait(devicesTiming.stepMs)) {
        state = await adb.state(address, { timeout: devicesTiming.adbMs, signal })
        if (state === 'device' || bridge.spent() || Date.now() > end) break
      }
      if (state !== 'device' || bridge.spent()) problem = state === 'unauthorized' ? FAILED.key : FAILED.silent
    }
    // Turned off, or with a newer channel: what happened to this one is of no interest any more.
    if (signal.aborted || item.last !== run || held.get(item.period.id) !== item) return
    if (!problem && item.run !== run) return
    if (problem) item.error = { text: problem }; else item.state = 'connected'
    tell()
    if (problem) return bridge.close(CLOSED.ended, tr(language, problem))
    // adb let go of it, by itself or because somebody asked: only another channel carries another connection.
    void bridge.left.then(() => bridge.close(CLOSED.lost))
  }

  function attach(item: Held, bridge: Bridge, language: string) {
    const old = item.run, run: Run = { bridge, stop: new AbortController(), work: Promise.resolve() }
    if (old) { old.stop.abort(); old.bridge.close(CLOSED.taken); void clean(item, old) } else item.last?.stop.abort()
    item.run = item.last = run
    item.door!.bridge = bridge
    item.state = 'connecting'
    delete item.error
    void bridge.over.then(code => {
      if (item.run !== run || closed) return
      item.run = item.door!.bridge = undefined
      if (code === CLOSED.access) return void finish(item, CLOSED.access, 'access')
      item.state = 'away'
      tell()
      void clean(item, run)
    })
    run.work = connect(item, run, item.clean, language).catch(error => { console.error('Aparelhos:', (error as Data)?.code ?? 'erro desconhecido'); bridge.close(CLOSED.lost) })
  }

  /** The end of a period: the channel, then adb, then the port. why goes to the log of the panel; what a person turned off is already there. */
  function finish(item: Held, code: number, why?: AdbEnd['why']): Promise<void> {
    const { period, door, run } = item
    held.delete(period.id)
    save()
    item.run = undefined
    if (door) door.bridge = undefined
    item.last?.stop.abort()
    run?.bridge.close(code)
    tell(why && endOf(period, why))
    return free(period.port, clean(item, item.last).then(() => door?.close()))
  }
  function free(port: number, work: Promise<void>): Promise<void> {
    freeing.set(port, work)
    return work.finally(() => { if (freeing.get(port) === work) freeing.delete(port) })
  }
  const endOf = ({ id, name, by, until }: Period, why: AdbEnd['why']): AdbEnd => ({ device: id, name, by, at: why === 'time' && until ? until : Date.now(), why })

  const expired = ({ until }: Period) => until !== null && Date.now() >= until
  const check = () => { for (const item of [...held.values()]) if (expired(item.period)) void finish(item, CLOSED.stopped, 'time') }

  // ---------- requests ----------

  // What changes the same device never crosses itself.
  const turns = new Map<string, Promise<unknown>>()
  function alone<T>(device: string, work: () => Promise<T>): Promise<T> {
    const next = (turns.get(device) ?? ready).then(work, work), kept = next.catch(() => {}).then(() => { if (turns.get(device) === kept) turns.delete(device) })
    turns.set(device, kept)
    return next
  }
  const mine = (by: By, who: Principal) => by.id === who.id || who.role === 'admin'
  /** The id of a device is made by the app, so knowing one is not being its owner. */
  function refuseOther(device: string, who: Principal) {
    const by = (held.get(device)?.period ?? pairings.get(device))?.by
    if (by && !mine(by, who)) throw new HttpError(409, by.name + ' já ligou este aparelho.', { template: '{{name}} já ligou este aparelho.', params: { name: by.name } })
  }

  async function opening({ principal, channel }: Call, device: string | undefined, door: Door | undefined, use: (bridge: Bridge, door: Door) => void): Promise<Reply> {
    const given = door ?? await reserve(device)
    let bridge: Bridge | undefined
    try {
      const ws = await dialRelay('devices', relayOf(context.config)!, channel!.ticket, devicesTiming.dialMs)
      if (closed || ws.readyState !== ws.OPEN) { ws.terminate(); throw new HttpError(503, 'O OTG desta máquina está reiniciando.') }
      use(bridge = createBridge(ws, devicesTiming.aliveMs), given)
    } catch (error) { bridge?.close(CLOSED.stopped); if (!door) given.close(); throw error }
    tell()
    return reply({ ok: true })
  }

  function pair(call: Call, body: Data) {
    const facts = factsOf(body), { principal } = call, { code } = body
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new HttpError(400, 'O código de pareamento tem 6 números.')
    return alone(facts.id, async () => {
      refuseOther(facts.id, principal)
      return opening(call, undefined, undefined, (bridge, door) => {
        pairings.get(facts.id)?.run.stop.abort()
        const run: Run = { bridge, stop: new AbortController(), work: Promise.resolve() }, since = Date.now()
        const item: Pairing = { facts, by: { id: principal.id, name: principal.name }, since, until: since + devicesTiming.arriveMs + devicesTiming.pairMs, run }
        pairings.set(facts.id, item)
        door.bridge = bridge
        run.stop.signal.addEventListener('abort', () => bridge.close(CLOSED.stopped), { once: true })
        run.work = (async () => {
          try {
            if (!await bridge.arrived(devicesTiming.arriveMs)) return bridge.close(CLOSED.lost)
            const paired = await adb.pair(addressOf(door.port), code, { timeout: devicesTiming.pairMs, signal: run.stop.signal })
            if (run.stop.signal.aborted) return
            await bridge.drained(1000)
            if (paired) bridge.close(1000)
            else bridge.close(CLOSED.ended, tr(principal.language, FAILED.pair))
          } finally {
            door.close()
            if (pairings.get(facts.id) === item) { pairings.delete(facts.id); tell() }
          }
        })()
      })
    })
  }

  function open(call: Call, body: Data) {
    const facts = factsOf(body), { principal } = call, { hours } = body
    if (![1, 8, null].includes(hours)) throw new HttpError(400, 'Escolha 1 hora, 8 horas ou até desligar.')
    return alone(facts.id, async () => {
      refuseOther(facts.id, principal)
      const before = held.get(facts.id)
      // An administrator took it from another person: nothing of that one goes on.
      if (before && before.period.by.id !== principal.id) await finish(before, CLOSED.stopped)
      const same = held.get(facts.id)
      return opening(call, facts.id, same?.door, (bridge, door) => {
        const since = Date.now(), period: Period = { ...facts, port: door.port, by: { id: principal.id, name: principal.name }, since, until: hours === null ? null : since + hours * devicesTiming.hourMs }
        // It may have ended while the relay was called.
        const again = same && held.get(facts.id) === same ? same : undefined, item: Held = again ?? { period, state: 'connecting', clean: same?.clean ?? Promise.resolve() }
        if (same && !again) throw new HttpError(409, 'O aparelho foi desligado agora. Tente de novo.')
        item.period = period
        item.door = door
        held.set(facts.id, item)
        save()
        attach(item, bridge, principal.language)
      })
    })
  }

  function resume(call: Call, body: Data) {
    const device = id(body.device, 'Aparelho'), { principal } = call
    return alone(device, async () => {
      check()
      const item = held.get(device)
      // Another device, another person or no period: the same answer as without a password, which is what it takes to begin one.
      if (!item || item.period.by.id !== principal.id) throw needsPassword({ can: 'devices.connect', elevate: 'fresh' })
      return opening(call, device, item.door, (bridge, door) => {
        if (held.get(device) !== item) throw new HttpError(409, 'O aparelho foi desligado agora. Tente de novo.')
        item.door = door
        item.period.port = door.port
        save()
        attach(item, bridge, principal.language)
      })
    })
  }

  function close({ principal }: Call, body: Data) {
    const device = id(body.device, 'Aparelho')
    return alone(device, async () => {
      const item = held.get(device), pairing = pairings.get(device)
      if (!item && !pairing) throw new HttpError(404, 'Aparelho não encontrado.')
      if (!mine((item?.period ?? pairing!).by, principal)) throw new HttpError(403, 'Só quem ligou este aparelho ou um administrador o desliga.')
      pairing?.run.stop.abort()
      await pairing?.run.work
      if (item) await finish(item, CLOSED.stopped)
      return reply({ ok: true })
    })
  }

  // ---------- the start ----------

  /** The devices still in their period wait for the app, each one in its port. */
  function restore() {
    const kept = saved()
    if (!kept) return
    const open = context.locks().devices, before = new Map<number, Promise<void>>()
    for (const [device, port] of kept.ports) ports.set(device, port)
    for (const port of kept.joined) { joined.add(port); before.set(port, free(port, leave(port))) }
    const ended: AdbEnd[] = []
    for (const period of kept.periods) {
      // With the lock closed meanwhile nobody could bring it back.
      if (expired(period) || !open) ended.push(endOf(period, expired(period) ? 'time' : 'lock'))
      else held.set(period.id, { period, state: 'away', clean: before.get(period.port) ?? Promise.resolve() })
    }
    save()
    for (const one of ended) tell(one)
    ready = Promise.all([...held.values()].map(async item => {
      const { period } = item
      item.door = await openDoor(period.port)
      if (item.door && (closed || held.get(period.id) !== item)) { item.door.close(); return }
      if (item.door || closed) return
      // Somebody else has the port now. Without any, the next channel tries again.
      const port = period.port, door = await item.clean.then(() => reserve(period.id)).catch(() => undefined)
      if (!door) return
      if (held.get(period.id) !== item) return door.close()
      item.door = door
      period.port = door.port
      save()
      if (door.port !== port) tell()
    }))
  }

  let timer: NodeJS.Timeout | undefined
  return {
    routes: {
      'GET devices/adb': () => { check(); return reply({ items: list() }) },
      'POST devices/adb'(call) {
        const body = object(call.body)
        if (body.action === 'close') return close(call, body)
        // The relay only gives a channel to the credential of an app.
        if (!call.channel || !/^[\w-]{20,100}$/.test(call.channel.ticket) || !relayOf(context.config)) throw new HttpError(409, 'Um aparelho só se liga pelo aplicativo do OTG, com a máquina ligada ao painel.')
        if (!adb.found()) throw new HttpError(409, MISSING)
        return body.action === 'pair' ? pair(call, body) : body.action === 'open' ? open(call, body) : resume(call, body)
      },
    },
    features() {
      const no = (reason: string): { devices: Ready } => ({ devices: { ready: false, reason } }), channels = context.relayChannels()
      if (!relayOf(context.config)) return no('Os aparelhos por adb só se ligam pelo painel, e esta máquina não está ligada a um.')
      if (channels && !channels.includes('devices')) return no('Atualize o OTG do painel: o dele ainda não liga aparelhos por adb.')
      return adb.found() ? { devices: { ready: true } } : no(MISSING)
    },
    start() {
      restore()
      timer = setInterval(check, devicesTiming.checkMs)
      timer.unref()
    },
    /** The service leaves in less than a second, so nothing here waits for anything. The periods stay, and the apps come back to them. */
    async close() {
      closed = true
      clearInterval(timer)
      for (const { run } of pairings.values()) run.stop.abort()
      for (const { run, last, door } of held.values()) { last?.stop.abort(); run?.bridge.close(CLOSED.lost); door?.close() }
      await Promise.all([...joined].map(port => adb.disconnect(addressOf(port), { timeout: devicesTiming.adbMs })))
    },
  }
}
