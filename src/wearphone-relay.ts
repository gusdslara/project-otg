import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server as HttpServer } from 'node:http'
import type { Server as HttpsServer } from 'node:https'
import { Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { refuseUpgrade as rejectHttp, routeUpgrades } from './upgrade.ts'

export type WearPhoneRole = 'phone' | 'watch'

export type WearPhoneRelayOptions = {
  /** On only with a tokenHash: true without one stops the service, and nothing at all leaves the channel off. */
  enabled?: boolean
  tokenHash?: string
  maxRooms?: number
  maxPayloadBytes?: number
  pingIntervalMs?: number
}

export type WearPhoneServerOptions = WearPhoneRelayOptions

type Peer = {
  role: WearPhoneRole
  room: string
  socket: Duplex
  closed: boolean
  awaitingPong: boolean
  chunks: Buffer[]
  buffered: number
  offset: number
  fragments: Buffer[] | null
  fragmentBytes: number
}

type Room = {
  phone?: Peer
  watch?: Peer
}

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
export const WEARPHONE_PATH = '/wearphone/ws'
const DEFAULT_MAX_ROOMS = 64
const DEFAULT_MAX_PAYLOAD = 4 * 1024 * 1024 + 1024
const DEFAULT_PING_INTERVAL_MS = 25_000
const ROOM_RE = /^[a-f0-9]{64}$/i
const TOKEN_HASH_RE = /^[a-f0-9]{64}$/i

function writeFrame(socket: Duplex, opcode: number, payload: Buffer) {
  if (!socket.writable || socket.destroyed) return
  const len = payload.length
  let header: Buffer
  if (len < 126) {
    header = Buffer.allocUnsafe(2)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = len
  } else if (len <= 0xffff) {
    header = Buffer.allocUnsafe(4)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.allocUnsafe(10)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  socket.cork()
  socket.write(header)
  if (len > 0) socket.write(payload)
  socket.uncork()
}

function closePayload(code: number, reason?: string): Buffer {
  const reasonBytes = reason ? Buffer.from(reason, 'utf8').subarray(0, 123) : Buffer.alloc(0)
  const payload = Buffer.allocUnsafe(2 + reasonBytes.length)
  payload.writeUInt16BE(code, 0)
  if (reasonBytes.length > 0) reasonBytes.copy(payload, 2)
  return payload
}

function closePeer(peer: Peer, code = 1000, reason?: string) {
  if (peer.closed) return
  peer.closed = true
  peer.chunks.length = 0
  peer.buffered = 0
  peer.offset = 0
  peer.fragments = null
  peer.fragmentBytes = 0
  try {
    if (peer.socket.writable && !peer.socket.destroyed) {
      writeFrame(peer.socket, 0x8, closePayload(code, reason))
      peer.socket.end()
    }
  } catch {
    peer.socket.destroy()
  }
  setTimeout(() => {
    if (!peer.socket.destroyed) peer.socket.destroy()
  }, 200).unref()
}

function peekByte(peer: Peer, index: number): number {
  let remaining = index + peer.offset
  for (const chunk of peer.chunks) {
    if (remaining < chunk.length) return chunk[remaining]
    remaining -= chunk.length
  }
  throw new RangeError('Out of bounds peek')
}

function consumeBytes(peer: Peer, length: number): Buffer {
  if (length === 0) return Buffer.alloc(0)
  peer.buffered -= length
  const first = peer.chunks[0]
  if (peer.offset + length <= first.length) {
    const slice = first.subarray(peer.offset, peer.offset + length)
    peer.offset += length
    if (peer.offset === first.length) {
      peer.chunks.shift()
      peer.offset = 0
    }
    return slice
  }
  const out = Buffer.allocUnsafe(length)
  let written = 0
  while (written < length) {
    const head = peer.chunks[0]
    const avail = head.length - peer.offset
    const take = Math.min(avail, length - written)
    head.copy(out, written, peer.offset, peer.offset + take)
    written += take
    peer.offset += take
    if (peer.offset === head.length) {
      peer.chunks.shift()
      peer.offset = 0
    }
  }
  return out
}

function readUInt16(peer: Peer, index: number): number {
  return (peekByte(peer, index) << 8) | peekByte(peer, index + 1)
}

function readUInt64(peer: Peer, index: number): bigint {
  let value = 0n
  for (let i = 0; i < 8; i++) {
    value = (value << 8n) | BigInt(peekByte(peer, index + i))
  }
  return value
}

function unmaskInPlace(payload: Buffer, mask: Buffer) {
  for (let i = 0; i < payload.length; i++) {
    payload[i] ^= mask[i & 3]
  }
}

function validCloseCode(code: number): boolean {
  if (code < 1000 || code > 4999) return false
  if (code === 1004 || code === 1005 || code === 1006 || code === 1015) return false
  if (code >= 1016 && code <= 2999) return false
  return true
}

/** The channel by itself: who listens on the port decides which path comes here. */
export function createWearPhoneRelay(options: WearPhoneRelayOptions = {}) {
  const maxRooms = options.maxRooms ?? DEFAULT_MAX_ROOMS
  const maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD
  const pingIntervalMs = options.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS

  if (!Number.isInteger(maxRooms) || maxRooms < 1) {
    throw new Error('maxRooms inválido para o relay WearPhone.')
  }
  if (!Number.isInteger(maxPayloadBytes) || maxPayloadBytes < 1024) {
    throw new Error('maxPayloadBytes inválido para o relay WearPhone.')
  }
  if (!Number.isInteger(pingIntervalMs) || pingIntervalMs < 100) {
    throw new Error('pingIntervalMs inválido para o relay WearPhone.')
  }

  let expectedTokenHash: Buffer | undefined
  if (options.tokenHash !== undefined && options.tokenHash !== '') {
    if (typeof options.tokenHash !== 'string' || !TOKEN_HASH_RE.test(options.tokenHash)) {
      throw new Error('tokenHash inválido para o relay WearPhone.')
    }
    expectedTokenHash = Buffer.from(options.tokenHash.toLowerCase(), 'hex')
  }
  // Without a token anybody who guesses a room would listen to it.
  if (options.enabled === true && !expectedTokenHash) throw new Error('O canal do WearPhone está ligado sem token. Defina wearphone.tokenHash ou tire "enabled".')
  const enabled = options.enabled !== false && expectedTokenHash !== undefined

  const rooms = new Map<string, Room>()

  function detachPeer(peer: Peer, notifyOther: boolean) {
    const room = rooms.get(peer.room)
    if (!room || room[peer.role] !== peer) return
    room[peer.role] = undefined
    if (notifyOther) {
      const otherRole: WearPhoneRole = peer.role === 'phone' ? 'watch' : 'phone'
      const other = room[otherRole]
      if (other) {
        room[otherRole] = undefined
        closePeer(other, 1000, 'Peer disconnected')
      }
    }
    if (!room.phone && !room.watch) {
      rooms.delete(peer.room)
    }
  }

  function failPeer(peer: Peer, code: number, reason: string) {
    detachPeer(peer, true)
    closePeer(peer, code, reason)
  }

  function processFrames(peer: Peer) {
    while (!peer.closed && peer.buffered >= 2) {
      const b0 = peekByte(peer, 0)
      const b1 = peekByte(peer, 1)
      const fin = (b0 & 0x80) !== 0
      const rsv = b0 & 0x70
      const opcode = b0 & 0x0f
      const masked = (b1 & 0x80) !== 0
      const len7 = b1 & 0x7f

      if (rsv !== 0) {
        failPeer(peer, 1002, 'Reserved bits must be zero')
        return
      }

      const extLenBytes = len7 === 126 ? 2 : len7 === 127 ? 8 : 0
      const maskBytes = masked ? 4 : 0
      const headerLen = 2 + extLenBytes + maskBytes
      if (peer.buffered < headerLen) return

      let payloadLen: number
      if (len7 < 126) {
        payloadLen = len7
      } else if (len7 === 126) {
        payloadLen = readUInt16(peer, 2)
      } else {
        const bigLen = readUInt64(peer, 2)
        if (bigLen > 0x7fffffffffffffffn) {
          failPeer(peer, 1002, 'Invalid 64-bit payload length')
          return
        }
        if (bigLen > BigInt(maxPayloadBytes)) {
          failPeer(peer, 1009, 'Payload too large')
          return
        }
        payloadLen = Number(bigLen)
      }

      const isControl = opcode >= 0x8
      if (isControl) {
        if (!fin || payloadLen > 125) {
          failPeer(peer, 1002, 'Invalid control frame')
          return
        }
        if (opcode !== 0x8 && opcode !== 0x9 && opcode !== 0xa) {
          failPeer(peer, 1002, 'Unsupported control opcode')
          return
        }
      } else {
        if (opcode !== 0x0 && opcode !== 0x1 && opcode !== 0x2) {
          failPeer(peer, 1002, 'Unsupported data opcode')
          return
        }
        if (payloadLen > maxPayloadBytes) {
          failPeer(peer, 1009, 'Payload too large')
          return
        }
      }

      if (peer.buffered < headerLen + payloadLen) return

      consumeBytes(peer, 2 + extLenBytes)
      const mask = masked ? consumeBytes(peer, 4) : null
      let payload = consumeBytes(peer, payloadLen)
      if (mask) {
        // Ensure we don't mutate a shared buffer if payload was a zero-copy subarray of head/chunk.
        payload = Buffer.from(payload)
        unmaskInPlace(payload, mask)
      }

      peer.awaitingPong = false

      if (opcode === 0x9) {
        writeFrame(peer.socket, 0xa, payload)
        continue
      }
      if (opcode === 0xa) {
        continue
      }
      if (opcode === 0x8) {
        if (payload.length === 1) {
          failPeer(peer, 1002, 'Invalid close frame')
          return
        }
        const rawCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1000
        const replyCode = validCloseCode(rawCode) ? rawCode : 1000
        detachPeer(peer, true)
        closePeer(peer, replyCode)
        return
      }
      if (opcode === 0x1) {
        failPeer(peer, 1003, 'Only binary frames are supported')
        return
      }

      const room = rooms.get(peer.room)
      const otherRole: WearPhoneRole = peer.role === 'phone' ? 'watch' : 'phone'
      const other = room?.[otherRole]

      if (opcode === 0x2) {
        if (peer.fragments !== null) {
          failPeer(peer, 1002, 'Unexpected binary frame during fragmentation')
          return
        }
        if (fin) {
          if (other && !other.closed && other.socket.writableLength <= maxPayloadBytes * 4) {
            writeFrame(other.socket, 0x2, payload)
          }
        } else {
          peer.fragments = [payload]
          peer.fragmentBytes = payload.length
        }
        continue
      }

      // opcode === 0x0 (Continuation)
      if (peer.fragments === null) {
        failPeer(peer, 1002, 'Unexpected continuation frame')
        return
      }
      if (peer.fragmentBytes + payload.length > maxPayloadBytes) {
        failPeer(peer, 1009, 'Fragmented payload too large')
        return
      }
      peer.fragments.push(payload)
      peer.fragmentBytes += payload.length
      if (fin) {
        const assembled = Buffer.concat(peer.fragments, peer.fragmentBytes)
        peer.fragments = null
        peer.fragmentBytes = 0
        if (other && !other.closed && other.socket.writableLength <= maxPayloadBytes * 4) {
          writeFrame(other.socket, 0x2, assembled)
        }
      }
    }
  }

  const keepalive = setInterval(() => {
    for (const room of rooms.values()) {
      for (const role of ['phone', 'watch'] as const) {
        const peer = room[role]
        if (!peer || peer.closed) continue
        if (peer.awaitingPong) {
          failPeer(peer, 1001, 'Keepalive timeout')
          continue
        }
        peer.awaitingPong = true
        try {
          writeFrame(peer.socket, 0x9, Buffer.alloc(0))
        } catch {
          failPeer(peer, 1001, 'Keepalive failed')
        }
      }
    }
  }, pingIntervalMs)
  keepalive.unref()

  function close() {
    clearInterval(keepalive)
    for (const room of rooms.values()) {
      if (room.phone) closePeer(room.phone, 1001, 'Server shutting down')
      if (room.watch) closePeer(room.watch, 1001, 'Server shutting down')
    }
    rooms.clear()
  }

  function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(req.url ?? '/', 'http://wearphone.invalid')
    if (!enabled) {
      rejectHttp(socket, 404, 'Not Found')
      return
    }

    if (req.method !== 'GET') {
      rejectHttp(socket, 405, 'Method Not Allowed')
      return
    }

    const upgrade = req.headers.upgrade
    const wsKey = req.headers['sec-websocket-key']
    if (
      typeof upgrade !== 'string' ||
      upgrade.toLowerCase() !== 'websocket' ||
      typeof wsKey !== 'string' ||
      !wsKey.trim()
    ) {
      rejectHttp(socket, 400, 'Bad Request')
      return
    }

    if (expectedTokenHash) {
      const auth = req.headers.authorization
      const bearer = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : ''
      const queryToken = url.searchParams.get('token') ?? ''
      const candidate = bearer || queryToken
      if (!candidate) {
        rejectHttp(socket, 401, 'Unauthorized')
        return
      }
      const candidateHash = createHash('sha256').update(candidate).digest()
      if (!timingSafeEqual(candidateHash, expectedTokenHash)) {
        rejectHttp(socket, 401, 'Unauthorized')
        return
      }
    }

    const role = url.searchParams.get('role')
    const rawRoom = url.searchParams.get('room')
    if ((role !== 'phone' && role !== 'watch') || !rawRoom || !ROOM_RE.test(rawRoom)) {
      rejectHttp(socket, 400, 'Bad Request')
      return
    }
    const roomId = rawRoom.toLowerCase()

    let room = rooms.get(roomId)
    if (!room) {
      if (rooms.size >= maxRooms) {
        rejectHttp(socket, 503, 'Service Unavailable')
        return
      }
      room = {}
      rooms.set(roomId, room)
    }

    const accept = createHash('sha1').update(wsKey.trim() + WS_GUID).digest('base64')
    if (socket instanceof Socket) {
      socket.setNoDelay(true)
      socket.setTimeout(0)
    }

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n` +
      '\r\n',
    )

    const peer: Peer = {
      role,
      room: roomId,
      socket,
      closed: false,
      awaitingPong: false,
      chunks: [],
      buffered: 0,
      offset: 0,
      fragments: null,
      fragmentBytes: 0,
    }

    const previous = room[role]
    room[role] = peer
    if (previous) {
      closePeer(previous, 1000, 'Replaced by new connection')
    }

    const feed = (chunk: Buffer) => {
      if (peer.closed || chunk.length === 0) return
      peer.chunks.push(chunk)
      peer.buffered += chunk.length
      processFrames(peer)
    }

    socket.on('data', feed)
    socket.on('end', () => {
      detachPeer(peer, true)
      peer.closed = true
      if (socket.writable && !socket.destroyed) socket.end()
      else socket.destroy()
    })
    socket.on('close', () => {
      detachPeer(peer, true)
      peer.closed = true
    })
    socket.on('error', () => {
      detachPeer(peer, true)
      peer.closed = true
    })

    if (head.length > 0) {
      feed(head)
    }
  }
  return { upgrade, close }
}

/** For a server that only has this channel. */
export function attachWearPhoneRelay(server: HttpServer | HttpsServer, options: WearPhoneRelayOptions = {}) {
  const { upgrade, close } = createWearPhoneRelay(options)
  routeUpgrades(server, { [WEARPHONE_PATH]: upgrade })
  server.once('close', close)
}

export function createWearPhoneServer(options: WearPhoneServerOptions = {}): HttpServer {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://wearphone.invalid').pathname
    if (req.method === 'GET' && path === '/health') {
      const body = JSON.stringify({ ok: true })
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      res.end(body)
      return
    }
    res.writeHead(404, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end('{"error":"Not found."}')
  })
  server.requestTimeout = 30_000
  attachWearPhoneRelay(server, options)
  return server
}