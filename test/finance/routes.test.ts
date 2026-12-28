import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { energyCost, FINANCE_ROUTES, machineCost, monthCost, monthsOfYear, type Book } from '../../shared/finance.ts'
import { financeModule } from '../../src/finance/index.ts'
import { createFinanceStore, FINANCE } from '../../src/finance/store.ts'
import { migrate, migrationFiles } from '../../src/kanban/migrate.ts'
import type { Data, Reply } from '../../src/common.ts'
import { addUser, folder, world } from '../access/world.ts'
import { closeLater, cluster, database, skip, startPostgres, stopCluster } from '../kanban/support.ts'

await startPostgres()
after(stopCluster)

const ITEM = { name: 'Servidor de exemplo', machine: 'casa', category: 'server', currency: 'BRL', recurrence: 'monthly', start: '2026-01-10', end: null, dueDay: 10, supplier: 'Provedor', note: null, cents: 5000 }
const DEVICE = { name: 'notebook que quero comprar', machine: null, state: 'planned', origin: 'built', date: null, cents: null, currency: 'BRL', supplier: 'Loja', note: 'Com garantia', parts: [{ name: 'Placa', cents: 40_000 }, { name: 'Memória', cents: 25_050 }] }

/** Do dia de hoje para trás: os meses de 2024 já passaram, em qualquer dia em que isto rode. */
const OLD = { ...ITEM, machine: 'outro', start: '2024-01-10' }
const RATE = { machine: 'outro', currency: 'BRL', end: null, from: '2024-01-01', watts: 100, hours: 24, tariff: 10_000 }
const months = (found: Book) => monthsOfYear(2024).map(month => monthCost(found.items[0], month)), power = (found: Book) => monthsOfYear(2024).map(month => energyCost(found.energy[0], month).BRL?.estimated ?? 0)
/** Com hosts.json, para poder remover máquinas. */
async function money(registry?: string) {
  const url = await database(), store = createFinanceStore({ databaseUrl: url })
  await store.open()
  closeLater(() => store.close())
  const a = await world({ databaseUrl: url, registry, options: { modules: [financeModule(store)] } })
  return { ...a, url, store, admin: await a.login() }
}
const book = (answer: Reply) => { assert.equal(answer.status, 200, JSON.stringify(answer.body)); return answer.body as unknown as Book }

test('custo, troca de preço, correção e fim guardam a história em centavos inteiros', { skip }, async () => {
  const a = await money()
  try {
    let found = book(await a.call('POST', '/v1/finance/items', ITEM, a.admin))
    const { id } = found.items[0]
    const { cents: _cents, ...rest } = ITEM
    assert.deepEqual(found.items, [{ ...rest, id, machineName: 'casa', prices: [{ from: '2026-01-10', cents: 5000 }] }])
    await a.call('POST', '/v1/finance/items/' + id + '/prices', { from: '2026-06-01', cents: 7000 }, a.admin)
    found = book(await a.call('POST', '/v1/finance/items/' + id + '/prices', { from: '2026-06-01', cents: 7500 }, a.admin))
    assert.deepEqual(['2026-05', '2026-06'].map(month => monthCost(found.items[0], month)), [5000, 7500])
    found = book(await a.call('PATCH', '/v1/finance/items/' + id, { end: '2026-08-01', note: 'Encerrado' }, a.admin))
    assert.deepEqual(['2026-07', '2026-08'].map(month => monthCost(found.items[0], month)), [7500, 0])
    found = book(await a.call('DELETE', '/v1/finance/items/' + id + '/prices/2026-06-01', undefined, a.admin, { query: { past: '1' } }))
    assert.equal(monthCost(found.items[0], '2026-07'), 5000)
    const only = await a.call('DELETE', '/v1/finance/items/' + id + '/prices/2026-01-10', undefined, a.admin)
    assert.deepEqual([only.status, only.body.error], [409, 'O custo precisa de pelo menos um preço.'])
    for (const bad of [{ cents: 10.5 }, { cents: '5000' }, { cents: -1 }, { currency: 'XYZ' }, { start: '2026-02-30' }, { end: '2025-01-01' }, { dueDay: 32 }, { recurrence: 'weekly' }, { name: ' ' }]) {
      assert.equal((await a.call('POST', '/v1/finance/items', { ...ITEM, ...bad }, a.admin)).status, 400, JSON.stringify(bad))
    }
    assert.equal((await a.call('PATCH', '/v1/finance/items/' + id, { start: '2027-01-01' }, a.admin)).status, 400)
    assert.equal((await a.call('POST', '/v1/finance/items', { ...ITEM, machine: 'nenhuma' }, a.admin)).status, 404)
    assert.deepEqual(book(await a.call('DELETE', '/v1/finance/items/' + id, undefined, a.admin)).items, [])
    assert.equal((await a.call('PATCH', '/v1/finance/items/' + id, { name: 'x' }, a.admin)).status, 404)
  } finally { await a.close() }
})

test('mês que já passou não muda sem um sim: moeda, recorrência, início e o primeiro preço; o vencimento muda só dali em diante', { skip }, async () => {
  const a = await money()
  try {
    const { id } = book(await a.call('POST', '/v1/finance/items', OLD, a.admin)).items[0], path = '/v1/finance/items/' + id
    const before = months(book(await a.call('POST', path + '/prices', { from: '2024-06-15', cents: 9000 }, a.admin)))
    assert.deepEqual(before, [...Array(6).fill(5000), ...Array(6).fill(9000)])
    const due = book(await a.call('PATCH', path, { dueDay: 20 }, a.admin))
    assert.deepEqual([months(due), due.items[0].dueDay, due.items[0].dueBefore?.map(each => each.day)], [before, 20, [10]])
    const refused = [await a.call('DELETE', path + '/prices/2024-01-10', undefined, a.admin)]
    for (const patch of [{ currency: 'USD' }, { recurrence: 'yearly' }, { start: '2024-03-10' }]) refused.push(await a.call('PATCH', path, patch, a.admin))
    for (const { status, body } of refused) assert.deepEqual([status, body.past], [409, true])
    const same = book(await a.call('GET', '/v1/finance', undefined, a.admin))
    assert.deepEqual([months(same), same.items[0].currency], [before, 'BRL'])
    // O sim fica no registro.
    assert.deepEqual(months(book(await a.call('DELETE', path + '/prices/2024-01-10', undefined, a.admin, { query: { past: '1' } }))), Array(12).fill(9000))
    assert.equal(book(await a.call('PATCH', path, { currency: 'USD', past: true }, a.admin)).items[0].currency, 'USD')
    assert.deepEqual((await a.lines()).filter(line => line.params?.past).map(line => line.action), ['DELETE finance/prices', 'PATCH finance/items'])
  } finally { await a.close() }
})

test('aparelho planejado vira a máquina sem digitar de novo; grátis não guarda valor; uma compra por máquina', { skip }, async () => {
  const a = await money()
  try {
    const planned = book(await a.call('POST', '/v1/finance/devices', DEVICE, a.admin)).devices[0]
    assert.equal((await a.call('PATCH', '/v1/finance/devices/' + planned.id, { machine: 'casa' }, a.admin)).status, 400)
    const [linked] = book(await a.call('PATCH', '/v1/finance/devices/' + planned.id, { machine: 'casa', state: 'owned', date: '2026-05-02' }, a.admin)).devices
    assert.deepEqual(linked, { ...planned, machine: 'casa', machineName: 'casa', state: 'owned', date: '2026-05-02' })
    const twice = await a.call('POST', '/v1/finance/devices', { ...DEVICE, machine: 'casa', state: 'owned' }, a.admin)
    assert.deepEqual([twice.status, twice.body.error], [409, 'Esta máquina já tem a compra informada. Mude a que existe.'])
    const [free] = book(await a.call('PATCH', '/v1/finance/devices/' + planned.id, { origin: 'free' }, a.admin)).devices
    assert.deepEqual([free.origin, free.cents, free.parts], ['free', null, []])
    const all = book(await a.call('GET', '/v1/finance', undefined, a.admin))
    assert.deepEqual([machineCost(all, 'casa', '2026-06-01').informed, machineCost(all, 'outro', '2026-06-01').informed], [true, false])
  } finally { await a.close() }
})

test('energia e cotação: a tarifa nova vale da data em diante e a cotação leva a data de quem informou', { skip }, async () => {
  const a = await money()
  try {
    const rate = { machine: 'casa', currency: 'BRL', end: null, from: '2026-01-01', watts: 65, hours: 8, tariff: 9234 }
    await a.call('POST', '/v1/finance/energy', rate, a.admin)
    const found = book(await a.call('POST', '/v1/finance/energy', { ...rate, from: '2026-05-01', tariff: 9900 }, a.admin))
    assert.deepEqual(found.energy[0].rates.map(item => [item.from, item.tariff]), [['2026-01-01', 9234], ['2026-05-01', 9900]])
    assert.equal((await a.call('POST', '/v1/finance/energy', { ...rate, tariff: 0.92 }, a.admin)).status, 400)
    const settings = { base: 'USD', quotes: [{ currency: 'BRL', micros: 184_000, date: '2026-05-01' }] }
    assert.deepEqual(book(await a.call('PATCH', '/v1/finance/settings', settings, a.admin)).settings, settings)
    assert.equal((await a.call('PATCH', '/v1/finance/settings', { quotes: [...settings.quotes, ...settings.quotes] }, a.admin)).status, 400)
    assert.deepEqual(book(await a.call('DELETE', '/v1/finance/energy/casa', undefined, a.admin)).energy, [])
    // Encerrada, religada meses depois e com a moeda trocada: nada do que passou muda.
    const first = power(book(await a.call('POST', '/v1/finance/energy', { ...RATE, end: '2024-03-31' }, a.admin)))
    assert.deepEqual(first, [7440, 6960, 7440, ...Array(9).fill(0)])
    assert.deepEqual(power(book(await a.call('POST', '/v1/finance/energy', { ...RATE, from: '2024-09-01' }, a.admin))), [...first.slice(0, 8), 7200, 7440, 7200, 7440])
    const dollars = book(await a.call('POST', '/v1/finance/energy', { ...RATE, from: '2024-12-01', currency: 'USD' }, a.admin))
    assert.deepEqual([power(dollars), energyCost(dollars.energy[0], '2024-12')], [[...first.slice(0, 8), 7200, 7440, 7200, 0], { USD: { cents: 0, estimated: 7440 } }])
    assert.equal((await a.call('POST', '/v1/finance/energy', { ...RATE, end: '2023-12-31' }, a.admin)).status, 400)
  } finally { await a.close() }
})

test('a migration leva a energia guardada para os períodos, mesmo aplicada por quem não é superusuário', { skip }, async () => {
  const url = await database(), { default: pg } = await import('pg'), client = new pg.Client({ connectionString: url }), role = 'dono_' + Math.random().toString(36).slice(2)
  await client.connect()
  try {
    const files = migrationFiles(new URL('../../src/finance/migrations/', import.meta.url)), tenant = '00000000-0000-4000-8000-000000000001'
    await client.query(`create role ${role} nologin; do $$ begin execute format('grant create on database %I to ${role}', current_database()); end $$; set role ${role}`)
    await migrate(client, files.slice(0, 1), FINANCE)
    await client.query("select set_config('app.tenant_id', $1, false)", [tenant])
    await client.query("insert into finance.energy (tenant_id, machine, currency, ends_on) values ($1, 'casa', 'USD', '2024-03-31')", [tenant])
    await client.query("insert into finance.energy_rates (tenant_id, machine, valid_from, watts, hours, tariff) values ($1, 'casa', '2024-01-01', 100, 24, 10000), ($1, 'casa', '2024-05-01', 100, 24, 20000)", [tenant])
    await client.query("select set_config('app.tenant_id', '', false)")
    assert.deepEqual(await migrate(client, files, FINANCE), files.slice(1).map(item => item.name))
    assert.deepEqual((await client.query('select 1 from finance.energy_rates')).rows, [])
    await client.query('reset role')
    const store = createFinanceStore({ databaseUrl: url })
    await store.open()
    const [found] = (await store.book()).energy
    await store.close()
    assert.deepEqual(found.rates.map(item => [item.from, item.end, item.currency]), [['2024-01-01', '2024-03-31', 'USD'], ['2024-05-01', '2024-03-31', 'USD']])
    assert.deepEqual(monthsOfYear(2024).map(month => energyCost(found, month).USD?.estimated ?? 0), [7440, 6960, 7440, ...Array(9).fill(0)])
  } finally { await client.query('reset role').catch(() => {}); await client.query(`drop schema finance cascade; drop owned by ${role}; drop role ${role}`).catch(() => {}); await client.end() }
})

test('remover a máquina não apaga o que ela custou, e o custo ainda pode ser encerrado', { skip }, async () => {
  const url = await database(), store = createFinanceStore({ databaseUrl: url })
  await store.open()
  closeLater(() => store.close())
  const saved = folder(), a = await world({ databaseUrl: url, registry: saved.file('hosts.json'), options: { modules: [financeModule(store)] } })
  try {
    const admin = await a.login()
    await a.call('POST', '/v1/finance/devices', { ...DEVICE, machine: 'outro', state: 'owned' }, admin)
    const { id } = book(await a.call('POST', '/v1/finance/items', { ...ITEM, machine: 'outro' }, admin)).items[0]
    await a.call('POST', '/v1/finance/energy', RATE, admin)
    await a.elevate(admin)
    assert.equal((await a.call('DELETE', '/v1/machines/outro', undefined, admin)).status, 200)
    assert.equal(a.machines.get('outro'), undefined)
    const found = book(await a.call('PATCH', '/v1/finance/items/' + id, { machine: 'outro', end: '2026-09-01' }, admin))
    assert.deepEqual([found.items[0].machine, found.items[0].machineName, found.items[0].end, found.devices[0].machine], ['outro', 'outro', '2026-09-01', 'outro'])
    assert.deepEqual([found.items[0].away, found.devices[0].away, found.energy[0].away], ['removed', 'removed', 'removed'])
    assert.equal((await a.call('POST', '/v1/finance/items', { ...ITEM, machine: 'outro' }, admin)).status, 404)
    // A energia também se encerra, e o que ela já contou fica.
    const [ended] = book(await a.call('POST', '/v1/finance/energy', { ...RATE, end: '2024-06-30' }, admin)).energy
    assert.deepEqual([ended.machineName, energyCost(ended, '2024-06'), energyCost(ended, '2030-12')], ['outro', { BRL: { cents: 0, estimated: 7200 } }, {}])
    await a.call('DELETE', '/v1/finance/energy/outro', undefined, admin)
    assert.equal((await a.call('POST', '/v1/finance/energy', RATE, admin)).status, 404)
  } finally { await a.close(); saved.remove() }
})

test('máquina fora do alcance vira "Outros", sem nome, e não se muda; o acesso dado fica no registro', { skip }, async () => {
  const a = await money()
  try {
    const eva = await addUser(a.directory!, 'sales', { name: 'Eva', grants: [{ machine: 'casa' }] })
    await a.call('POST', '/v1/finance/items', { ...ITEM, name: 'Custo do outro', machine: 'outro', supplier: 'Secreto' }, a.admin)
    await a.call('POST', '/v1/finance/devices', { ...DEVICE, name: 'outro', machine: 'outro', state: 'owned' }, a.admin)
    await a.call('POST', '/v1/finance/energy', RATE, a.admin)
    const all = book(await a.call('POST', '/v1/finance/items', ITEM, a.admin)), hidden = all.items.find(item => item.machine === 'outro')!
    await a.elevate(a.admin)
    for (const level of ['view', 'manage']) assert.equal((await a.call('PATCH', '/v1/finance/access/' + eva, { level }, a.admin)).status, 200)
    const sales = await a.enter('eva'), seen = book(await a.call('GET', '/v1/finance', undefined, sales))
    assert.doesNotMatch(JSON.stringify(seen), /outro|Secreto|Placa/)
    assert.deepEqual(seen.items.map(item => [item.name, item.machine, item.machineName, item.prices[0].cents]).sort(), [['Outros', '*', 'Outros', 5000], [ITEM.name, 'casa', 'casa', 5000]])
    assert.deepEqual([seen.devices[0].name, seen.devices[0].cents, seen.energy[0].machineName], ['Outros', 65_050, 'Outros'])
    const path = '/v1/finance/items/' + hidden.id
    const tries = [['PATCH', path, { name: 'x' }], ['DELETE', path], ['POST', path + '/prices', { from: '2026-02-01', cents: 1 }], ['DELETE', path + '/prices/2026-01-10'], ['PATCH', '/v1/finance/devices/' + all.devices[0].id, { name: 'x' }], ['DELETE', '/v1/finance/devices/' + all.devices[0].id], ['POST', '/v1/finance/energy', RATE], ['DELETE', '/v1/finance/energy/outro']] as [string, string, Data?][]
    for (const [method, to, body] of tries) assert.equal((await a.call(method, to, body, sales)).status, 404, method + ' ' + to)
    assert.deepEqual(book(await a.call('GET', '/v1/finance', undefined, a.admin)), all)
    assert.equal((await a.call('PATCH', '/v1/finance/access/' + eva, { level: 'none' }, a.admin)).status, 200)
    assert.deepEqual((await a.lines()).filter(line => line.action === 'finance/access').map(line => [line.target, line.params, line.result]), ['view', 'manage', 'none'].map(level => ['Eva', { level }, 'ok']))
  } finally { await a.close() }
})

/** Uma chamada de cada rota, com um corpo que seria aceito. */
const everyRoute = (item: string, device: string, user: string): Record<string, [string, Data?]> => ({
  'GET finance': ['finance'], 'POST finance/items': ['finance/items', ITEM], 'PATCH finance/items/:id': ['finance/items/' + item, { name: 'Outro' }],
  'POST finance/items/:id/prices': ['finance/items/' + item + '/prices', { from: '2026-02-01', cents: 1 }], 'DELETE finance/items/:id/prices/:from': ['finance/items/' + item + '/prices/2026-01-10'],
  'DELETE finance/items/:id': ['finance/items/' + item], 'POST finance/devices': ['finance/devices', DEVICE], 'PATCH finance/devices/:id': ['finance/devices/' + device, { name: 'Outro' }],
  'DELETE finance/devices/:id': ['finance/devices/' + device], 'POST finance/energy': ['finance/energy', { machine: 'casa', currency: 'BRL', from: '2026-01-01', watts: 1, hours: 1, tariff: 1 }],
  'DELETE finance/energy/:machine': ['finance/energy/casa'], 'PATCH finance/settings': ['finance/settings', { base: 'USD' }], 'PATCH finance/access/:id': ['finance/access/' + user, { level: 'manage' }],
  'GET finance/access': ['finance/access'], 'POST finance/sources': ['finance/sources', { machine: 'casa', from: '2099-01', source: 'measured' }], 'PATCH finance/clouds/:id': ['finance/clouds/nenhuma', { explorer: true }],
})

test('sem permissão nenhuma rota responde valor; ver não muda; só o administrador decide quem entra', { skip }, async () => {
  const a = await money()
  try {
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}] })
    const eva = await addUser(a.directory!, 'sales', { name: 'Eva', grants: [{}] })
    const item = book(await a.call('POST', '/v1/finance/items', ITEM, a.admin)).items[0].id, device = book(await a.call('POST', '/v1/finance/devices', DEVICE, a.admin)).devices[0].id
    const routes = everyRoute(item, device, eva), dev = await a.enter('davi'), sales = await a.enter('eva')
    assert.deepEqual(Object.keys(routes).sort(), Object.keys(FINANCE_ROUTES).sort())
    await a.elevate(dev); await a.elevate(sales)
    const tries = async (token: string) => Object.fromEntries(await Promise.all(Object.entries(routes).map(async ([key, [path, body]]) => [key, await a.call(key.split(' ')[0], '/v1/' + path, body, token)] as const)))
    for (const [key, answer] of Object.entries(await tries(dev))) {
      if (key === 'GET finance/access') { assert.deepEqual(answer.body, { view: false, manage: false, ready: true }); continue }
      assert.equal(answer.status, 403, key)
      assert.doesNotMatch(JSON.stringify(answer.body), /cents|5000|Servidor/, key)
    }
    for (const [key, answer] of Object.entries(await tries(''))) assert.equal(answer.status, 401, key)

    // Dar acesso pede a senha; quem só vê continua sem mudar nada, nem o próprio acesso.
    const give = (level: string) => a.call('PATCH', '/v1/finance/access/' + eva, { level }, a.admin)
    assert.equal((await give('view')).body.elevate, true)
    await a.elevate(a.admin)
    assert.deepEqual((await give('view')).body.people.map((person: Data) => [person.name, person.level]), [['Davi', 'none'], ['Eva', 'view']])
    for (const [key, answer] of Object.entries(await tries(sales))) assert.equal(answer.status, key.startsWith('GET') ? 200 : 403, key)
    assert.equal((await a.call('GET', '/v1/finance/access', undefined, sales)).body.people, undefined)

    await give('manage')
    assert.equal((await a.call('PATCH', '/v1/finance/items/' + item, { name: 'Novo nome' }, sales)).status, 200)
    assert.equal((await a.call('PATCH', '/v1/finance/access/' + eva, { level: 'manage' }, sales)).status, 403)
    await give('none')
    assert.equal((await a.call('GET', '/v1/finance', undefined, sales)).status, 403)
  } finally { await a.close() }
})

test('cada mudança tem uma linha no registro, com o nome e sem valor nenhum', { skip }, async () => {
  const a = await money()
  try {
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}] })
    const { id } = book(await a.call('POST', '/v1/finance/items', { ...ITEM, cents: 123_457 }, a.admin)).items[0]
    await a.call('POST', '/v1/finance/items/' + id + '/prices', { from: '2026-06-01', cents: 765_431 }, a.admin)
    await a.call('GET', '/v1/finance', undefined, a.admin)
    await a.call('POST', '/v1/finance/items', ITEM, await a.enter('davi'))
    await a.call('DELETE', '/v1/finance/items/' + id, undefined, a.admin)
    const lines = (await a.lines()).filter(line => line.action.includes('finance'))
    assert.deepEqual(lines.map(line => [line.action, line.user_name, line.target, line.machine, line.result]), [
      ['finance/items', 'Administrador', ITEM.name, 'casa', 'ok'], ['finance/prices', 'Administrador', ITEM.name, 'casa', 'ok'],
      ['finance/items', 'Davi', ITEM.name, null, 'denied'], ['DELETE finance/items', 'Administrador', ITEM.name, 'casa', 'ok']])
    assert.doesNotMatch(JSON.stringify(lines), /123457|765431|5000/)
  } finally { await a.close() }
})

test('uma instalação não vê os custos de outra, e a migration não roda duas vezes', { skip }, async () => {
  const url = await database(), one = createFinanceStore({ databaseUrl: url }), other = createFinanceStore({ databaseUrl: url, tenantId: '00000000-0000-4000-8000-000000000002' })
  await Promise.all([one.open(), other.open()])
  closeLater(async () => { await one.close(); await other.close() })
  const id = await one.addItem({ ...ITEM, machineName: 'casa' } as Parameters<typeof one.addItem>[0])
  await one.setLevel(id, 'view')
  assert.equal((await one.book()).items.length, 1)
  assert.deepEqual([(await other.book()).items, await other.levelOf(id)], [[], 'none'])
  await assert.rejects(other.changeItem(id, { name: 'invadido' }), /não existe mais/)
  await assert.rejects(other.removeItem(id), /não existe mais/)
  // Mesmo uma consulta que esquece o filtro só alcança a própria instalação.
  assert.deepEqual(await other.transaction(query => query('select id from finance.items where $1::uuid is not null')), [])
  await assert.rejects(other.transaction(query => query("insert into finance.settings (tenant_id, base) select '00000000-0000-4000-8000-000000000001', 'USD' where $1::uuid is not null")), /row-level security/)
})

test('sem banco o Financeiro se explica, e com o banco fora não responde total nenhum', { skip }, async () => {
  const none = await world({ accounts: false, options: { modules: [financeModule()] } })
  try {
    const token = await none.login()
    assert.deepEqual((await none.call('GET', '/v1/finance/access', undefined, token)).body, { view: true, manage: true, ready: false })
    const answer = await none.call('GET', '/v1/finance', undefined, token)
    assert.deepEqual([answer.status, answer.body.error], [422, 'O Financeiro fica no Postgres. Configure o banco do intermediador para usar isto.'])
  } finally { await none.close() }
  const store = createFinanceStore({ databaseUrl: cluster.url('nenhum') })
  await assert.rejects(store.open())
  await assert.rejects(store.book(), (error: Data) => error.status === 503)
})
