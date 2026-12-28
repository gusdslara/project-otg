import { connect, type Socket } from 'node:net'
import type { WebSocket } from 'ws'
import type { DesktopState } from '../../shared/contract.ts'
import { CLOSED, PROTOCOL_NAME, short, TICKET } from '../channel/codes.ts'
import { MESSAGE, pump } from '../channel/pump.ts'
import { HttpError, object, publicUrl, reply, type Reply } from '../common.ts'
import type { Call, HostContext, ModuleFactory } from '../modules.ts'
import { costOf, installable } from './cost.ts'
import { look } from './look.ts'
import type { Port } from './ports.ts'
import { watchInput } from './rfb.ts'
import { openScreen, type Screen } from './screen.ts'

/** The waits of the desktop, which the tests shorten. */
export const desktopTiming = { idleMs: 15 * 60_000, checkMs: 10_000, portsMs: 10_000, dialMs: 8000 }

/** The clipboard is of whoever is connected: with nobody, nothing copied passes. */
interface Viewer { id: string; name: string; ws: WebSocket; line: Socket; clipboard: boolean }
export interface DesktopControl {
  /** What is installed or removed may change what the screens offer. */
  changed(): void
  stop(): Promise<void>
  /** Id of the person who is using it now. */
  viewer(): string | undefined
}
const controls = new WeakMap<HostContext, DesktopControl>()
/** For the operations that install and remove. */
export const desktopOf = (context: HostContext) => controls.get(context)

/** The remote desktop: turned on when somebody opens it, seen by one person at a time and turned off when nobody uses it. No port is opened: the machine calls the relay. */
export const desktopModule: ModuleFactory = context => {
  let screen: Screen | undefined, viewer: Viewer | undefined, starting = false, used = Date.now(), closed = false, ports: Port[] = [], asked = 0
  // Opening and turning off never cross each other.
  let turn: Promise<unknown> = Promise.resolve()
  const alone = <T>(work: () => Promise<T>): Promise<T> => { const next = turn.then(work, work); turn = next.catch(() => {}); return next }
  const relayUrl = () => { const relay = context.config.relay; return relay && typeof relay.url === 'string' && typeof relay.token === 'string' ? { url: publicUrl(relay.url), token: relay.token as string } : undefined }

  const live = () => ({ viewer: viewer ? { id: viewer.id, name: viewer.name } : null, idleStopMs: desktopTiming.idleMs, clipboard: viewer?.clipboard ?? false })
  function state(): DesktopState {
    if (screen) return { state: 'on', ...live(), ...(ports.length ? { ports } : {}) }
    if (starting) return { state: 'starting', ...live() }
    const found = look()
    if (found.ready.ready) return { state: 'off', ...live() }
    // Without "install" the console shows only the reason, and no button. Behind a closed lock it would go on not opening.
    return { state: 'missing', ...live(), ...(installable(found) && context.locks().desktop ? { install: costOf(found, () => tell()) } : {}) }
  }
  const tell = () => { if (!closed) context.publish('desktop', { desktop: state() }) }

  function leave(who: Viewer, code: number, reason = '') {
    who.line.destroy()
    who.ws.resume()
    who.ws.close(code, short(reason))
    setTimeout(() => who.ws.terminate(), 3000).unref()
    if (viewer !== who) return
    viewer = undefined
    used = Date.now()
    tell()
  }

  async function turnOff(code: number, reason = '') {
    const old = screen
    screen = undefined
    if (viewer) leave(viewer, code, reason)
    ports = []
    await old?.stop()
    if (old) tell()
  }

  async function turnOn(cut: boolean): Promise<Screen> {
    if (screen) return screen
    starting = true
    tell()
    try {
      const made = await openScreen(look(), { stateDir: context.stateDir, name: context.machine().name, clipboard: cut })
      screen = made
      used = Date.now()
      void made.ended.then(reason => { if (screen === made) void alone(async () => { if (screen === made) await turnOff(CLOSED.ended, reason) }) })
      return made
    } finally { starting = false; tell() }
  }

  /** The machine calls the relay with its own credential and the ticket that came with the request. */
  async function dial({ url, token }: { url: string; token: string }, ticket: string): Promise<WebSocket> {
    const { WebSocket } = await import('ws').catch(() => { throw new HttpError(409, 'Falta uma peça do OTG nesta máquina (ws). Instale de novo.') })
    return new Promise((done, fail) => {
      const ws = new WebSocket(url.replace(/^http/, 'ws') + '/v1/channel', [PROTOCOL_NAME, TICKET + ticket], { headers: { Authorization: 'Bearer ' + token }, perMessageDeflate: false, maxPayload: MESSAGE, handshakeTimeout: desktopTiming.dialMs })
      ws.once('open', () => done(ws))
      // Nothing of the request goes to the message or to the log.
      ws.on('error', () => fail(new HttpError(502, 'A máquina não conseguiu abrir o canal até o painel.')))
    })
  }

  function attach(ws: WebSocket, screen: Screen, { id, name }: { id: string; name: string }, clipboard: boolean) {
    const line = connect(screen.socket), who: Viewer = { id, name, ws, line, clipboard }, saw = watchInput()
    const near = { pause: () => { line.pause() }, resume: () => { line.resume() }, send: (data: Buffer, done: () => void) => { line.write(data, () => done()) }, queued: () => line.writableLength }
    const far = { pause: () => ws.pause(), resume: () => ws.resume(), send: (data: Buffer, done: () => void) => ws.send(data, { binary: true }, () => done()), queued: () => ws.bufferedAmount }
    const out = pump(near, far), back = pump(far, near)
    line.on('data', out)
    ws.on('message', data => { if (viewer !== who) return; if (saw(data as Buffer)) used = Date.now(); back(data as Buffer) })
    ws.on('close', () => leave(who, 1000))
    line.on('error', () => {})
    line.on('close', () => leave(who, CLOSED.lost))
    viewer = who
    used = Date.now()
    tell()
  }

  async function open({ body, principal, channel }: Call): Promise<Reply> {
    const { take, clipboard } = object(body), cut = clipboard === true, relay = relayUrl(), found = look()
    if (!found.ready.ready) throw new HttpError(409, found.ready.reason ?? 'A área de trabalho não está instalada nesta máquina.')
    if (!relay || !channel || !/^[\w-]{20,100}$/.test(channel.ticket)) throw new HttpError(409, 'A área de trabalho só abre pelo painel, com a máquina ligada a ele.')
    return alone(async () => {
      if (closed) throw new HttpError(503, 'O OTG desta máquina está reiniciando.')
      const other = viewer
      // The same person in another tab, or back after losing the connection, does not ask to take over from themselves.
      if (other && other.id !== principal.id && take !== true) throw new HttpError(409, other.name + ' está usando agora.', { viewer: { id: other.id, name: other.name }, template: '{{name}} está usando agora.', params: { name: other.name } })
      const on = await turnOn(cut), ws = await dial(relay, channel.ticket)
      // Only from here on: a try that fails before this changes nothing for whoever is there, and whoever is there never has the clipboard another person asked for.
      if (viewer) leave(viewer, CLOSED.taken, principal.name)
      try {
        await on.clipboard(cut)
        if (screen !== on) throw new HttpError(409, 'A área de trabalho fechou logo depois de ligar.')
        if (ws.readyState !== ws.OPEN) throw new HttpError(502, 'A máquina não conseguiu abrir o canal até o painel.')
      } catch (error) { ws.close(CLOSED.stopped); throw error }
      attach(ws, on, principal, cut)
      return reply({ ok: true })
    })
  }

  const timer = setInterval(() => {
    if (screen && Date.now() - asked >= desktopTiming.portsMs) {
      asked = Date.now()
      const found = screen.ports()
      if (JSON.stringify(found) !== JSON.stringify(ports)) { ports = found; tell() }
    }
    if (screen && Date.now() - used >= desktopTiming.idleMs) void alone(async () => { if (screen && Date.now() - used >= desktopTiming.idleMs) await turnOff(CLOSED.idle) })
  }, desktopTiming.checkMs)
  timer.unref()

  controls.set(context, { changed: tell, stop: () => alone(() => turnOff(CLOSED.stopped)), viewer: () => viewer?.id })
  return {
    routes: {
      'GET desktop': () => reply({ desktop: state() }),
      async 'POST desktop'(call) {
        if (call.body?.action === 'open') return open(call)
        if (viewer && viewer.id !== call.principal.id) throw new HttpError(409, viewer.name + ' está usando agora.', { viewer: { id: viewer.id, name: viewer.name }, template: '{{name}} está usando agora.', params: { name: viewer.name } })
        await alone(() => turnOff(CLOSED.stopped))
        return reply({ ok: true })
      },
    },
    features() {
      const { ready } = look()
      return { desktop: ready.ready && !relayUrl() ? { ready: false, reason: 'A área de trabalho só abre pelo painel, e esta máquina não está ligada a um.' } : ready }
    },
    async close() {
      closed = true
      clearInterval(timer)
      // The service leaves in less than a second: the screen is told to end right now, without waiting for its turn.
      await turnOff(CLOSED.stopped)
      await alone(() => turnOff(CLOSED.stopped))
    },
  }
}
