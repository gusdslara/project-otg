import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { compareMonth, machineCost, monthTotals, type Book } from '../../shared/finance.ts'
import { centsIn, centsOf, exact } from '../../src/cloud/amount.ts'
import { createAzure } from '../../src/cloud/azure.ts'
import { cloudTiming } from '../../src/cloud/caller.ts'
import { costClock, nextMonth, periodOf } from '../../src/cloud/costs.ts'
import type { CostRow } from '../../src/cloud/driver.ts'
import { createEc2 } from '../../src/cloud/ec2.ts'
import { createGoogle } from '../../src/cloud/google.ts'
import { createHostinger } from '../../src/cloud/hostinger.ts'
import { createLightsail } from '../../src/cloud/lightsail.ts'
import { createMagalu } from '../../src/cloud/magalu.ts'
import type { Data } from '../../src/common.ts'
import { financeModule } from '../../src/finance/index.ts'
import { createFinanceStore } from '../../src/finance/store.ts'
import { addUser, folder } from '../access/world.ts'
import { database, skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { speakAzure } from './azure-fake.ts'
import { fakeCloud, KEYS, sample, secretsOf } from './fake.ts'
import { speakGoogle } from './google-fake.ts'
import { cloudWorld, quickClock, written, type CloudWorld } from './support.ts'

await startPostgres()
const cloud = await fakeCloud(), azure = speakAzure(cloud), clock = quickClock(), at = (day: string) => { costClock.now = () => Date.parse(day + 'T12:00:00Z') }
speakGoogle(cloud)
cloud.use()
const PERIOD = periodOf('2026-12', '2026-12-27'), first = { bill: azure.bill, aws: cloud.billed.aws }
beforeEach(() => { at('2026-12-27'); cloud.machines.length = 0; cloud.requests.length = 0; cloud.settings.denied.clear(); Object.assign(cloud.billed, { pageSize: 1000, stops: Infinity, magalu: undefined, aws: first.aws }); Object.assign(azure, { bill: first.bill, more: undefined, bills: 0, next: undefined }) })
after(async () => { clock.restore(); await cloud.close(); await stopCluster() })
const sums = (rows: CostRow[]) => { const all = new Map<string, bigint>(); for (const row of rows) { const key = (row.uid ?? '-') + ' ' + row.currency; all.set(key, (all.get(key) ?? 0n) + exact(row.amount)) } return Object.fromEntries([...all].map(([key, sum]) => [key, centsOf(sum)])) }

test('texto com quinze casas vira centavos sem ponto flutuante, e só se arredonda no fim', () => {
  assert.deepEqual(['7.232547974400000', '11.4803300457', '0.005', '0.004999999999999', '-0.005', '1.2E-7', '1e2', 37.218604, 1e-7, '-3', '999999999.994'].map(centsIn), [723, 1148, 1, 0, -1, 0, 10_000, 3722, 0, -300, 99_999_999_999])
  // Each of these alone is zero cents, and the ten together are not. And 0.1 + 0.2 is 0.3.
  assert.equal(centsOf(Array.from({ length: 10 }, () => exact('0.004')).reduce((a, b) => a + b)), 4)
  assert.equal(exact('0.1') + exact('0.2'), exact('0.3'))
  assert.ok(Object.is(centsIn('-0.001'), 0))
  for (const wrong of ['', 'abc', '1,50', '1.2.3', null, undefined, {}, NaN, Infinity, '0x10']) assert.throws(() => centsIn(wrong), { problem: 'unreachable' }, String(wrong))
})

test('um mês por dia: o corrente, e duas vezes o anterior depois que ele acaba', () => {
  const read = (month: string, day: string, closed = false) => ({ month, day, closed })
  assert.deepEqual(nextMonth([], '2026-12-27'), { month: '2026-12', closed: false })
  assert.deepEqual(nextMonth([read('2026-12', '2026-12-27')], '2026-12-28'), { month: '2026-11', closed: true })
  const before = read('2026-11', '2026-12-28', true)
  assert.deepEqual(nextMonth([before, read('2026-12', '2026-12-27')], '2026-12-29'), { month: '2026-12', closed: false })
  const december = [before, read('2026-12', '2026-12-31')]
  assert.deepEqual(nextMonth(december, '2027-01-01'), { month: '2026-12', closed: false })
  assert.deepEqual(nextMonth([before, read('2026-12', '2027-01-01')], '2027-01-02'), { month: '2027-01', closed: false })
  assert.deepEqual(nextMonth([before, read('2026-12', '2027-01-01'), read('2027-01', '2027-01-04')], '2027-01-05'), { month: '2026-12', closed: true })
  assert.deepEqual([periodOf('2026-12', '2026-12-27'), periodOf('2027-01', '2027-01-01'), periodOf('2026-02', '2026-03-05')].map(({ from, to }) => [from, to]), [['2026-12-01', '2026-12-26'], ['2027-01-01', '2027-01-01'], ['2026-02-01', '2026-02-28']])
})

test('mês que ficou para trás é lido quando a consulta volta, e o que não se lê não segura o corrente nem os outros', () => {
  const read = (month: string, day: string, closed = false) => ({ month, day, closed })
  // December stayed with what it had on the 27th, and January was never read.
  let reads = [read('2026-12', '2026-12-27')]
  const asked = ['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-05', '2027-02-06'].map(day => { const next = nextMonth(reads, day); reads = [...reads.filter(item => item.month !== next.month), { ...next, day }]; return next.month + (next.closed ? ' fecha' : '') })
  assert.deepEqual(asked, ['2026-12 fecha', '2027-01', '2027-02', '2027-01 fecha', '2027-02'])
  // One that never answers: a day for it, and the next for the current one. Another that is also behind goes before it.
  const january = [read('2027-01', '2027-01-01')]
  assert.equal(nextMonth(january, '2027-01-02').month, '2026-12')
  assert.equal(nextMonth(january, '2027-01-03', { last: '2026-12', failed: { '2026-12': '2027-01-02' } }).month, '2027-01')
  assert.equal(nextMonth(january, '2027-01-04', { last: '2027-01', failed: { '2026-12': '2027-01-02' } }).month, '2026-12')
  const both = [read('2026-10', '2026-10-20'), read('2026-11', '2026-11-20'), read('2026-12', '2026-12-20')]
  assert.equal(nextMonth(both, '2026-12-21', { last: '2026-12', failed: { '2026-10': '2026-12-19' } }).month, '2026-11')
  // What is more than a year behind is not asked for any more.
  assert.equal(nextMonth([read('2024-01', '2024-01-20')], '2026-12-27').month, '2025-12')
})

test('a espera pedida ao ler o gasto é só do gasto: a máquina continua a ser lida e ligada; a pedida em outra leitura é de tudo', async () => {
  const wait = { status: 429, headers: { 'retry-after': '1800' }, body: {} }, many = { problem: 'too-many' }
  const ec2 = cloud.add({ provider: 'aws-ec2', region: 'sa-east-1', state: 'stopped' }), light = cloud.add({ provider: 'aws-lightsail', name: 'vps-dev', state: 'stopped' }), magalu = cloud.add({ provider: 'magalu', state: 'stopped' })
  for (const [one, ref, match] of [
    [createEc2(() => ({ ...KEYS.aws, regions: 'sa-east-1' })), 'sa-east-1/' + ec2.id, /^ce /], [createLightsail(() => ({ ...KEYS.aws, regions: 'us-east-1' })), 'us-east-1/vps-dev', /GetCostEstimate/], [createMagalu(() => ({ ...KEYS.magalu })), 'br-se1/' + magalu.id, /consumption/],
  ] as const) {
    cloud.fail(match, wait, 1)
    await assert.rejects(one.costs!(PERIOD, [ref]), many)
    const before = cloud.sent(match)
    await assert.rejects(one.costs!(PERIOD, [ref]), many)
    assert.equal(cloud.sent(match), before, 'o gasto espera')
    assert.equal((await one.act(ref, 'start', 'x')).already, undefined, String(match))
    cloud.fail(/DescribeInstances|GetInstance$|GET .*instances/, wait, 1)
    await assert.rejects(one.get(ref), many)
    await assert.rejects(one.act(ref, 'stop', 'x'), many)
  }
  assert.ok([ec2, light, magalu].every(machine => cloud.sent(/start/i) && machine.moving))
})

test('Azure: disco, rede e IP entram na máquina deles, o resto é da conta, e a página seguinte só vem da Azure', async () => {
  const vm = cloud.add({ provider: 'azure', name: 'vps-dev' }), one = createAzure(() => ({ ...KEYS.azure })), id = '/SUBSCRIPTIONS/' + KEYS.azure.subscription + '/resourcegroups/RG-otg/providers/'
  // By the name of the columns, which come in another order here.
  azure.bill = { properties: { nextLink: cloud.url + '/azure/subscriptions/' + KEYS.azure.subscription + '/resourceGroups/rg-otg/providers/Microsoft.CostManagement/query?api-version=2026-06-01&$skiptoken=2', columns: [{ name: 'Currency' }, { name: 'ResourceId' }, { name: 'PreTaxCost' }], rows: [['BRL', id + 'Microsoft.Compute/virtualMachines/VPS-DEV', 37.218604], ['BRL', id + 'microsoft.compute/disks/vps-dev_os', 6.01]] } }
  azure.more = { properties: { nextLink: null, columns: [{ name: 'PreTaxCost' }, { name: 'ResourceId' }, { name: 'Currency' }], rows: [[1.5, id + 'microsoft.network/publicipaddresses/ip-' + vm.id.slice(0, 8), 'BRL'], [9.99, id + 'microsoft.storage/storageaccounts/outra', 'BRL'], [-4.5, '', 'BRL']] } }
  const { source, rows } = await one.costs!(PERIOD, [])
  assert.deepEqual([source, sums(rows), azure.bills], ['azure-cost-management', { [vm.id + ' BRL']: 4473, '- BRL': 549 }, 2])
  const [asked] = cloud.requests.filter(item => item.path.endsWith('/Microsoft.CostManagement/query'))
  assert.deepEqual([asked!.method, asked!.body.timePeriod, asked!.body.dataset], ['POST', { from: '2026-12-01T00:00:00Z', to: '2026-12-26T23:59:59Z' }, sample('azure-custo-pedido.json').dataset])
  Object.assign((azure.bill as Data).properties, { nextLink: 'https://management.azure.com.outro-lugar.exemplo.com/subscriptions' })
  await assert.rejects(one.costs!(PERIOD, []), { said: 'A lista continua num endereço que não é da Azure.' })
  azure.bill = { properties: { columns: [{ name: 'Outra' }], rows: [[1]] } }
  await assert.rejects(one.costs!(PERIOD, []), { problem: 'unreachable' })
})

test('EC2: a etiqueta diz de quem é, e o que não a tem fica na conta; cada página é pedida uma vez só', async () => {
  const vm = cloud.add({ provider: 'aws-ec2', region: 'sa-east-1', tags: { otg: 'sim', 'otg-maquina': 'vps-dev' } }), one = createEc2(() => ({ ...KEYS.aws, regions: 'sa-east-1' }))
  cloud.billed.pageSize = 1
  const { rows } = await one.costs!(PERIOD, [])
  assert.deepEqual([sums(rows), cloud.sent(/^ce /)], [{ [vm.id + ' USD']: 1148, '- USD': 213 }, 2])
  const [{ body }] = cloud.requests.filter(item => item.key === 'ce GetCostAndUsage') as unknown as [Data]
  assert.deepEqual([body.TimePeriod, body.GroupBy[0]], [{ Start: '2026-12-01', End: '2026-12-27' }, sample('ce-pedido.json').GroupBy[0]])
  // The same tag in two machines: nothing is divided by guess.
  cloud.add({ provider: 'aws-ec2', region: 'sa-east-1', tags: { 'otg-maquina': 'vps-dev' } })
  assert.deepEqual(sums((await one.costs!(PERIOD, [])).rows), { '- USD': 1361 })
  // Each try would be charged.
  cloud.requests.length = 0
  const end = cloud.fail(/^ce /)
  await assert.rejects(one.costs!(PERIOD, []), { problem: 'unreachable' })
  end()
  assert.equal(cloud.sent(/^ce /), 1)
})

test('Magalu: todas as páginas ou nada, com crédito negativo; o preço de lista vem pelo código, e nunca pelo tamanho', async () => {
  const vm = cloud.add({ provider: 'magalu' }), one = createMagalu(() => ({ ...KEYS.magalu }))
  cloud.billed.magalu = [{ ResourceId: vm.id }, { ResourceId: vm.id, BilledCost: '7.232547974400000' }, { ResourceId: vm.id, BilledCost: '-1.000000000000000', ChargeCategory: 'Credit' }, { ServiceCategory: 'Storage', BilledCost: '2.345000000000000' }]
  cloud.billed.pageSize = 3
  assert.deepEqual([sums((await one.costs!(PERIOD, [])).rows), cloud.sent(/consumption/)], [{ [vm.id + ' BRL']: 1347, '- BRL': 235 }, 2])
  const first = one.costs!(PERIOD, []), end = cloud.fail(/consumption/, { body: { results: [], meta: { page: { total: 4 } } } })
  await assert.rejects(first, { problem: 'unreachable' })
  end()
  assert.deepEqual(await one.prices!(), [{ uid: vm.id, kind: 'list', currency: 'BRL', cents: 21_999 }])
  cloud.fail(/machine-types/, { body: { machine_types: [{ ...sample('magalu-tipos.json').machine_types[0], sku: 'OUTRO' }], meta: { page: { total: 1 } } } }, 1)
  assert.deepEqual(await one.prices!(), [])
})

test('Lightsail: a estimativa de cada máquina e o preço do plano, também de um que não se vende mais', async () => {
  const vm = cloud.add({ provider: 'aws-lightsail', name: 'vps-dev' }), one = createLightsail(() => ({ ...KEYS.aws, regions: 'us-east-1' }))
  const { rows } = await one.costs!(PERIOD, ['us-east-1/vps-dev'])
  assert.deepEqual([sums(rows), await one.prices!()], [{ [vm.id + ' USD']: 346 }, [{ uid: vm.id, kind: 'plan', currency: 'USD', cents: 700 }]])
  // The same number for the two services of Amazon: they are one bill.
  assert.equal(rows[0]!.whose, (await createEc2(() => ({ ...KEYS.aws, regions: 'sa-east-1' })).costs!(PERIOD, [])).rows[0]!.whose)
})

test('Hostinger: sugestão com a renovação ao lado; unidade desconhecida não gera mensal inventado; o Google não informa', async () => {
  const vm = cloud.add({ provider: 'hostinger' }), one = createHostinger(() => ({ ...KEYS.hostinger })).driver, [plan] = sample('hostinger-assinaturas.json') as Data[]
  const priced = async (more: Data) => { const end = cloud.fail(/subscriptions/, { body: [{ ...plan, ...more }] }, 1); const found = await one.prices!(); end(); return found }
  assert.deepEqual(await priced({}), [{ uid: vm.id, kind: 'plan', currency: 'BRL', cents: 5999, renewal: 9999, renews: '2027-01-05' }])
  assert.deepEqual(await priced({ billing_period_unit: 'year', total_price: 71_988, renewal_price: 71_988, is_auto_renewed: false }), [{ uid: vm.id, kind: 'plan', currency: 'BRL', cents: 5999 }])
  for (const more of [{ billing_period_unit: 'day' }, { billing_period_unit: 'quinzena' }, { billing_period_unit: 'constructor' }, { billing_period: 0 }, { billing_period: null }, { total_price: '59.99' }, { status: 'cancelled' }, { id: 'outra' }]) assert.deepEqual(await priced(more), [], JSON.stringify(more))
  assert.deepEqual([one.costs, createGoogle(() => ({})).costs, createGoogle(() => ({})).prices], [undefined, undefined, undefined])
})

// ---------- the relay ----------

const ITEM = { name: 'Servidor', machine: 'casa', category: 'server', currency: 'BRL', recurrence: 'monthly', start: '2026-01-10', end: null, dueDay: 10, supplier: null, note: null, cents: 5000 }
type Money = CloudWorld & { url: string; book(token?: string): Promise<Book>; must(method: string, path: string, body?: Data, token?: string): Promise<Data>; link(provider: string, secret: Data, ref: string, uid: string, machine?: string): Promise<string> }
/** A relay with the finances, over a database that may be of another one that is also up. */
async function money(url?: string, dir = folder()): Promise<Money> {
  const databaseUrl = url ?? await database(), store = createFinanceStore({ databaseUrl })
  await store.open()
  const a = await cloudWorld({ databaseUrl, options: { stateDir: dir.path, modules: [financeModule(store)] } })
  const must = async (method: string, path: string, body?: Data, token?: string) => { const answer = await a.send(method, path, body, token); assert.ok(answer.status < 300, path + ' ' + JSON.stringify(answer.body)); return answer.body as Data }
  return { ...a, url: databaseUrl, must, book: async token => await must('GET', 'finance', undefined, token) as Book,
    async link(provider, secret, ref, uid, machine = 'casa') {
      const { account } = await must('POST', 'cloud/accounts', { provider, name: 'Conta ' + provider, secret })
      await must('POST', 'machines/' + machine + '/cloud', { action: 'link', account: account.id, ref, uid })
      return account.id
    },
    async close() { await a.close(); await store.close(); dir.remove() } }
}
const measuredIn = (book: Book, month = '2026-12') => (book.measured ?? []).filter(row => row.month === month).map(row => [row.machine, row.cents])
/** The parts of an answer are read side by side, so the one that shows the end may have the values from just before it. The next one has them all. */
const seen = async (a: Money, test_: (book: Book) => unknown, token?: string) => { await until(async () => test_(await a.book(token)), 'o gasto medido chegar', 20_000); return a.book(token) }

test('abrir a tela dez vezes faz uma consulta por dia por conta, também com dois intermediadores e depois de reiniciar', { skip }, async () => {
  const dir = folder(), vm = cloud.add({ provider: 'magalu' }), a = await money(undefined, dir)
  let b: Money | undefined
  try {
    await a.link('magalu', { ...KEYS.magalu }, 'br-se1/' + vm.id, vm.id)
    const book = await seen(a, found => found.measured?.length)
    assert.deepEqual([measuredIn(book), book.measured![0]!.until, book.measured![0]!.machineName, book.clouds![0]!.state], [[['casa', 723]], '2026-12-26', 'casa', 'measured'])
    b = await money(a.url, dir)
    await Promise.all([...Array.from({ length: 10 }, () => a.book()), ...Array.from({ length: 10 }, () => b!.book())])
    assert.equal(cloud.sent(/consumption/), 1)
    // Another day, and both of them ask at the same time.
    at('2026-12-28')
    await Promise.all([a.book(), b.book(), a.book(), b.book()])
    await seen(a, found => found.measured?.some(row => row.month === '2026-11'))
    await Promise.all([a.book(), b.book()])
    assert.equal(cloud.sent(/consumption/), 2)
    assert.equal(cloud.requests.filter(item => item.key.includes('consumption')).at(-1)!.query.start_date, '2026-11-01')
    for (const secret of secretsOf()) assert.ok(!(JSON.stringify([await a.book(), await a.lines()]) + await written(a.url)).includes(secret), 'segredo fora do cofre')
  } finally { await b?.close(); await a.close() }
})

test('erro no meio não grava um mês pela metade: fica o que havia, e a tela diz o que houve', { skip }, async () => {
  const vm = cloud.add({ provider: 'magalu' }), a = await money(), tries = cloudTiming.tries
  try {
    cloud.billed.pageSize = 1
    cloud.billed.magalu = [{ ResourceId: vm.id }, { ResourceId: vm.id }]
    const id = await a.link('magalu', { ...KEYS.magalu }, 'br-se1/' + vm.id, vm.id)
    await seen(a, book => measuredIn(book).length)
    at('2026-12-28'); await a.book(); await seen(a, book => book.measured!.some(row => row.month === '2026-11'))
    // The third page never comes.
    at('2026-12-29'); cloudTiming.tries = 1
    cloud.billed.magalu = [{ ResourceId: vm.id }, { ResourceId: vm.id }, { ResourceId: vm.id }]
    cloud.billed.stops = 2
    const before = cloud.sent(/consumption/), book = await seen(a, found => found.clouds![0]!.state === 'failed')
    assert.deepEqual(measuredIn(book), [['casa', 1447]])
    await a.book(); await a.book()
    assert.equal(cloud.sent(/consumption/), before + 3)
    cloud.billed.stops = Infinity
    // A key in place of the other is a reason to ask again today.
    await a.must('PATCH', 'cloud/accounts/' + id, { secret: { ...KEYS.magalu } })
    assert.equal((await seen(a, found => measuredIn(found)[0]?.[1] === 2170)).clouds![0]!.state, 'measured')
  } finally { cloudTiming.tries = tries; await a.close() }
})

test('informado e medido da mesma máquina: conta um só, a escolha vale do mês em diante, e o resto da conta não entra duas vezes', { skip }, async () => {
  const vm = cloud.add({ provider: 'azure', name: 'vps-dev' }), a = await money(), total = (book: Book, month = '2026-12') => monthTotals(book, month).BRL?.cents ?? 0
  try {
    azure.bill = { properties: { ...sample('azure-custo-resposta.json').properties, rows: [...sample('azure-custo-resposta.json').properties.rows, [-1.25, '', 'BRL']] } }
    await a.link('azure', { ...KEYS.azure }, 'rg-otg/vps-dev', vm.id)
    let book = await seen(a, found => found.measured?.length)
    // Nobody informed it: what was measured counts, and the credit of the account with it.
    assert.deepEqual([measuredIn(book), total(book), compareMonth(book, '2026-12')[0]!.counts], [[['casa', 4323], [null, -125]], 4198, 'measured'])
    book = await a.must('POST', 'finance/items', ITEM) as Book
    assert.deepEqual([total(book), compareMonth(book, '2026-12')[0]!.difference], [5000, { currency: 'BRL', cents: -677 }])
    // A domain of this machine is in no bill of the provider.
    book = await a.must('POST', 'finance/items', { ...ITEM, name: 'exemplo.com', category: 'domain', cents: 300 }) as Book
    assert.equal(total(book), 5300)

    const now = new Date().toISOString().slice(0, 7), choose = (from: string, source = 'measured') => a.send('POST', 'finance/sources', { machine: 'casa', from, source })
    assert.deepEqual([(await choose('2026-01')).status, (await choose('ontem')).status, (await choose(now, 'os dois')).status], [400, 400, 400])
    book = (await choose(now)).body as unknown as Book
    assert.deepEqual(book.sources, [{ machine: 'casa', from: now, source: 'measured' }])
    // The month measured here and the one of the clock may not be the same: the rule is the same in both.
    const row = book.measured!.find(item => item.machine === 'casa')!, both = { ...book, measured: [{ ...row, month: now }, { ...row, month: '2025-12' }], sources: [{ machine: 'casa', from: now, source: 'measured' as const }] }
    assert.deepEqual([total(both, now), total({ ...both, sources: [] }, now)], [4323 + 300, 5000 + 300])
    if (now > '2025-12') assert.equal(total({ ...both, items: both.items.map(item => ({ ...item, start: '2025-01-10', prices: [{ ...item.prices[0]!, from: '2025-01-10' }] })) }, '2025-12'), 5300)
    book = (await choose(now, 'informed')).body as unknown as Book
    assert.deepEqual(book.sources, [{ machine: 'casa', from: now, source: 'informed' }])
    const lines = (await a.lines()).filter(line => line.action === 'finance/sources' && line.result === 'ok')
    assert.deepEqual(lines.map(line => [line.target, line.machine, line.params]), [['casa', 'casa', { source: 'measured', from: now }], ['casa', 'casa', { source: 'informed', from: now }]])
  } finally { await a.close() }
})

test('a consulta cobrada da Amazon só sai depois do sim de um administrador; a outra moeda nunca é somada', { skip }, async () => {
  const vm = cloud.add({ provider: 'aws-ec2', region: 'sa-east-1', tags: { 'otg-maquina': 'vps-dev' } }), a = await money()
  try {
    const id = await a.link('aws-ec2', { ...KEYS.aws, regions: 'sa-east-1' }, 'sa-east-1/' + vm.id, vm.id), off = await a.book()
    assert.deepEqual([off.clouds!.map(cloud => [cloud.id, cloud.state, cloud.explorer]), off.measured], [[[id, 'off', false]], []])
    await a.context.services.costs!.report()
    assert.equal(cloud.sent(/^ce /), 0)
    const eva = await addUser(a.directory!, 'sales', { name: 'Eva', grants: [{ machine: 'casa' }] })
    await a.must('PATCH', 'finance/access/' + eva, { level: 'manage' })
    const sales = await a.enter('eva')
    await a.elevate(sales)
    assert.equal((await a.send('PATCH', 'finance/clouds/' + id, { explorer: true }, sales)).status, 403)
    assert.deepEqual([(await a.send('PATCH', 'finance/clouds/' + id, { explorer: 'sim' })).status, (await a.send('PATCH', 'finance/clouds/nenhuma', { explorer: true })).status], [400, 404])
    await a.must('PATCH', 'finance/clouds/' + id, { explorer: true })
    await a.must('POST', 'finance/items', ITEM)
    const book = await seen(a, found => found.measured?.length), [row] = compareMonth(book, '2026-12')
    assert.deepEqual([measuredIn(book), row!.difference, row!.counts], [[['casa', 1148], [null, 213]], undefined, 'informed'])
    // Informed counts, so nothing of the bill is added to it, and reais and dollars are two totals.
    assert.deepEqual(monthTotals(book, '2026-12'), { BRL: { cents: 5000, estimated: 0 } })
    assert.deepEqual(monthTotals({ ...book, sources: [{ machine: 'casa', from: '2026-12', source: 'measured' }] }, '2026-12'), { USD: { cents: 1361, estimated: 0 } })
    await a.must('PATCH', 'finance/clouds/' + id, { explorer: false }); await a.must('PATCH', 'finance/clouds/' + id, { explorer: true }); await a.book()
    assert.equal(cloud.sent(/^ce /), 1)
    // Who takes care of the money sees that it is measured, and not which account it is.
    const other = await a.book(sales)
    assert.deepEqual(Object.keys(other.clouds![0]!).sort(), ['at', 'machines', 'provider', 'state'])
  } finally { await a.close() }
})

test('sem ver o Financeiro nenhum valor sai; de uma máquina fora do alcance o valor conta, sem dizer qual', { skip }, async () => {
  const vm = cloud.add({ provider: 'magalu' }), a = await money()
  try {
    await a.link('magalu', { ...KEYS.magalu }, 'br-se1/' + vm.id, vm.id, 'outro')
    await a.must('POST', 'finance/items', { ...ITEM, machine: 'outro' })
    const all = await seen(a, found => found.measured?.length && found.suggestions?.length)
    assert.deepEqual(all.suggestions!.map(({ machine, cents, kind }) => [machine, cents, kind]), [['outro', 21_999, 'list']])
    const eva = await addUser(a.directory!, 'sales', { name: 'Eva', grants: [{ machine: 'casa' }] }), sales = await a.enter('eva')
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}] })
    const dev = await a.enter('davi')
    for (const path of ['finance', 'machines', 'machines/outro/power', 'cloud/accounts']) assert.doesNotMatch(JSON.stringify((await a.send('GET', path, undefined, dev)).body), /cents|"723"|:723|5000|21999/, path)
    await a.must('PATCH', 'finance/access/' + eva, { level: 'view' })
    const other = await a.book(sales)
    assert.doesNotMatch(JSON.stringify(other), /outro|magalu/)
    assert.deepEqual([other.suggestions, other.clouds, other.measured!.map(row => [row.machine, row.machineName, row.provider, row.source])], [[], [], [['*', 'Outros', null, null]]])
    // One of the two, and never both, also for who does not know that they are of the same machine.
    assert.deepEqual([monthTotals(other, '2026-12'), monthTotals(all, '2026-12')], [{ BRL: { cents: 5000, estimated: 0 } }, { BRL: { cents: 5000, estimated: 0 } }])
  } finally { await a.close() }
})

test('a mesma conta conectada duas vezes conta uma só, e o que uma conta custou fica depois de desconectada', { skip }, async () => {
  const vm = cloud.add({ provider: 'azure', name: 'vps-dev' }), two = cloud.add({ provider: 'azure', name: 'vps-dois' }), a = await money()
  try {
    azure.bill = { properties: { ...sample('azure-custo-resposta.json').properties, rows: [...sample('azure-custo-resposta.json').properties.rows, [2, '', 'BRL']] } }
    const id = await a.link('azure', { ...KEYS.azure }, 'rg-otg/vps-dev', vm.id)
    await a.link('azure', { ...KEYS.azure, groups: 'RG-OTG' }, 'rg-otg/vps-dois', two.id, 'outro')
    const book = await seen(a, found => found.clouds?.every(cloud => cloud.state === 'measured'))
    assert.deepEqual([azure.bills, measuredIn(book)], [2, [['casa', 4323], [null, 200]]])
    await a.must('POST', 'machines/casa/cloud', { action: 'unlink', confirm: 'casa' })
    await a.must('DELETE', 'cloud/accounts/' + id)
    assert.deepEqual(measuredIn(await a.book()), [['casa', 4323], [null, 200]])
  } finally { await a.close() }
})

// ---------- more than one connection, and more than one OTG ----------

const AWS = (region: string) => ({ ...KEYS.aws, regions: region }), dollars = (book: Book) => monthTotals(book, '2026-12').USD?.cents ?? 0, both = (book: Book) => book.clouds!.every(cloud => !['waiting', 'off'].includes(cloud.state))
/** Two machines of the panel at the same Amazon, each one linked by a connection of its own. */
async function pair(first: [string, string, string, string], second: [string, string, string, string], work: (a: Money, ids: string[]) => Promise<void>) {
  const a = await money(), ids: string[] = []
  try {
    for (const [[provider, region, ref, uid], machine] of [[first, 'casa'], [second, 'outro']] as const) ids.push(await a.link(provider, AWS(region), region + '/' + ref, uid, machine))
    await work(a, ids)
  } finally { await a.close() }
}

test('dois OTGs na mesma máquina: o informado em qualquer um deles e o medido são da mesma, e conta um só', { skip }, async () => {
  const vm = cloud.add({ provider: 'aws-lightsail', name: 'vps-dev' }), a = await money(), now = new Date().toISOString().slice(0, 7)
  try {
    const info = (id: string) => ({ id, name: id, role: 'dev', os: { id: 'debian', name: 'Debian', arch: 'x64' }, addresses: [], otg: { version: '0.4.0', protocol: 3 }, features: {} })
    for (const id of ['casa', 'outro']) await a.poll(id, { protocol: 3, bootId: '11111111-1111-4111-8111-111111111111', info: info(id), work: { busy: [], idleSince: null } } as never)
    await a.link('aws-lightsail', AWS('us-east-1'), 'us-east-1/vps-dev', vm.id, 'outro')
    await a.must('POST', 'finance/items', { ...ITEM, currency: 'USD', machine: 'casa' })
    let book = await seen(a, found => found.measured?.length)
    assert.deepEqual([book.same, measuredIn(book), dollars(book)], [[['casa', 'outro']], [['outro', 346]], 5000])
    assert.deepEqual(compareMonth(book, '2026-12').map(({ informed, counts, difference }) => [informed, counts, difference?.cents]), [[[{ currency: 'USD', cents: 5000 }], 'informed', -4654]])
    // Each of the two shows the cost of the machine, and the choice made in one is the one of both.
    assert.deepEqual(['casa', 'outro'].map(id => machineCost(book, id, '2026-12-27').monthly.USD?.cents), [5000, 5000])
    book = await a.must('POST', 'finance/sources', { machine: 'casa', from: now, source: 'measured' }) as Book
    assert.equal(dollars({ ...book, sources: [{ ...book.sources![0]!, from: '2026-12' }] }), 346)
    book = await a.must('POST', 'finance/sources', { machine: 'outro', from: now, source: 'informed' }) as Book
    assert.deepEqual(book.sources, [{ machine: 'outro', from: now, source: 'informed' }])
    // Who only reaches one of them has the same total, without the id of the other.
    const eva = await addUser(a.directory!, 'sales', { name: 'Eva', grants: [{ machine: 'casa' }] })
    await a.must('PATCH', 'finance/access/' + eva, { level: 'view' })
    const cut = await a.book(await a.enter('eva'))
    assert.doesNotMatch(JSON.stringify(cut), /outro/)
    assert.equal(dollars(cut), 5000)
  } finally { await a.close() }
})

test('a mesma Amazon ligada duas vezes no Lightsail, cada vez com a sua máquina: as duas contam', { skip }, async () => {
  const one = cloud.add({ provider: 'aws-lightsail', name: 'vps-dev' }), two = cloud.add({ provider: 'aws-lightsail', name: 'vps-dois', region: 'us-west-2' })
  await pair(['aws-lightsail', 'us-east-1', 'vps-dev', one.id], ['aws-lightsail', 'us-west-2', 'vps-dois', two.id], async a => {
    const book = await seen(a, both)
    assert.deepEqual([measuredIn(book).sort(), dollars(book)], [[['casa', 346], ['outro', 346]], 692])
    // The same machine through the other connection is still one.
    const other = await a.link('aws-lightsail', AWS('us-east-1'), 'us-east-1/vps-dev', one.id)
    await seen(a, found => found.clouds!.some(cloud => cloud.id === other && cloud.state === 'measured'))
    assert.equal(dollars(await a.book()), 692)
  })
})

test('EC2 e Lightsail da mesma Amazon: o resto do Lightsail fica em Outros da conta, e sai do total com qualquer máquina dela informada, também sem poder ler a estimativa', { skip }, async () => {
  const ec2 = cloud.add({ provider: 'aws-ec2', region: 'sa-east-1', tags: { 'otg-maquina': 'vps-dev' } }), light = cloud.add({ provider: 'aws-lightsail', name: 'vps-dois' })
  cloud.billed.aws = [['vps-dev', 'Amazon Elastic Compute Cloud - Compute', '11.48'], ['', 'Amazon Lightsail', '43.00']]
  const first = ['aws-ec2', 'sa-east-1', ec2.id, ec2.id] as [string, string, string, string], second = ['aws-lightsail', 'us-east-1', 'vps-dois', light.id] as [string, string, string, string]
  await pair(first, second, async (a, [id]) => {
    await a.must('PATCH', 'finance/clouds/' + id, { explorer: true })
    const book = await seen(a, both)
    assert.deepEqual([measuredIn(book).sort(), dollars(book)], [[[null, 3954], ['casa', 1148], ['outro', 346]], 5448])
  })
  cloud.settings.denied.add('GetCostEstimate')
  await pair(first, second, async (a, [id]) => {
    await a.must('PATCH', 'finance/clouds/' + id, { explorer: true })
    await a.must('POST', 'finance/items', { ...ITEM, currency: 'USD', machine: 'outro', cents: 4300 })
    const book = await seen(a, both)
    assert.deepEqual([book.clouds!.map(cloud => cloud.state), measuredIn(book).sort(), dollars(book)], [['measured', 'denied'], [[null, 4300], ['casa', 1148]], 5448])
  })
})

test('a mesma fatura do EC2 por duas ligações: a etiqueta que uma não conhece a outra conhece, em qualquer ordem', { skip }, async () => {
  const one = cloud.add({ provider: 'aws-ec2', region: 'sa-east-1', tags: { 'otg-maquina': 'vps-dev' } }), two = cloud.add({ provider: 'aws-ec2', region: 'us-east-1', tags: { 'otg-maquina': 'vps-dois' } })
  cloud.billed.aws = [['vps-dev', 'EC2', '50.00'], ['vps-dois', 'EC2', '20.00'], ['', 'Tax', '1.00']]
  for (const order of [[0, 1], [1, 0]]) await pair(['aws-ec2', 'sa-east-1', one.id, one.id], ['aws-ec2', 'us-east-1', two.id, two.id], async (a, ids) => {
    for (const index of order) { await a.must('PATCH', 'finance/clouds/' + ids[index], { explorer: true }); await seen(a, book => book.clouds!.find(cloud => cloud.id === ids[index])!.state === 'measured') }
    assert.deepEqual([measuredIn(await a.book()).sort(), dollars(await a.book())], [[[null, 100], ['casa', 5000], ['outro', 2000]], 7100])
    await a.must('POST', 'finance/items', { ...ITEM, currency: 'USD', cents: 5000 })
    assert.equal(dollars(await a.book()), 7000)
  })
})

test('máquina vinculada depois da leitura, ou por uma ligação que não consulta o gasto: o que ela tem de informado não soma com a fatura', { skip }, async () => {
  const one = cloud.add({ provider: 'aws-ec2', region: 'sa-east-1' }), two = cloud.add({ provider: 'aws-ec2', region: 'sa-east-1' })
  cloud.billed.aws = [['', 'Amazon Elastic Compute Cloud - Compute', '50.00']]
  for (const own of [false, true]) {
    const a = await money()
    try {
      const id = await a.link('aws-ec2', AWS('sa-east-1'), 'sa-east-1/' + one.id, one.id)
      await a.must('PATCH', 'finance/clouds/' + id, { explorer: true })
      assert.equal(dollars(await seen(a, book => book.measured?.length)), 5000)
      if (own) await a.link('aws-ec2', AWS('sa-east-1'), 'sa-east-1/' + two.id, two.id, 'outro')
      else await a.must('POST', 'machines/outro/cloud', { action: 'link', account: id, ref: 'sa-east-1/' + two.id, uid: two.id })
      await a.must('POST', 'finance/items', { ...ITEM, currency: 'USD', machine: 'outro', cents: 2500 })
      const book = await seen(a, found => found.measured![0]!.of!.length === 2)
      assert.deepEqual([measuredIn(book), dollars(book)], [[[null, 5000]], 2500])
    } finally { await a.close() }
  }
})

test('a consulta paga desligada em um intermediador para nos dois, e nenhum escreve por cima da lista do outro', { skip }, async () => {
  const dir = folder(), one = cloud.add({ provider: 'aws-ec2', region: 'sa-east-1' }), two = cloud.add({ provider: 'aws-ec2', region: 'us-east-1' }), last = cloud.add({ provider: 'magalu' }), a = await money(undefined, dir)
  let b: Money | undefined
  try {
    const id = await a.link('aws-ec2', AWS('sa-east-1'), 'sa-east-1/' + one.id, one.id)
    await a.link('magalu', { ...KEYS.magalu }, 'br-se1/' + last.id, last.id, 'outro')
    await a.must('PATCH', 'finance/clouds/' + id, { explorer: true })
    await seen(a, both)
    b = await money(a.url, dir)
    await a.must('PATCH', 'finance/clouds/' + id, { explorer: false })
    // The accounts are asked in order: with the second one asked today, the turn already went past the first.
    at('2026-12-28')
    await b.book()
    await until(() => cloud.sent(/consumption/) === 2, 'a outra conta ser lida')
    assert.deepEqual([cloud.sent(/^ce /), (await b.book()).clouds!.map(cloud => cloud.state)], [1, ['off', 'measured']])
  } finally { await b?.close(); await a.close() }

  const other = folder(), c = await money(undefined, other)
  let d: Money | undefined
  try {
    const first = await c.link('aws-ec2', AWS('sa-east-1'), 'sa-east-1/' + one.id, one.id), second = await c.link('aws-ec2', AWS('us-east-1'), 'us-east-1/' + two.id, two.id, 'outro')
    d = await money(c.url, other)
    await c.must('PATCH', 'finance/clouds/' + first, { explorer: true })
    await d.must('PATCH', 'finance/clouds/' + second, { explorer: true })
    for (const relay of [c, d]) assert.deepEqual((await relay.book()).clouds!.map(cloud => cloud.explorer), [true, true])
  } finally { await d?.close(); await c.close() }
})

test('recusa só do gasto não recusa a chave: parar e ligar seguem, e ninguém é avisado', { skip }, async () => {
  const vm = cloud.add({ provider: 'magalu' }), a = await money()
  const ends = [cloud.fail(/consumption/, { status: 401, body: { message: 'x' } }), cloud.fail(/skus/, { status: 401, body: { message: 'x' } })]
  try {
    await a.must('POST', 'machines/outro/cloud', { action: 'relay', here: true, confirm: 'outro' })
    await a.link('magalu', { ...KEYS.magalu }, 'br-se1/' + vm.id, vm.id)
    await seen(a, book => book.clouds![0]!.state === 'denied')
    assert.deepEqual([(await a.must('GET', 'cloud/accounts')).items[0].state, (await a.must('GET', 'machines/casa/power')).power.can.stop.ready, a.told.filter(item => /recusou/.test(JSON.stringify(item)))], ['ok', true, []])
  } finally { for (const end of ends) end(); await a.close() }
})

test('mês anterior que o provedor não deixa ler não congela o corrente, e enquanto não fecha a tela diz que está incompleto', { skip }, async () => {
  const vm = cloud.add({ provider: 'magalu' }), a = await money(), starts = () => cloud.requests.filter(item => item.key.includes('consumption')).map(item => item.query.start_date)
  let end = () => {}
  try {
    await a.link('magalu', { ...KEYS.magalu }, 'br-se1/' + vm.id, vm.id)
    await seen(a, book => book.measured?.length)
    // Each day only one, and only the current month answers. Opening the screen already asks for the day, so the refusal is there before it.
    end = cloud.fail(/consumption/, { status: 403, body: { message: 'x' } })
    at('2027-01-02')
    assert.deepEqual((await a.book()).measured!.map(row => [row.month, row.partial]), [['2026-12', true]])
    await seen(a, book => book.clouds![0]!.state === 'denied')
    end()
    at('2027-01-03'); await a.book()
    await seen(a, book => book.measured!.some(row => row.month === '2027-01'))
    at('2027-01-06'); await a.book()
    const book = await seen(a, found => found.measured!.every(row => !row.partial))
    assert.deepEqual([starts().slice(-3), book.measured!.map(row => [row.month, row.until])], [['2026-12-01', '2027-01-01', '2026-12-01'], [['2026-12', '2026-12-31'], ['2027-01', '2027-01-02']]])
  } finally { end(); await a.close() }
})

test('Lightsail: uma máquina apagada lá não derruba as outras, e o que ela custou até sumir fica no mês', { skip }, async () => {
  const one = cloud.add({ provider: 'aws-lightsail', name: 'vps-dev' }), two = cloud.add({ provider: 'aws-lightsail', name: 'vps-dois' }), a = await money()
  try {
    const id = await a.link('aws-lightsail', AWS('us-east-1'), 'us-east-1/vps-dev', one.id)
    await a.must('POST', 'machines/outro/cloud', { action: 'link', account: id, ref: 'us-east-1/vps-dois', uid: two.id })
    await seen(a, book => measuredIn(book).length === 2)
    cloud.machines.splice(1, 1)
    at('2026-12-28'); await a.book(); await seen(a, book => book.measured!.some(row => row.month === '2026-11'))
    at('2026-12-29'); await a.book()
    const book = await seen(a, found => found.measured!.some(row => row.until === '2026-12-28'))
    assert.deepEqual([measuredIn(book).sort(), measuredIn(book, '2026-11'), book.clouds![0]!.state], [[['casa', 346], ['outro', 346]], [['casa', 346]], 'measured'])
  } finally { await a.close() }
})
