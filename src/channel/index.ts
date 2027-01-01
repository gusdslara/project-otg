import type { WebSocket, WebSocketServer } from 'ws'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { CHANNEL_PATHS, type Capability, type ChannelTicket, type ChannelUse } from '../../shared/contract.ts'
import { digest, HttpError, reply, secret, type Reply } from '../common.ts'
import type { RelayModule, RelayModuleFactory } from '../relay-modules.ts'
import { refuseUpgrade, type Upgrade } from '../upgrade.ts'
import { CLOSED, PROOF, proofOf, PROTOCOL_NAME, short, TICKET } from './codes.ts'
import { MESSAGE, pump, type End } from './pump.ts'

/** The waits of the channel, which the tests shorten. Not every loss of access is told, so it is also asked for, more often than whether the lines are alive. */
export const channelTiming = { ticketMs: 30_000, checkMs: 20_000, accessMs: 1000, lifeMs: 8 * 3_600_000, closeMs: 5000 }

/** What one use of the channel asks for. A new use is a line in CHANNEL_USES and a path in CHANNEL_PATHS of the contract: nothing else here knows which one it is. */
export interface UseRule {
  /** The route of the host that asks for a channel, and the actions of it that do. The other actions go through untouched. */
  route: string; opens: readonly string[]
  /** Asked again while the channel is open: without it, it ends. */
  can: Capability
  /**
   * Who is at the other end. browser: a page of this panel, which says its origin and has to come back from the same one. app: the credential
   * of a device, never the login of a page, and a request with an origin is refused because only a page sends it.
   */
  from: 'browser' | 'app'
  /** Whether an open channel is somebody looking at the machine, which is asked before it is turned off. */
  present: boolean
  /** How many at the same time. One use never takes the room of another. */
  perPerson: number; all: number
  /** What is said when there is no room, and when the machine accepted but did not call. */
  full: string; silent: string
}
export const CHANNEL_USES: Record<ChannelUse, UseRule> = {
  desktop: {
    route: 'POST desktop', opens: ['open'], can: 'desktop.open', from: 'browser', present: true, perPerson: 4, all: 200,
    full: 'Há telas demais abertas. Feche uma para abrir outra.', silent: 'A máquina não abriu o canal da área de trabalho.',
  },
  // Each device holds one channel, and one more while it pairs. What falls in a bad network is still counted until it is noticed.
  devices: {
    route: 'POST devices/adb', opens: ['pair', 'open', 'resume'], can: 'devices.connect', from: 'app', present: false, perPerson: 12, all: 200,
    full: 'Há aparelhos demais ligados. Desligue um para ligar outro.', silent: 'A máquina não abriu o canal do aparelho.',
  },
}
const USES = Object.entries(CHANNEL_USES) as [ChannelUse, UseRule][]

type Side = 'host' | 'client'
interface Line { ws: WebSocket; paused: boolean; alive: boolean; queued: number; misses: number }
interface Channel {
  id: string; use: ChannelUse; machine: string; user: string
  /** Only of a browser. */
  origin?: string
  /** Only in memory: it is what tells, at any moment, whether the person still has the permission. */
  token: string
  /** The hash of the credential the machine came in with. A new one given to the machine ends what the old one opened. */
  credential?: string
  lines: Partial<Record<Side, Line>>; since: number; ended: boolean
}
interface Ticket { channel: Channel; side: Side; expiresAt: number }

/** What a WebSocket may say when it closes; anything else becomes "the other side was lost". */
const said = (code: number) => code === 1000 || (code >= 4000 && code <= 4999) ? code : CLOSED.lost

/**
 * The binary channel between a person, in a browser or in the app, and a machine. The relay only copies bytes: it does not read, keep or compress them.
 * "ws" is loaded on the first use because this file also reaches hosts without node_modules, such as Termux.
 */
export const channelModule: RelayModuleFactory = context => {
  const channels = new Set<Channel>(), tickets = new Map<string, Ticket>(), answers = new Map<string, Promise<Reply>>()
  let server: Promise<WebSocketServer> | undefined
  const sockets = () => server ??= import('ws').then(({ WebSocketServer }) => new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: MESSAGE, handleProtocols: () => PROTOCOL_NAME }))

  const allowed = ({ use, token, machine, user }: Channel) => {
    try { const who = context.principal(token, machine); return who?.id === user && who.can.includes(CHANNEL_USES[use].can) } catch { return false }
  }
  const ofMachine = (channel: Channel, credential: string) => { const entry = context.machines.get(channel.machine); return Boolean(entry) && (credential === entry!.hash || credential === entry!.previous) }
  /** Ends what may not go on: the person lost the access, or the machine has another credential. */
  function guard() {
    for (const channel of [...channels]) {
      if (!allowed(channel)) end(channel, CLOSED.access)
      else if (channel.credential && !ofMachine(channel, channel.credential)) end(channel, CLOSED.lost)
    }
  }

  function issue(channel: Channel, side: Side) {
    const ticket = secret(), expiresAt = Date.now() + channelTiming.ticketMs
    tickets.set(digest(ticket), { channel, side, expiresAt })
    return { ticket, expiresAt }
  }

  function end(channel: Channel, code: number, reason = '') {
    if (channel.ended) return
    channel.ended = true
    channels.delete(channel)
    for (const [hash, ticket] of tickets) if (ticket.channel === channel) tickets.delete(hash)
    for (const { ws } of Object.values(channel.lines)) {
      // Paused, it would never read the answer to the goodbye.
      ws.resume()
      ws.close(said(code), short(reason))
      // Whoever does not answer the goodbye, or still has a full queue, is cut.
      setTimeout(() => ws.terminate(), channelTiming.closeMs).unref()
    }
  }

  const endOf = (line: Line): End => ({
    pause() { line.paused = true; line.ws.pause() },
    resume() { line.paused = false; line.misses = 0; line.ws.resume() },
    send: (data, done) => line.ws.send(data, { binary: true }, done),
    queued: () => line.ws.bufferedAmount,
  })

  function attach(channel: Channel, side: Side, ws: WebSocket) {
    const line: Line = { ws, paused: false, alive: true, queued: 0, misses: 0 }
    ws.on('error', () => {})
    ws.on('close', (code, reason) => end(channel, code, reason.toString()))
    ws.on('pong', () => { line.alive = true; line.misses = 0 })
    if (channel.ended) return void ws.close(CLOSED.lost)
    channel.lines[side] = line
    const { host, client } = channel.lines
    // The first one waits without being read, so nothing of what it says is lost or piles up here.
    if (!host || !client) return endOf(line).pause()
    for (const [from, to] of [[host, client], [client, host]]) {
      const copy = pump(endOf(from), endOf(to))
      from.ws.on('message', (data, binary) => { if (channel.ended) return; if (binary) copy(data as Buffer); else end(channel, CLOSED.lost, 'binary only') })
      endOf(from).resume()
    }
  }

  /** The request that asks for a channel: the machine gets its ticket with it, and the person gets theirs in the answer. */
  const opening = (use: ChannelUse, rule: UseRule): NonNullable<RelayModule['through']>[string] => async (call, next) => {
    const { body, token, machine, principal, origin, requestId, who } = call
    if (!rule.opens.includes(String(body?.action))) return next()
    // To who cannot be the other end there is no channel to give. The machine still answers why it does not open, a closed lock included.
    if (!(rule.from === 'browser' ? origin : who?.kind === 'device') || !machine || !principal) return next()
    // The console repeats a request whose answer was lost, with the same key: it gets the same ticket, not a second channel.
    const key = use + ' ' + who?.hash + ' ' + requestId, before = requestId ? answers.get(key) : undefined
    if (before) return before
    const open = [...channels].filter(item => item.use === use)
    if (open.length >= rule.all || open.filter(item => item.user === principal.id).length >= rule.perPerson) throw new HttpError(429, rule.full)
    const channel: Channel = { id: randomUUID(), use, machine, user: principal.id, token, ...(rule.from === 'browser' ? { origin } : {}), lines: {}, since: Date.now(), ended: false }
    channels.add(channel)
    const answer = (async (): Promise<Reply> => {
      try {
        await sockets()
        const given = await next({ channel: { id: channel.id, ticket: issue(channel, 'host').ticket } })
        if (given.status >= 300) { end(channel, CLOSED.lost); return given }
        // The machine calls before it answers, so without its line there is nothing to show.
        if (channel.ended || !channel.lines.host) { end(channel, CLOSED.lost); return reply({ error: rule.silent }, 502) }
        return reply({ channel: channel.id, ...issue(channel, 'client') } satisfies ChannelTicket)
      } catch (error) { end(channel, CLOSED.lost); throw error }
    })()
    if (requestId) {
      answers.set(key, answer)
      setTimeout(() => answers.delete(key), channelTiming.ticketMs).unref()
    }
    return answer
  }

  /** Somebody arrives with a ticket, in the path of one use. */
  const arriving = (use: ChannelUse, rule: UseRule): Upgrade => (request, socket, head) => {
    // A ticket that was refused is already spent, so its channel would only take up room.
    let known: Channel | undefined
    const refuse = () => { refuseUpgrade(socket, 403, 'Forbidden'); if (known) end(known, CLOSED.lost) }
    const asked = String(request.headers['sec-websocket-protocol'] ?? '').split(',').map(item => item.trim())
    const value = asked.find(item => item.startsWith(TICKET))?.slice(TICKET.length)
    if (!value || !asked.includes(PROTOCOL_NAME)) return refuse()
    const hash = digest(value), ticket = tickets.get(hash)
    // One use, also when what comes next is refused.
    tickets.delete(hash)
    known = ticket?.channel
    // A ticket only opens the use it was made for.
    if (!ticket || ticket.channel.use !== use || Date.now() > ticket.expiresAt || ticket.channel.ended) return refuse()
    const { channel, side } = ticket
    if (side === 'host') {
      const credential = digest(/^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '')
      if (!ofMachine(channel, credential)) return refuse()
      channel.credential = credential
    } else {
      const proof = Buffer.from(asked.find(item => item.startsWith(PROOF))?.slice(PROOF.length) ?? ''), wanted = Buffer.from(proofOf(value, channel.token))
      if (request.headers.origin !== channel.origin || proof.length !== wanted.length || !timingSafeEqual(proof, wanted) || !allowed(channel)) return refuse()
    }
    void sockets().then(server => server.handleUpgrade(request, socket, head, ws => attach(channel, side, ws))).catch(refuse)
  }

  function check() {
    const now = Date.now()
    guard()
    for (const [hash, ticket] of tickets) if (now > ticket.expiresAt) tickets.delete(hash)
    for (const channel of [...channels]) {
      const { host, client } = channel.lines
      if (now - channel.since > channelTiming.lifeMs) { end(channel, CLOSED.limit); continue }
      if (!(host && client) && now - channel.since > channelTiming.ticketMs * 2) { end(channel, CLOSED.lost); continue }
      for (const line of [host, client]) {
        if (!line || line.paused) continue
        // The answer to a ping may be behind a long queue: whoever is still draining it is alive.
        const { bufferedAmount } = line.ws
        if (line.alive) { line.alive = false; line.ws.ping() }
        else if (bufferedAmount !== line.queued) line.misses = 0
        else if (++line.misses >= 3) { line.ws.terminate(); break }
        line.queued = line.ws.bufferedAmount
      }
    }
  }
  const timers = [setInterval(check, channelTiming.checkMs), setInterval(guard, channelTiming.accessMs)]
  for (const timer of timers) timer.unref()
  const listening = [context.onAccessChange(guard), context.machines.onChange(guard)]

  return {
    present: machine => [...channels].filter(channel => channel.machine === machine && CHANNEL_USES[channel.use].present && channel.lines.client).map(channel => channel.user),
    through: Object.fromEntries(USES.map(([use, rule]) => [rule.route, opening(use, rule)])),
    upgrade: Object.fromEntries(USES.map(([use, rule]) => [CHANNEL_PATHS[use], arriving(use, rule)])),
    close() {
      for (const timer of timers) clearInterval(timer)
      for (const stop of listening) stop()
      for (const channel of [...channels]) end(channel, CLOSED.lost)
      void server?.then(value => value.close())
    },
  }
}
