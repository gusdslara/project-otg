import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, secret, serve } from '../src/common.ts'
import { createRelay } from '../src/relay.ts'
import { attachWearPhoneRelay, createWearPhoneServer } from '../src/wearphone-relay.ts'

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const skipLoopback = process.env.OTG_TEST_LOOPBACK !== '1'

type RawFrame = {
  fin: boolean
  opcode: number
  masked: boolean
  payload: Buffer
}

function encodeClientFrame(opcode: number, payload: Buffer, options: { fin?: boolean; mask?: boolean } = {}): Buffer {
  const fin = options.fin !== false
  const mask = options.mask !== false
  const len = payload.length
  const ext = len < 126 ? 0 : len <= 0xffff ? 2 : 8
  const maskBytes = mask ? 4 : 0
  const header = Buffer.allocUnsafe(2 + ext + maskBytes)
  header[0] = (fin ? 0x80 : 0) | (opcode & 0x0f)
  header[1] = (mask ? 0x80 : 0) | (len < 126 ? len : len <= 0xffff ? 126 : 127)
  if (ext === 2) header.writeUInt16BE(len, 2)
  if (ext === 8) header.writeBigUInt64BE(BigInt(len), 2)
  if (!mask) return Buffer.concat([header, payload])
  const maskKey = randomBytes(4)
  maskKey.copy(header, 2 + ext)
  const maskedPayload = Buffer.from(payload)
  for (let i = 0; i < maskedPayload.length; i++) maskedPayload[i] ^= maskKey[i & 3]
  return Buffer.concat([header, maskedPayload])
}

class RawWsClient {
  socket: Socket
  buffer = Buffer.alloc(0)
  frames: RawFrame[] = []
  waiters: Array<() => void> = []
  closed = false

  constructor(socket: Socket, initial: Buffer) {
    this.socket = socket
    if (initial.length > 0) this.onData(initial)
    socket.on('data', chunk => this.onData(chunk as Buffer))
    socket.on('close', () => {
      this.closed = true
      this.flushWaiters()
    })
  }

  private flushWaiters() {
    while (this.waiters.length > 0) this.waiters.shift()!()
  }

  private onData(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk])
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0]
      const b1 = this.buffer[1]
      const fin = (b0 & 0x80) !== 0
      const opcode = b0 & 0x0f
      const masked = (b1 & 0x80) !== 0
      const len7 = b1 & 0x7f
      const ext = len7 === 126 ? 2 : len7 === 127 ? 8 : 0
      const headerLen = 2 + ext + (masked ? 4 : 0)
      if (this.buffer.length < headerLen) break
      let len = len7
      if (len7 === 126) len = this.buffer.readUInt16BE(2)
      else if (len7 === 127) len = Number(this.buffer.readBigUInt64BE(2))
      if (this.buffer.length < headerLen + len) break
      const payload = Buffer.from(this.buffer.subarray(headerLen, headerLen + len))
      if (masked) {
        const key = this.buffer.subarray(2 + ext, headerLen)
        for (let i = 0; i < payload.length; i++) payload[i] ^= key[i & 3]
      }
      this.buffer = this.buffer.subarray(headerLen + len)
      this.frames.push({ fin, opcode, masked, payload })
      this.flushWaiters()
    }
  }

  send(opcode: number, payload: Buffer, options?: { fin?: boolean; mask?: boolean }) {
    this.socket.write(encodeClientFrame(opcode, payload, options))
  }

  async nextFrame(timeoutMs = 2000): Promise<RawFrame> {
    const deadline = Date.now() + timeoutMs
    while (this.frames.length === 0) {
      if (this.closed) throw new Error('WebSocket closed before frame arrived')
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error('Timed out waiting for WebSocket frame')
      await Promise.race([
        new Promise<void>(resolve => this.waiters.push(resolve)),
        wait(remaining),
      ])
    }
    return this.frames.shift()!
  }

  async waitClosed(timeoutMs = 2000): Promise<void> {
    if (this.closed) return
    await Promise.race([once(this.socket, 'close'), wait(timeoutMs)])
    assert.equal(this.closed, true)
  }

  close() {
    if (!this.socket.destroyed) this.socket.destroy()
  }
}

async function rawUpgrade(
  port: number,
  path: string,
  headers: Record<string, string> = {},
  initialFrame?: Buffer,
): Promise<{ status: number; headers: string; client?: RawWsClient }> {
  const socket = connect(port, '127.0.0.1')
  await once(socket, 'connect')
  const key = randomBytes(16).toString('base64')
  const reqHeaders = {
    Host: `127.0.0.1:${port}`,
    Upgrade: 'websocket',
    Connection: 'Upgrade',
    'Sec-WebSocket-Key': key,
    'Sec-WebSocket-Version': '13',
    ...headers,
  }
  const headText =
    `GET ${path} HTTP/1.1\r\n` +
    Object.entries(reqHeaders).map(([k, v]) => `${k}: ${v}`).join('\r\n') +
    '\r\n\r\n'
  socket.write(initialFrame ? Buffer.concat([Buffer.from(headText), initialFrame]) : headText)

  let buf = Buffer.alloc(0)
  while (true) {
    const idx = buf.indexOf('\r\n\r\n')
    if (idx !== -1) {
      const headerBlock = buf.subarray(0, idx).toString('utf8')
      const rest = buf.subarray(idx + 4)
      const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(headerBlock)?.[1] ?? 0)
      if (status !== 101) {
        socket.destroy()
        return { status, headers: headerBlock }
      }
      const expectedAccept = createHash('sha1').update(key + WS_GUID).digest('base64')
      assert.match(headerBlock, new RegExp(`Sec-WebSocket-Accept: ${expectedAccept.replace(/[+/=]/g, '\\$&')}`, 'i'))
      return { status, headers: headerBlock, client: new RawWsClient(socket, rest) }
    }
    const [chunk] = (await once(socket, 'data')) as [Buffer]
    buf = Buffer.concat([buf, chunk])
  }
}

async function closeServer(server: ReturnType<typeof createWearPhoneServer>) {
  if (server.listening) {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

/** Without a token the channel does not exist. */
const TOKEN = 'canal-de-teste'

test('WearPhone relay pareia phone e watch e encaminha payloads pequenos, >65KB, fragmentados, em lote e sem máscara', { skip: skipLoopback }, async () => {
  const server = createWearPhoneServer({ tokenHash: digest(TOKEN), pingIntervalMs: 10_000 })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const room = randomBytes(32).toString('hex')

  let phone: RawWsClient | undefined
  let watch: RawWsClient | undefined
  try {
    const watchRes = await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=watch&room=${room.toUpperCase()}`)
    assert.equal(watchRes.status, 101)
    watch = watchRes.client!

    // Include a binary frame inside the TCP `head` buffer of phone's HTTP upgrade!
    const headPayload = randomBytes(42)
    const phoneRes = await rawUpgrade(
      port,
      `/wearphone/ws?token=${TOKEN}&role=phone&room=${room}`,
      {},
      encodeClientFrame(0x2, headPayload),
    )
    assert.equal(phoneRes.status, 101)
    phone = phoneRes.client!

    const fromHead = await watch.nextFrame()
    assert.equal(fromHead.opcode, 0x2)
    assert.equal(fromHead.masked, false)
    assert.deepEqual(fromHead.payload, headPayload)

    // 16-bit extended length (1024 bytes) watch -> phone
    const medPayload = randomBytes(1024)
    watch.send(0x2, medPayload)
    const medRecv = await phone.nextFrame()
    assert.equal(medRecv.opcode, 0x2)
    assert.equal(medRecv.masked, false)
    assert.deepEqual(medRecv.payload, medPayload)

    // 64-bit extended length (> 65KB) phone -> watch
    const bigPayload = randomBytes(80 * 1024)
    phone.send(0x2, bigPayload)
    const bigRecv = await watch.nextFrame()
    assert.equal(bigRecv.opcode, 0x2)
    assert.equal(bigRecv.masked, false)
    assert.deepEqual(bigRecv.payload, bigPayload)

    // Fragmented message with interleaved Ping and unmasked frames
    const part1 = randomBytes(300)
    const pingData = Buffer.from('hb')
    const part2 = randomBytes(400)
    const part3 = randomBytes(500)
    phone.send(0x2, part1, { fin: false, mask: true })
    phone.send(0x9, pingData, { fin: true, mask: true })
    phone.send(0x0, part2, { fin: false, mask: false })
    phone.send(0x0, part3, { fin: true, mask: true })

    const pong = await phone.nextFrame()
    assert.equal(pong.opcode, 0xa)
    assert.deepEqual(pong.payload, pingData)

    const reassembled = await watch.nextFrame()
    assert.equal(reassembled.opcode, 0x2)
    assert.deepEqual(reassembled.payload, Buffer.concat([part1, part2, part3]))

    // Multiple frames in the same TCP chunk + trickle-split frame
    const m1 = randomBytes(20)
    const m2 = randomBytes(30)
    const combined = Buffer.concat([encodeClientFrame(0x2, m1), encodeClientFrame(0x2, m2)])
    watch.socket.write(combined.subarray(0, 7))
    await wait(10)
    watch.socket.write(combined.subarray(7))

    assert.deepEqual((await phone.nextFrame()).payload, m1)
    assert.deepEqual((await phone.nextFrame()).payload, m2)
  } finally {
    phone?.close()
    watch?.close()
    await closeServer(server)
  }
})

test('WearPhone relay isola salas distintas e aplica maxRooms', { skip: skipLoopback }, async () => {
  const server = createWearPhoneServer({ maxRooms: 2, tokenHash: digest(TOKEN), pingIntervalMs: 10_000 })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const roomA = 'a'.repeat(64)
  const roomB = 'b'.repeat(64)
  const roomC = 'c'.repeat(64)

  const clients: RawWsClient[] = []
  try {
    const pA = (await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=phone&room=${roomA}`)).client!
    const wA = (await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=watch&room=${roomA}`)).client!
    const pB = (await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=phone&room=${roomB}`)).client!
    const wB = (await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=watch&room=${roomB}`)).client!
    clients.push(pA, wA, pB, wB)

    // Third room must be rejected with 503
    const third = await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=phone&room=${roomC}`)
    assert.equal(third.status, 503)

    const msgA = Buffer.from('room-A-secret')
    const msgB = Buffer.from('room-B-secret')
    pA.send(0x2, msgA)
    pB.send(0x2, msgB)

    assert.deepEqual((await wA.nextFrame()).payload, msgA)
    assert.deepEqual((await wB.nextFrame()).payload, msgB)
    assert.equal(wA.frames.length, 0)
    assert.equal(wB.frames.length, 0)
  } finally {
    for (const c of clients) c.close()
    await closeServer(server)
  }
})

test('WearPhone relay rejeita room/role/path inválidos, enabled=false e valida tokenHash', { skip: skipLoopback }, async () => {
  const token = secret()
  const server = createWearPhoneServer({ tokenHash: digest(token), maxPayloadBytes: 2048, pingIntervalMs: 10_000 })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const room = 'd'.repeat(64)

  // Without a token it is off, and saying that it is on stops the service instead of opening it to anybody.
  const disabledServer = createWearPhoneServer({})
  assert.throws(() => createWearPhoneServer({ enabled: true }), /ligado sem token/)
  assert.throws(() => createWearPhoneServer({ enabled: true, tokenHash: '' }), /ligado sem token/)
  await new Promise<void>(resolve => disabledServer.listen(0, '127.0.0.1', resolve))
  const disabledPort = (disabledServer.address() as AddressInfo).port

  const clients: RawWsClient[] = []
  try {
    // Health endpoint
    const health = await fetch(`http://127.0.0.1:${port}/health`)
    assert.equal(health.status, 200)
    assert.deepEqual(await health.json(), { ok: true })

    // Disabled -> 404
    assert.equal((await rawUpgrade(disabledPort, `/wearphone/ws?role=phone&room=${room}`)).status, 404)

    // Wrong path -> 404
    assert.equal((await rawUpgrade(port, `/other/ws?role=phone&room=${room}`, { Authorization: `Bearer ${token}` })).status, 404)

    // Missing/wrong token -> 401
    assert.equal((await rawUpgrade(port, `/wearphone/ws?role=phone&room=${room}`)).status, 401)
    assert.equal((await rawUpgrade(port, `/wearphone/ws?role=phone&room=${room}&token=wrong`)).status, 401)
    assert.equal((await rawUpgrade(port, `/wearphone/ws?role=phone&room=${room}`, { Authorization: 'Bearer wrong' })).status, 401)

    // Valid token via Bearer and query, invalid room/role -> 400
    assert.equal((await rawUpgrade(port, `/wearphone/ws?role=tablet&room=${room}`, { Authorization: `Bearer ${token}` })).status, 400)
    assert.equal((await rawUpgrade(port, `/wearphone/ws?role=phone&room=short`, { Authorization: `Bearer ${token}` })).status, 400)
    assert.equal((await rawUpgrade(port, `/wearphone/ws?role=phone&room=${'g'.repeat(64)}`, { Authorization: `Bearer ${token}` })).status, 400)

    const pRes = await rawUpgrade(port, `/wearphone/ws?role=phone&room=${room}`, { Authorization: `Bearer ${token}` })
    assert.equal(pRes.status, 101)
    const wRes = await rawUpgrade(port, `/wearphone/ws?role=watch&room=${room}&token=${encodeURIComponent(token)}`)
    assert.equal(wRes.status, 101)
    clients.push(pRes.client!, wRes.client!)

    // Oversized payload triggers 1009 close and cleans up other peer
    pRes.client!.send(0x2, randomBytes(3000))
    const closeFrame = await pRes.client!.nextFrame()
    assert.equal(closeFrame.opcode, 0x8)
    assert.equal(closeFrame.payload.readUInt16BE(0), 1009)
    await wRes.client!.waitClosed()
  } finally {
    for (const c of clients) c.close()
    await closeServer(server)
    await closeServer(disabledServer)
  }
})

test('WearPhone relay substitui peer da mesma role e fecha o outro peer ao desconectar', { skip: skipLoopback }, async () => {
  const server = serve({ bind: '127.0.0.1', port: 0, web: false }, createRelay({ casa: digest(secret()) }))
  attachWearPhoneRelay(server, { tokenHash: digest(TOKEN), pingIntervalMs: 10_000 })
  await once(server, 'listening')
  const port = (server.address() as AddressInfo).port
  const room = 'e'.repeat(64)

  const clients: RawWsClient[] = []
  try {
    // OTG HTTP /health still works alongside WearPhone WS
    const health = await fetch(`http://127.0.0.1:${port}/health`)
    assert.equal(health.status, 200)

    const phone1 = (await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=phone&room=${room}`)).client!
    const watch1 = (await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=watch&room=${room}`)).client!
    clients.push(phone1, watch1)

    // New phone replaces old phone; watch1 stays connected
    const phone2 = (await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=phone&room=${room}`)).client!
    clients.push(phone2)

    const oldPhoneClose = await phone1.nextFrame()
    assert.equal(oldPhoneClose.opcode, 0x8)
    await phone1.waitClosed()

    const pingPayload = Buffer.from('after-replace')
    phone2.send(0x2, pingPayload)
    assert.deepEqual((await watch1.nextFrame()).payload, pingPayload)

    // Watch closes cleanly -> phone2 receives Close frame and closes cleanly
    const closeCode = Buffer.alloc(2)
    closeCode.writeUInt16BE(1000, 0)
    watch1.send(0x8, closeCode)

    const phone2Close = await phone2.nextFrame()
    assert.equal(phone2Close.opcode, 0x8)
    assert.equal(phone2Close.payload.readUInt16BE(0), 1000)
    await phone2.waitClosed()

    // Abrupt TCP disconnect from phone3 also closes paired watch2 cleanly
    const phone3 = (await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=phone&room=${room}`)).client!
    const watch2 = (await rawUpgrade(port, `/wearphone/ws?token=${TOKEN}&role=watch&room=${room}`)).client!
    clients.push(phone3, watch2)
    phone3.close()
    const watch2Close = await watch2.nextFrame()
    assert.equal(watch2Close.opcode, 0x8)
    assert.equal(watch2Close.payload.readUInt16BE(0), 1000)
    await watch2.waitClosed()
  } finally {
    for (const c of clients) c.close()
    await closeServer(server)
  }
})

test('WearPhone relay é compatível com cliente WebSocket padrão (undici/RFC 6455)', { skip: skipLoopback }, async () => {
  const server = createWearPhoneServer({ tokenHash: digest(TOKEN), pingIntervalMs: 10_000 })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const room = 'f'.repeat(64)

  const phone = new WebSocket(`ws://127.0.0.1:${port}/wearphone/ws?token=${TOKEN}&role=phone&room=${room}`)
  const watch = new WebSocket(`ws://127.0.0.1:${port}/wearphone/ws?token=${TOKEN}&role=watch&room=${room}`)
  phone.binaryType = 'arraybuffer'
  watch.binaryType = 'arraybuffer'

  try {
    await Promise.all([
      once(phone, 'open'),
      once(watch, 'open'),
    ])

    const sample = randomBytes(70_000)
    const received = new Promise<Buffer>(resolve => {
      watch.addEventListener('message', event => {
        resolve(Buffer.from(event.data as ArrayBuffer))
      }, { once: true })
    })
    phone.send(sample)
    assert.deepEqual(await received, sample)

    const phoneClosed = once(phone, 'close')
    watch.close(1000, 'bye')
    await phoneClosed
  } finally {
    phone.close()
    watch.close()
    await closeServer(server)
  }
})