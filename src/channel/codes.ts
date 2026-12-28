import { createHmac } from 'node:crypto'

/** The names of the subprotocols of the channel. The ticket goes here and not in the address, which ends in logs. */
export const PROTOCOL_NAME = 'otg.v3'
export const TICKET = 'ticket.'
/** From a browser, next to the ticket: only whoever has the login that asked for it can make this, and the login itself is not sent. */
export const PROOF = 'proof.'
export const proofOf = (ticket: string, token: string) => createHmac('sha256', token).update(ticket).digest('base64url')

/** Why a channel closed. The console has the same numbers in webapp/src/features/desktop/codes.ts, and a test compares them. */
export const CLOSED = {
  lost: 1011,
  /** Somebody took the place; the reason is the name. */
  taken: 4001,
  idle: 4002,
  /** Turned off by a person or by the machine. */
  stopped: 4003,
  /** The desktop itself ended; the reason is the last thing it said. */
  ended: 4005,
  /** Eight hours in a row. */
  limit: 4008,
  /** The permission is gone. */
  access: 4403,
} as const

/** A WebSocket takes a reason of at most 123 bytes. */
export function short(reason: string): string {
  const letters = [...reason.slice(0, 200)]
  while (Buffer.byteLength(letters.join('')) > 120) letters.pop()
  return letters.join('')
}
