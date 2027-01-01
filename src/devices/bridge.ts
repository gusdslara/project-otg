import { createServer, type Socket } from 'node:net'
import type { WebSocket } from 'ws'
import { CLOSED, short } from '../channel/codes.ts'
import { MESSAGE, pump } from '../channel/pump.ts'

export const HERE = '127.0.0.1'
export const addressOf = (port: number) => HERE + ':' + port

/** A channel with the one local connection it carries. */
export interface Bridge {
  /** False when it already carries one, or is over. */
  take(socket: Socket): boolean
  /** Whether the app came to the other end. */
  arrived(limitMs: number): Promise<boolean>
  /** The local connection is gone, and a channel carries only one. */
  spent(): boolean
  /** Told when the local connection ends. */
  left: Promise<void>
  /** Waits until what adb wrote went to the channel. */
  drained(limitMs: number): Promise<void>
  close(code: number, reason?: string): void
  /** The code the channel closed with. */
  over: Promise<number>
}

export function createBridge(ws: WebSocket, aliveMs: number): Bridge {
  let line: Socket | undefined, closed = false, misses = 0, queued = 0
  const early: Buffer[] = []
  let gone!: () => void, finish!: (code: number) => void
  const lineGone = new Promise<void>(done => { gone = done }), over = new Promise<number>(done => { finish = done })
  const far = { pause: () => ws.pause(), resume: () => ws.resume(), send: (data: Buffer, done: () => void) => ws.send(data, { binary: true }, () => done()), queued: () => ws.bufferedAmount }
  let back = (data: Buffer) => { if (early.push(data) > 64) close(CLOSED.lost) }

  function close(code: number, reason = '') {
    if (ws.readyState === ws.CLOSED) return
    // Paused, it would never read the answer to the goodbye.
    ws.resume()
    ws.close(code, short(reason))
    setTimeout(() => ws.terminate(), 3000).unref()
  }
  ws.on('message', data => { misses = 0; back(data as Buffer) })
  ws.on('pong', () => { misses = 0 })
  ws.once('close', code => {
    closed = true
    clearInterval(timer)
    // What came before the goodbye still has to reach adb: in a pairing it is the answer itself.
    line?.end()
    setTimeout(() => line?.destroy(), 2000).unref()
    finish(code)
  })
  // A network that vanished says nothing. The answer may be behind a long queue, so while it moves the other side is there.
  const timer = setInterval(() => {
    if (ws.bufferedAmount !== queued) misses = 0
    else if (++misses > 4) return ws.terminate()
    queued = ws.bufferedAmount
    if (ws.readyState === ws.OPEN) ws.ping()
  }, aliveMs)
  timer.unref()

  return {
    over, close, left: lineGone,
    spent: () => closed || Boolean(line?.destroyed || line?.readableEnded),
    take(socket) {
      if (line || closed) return false
      line = socket
      const near = { pause: () => { socket.pause() }, resume: () => { socket.resume() }, send: (data: Buffer, done: () => void) => { socket.write(data, () => done()) }, queued: () => socket.writableLength }
      const out = pump(near, far)
      // The relay refuses a message larger than this.
      socket.on('data', (data: Buffer) => { for (let at = 0; at < data.length; at += MESSAGE) out(data.subarray(at, at + MESSAGE)) })
      socket.once('close', gone)
      back = pump(far, near)
      for (const data of early.splice(0)) back(data)
      return true
    },
    // The relay does not read the machine until the other end is there, so the answer to a ping is the news that it came.
    arrived: limitMs => new Promise(done => {
      const end = (here: boolean) => { clearTimeout(timer); done(here) }, timer = setTimeout(() => end(false), limitMs)
      ws.once('pong', () => end(true))
      void over.then(() => end(false))
      if (ws.readyState === ws.OPEN) ws.ping()
      else end(false)
    }),
    async drained(limitMs) { if (line) await Promise.race([lineGone, new Promise(done => setTimeout(done, limitMs).unref())]) },
  }
}

/** A local port that stays of one device. With no channel, or with the channel already taken, whoever connects is cut. */
export interface Door { port: number; bridge?: Bridge; close(): void }
/** Nothing when the port is taken. Only this machine reaches it. */
export function openDoor(port: number): Promise<Door | undefined> {
  return new Promise(done => {
    const door: Door = { port, close: () => { server.close() } }
    const server = createServer({ noDelay: true }, socket => { socket.on('error', () => {}); if (!door.bridge?.take(socket)) socket.destroy() })
    server.once('error', () => done(undefined))
    server.listen({ host: HERE, port, exclusive: true }, () => { server.on('error', () => {}); done(door) })
  })
}
