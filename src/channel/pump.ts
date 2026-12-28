/** One end of a channel: a WebSocket or a local socket. */
export interface End {
  /** Stops and goes on reading what comes from this end. */
  pause(): void; resume(): void
  /** `done` is told when these bytes left the queue. */
  send(data: Buffer, done: () => void): void
  /** Bytes that wait to leave through this end. */
  queued(): number
}
export const QUEUE = 4 * 1024 * 1024
export const MESSAGE = 1024 * 1024

/** Copies what comes from one end to the other, and stops reading while the other is full: the memory never passes the queue plus what one read brings. */
export function pump(from: End, to: End, limit = QUEUE): (data: Buffer) => void {
  let held = false
  const eased = () => { if (held && to.queued() <= limit / 4) { held = false; from.resume() } }
  return data => {
    to.send(data, eased)
    if (!held && to.queued() > limit) { held = true; from.pause() }
  }
}
