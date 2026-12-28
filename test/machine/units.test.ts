import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { Unit } from '../../shared/contract.ts'
import { parseSites } from '../../src/machine/caddy.ts'
import { demux } from '../../src/machine/docker.ts'
import { person } from '../people.ts'
import { HIDDEN, IDS, sample, world } from './world.ts'

const byId = (items: Unit[]) => new Map(items.map(item => [item.id, item]))
const ports = (unit: Unit | undefined) => unit?.ports.map(({ port, public: open }) => port + (open ? ' aberta' : ''))

test('contêiner, serviço, processo e site aparecem com projeto, porta, endereço e estado', async () => {
  const a = await world()
  try {
    const found = byId((await a.get('machine/units')).body.items), web = found.get('docker:loja-web-1')!, db = found.get('docker:loja-db-1')!
    assert.deepEqual([web.project, web.group, web.state, ports(web), web.urls], ['loja', 'loja', 'running', ['3000/tcp aberta'], ['https://loja.exemplo.com']])
    assert.deepEqual([db.brand, ports(db), db.urls], ['postgresql', ['5432/tcp'], ['https://banco.exemplo.com:8443']])
    assert.deepEqual([found.get('docker:blog-api-1')!.state, found.get('docker:blog-api-1')!.project, found.get('docker:blog-api-1')!.actions], ['failed', 'blog', ['logs', 'start']])
    assert.deepEqual(ports(found.get('system:caddy.service')), ['80/tcp aberta', '443/tcp aberta', '443/udp aberta', '2019/tcp'])
    assert.deepEqual([found.get('system:fila.service')!.project, found.get('system:fila.service')!.since], ['loja', Date.parse('2026-12-26T01:00:00Z')])
    assert.equal(found.get('system:copia.service')!.state, 'failed', 'uma tarefa que falhou aparece')
    assert.deepEqual(ports(found.get('system:ssh.service')), ['22/tcp aberta'], 'a porta do ssh.socket é do serviço')
    assert.ok(!found.has('system:cron.service') && !found.has('system:systemd-resolved.service') && !found.has('user:dbus.service'))
    assert.deepEqual([ports(found.get('user:otg-host.service')), found.get('user:otg-host.service')!.actions], [['8788/tcp'], ['logs']], 'o próprio OTG não se para nem reinicia por aqui')
    const vite = found.get('pid:1200')!
    assert.deepEqual([vite.name, vite.brand, vite.project, ports(vite), vite.urls], ['vite', 'vite', 'site', ['5173/tcp'], ['https://dev.exemplo.com/p/site/']])
    assert.equal(found.get('pid:1300')!.brand, 'postgresql')
    assert.ok(!found.has('pid:1100'), 'a porta de um agente não é um serviço')
    assert.deepEqual([found.get('static:' + a.work + '/blog/dist')!.project, found.get('static:' + a.work + '/blog/dist')!.urls], ['blog', ['https://blog.exemplo.com']])
    assert.match(found.get('system:caddy.service')!.locked!, /root/)
  } finally { await a.close() }
})

test('um contêiner que saiu com 137 só é queda quando faltou memória', async () => {
  const a = await world()
  try {
    const api = a.state.containers.find(item => item.Id === IDS.api)!
    api.Status = 'Exited (137) 2 hours ago'
    a.state.containers.push({ ...api, Id: 'e'.repeat(64), Names: ['/parado'] })
    const found = byId((await a.get('machine/units')).body.items)
    assert.equal(found.get('docker:blog-api-1')!.state, 'failed')
    assert.equal(found.get('docker:parado')!.state, 'stopped', 'alguém mandou parar')
  } finally { await a.close() }
})

test('depois de uma operação a lista já vem com o estado novo', async () => {
  const a = await world()
  try {
    await a.get('machine/units')
    const web = a.state.containers.find(item => item.Id === IDS.web)!
    web.State = 'exited'; web.Status = 'Exited (0) 1 second ago'; web.Ports = []
    a.state.now += 2000
    const { state, ports: open, actions } = byId((await a.get('machine/units')).body.items).get('docker:loja-web-1')!
    assert.deepEqual([state, open, actions], ['stopped', [], ['logs', 'start']])
    assert.ok(a.told.some(item => item.type === 'machine.units'))
    assert.equal((await a.context.services.units!.get('docker:loja-web-1'))!.state, 'stopped')
  } finally { await a.close() }
})

test('com a trava de operações, só sobra o log', async () => {
  const a = await world({ ops: false })
  try {
    for (const unit of (await a.get('machine/units')).body.items as Unit[]) if (unit.kind !== 'static') { assert.ok(unit.actions.every(action => action === 'logs'), unit.id); assert.match(unit.locked!, /host\.json/) }
  } finally { await a.close() }
})

test('do Caddy só saem endereço, destino e pasta', () => {
  const sites = parseSites(JSON.parse(sample('caddy.json')))
  assert.ok(sites.some(site => site.url === 'https://loja.exemplo.com/api/' && site.port === 8080))
  assert.ok(sites.some(site => site.url === 'https://blog.exemplo.com' && site.root === '/srv/blog/dist'))
  assert.ok(!sites.some(site => site.url.startsWith('http://loja')), 'o mesmo endereço sem criptografia não se repete')
  assert.ok(!sites.some(site => site.url.includes('*')))
  for (const word of HIDDEN) assert.ok(!JSON.stringify(sites).includes(word))
  assert.deepEqual(parseSites({}), [])
})

test('o Caddy dentro de um contêiner é lido por dentro, e a pasta vira a da máquina', async () => {
  const a = await world({ caddy: false })
  try {
    const { body } = await a.get('machine/units')
    assert.deepEqual(byId(body.items).get('docker:loja-web-1')!.urls, ['https://loja.exemplo.com'])
    assert.ok(byId(body.items).has('static:' + a.work + '/www/blog/dist'))
    assert.deepEqual((await a.get('machine')).body.machine.features.caddy, { ready: true })
  } finally { await a.close() }
})

test('sem o grupo do Docker, a leitura com root mostra contêineres, endereços e log; sem ela, vem o motivo', async () => {
  const denied = Object.assign(new Error('EACCES'), { code: 'EACCES' }), own = { ask: async () => { throw denied } }
  const a = await world({ docker: false, caddy: false, helper: 'read', own }), b = await world({ docker: false, caddy: false, helper: 'none', own })
  try {
    a.state.logs = '2026-12-26T03:59:58.000000001Z subiu\n2026-12-26T03:59:59.000000002Z TOKEN=abcdefgh12345678\n'
    const found = byId((await a.get('machine/units')).body.items), web = found.get('docker:loja-web-1')!
    assert.deepEqual([web.state, web.project, ports(web), web.urls, web.actions], ['running', 'loja', ['3000/tcp aberta'], ['https://loja.exemplo.com'], ['logs']])
    assert.deepEqual([web.ram, web.cpu], [120 * 1024 ** 2, 6], 'metade, porque são dois núcleos')
    assert.equal(found.get('docker:blog-api-1')!.state, 'failed')
    assert.ok(found.has('static:' + a.work + '/blog/dist'))
    const logs = (await a.get('machine/logs', { unit: 'docker:loja-web-1' })).body
    assert.deepEqual([logs.lines[0].text, logs.lines.length], ['subiu', 2])
    assert.ok(!JSON.stringify(logs).includes('abcdefgh12345678'))
    assert.deepEqual((await a.get('machine/logs', { unit: 'docker:loja-web-1', cursor: logs.cursor })).body.lines, [])
    assert.deepEqual((await a.get('machine')).body.machine.features.docker, { ready: true })
    assert.ok(!byId((await b.get('machine/units')).body.items).has('docker:loja-web-1'))
    const { docker } = (await b.get('machine')).body.machine.features
    assert.equal(docker.ready, false); assert.match(docker.reason, /não tem acesso ao Docker/)
  } finally { await a.close(); await b.close() }
})

test('o log vem com cursor e sem segredo, e nada do Docker escapa em nenhuma resposta', async () => {
  const a = await world()
  try {
    const unit = 'docker:loja-web-1', key = ['-----BEGIN PRIVATE KEY-----', 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', 'c2VncmVkbw0123456789abcdefghijkl', '-----END PRIVATE KEY-----']
    a.state.logs = ['\x1b[31msubiu\x1b[0m', 'conectando em postgres://loja:senha-forte-123@db:5432/loja', 'GITHUB=ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'rodando --api-key abcdefgh12345678', ...key, 'fim'].map((text, index) => `2026-12-26T03:59:0${index}.000000001Z ${text}\n`).join('')
    const { status, body } = await a.get('machine/logs', { unit })
    assert.equal(status, 200)
    assert.deepEqual([body.lines[0], body.lines.at(-1).text], [{ at: Date.parse('2026-12-26T03:59:00Z'), text: 'subiu' }, 'fim'])
    for (const secret of ['senha-forte-123', 'ghp_abcdefghij', 'abcdefgh12345678', 'MIIEvQIBADAN', 'c2VncmVkbw']) assert.ok(!JSON.stringify(body).includes(secret), secret)
    assert.deepEqual((await a.get('machine/logs', { unit, cursor: body.cursor })).body.lines, [])
    a.state.logs += '2026-12-26T04:00:00.000000001Z depois\n'
    const next = (await a.get('machine/logs', { unit, cursor: body.cursor })).body
    assert.deepEqual(next.lines.map((line: { text: string }) => line.text), ['depois'])
    assert.ok(a.state.requests.some(request => request.includes('since=' + Date.parse('2026-12-26T03:59:08Z') / 1000)))

    const journal = (await a.get('machine/logs', { unit: 'system:fila.service', lines: '50' })).body
    assert.deepEqual([journal.lines.length, journal.lines[1].text, journal.cursor], [3, 'falhou', 's=1;i=3;b=2;m=3;t=4;x=7'])
    assert.ok(!JSON.stringify(journal).includes('minha-senha-forte') && !JSON.stringify(journal).includes('ghp_abc'))
    assert.equal((await a.get('machine/logs', { unit: 'system:fila.service', cursor: '--help $(x)' })).status, 400)
    assert.equal((await a.get('machine/logs', { unit, lines: '501' })).status, 400)
    assert.equal((await a.get('machine/logs', { unit: 'docker:nada' })).status, 404)
    assert.equal((await a.get('machine/logs', { unit: 'docker:blog-api-1' }, person('dev', { projects: ['loja'] }))).status, 404)

    a.second()
    const all = await Promise.all([a.get('machine'), a.get('machine/units'), a.get('machine/consumers', { of: 'ram' }), a.get('machine/space'), a.get('machine/history', { series: 'ram', range: '1h' })])
    for (const word of HIDDEN) assert.ok(!JSON.stringify([all, a.told, a.lives]).includes(word), word)
  } finally { await a.close() }
})

test('o log de um processo solto vem do arquivo em que ele escreve, só com linha inteira', async () => {
  const a = await world()
  try {
    const path = join(a.root, 'saida.log')
    writeFileSync(path, 'um\ndois ghp_abcdefghijklmnopqrstuvwxyz0123456789\npela met')
    mkdirSync(join(a.root, 'proc/1200/fd')); symlinkSync(path, join(a.root, 'proc/1200/fd/1'))
    const read = async (cursor?: string) => (await a.get('machine/logs', { unit: 'pid:1200', ...(cursor ? { cursor } : {}) })).body, first = await read()
    assert.deepEqual([first.lines.length, first.lines[0].text], [2, 'um']); assert.ok(!JSON.stringify(first).includes('ghp_abc'))
    writeFileSync(path, 'ade\n', { flag: 'a' })
    assert.deepEqual((await read(first.cursor)).lines, [{ text: 'pela metade' }])
    assert.equal((await a.get('machine/logs', { unit: 'pid:1300' })).status, 409, 'escreve em um terminal')
  } finally { await a.close() }
})

test('o log do Docker sem cabeçalho também é lido', () => { assert.equal(demux(Buffer.from('texto solto'), 'application/vnd.docker.raw-stream'), 'texto solto') })
