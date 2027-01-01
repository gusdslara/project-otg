import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import type { Consumer, MachineAlert, SpaceItem, Unit } from '../../shared/contract.ts'
import type { Data } from '../../src/common.ts'
import { swapSize } from '../../src/machine/alerts.ts'
import { machineFor } from '../../src/scope.ts'
import { person } from '../people.ts'
import { breathe, clock, settled, START, world } from './world.ts'

type World = Awaited<ReturnType<typeof world>>
const dev = person('dev', { projects: ['loja'] })
const total = (items: Consumer[], field: 'ram' | 'cpu') => Math.round(items.reduce((sum, item) => sum + (item[field] ?? 0), 0) * 10) / 10
const level = (alerts: MachineAlert[], id: string) => alerts.find(alert => alert.id === id)?.level

/** The use of everything that runs, which only exists from the second reading on. */
async function measured(a: World, t: TestContext) {
  const time = clock(t)
  a.module.start!()
  await a.get('machine/units')
  await settled()
  a.second()
  const before = a.lives.length
  time.turn()
  await breathe(() => a.lives.length > before)
  await settled()
  return time
}

test('sem machines.view a unidade vem sem porta, medida, imagem ou caminho, e a máquina só com nome e papel', async () => {
  const a = await world()
  try {
    const qa = person('qa', { projects: ['loja', 'blog'] }), { status, body } = await a.get('machine/units', {}, qa)
    assert.equal(status, 200)
    assert.deepEqual((body.items as Unit[]).map(item => item.name).sort(), ['Projeto blog', 'blog-api-1', 'fila', 'loja-db-1', 'loja-web-1'])
    for (const unit of body.items as Unit[]) {
      assert.deepEqual([unit.ports, unit.actions], [[], []])
      for (const field of ['ram', 'cpu', 'net', 'image', 'volumeBytes', 'group', 'locked']) assert.ok(!(field in unit), field)
    }
    assert.ok(!JSON.stringify(body).includes(a.root), 'nem a pasta do site')
    for (const path of ['machine', 'machine/history', 'machine/consumers', 'machine/space', 'machine/logs']) assert.equal((await a.get(path, {}, qa)).status, 403, path)
    const info = a.context.machine()
    assert.deepEqual([info.user, info.address, info.addresses], ['dev', '203.0.113.10', ['203.0.113.10', '10.0.0.5']])
    assert.deepEqual(Object.keys(machineFor(qa, info)).sort(), ['id', 'name', 'role'])
  } finally { await a.close() }
})

test('quem tem um projeto não lê nenhum nome de fora, e a soma fecha com Outros', async t => {
  const a = await world()
  try {
    await measured(a, t)
    const units = (await a.get('machine/units', {}, dev)).body.items as Unit[]
    assert.deepEqual([...new Set(units.map(unit => unit.project))], ['loja'])
    for (const field of ['ram', 'cpu', 'net'] as const) {
      const whole = (await a.get('machine/consumers', { of: field })).body.items as Consumer[], mine = (await a.get('machine/consumers', { of: field }, dev)).body.items as Consumer[]
      if (field !== 'net') assert.equal(total(mine, field), total(whole, field), field)
      assert.deepEqual([mine.at(-1)!.id, mine.at(-1)!.kind, mine.at(-1)!.name], ['~', 'others', 'Outros'])
      assert.equal(mine.filter(item => item.id === '~').length, 1)
      assert.doesNotMatch(JSON.stringify(mine), /blog|site|caddy|postgres|vite|otg/i)
    }
    assert.equal((await a.get('machine/consumers', { of: 'disco' })).status, 400)

    const put = a.store.db.prepare("INSERT INTO tasks (id, op, title, state, steps, params, commands, started, ended) VALUES (?, ?, ?, ?, '[]', ?, '[]', ?, ?)")
    const task = (id: string, op: string, title: Data, params: Data = {}, state = 'done') => put.run(id, op, JSON.stringify(title), state, JSON.stringify(params), START, START)
    task('t1', 'unit.restart', { text: 'Reiniciar {{name}}', params: { name: 'blog-api-1' } }, { unit: 'docker:blog-api-1' })
    task('t2', 'unit.restart', { text: 'Reiniciar {{name}}', params: { name: 'loja-web-1' } }, { unit: 'docker:loja-web-1' })
    task('t3', 'machine.user', { text: 'Criar o usuário fulana' })
    task('t4', 'updates.install', { text: 'Atualizar os pacotes' })
    task('t5', 'updates.install', { text: 'Não deu certo' }, {}, 'failed')
    const marks = async (who = dev, more = {}) => ((await a.get('machine/history', { series: 'ram', range: '24h', ...more }, who)).body.marks as Data[]).map(mark => mark.what.params?.name ?? mark.what.text).sort()
    assert.deepEqual(await marks(), ['Atualizar os pacotes', 'Outros', 'loja-web-1'])
    assert.deepEqual(await marks(person('admin')), ['Atualizar os pacotes', 'Criar o usuário fulana', 'blog-api-1', 'loja-web-1'])

    const alerts = (await a.get('machine', {}, dev)).body.alerts as MachineAlert[]
    assert.equal(level(alerts, '~'), 'danger')
    assert.ok(alerts.some(alert => alert.project === 'loja'), 'o banco da loja não responde')
    assert.doesNotMatch(JSON.stringify(alerts), /blog/)
    assert.match(JSON.stringify((await a.get('machine')).body.alerts), /blog-api-1/)
  } finally { await a.close() }
})

test('o consumo é de quem gastou: agente, projeto, serviço e contêiner', async t => {
  const a = await world()
  try {
    await measured(a, t)
    const rows = (await a.get('machine/consumers', { of: 'ram' })).body.items as Consumer[], by = (id: string) => rows.find(item => item.id === id)
    // web 310 MB and database 200 MB, and the service without the 20 MB that are only a copy of the disk.
    assert.deepEqual([by('project:loja')!.ram, by('project:loja')!.name], [310e6 + 200e6 + 200e6, 'Projeto loja'])
    assert.deepEqual([by('agent:claude')!.sessions, by('agent:claude')!.ram], [1, 2 * 800 * 4096], 'com o que ele abriu, menos o servidor do projeto')
    assert.equal(by('project:site')!.ram, 800 * 4096)
    assert.equal(by('system:caddy.service')!.ram, 40e6)
    const web = ((await a.get('machine/units')).body.items as Unit[]).find(unit => unit.id === 'docker:loja-web-1')!
    assert.deepEqual([web.cpu, web.ram, web.net], [5, 310e6, { down: 5000, up: 1000 }], 'um segundo em dez, de dois núcleos')
    const usage = a.context.services.metrics!.usage('loja')!
    assert.deepEqual(usage.cpu, { value: 7.5, at: a.state.now })
    assert.deepEqual([(usage.net as Data).value.source, a.context.services.metrics!.usage('nada')], ['container', undefined])
    assert.equal((a.context.services.metrics!.usage('site')!.net as Data).unknown, 'unsupported')
    assert.deepEqual(Object.keys((a.lives.at(-1) as Data).projects).sort(), ['loja', 'otg', 'site'])
  } finally { await a.close() }
})

test('sem ninguém olhando nada vai ao vivo, e a medida continua', async t => {
  const a = await world()
  try {
    a.flags.watched = false
    const time = clock(t)
    a.module.start!()
    await breathe(() => a.context.services.metrics!.now().at)
    for (let i = 0; i < 14; i++) { a.state.now += 5000; time.turn(); await settled() }
    assert.deepEqual(a.lives, [])
    assert.ok(a.context.services.metrics!.now().at > START + 30_000)
    a.flags.watched = true
    a.state.now += 5000; time.turn()
    await breathe(() => a.lives.length)
    assert.equal((a.lives[0] as Data).type, 'machine.live')
    assert.equal('last' in ((a.lives[0] as Data).metrics.net.value ?? {}), false)
  } finally { await a.close() }
})

test('os avisos saem nos limites e mudam com a configuração', async t => {
  const a = await world()
  try {
    const time = clock(t)
    a.module.start!()
    await a.get('machine/units')
    await settled()
    const read = async (state: { ram?: number; swap?: number; disk?: number; load?: number }) => {
      const kb = (percent: number) => 1000 * (100 - percent)
      a.put('proc/meminfo', `MemTotal: 100000 kB\nMemAvailable: ${kb(state.ram ?? 10)} kB\nSwapTotal: 100000 kB\nSwapFree: ${kb(state.swap ?? 0)} kB\n`)
      a.put('proc/loadavg', `0.1 ${state.load ?? 0.1} 0.1 1/1 1`); a.state.disk = { used: state.disk ?? 10, total: 100 }
      a.state.now += 40_000
      const before = a.lives.length
      time.turn()
      await breathe(() => a.lives.length > before)
      await settled()
      return (await a.get('machine')).body.alerts as MachineAlert[]
    }
    const cases: [string, string, number[]][] = [['ram', 'ram', [79, 80, 89, 90]], ['disk', 'disk:/', [79, 80, 89, 90]], ['swap', 'swap', [49, 50, 79, 80]], ['load', 'load', [1.9, 2, 3.9, 4]]]
    for (const [name, id, values] of cases) {
      await read({})
      const levels = []
      for (const value of values) levels.push(level(await read({ [name]: value }), id))
      assert.deepEqual(levels, [undefined, 'warn', 'warn', 'danger'], name)
    }
    await read({})
    assert.equal(level(await read({ ram: 80 }), 'ram'), 'warn')
    assert.equal(level(await read({ ram: 79 }), 'ram'), 'warn', 'perto do limite não fica piscando')
    assert.equal(level(await read({ ram: 70 }), 'ram'), undefined)
    const changed = await a.post({ action: 'configure', limits: { ram: [50, 60] } })
    assert.deepEqual([changed.status, changed.body.machine.limits.ram, changed.body.machine.limits.disk], [200, [50, 60], [80, 90]])
    assert.equal(level((await a.get('machine')).body.alerts, 'ram'), 'danger', 'vale na hora')
    assert.ok(a.told.some(item => item.type === 'machine.alerts') && a.told.some(item => item.type === 'machine'))
    for (const limits of [{ ram: [90, 80] }, { ram: [0, 50] }, { ram: ['1', 2] }, { nada: [1, 2] }, []]) assert.equal((await a.post({ action: 'configure', limits })).status, 400)
  } finally { await a.close() }
})

test('com menos de 10 GB livres o aviso é crítico e diz quanto resta, qualquer que seja a porcentagem; disco pequeno vale pela porcentagem', async t => {
  const a = await world()
  try {
    const time = clock(t), GB = 1024 ** 3
    a.module.start!()
    await a.get('machine/units')
    await settled()
    const read = async (free: number, total: number) => {
      a.state.disk = { used: (total - free) * GB, total: total * GB }; a.state.now += 40_000
      const before = a.lives.length
      time.turn()
      await breathe(() => a.lives.length > before)
      await settled()
      return ((await a.get('machine')).body.alerts as MachineAlert[]).filter(({ id }) => id.endsWith(':/')).map(({ id, level, value }) => [id, level, value])
    }
    assert.deepEqual(await read(10, 45), [], 'dez certos ainda passam')
    assert.deepEqual(await read(9.5, 45), [['space:/', 'danger', '9,5 GB']], 'com 79% usados a porcentagem não diria nada')
    assert.deepEqual(await read(10.1, 45), [['space:/', 'danger', '10,1 GB']], 'perto do limite não fica piscando')
    assert.deepEqual(await read(11, 45), [])
    assert.deepEqual(await read(0, 145), [['space:/', 'danger', '0,0 GB']], 'um aviso só para cada disco')
    assert.deepEqual(await read(12, 145), [['disk:/', 'danger', '92%']])
    assert.deepEqual(await read(5, 20), [], 'um disco de 20 GB com 5 livres está em 75%')
  } finally { await a.close() }
})

test('sem swap o aviso sai sempre, com o conserto, e pode ser dispensado', async () => {
  const a = await world()
  try {
    a.put('proc/meminfo', 'MemTotal: 16384000 kB\nMemAvailable: 8000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n')
    const alerts = async (who = person('admin')) => (await a.get('machine', {}, who)).body.alerts as MachineAlert[]
    const alert = (await alerts()).find(item => item.id === 'no-swap')!
    assert.deepEqual([alert.level, (alert.fix as Data).op], ['warn', 'swap.create'])
    assert.equal((await a.post({ action: 'dismiss-alert', id: 'nada' })).status, 404)
    assert.equal((await a.post({ action: 'dismiss-alert', id: 'no-swap', until: START - 1 })).status, 400)
    const helper = person('dev', { projects: ['loja'], can: [...dev.can, 'machines.manage'] })
    assert.equal((await a.post({ action: 'dismiss-alert', id: 'down:docker:blog-api-1' }, helper)).status, 404, 'o aviso de fora não se dispensa')
    assert.equal((await a.post({ action: 'dismiss-alert', id: 'no-swap', until: START + 1000 })).status, 200)
    assert.equal(level(await alerts(), 'no-swap'), undefined)
    a.state.now += 1000
    assert.equal(level(await alerts(), 'no-swap'), 'warn', 'volta depois do prazo')
  } finally { await a.close() }
  assert.deepEqual([swapSize(32 * 1024 ** 3, 1e12), swapSize(4 * 1024 ** 3, 1e12), swapSize(32 * 1024 ** 3, 30 * 1024 ** 3)], [8192, 2048, 3072])
})

test('nome, papel e endereço escolhidos valem mais que os descobertos', async () => {
  const a = await world()
  try {
    a.module.start!()
    assert.deepEqual([a.context.machine().os.name, a.context.machine().os.version], ['Ubuntu', '24.04'])
    const { body, status } = await a.post({ action: 'configure', name: ' Servidor ', role: 'deploy', address: 'vps.exemplo.com' })
    assert.deepEqual([status, body.machine.name, body.machine.role, body.machine.address], [200, 'Servidor', 'deploy', 'vps.exemplo.com'])
    assert.ok(body.machine.addresses.includes('203.0.113.10'))
    for (const wrong of [{ name: '' }, { role: 'phone' }, { address: 'https://x/y' }, { address: 'a b' }, {}, { name: 'Bom', role: 'nada' }]) assert.equal((await a.post({ action: 'configure', ...wrong })).status, 400, JSON.stringify(wrong))
    assert.equal(a.context.machine().name, 'Servidor', 'o que falhou não gravou metade')
    assert.equal((await a.post({ action: 'configure', address: null })).body.machine.address, '203.0.113.10')
    assert.equal((await a.post({ action: 'configure', name: 'X' }, dev)).status, 403)
  } finally { await a.close() }
})

test('o papel Deploy guardado na própria máquina também só sai com o nome dela e a senha de poucos minutos', async () => {
  const a = await world()
  try {
    a.module.start!()
    await a.post({ action: 'configure', name: 'Servidor', role: 'deploy' })
    const old = person('admin', { confirmedAt: Date.now() - 6 * 60_000 })
    assert.equal((await a.post({ action: 'configure', name: 'Servidor da loja', role: 'deploy' }, old)).status, 200)
    for (const more of [{}, { confirm: 'Servidor' }]) assert.equal((await a.post({ action: 'configure', role: 'dev', ...more })).status, 400)
    const refused = await a.post({ action: 'configure', role: 'dev', confirm: 'Servidor da loja' }, old)
    assert.deepEqual([refused.status, refused.body.fresh, a.context.machine().role], [403, true, 'deploy'])
    assert.equal((await a.post({ action: 'configure', role: 'dev', confirm: 'Servidor da loja' })).body.machine.role, 'dev')
  } finally { await a.close() }
})

test('o espaço diz de quem é e o que dá para liberar, e o de fora vira Outros', async () => {
  const a = await world()
  try {
    assert.deepEqual((await a.get('machine/space')).body, { measuredAt: null, items: [] })
    for (const [path, size] of [['loja/node_modules/x/dist', 3], ['loja/src', 2], ['blog/dist', 4]] as const) { mkdirSync(join(a.work, path), { recursive: true }); writeFileSync(join(a.work, path, 'arquivo'), Buffer.alloc(size * 1024 * 1024, 1)) }
    await a.get('machine/units')
    assert.equal((await a.post({ action: 'measure-space' }, dev)).status, 200)
    await breathe(() => a.told.some(item => item.type === 'projects'))
    const { measuredAt, items } = (await a.get('machine/space')).body as { measuredAt: number; items: SpaceItem[] }, by = (id: string) => items.find(item => item.id === id)!
    assert.equal(measuredAt, a.state.now)
    assert.deepEqual([by('docker-images').bytes, by('docker-images').freeable, by('docker-images').fix], [3e9, 1.5e9, { op: 'space.free', params: { what: ['docker-images'] } }])
    assert.deepEqual([by('docker-cache').bytes, by('docker-cache').freeable, by('docker-volumes').freeable], [500e6, 400e6, 0])
    const MB = 1024 * 1024, shop = by('project:loja')
    assert.ok(shop.bytes >= 5 * MB && shop.bytes < 5.2 * MB && shop.freeable >= 3 * MB && shop.freeable < 3.2 * MB, JSON.stringify(shop))
    assert.ok(items.every(item => !('project' in item)))
    const mine = (await a.get('machine/space', {}, dev)).body.items as SpaceItem[], sum = (list: SpaceItem[]) => list.reduce((all, item) => all + item.bytes, 0)
    assert.equal(sum(mine), sum(items)); assert.deepEqual([mine.at(-1)!.id, mine.at(-1)!.what.text], ['~', 'Outros']); assert.doesNotMatch(JSON.stringify(mine), /blog/)
    assert.equal(a.context.services.metrics!.usage('nada'), undefined)
  } finally { await a.close() }
})
