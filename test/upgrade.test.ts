import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { connect, type AddressInfo } from 'node:net'
import { test } from 'node:test'
import { digest, secret, serve } from '../src/common.ts'
import { createRelay } from '../src/relay.ts'
import { refuseUpgrade, routeUpgrades } from '../src/upgrade.ts'
import { createWearPhoneRelay, WEARPHONE_PATH } from '../src/wearphone-relay.ts'

const upgrade = async (port: number, path: string) => {
  const socket = connect(port, '127.0.0.1')
  socket.write('GET ' + path + ' HTTP/1.1\r\nHost: otg\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ' + Buffer.alloc(16).toString('base64') + '\r\n\r\n')
  let text = ''
  for await (const chunk of socket) text += chunk
  return Number(/^HTTP\/1\.1 (\d+)/.exec(text)?.[1])
}

test('um só ouvinte decide de quem é cada caminho de WebSocket, e fecha com 404 o que ninguém pediu', async () => {
  const relay = createRelay({ casa: digest(secret()) }), server = serve({ bind: '127.0.0.1', port: 0, web: false }, relay, relay.bodyLimit)
  routeUpgrades(server, { ...relay.upgrade, [WEARPHONE_PATH]: createWearPhoneRelay().upgrade, '/quebra': () => { throw new Error('x') }, '/recusa': (_request, socket) => refuseUpgrade(socket, 403, 'Forbidden') })
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  try {
    assert.equal(server.listenerCount('upgrade'), 1)
    assert.deepEqual(await Promise.all(['/v1/nada', '/', '/toString', '/v1/channel/x', WEARPHONE_PATH + '?role=phone&room=' + 'a'.repeat(64), '/quebra', '/recusa?x=1'].map(path => upgrade(port, path))), [404, 404, 404, 404, 404, 500, 403])
    assert.notEqual(await upgrade(port, '/v1/channel'), 404)
    // Whoever leaves in the middle takes nothing down.
    const gone = connect(port, '127.0.0.1')
    gone.write('GET /v1/nada HTTP/1.1\r\nHost: otg\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n', () => gone.resetAndDestroy())
    assert.equal((await fetch('http://127.0.0.1:' + port + '/health')).status, 200)
  } finally { server.closeAllConnections(); await new Promise(done => server.close(done)) }
})

test('GET /instalar.sh entrega o instalador da máquina quando ele existe, também com o console construído', async () => {
  const file = new URL('../scripts/instalar.sh', import.meta.url), server = serve({ bind: '127.0.0.1', port: 0, web: true }, createRelay({}))
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  try {
    for (const [path, script] of [['/install.sh', new URL('../scripts/install-host.sh', import.meta.url)], ['/instalar.sh', file]] as const) {
      const answer = await fetch(base + path)
      assert.equal(answer.status, existsSync(script) ? 200 : 404, path)
      if (existsSync(script)) assert.deepEqual([answer.headers.get('content-type'), await answer.text()], ['text/x-shellscript; charset=utf-8', readFileSync(script, 'utf8')])
    }
  } finally { server.closeAllConnections(); await new Promise(done => server.close(done)) }
})
