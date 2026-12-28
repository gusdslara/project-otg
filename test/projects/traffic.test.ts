import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { createTraffic, parseTraffic } from '../../src/projects/traffic.ts'

const metrics = (down: number, up: number) => '# HELP x\n' + ['response', 'request'].map(kind => 'caddy_http_' + kind + '_size_bytes_bucket{code="200",host="loja.exemplo.com",le="256"} 3\ncaddy_http_' + kind + '_size_bytes_sum{code="200",handler="subroute",host="loja.exemplo.com",method="GET",server="srv0"} ' + (kind === 'request' ? down : up) + '\n').join('')
  + 'caddy_http_response_size_bytes_sum{code="404",host="loja.exemplo.com"} 1e+03\ncaddy_http_response_size_bytes_sum{code="200",server="srv0"} 900\n'

test('o Caddy só conta a rede de um site quando separa as medidas por endereço', () => {
  assert.deepEqual([...parseTraffic(metrics(500, 2000))], [['loja.exemplo.com', { down: 500, up: 3000 }]])
  assert.equal(parseTraffic('caddy_http_response_size_bytes_sum{server="srv0"} 900\n').size, 0)
})

test('a velocidade vem de duas leituras, com a fonte dita, e quem não separa os sites não é perguntado de novo a cada tela', async t => {
  let asked = 0, body = metrics(1000, 2000)
  const server = createServer((_, answer) => { asked++; answer.end(body) }).listen(0, '127.0.0.1')
  await new Promise(done => server.once('listening', done))
  t.after(() => { server.close() })
  const admin = '127.0.0.1:' + (server.address() as AddressInfo).port, traffic = createTraffic(admin)
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  await traffic.read()
  assert.equal(traffic.of(['https://loja.exemplo.com']), undefined)
  body = metrics(6000, 22_000)
  t.mock.timers.tick(10_000)
  await traffic.read()
  assert.deepEqual(traffic.of(['https://loja.exemplo.com/loja', 'https://outro.exemplo.com'])?.value, { down: 500, up: 2000, source: 'caddy' })
  assert.equal(traffic.of(['https://outro.exemplo.com']), undefined)
  t.mock.timers.tick(6 * 60_000)
  assert.equal(traffic.of(['https://loja.exemplo.com']), undefined, 'uma medida velha não é a de agora')
  body = 'caddy_http_response_size_bytes_sum{server="srv0"} 900\n'
  const mute = createTraffic(admin), before = asked
  await mute.read(); t.mock.timers.tick(10_000); await mute.read()
  assert.equal(asked - before, 1)
})
