import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addDays, charges, deviceCents, energyCost, inBase, machineCost, monthCost, monthsOfYear, ratio, summarize, twelfth, validDay,
  accountRows, bookFor, compareMonth, monthTotals, priceNow, rewritten, withDueDay, type Book, type Measured, type SourceChoice, type CostItem, type Device, type Energy, type EnergyRate,
} from '../../shared/finance.ts'

const item = (patch: Partial<CostItem> = {}): CostItem => ({ id: 'i', name: 'Servidor', machine: 'vps-dev', machineName: 'vps-dev', category: 'server', currency: 'BRL', recurrence: 'monthly',
  start: '2026-01-10', end: null, dueDay: null, supplier: null, note: null, prices: [{ from: '2026-01-10', cents: 5000 }], ...patch })
const device = (patch: Partial<Device> = {}): Device => ({ id: 'd', name: 'notebook', machine: null, machineName: null, state: 'owned', origin: 'bought', date: '2026-02-01', cents: 100_000, currency: 'BRL', supplier: null, note: null, parts: [], ...patch })
const rate = (patch: Partial<EnergyRate> = {}): EnergyRate => ({ from: '2020-01-01', end: null, currency: 'BRL', watts: 100, hours: 24, tariff: 10_000, ...patch })
const energy = (patch: Partial<Energy> = {}): Energy => ({ machine: 'notebook', machineName: 'notebook', rates: [rate()], ...patch })
const cost = (value: Energy, month: string) => energyCost(value, month).BRL?.estimated ?? 0
const book = (patch: Partial<Book> = {}): Book => ({ items: [], devices: [], energy: [], settings: { base: 'BRL', quotes: [] }, ...patch })
const year = (cost: CostItem, of: number) => monthsOfYear(of).map(month => monthCost(cost, month))

test('mensal: conta desde o mês em que começou e vence no dia certo, também em mês curto', () => {
  assert.deepEqual(year(item({ start: '2026-03-10' }), 2026), [0, 0, ...Array(10).fill(5000)])
  assert.deepEqual(charges(item({ start: '2026-01-31' }), '2026-01-01', '2026-05-31').map(charge => charge.day), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31'])
  // Começou depois do vencimento: a primeira cobrança é no vencimento seguinte, e doze meses de contrato são doze cobranças.
  const contract = item({ start: '2026-01-20', dueDay: 5, end: '2027-01-19' })
  assert.deepEqual(charges(contract, '2025-12-01', '2026-03-31').map(charge => charge.day), ['2026-02-05', '2026-03-05'])
  assert.equal(charges(contract, '2025-01-01', '2030-01-01').length, 12)
  assert.deepEqual([...year(contract, 2026), ...year(contract, 2027)], [0, ...Array(12).fill(5000), ...Array(11).fill(0)])
})

test('anual: uma cobrança por ano, dividida em doze partes que somam exatamente o valor', () => {
  const domain = item({ recurrence: 'yearly', start: '2026-04-15', prices: [{ from: '2026-04-15', cents: 10_001 }] })
  assert.deepEqual(charges(domain, '2026-01-01', '2028-12-31').map(charge => charge.day), ['2026-04-15', '2027-04-15', '2028-04-15'])
  const cycle = [...year(domain, 2026).slice(3), ...year(domain, 2027).slice(0, 3)]
  assert.equal(cycle.reduce((sum, part) => sum + part, 0), 10_001)
  assert.ok(cycle.every(part => part === 833 || part === 834))
  assert.deepEqual(year(domain, 2026).slice(0, 3), [0, 0, 0])
  for (const cents of [1, 11, 12, 99_999_999_999]) assert.equal(Array.from({ length: 12 }, (_, index) => twelfth(cents, index)).reduce((a, b) => a + b), cents)
})

test('único: pesa só no mês dele', () => {
  const once = item({ recurrence: 'once', start: '2026-06-20' })
  assert.deepEqual(year(once, 2026), [0, 0, 0, 0, 0, 5000, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(year(once, 2027), Array(12).fill(0))
  assert.equal(charges(once, '2026-01-01', '2030-01-01').length, 1)
})

test('troca de preço no meio do ano não reescreve o que já passou', () => {
  const before = item(), after = item({ prices: [...before.prices, { from: '2026-06-15', cents: 7000 }] })
  // Junho vence no dia 10, antes da troca: ainda é o preço antigo.
  assert.deepEqual(year(after, 2026), [...Array(6).fill(5000), ...Array(6).fill(7000)])
  assert.deepEqual(year(after, 2026).slice(0, 6), year(before, 2026).slice(0, 6))
  const yearly = item({ recurrence: 'yearly', prices: [{ from: '2026-01-10', cents: 12_000 }, { from: '2026-06-15', cents: 24_000 }] })
  assert.deepEqual([year(yearly, 2026), year(yearly, 2027)], [Array(12).fill(1000), Array(12).fill(2000)])
})

test('fim de contrato: nada é cobrado depois, e o ano já pago termina de ser dividido', () => {
  const ended = item({ end: '2026-05-09' })
  assert.deepEqual(year(ended, 2026), [5000, 5000, 5000, 5000, ...Array(8).fill(0)])
  assert.equal(monthCost(item({ end: '2026-05-10' }), '2026-05'), 5000)
  assert.equal(monthCost(item({ dueDay: 20, end: '2026-01-15' }), '2026-01'), 5000)
  const yearly = item({ recurrence: 'yearly', start: '2026-04-01', end: '2026-08-01', prices: [{ from: '2026-04-01', cents: 12_000 }] })
  assert.deepEqual([year(yearly, 2026).slice(3), year(yearly, 2027)], [Array(9).fill(1000), [1000, 1000, 1000, ...Array(9).fill(0)]])
  assert.deepEqual(charges(ended, '2026-05-10', '2027-01-01'), [])
})

test('ano bissexto: 29 de fevereiro no vencimento, na renovação e na energia', () => {
  assert.deepEqual(['2028-02-29', '2027-02-29', '2100-02-29', '2000-02-29', '2026-13-01', '2026-1-1'].map(validDay), [true, false, false, true, false, false])
  const leap = item({ recurrence: 'yearly', start: '2028-02-29', prices: [{ from: '2028-02-29', cents: 1200 }] })
  assert.deepEqual(charges(leap, '2028-01-01', '2032-12-31').map(charge => charge.day), ['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29'])
  assert.deepEqual(charges(item({ dueDay: 30 }), '2028-02-01', '2028-02-29').map(charge => charge.day), ['2028-02-29'])
  // 0,1 kW por 24 h a 1,0000: 2,40 por dia.
  assert.deepEqual([cost(energy(), '2027-02'), cost(energy(), '2028-02')], [28 * 240, 29 * 240])
  assert.equal(addDays('2028-02-28', 2), '2028-03-01')
})

test('energia é estimativa: fica fora do valor cobrado, muda a partir de uma data e para no fim', () => {
  const changed = energy({ rates: [rate({ from: '2026-01-01' }), rate({ from: '2026-04-16', tariff: 20_000, end: '2026-05-10' })] })
  assert.deepEqual(['2025-12', '2026-03', '2026-04', '2026-05', '2026-06'].map(month => cost(changed, month)), [0, 31 * 240, 15 * 240 + 15 * 480, 10 * 480, 0])
  assert.equal(cost(energy({ rates: [rate({ from: '2026-01-01', watts: 65, hours: 8, tariff: 9234 })] }), '2026-01'), 1489)
  assert.deepEqual(summarize(book({ items: [item()], energy: [energy()] }), '2026-01-15').month, { BRL: { cents: 5000, estimated: 31 * 240 } })
})

test('resumo: moedas separadas, por máquina, por categoria, investido e próximos vencimentos', () => {
  const costs = book({
    items: [item(), item({ id: 'ia', name: 'Assinatura', machine: null, machineName: null, category: 'ai', currency: 'USD', dueDay: 28, prices: [{ from: '2026-01-10', cents: 2000 }] })],
    devices: [device(), device({ id: 'g', origin: 'free', cents: null }), device({ id: 'p', state: 'planned', cents: 300_000 }), device({ id: 'm', origin: 'built', cents: null, parts: [{ name: 'Placa', cents: 40_000 }, { name: 'Memória', cents: 25_050 }] })],
  })
  const found = summarize(costs, '2026-03-20')
  assert.deepEqual(found.month, { BRL: { cents: 5000, estimated: 0 }, USD: { cents: 2000, estimated: 0 } })
  assert.deepEqual(found.year, { BRL: { cents: 60_000, estimated: 0 }, USD: { cents: 24_000, estimated: 0 } })
  assert.deepEqual([found.invested, found.planned], [{ BRL: { cents: 165_050, estimated: 0 } }, { BRL: { cents: 300_000, estimated: 0 } }])
  assert.deepEqual(found.byMachine.map(row => [row.machine, row.totals]), [['vps-dev', { BRL: { cents: 5000, estimated: 0 } }], [null, { USD: { cents: 2000, estimated: 0 } }]])
  assert.deepEqual(found.byCategory.map(row => row.category), ['server', 'ai'])
  assert.deepEqual(found.upcoming.map(charge => [charge.day, charge.item.id]), [['2026-03-28', 'ia'], ['2026-04-10', 'i'], ['2026-04-28', 'ia']])
})

test('cotação: só a que o dono informou; a moeda sem cotação é dita, e não inventada', () => {
  const totals = { BRL: { cents: 5000, estimated: 0 }, USD: { cents: 2000, estimated: 0 }, EUR: { cents: 100, estimated: 0 } }
  assert.deepEqual(inBase(totals, { base: 'BRL', quotes: [{ currency: 'USD', micros: 5_432_100, date: '2026-03-01' }] }), { cents: 5000 + 10_864, estimated: 0, missing: ['EUR'], oldest: '2026-03-01' })
  assert.deepEqual([ratio(1, 1, 2), ratio(1, 1, 3), ratio(99_999_999_999, 999_999_999, 1_000_000)], [1, 0, 99_999_999_899_000])
  // A credit is rounded like a charge of the same size.
  assert.deepEqual([ratio(-8, 1, 10), ratio(-1, 1, 3), inBase({ USD: { cents: -100, estimated: 0 } }, { base: 'BRL', quotes: [{ currency: 'USD', micros: 5_432_100, date: '2026-03-01' }] }).cents], [-1, 0, -543])
})

test('custo da máquina: grátis é diferente de não informado, e a compra única não vira custo mensal', () => {
  const costs = book({ items: [item(), item({ id: 'u', recurrence: 'once', prices: [{ from: '2026-01-10', cents: 90_000 }] })], devices: [device({ machine: 'celular', origin: 'free', cents: null })] })
  const free = machineCost(costs, 'celular', '2026-01-20'), none = machineCost(costs, 'notebook', '2026-01-20')
  assert.deepEqual([free.informed, free.device!.origin, deviceCents(free.device!)], [true, 'free', 0])
  assert.deepEqual([none.informed, none.device, none.monthly], [false, undefined, {}])
  assert.equal(deviceCents(device({ cents: null })), null)
  assert.deepEqual(machineCost(costs, 'vps-dev', '2026-01-20').monthly, { BRL: { cents: 5000, estimated: 0 } })
})

test('energia religada deixa vazios os meses em que ficou parada, e a moeda nova só vale do período novo em diante', () => {
  const stopped = energy({ rates: [rate({ from: '2026-01-01', end: '2026-03-31' })] })
  const again = energy({ rates: [...stopped.rates, rate({ from: '2026-09-01' }), rate({ from: '2026-10-16', currency: 'USD' })] })
  assert.deepEqual(monthsOfYear(2026).slice(0, 9).map(month => cost(again, month)), [31, 28, 31, 0, 0, 0, 0, 0, 30].map(days => days * 240))
  // O mês da troca tem as duas moedas, cada uma com os dias dela.
  assert.deepEqual(energyCost(again, '2026-10'), { BRL: { cents: 0, estimated: 15 * 240 }, USD: { cents: 0, estimated: 16 * 240 } })
  assert.deepEqual(summarize(book({ energy: [again] }), '2026-11-15').month, { USD: { cents: 0, estimated: 30 * 240 } })
})

test('vencimento novo vale daqui em diante: o que já venceu não muda de preço nem é cobrado de novo', () => {
  const prices = [{ from: '2026-01-10', cents: 5000 }, { from: '2026-06-15', cents: 9000 }], before = item({ prices, dueDay: 10 })
  const after = withDueDay(before, 20, '2026-12-26')
  assert.deepEqual([after.dueDay, after.dueBefore], [20, [{ until: '2026-12', day: 10 }]])
  assert.deepEqual(year(after, 2026), [...Array(6).fill(5000), ...Array(6).fill(9000)])
  assert.deepEqual(charges(after, '2026-12-01', '2027-02-28').map(charge => charge.day), ['2026-12-10', '2027-01-20', '2027-02-20'])
  // Ainda não venceu neste mês: já vale nele. De duas mudanças no mesmo mês, fica guardado o que valia antes das duas.
  assert.deepEqual(charges(withDueDay(before, 20, '2026-12-08'), '2026-12-01', '2026-12-31').map(charge => charge.day), ['2026-12-20'])
  assert.deepEqual(withDueDay(after, 25, '2026-12-27').dueBefore, [{ until: '2026-12', day: 10 }])
  // Sem mês nenhum para trás, é só corrigir.
  assert.equal(withDueDay(item({ start: '2026-12-26' }), 5, '2026-12-26').dueBefore, undefined)
  assert.deepEqual(rewritten(before, after, '2026-12-26'), [])
})

test('o que reescreve meses que já passaram é dito mês a mês; o fim escrito com data não conta', () => {
  const base = item({ prices: [{ from: '2026-01-10', cents: 5000 }, { from: '2026-04-01', cents: 9000 }] }), to = (patch: Partial<CostItem>) => rewritten(base, { ...base, ...patch }, '2026-05-15')
  assert.deepEqual(to({ currency: 'USD' }), ['2026-01', '2026-02', '2026-03', '2026-04'])
  assert.deepEqual(to({ recurrence: 'yearly' }), ['2026-01', '2026-02', '2026-03', '2026-04'])
  assert.deepEqual(to({ start: '2026-02-10' }), ['2026-01'])
  assert.deepEqual(to({ start: '2025-12-10' }), ['2025-12'])
  assert.deepEqual(to({ prices: [base.prices[1]] }), ['2026-01', '2026-02', '2026-03'])
  assert.deepEqual([to({ prices: [base.prices[0]] }), to({ end: '2026-02-20' }), to({ name: 'Outro' })], [['2026-04'], [], []])
  // Tirar o fim cobraria os meses em que ele esteve encerrado.
  assert.deepEqual(rewritten({ ...base, end: '2026-02-20' }, base, '2026-05-15'), ['2026-03', '2026-04'])
})

test('fora do alcance o valor conta, e nome, fornecedor, observação e peças não saem', () => {
  const all = book({
    items: [item({ name: 'vps-prod', machine: 'prod', machineName: 'vps-prod', supplier: 'Provedor', note: 'segredo' }), item({ id: 'x', machine: 'saiu', machineName: 'vps-antiga' }), item({ id: 'n', machine: null, machineName: null })],
    devices: [device({ name: 'vps-prod', machine: 'prod', machineName: 'vps-prod', origin: 'built', cents: null, parts: [{ name: 'Placa da vps-prod', cents: 300 }, { name: 'Memória', cents: 200 }] })],
    energy: [energy({ machine: 'prod', machineName: 'vps-prod' })],
  })
  const seen = bookFor(all, machine => machine === 'prod' ? 'other' : 'removed')
  assert.doesNotMatch(JSON.stringify(seen), /prod|Provedor|segredo|Placa/)
  assert.deepEqual(seen.items.map(entry => [entry.machine, entry.machineName, entry.away]), [['*', 'Outros', 'other'], ['saiu', 'vps-antiga', 'removed'], [null, null, undefined]])
  assert.deepEqual(summarize(seen, '2026-03-20').month, summarize(all, '2026-03-20').month)
  assert.deepEqual(summarize(seen, '2026-03-20').invested, { BRL: { cents: 500, estimated: 0 } })
})

test('custo único mostra o preço do dia da compra', () => {
  const once = item({ recurrence: 'once', prices: [{ from: '2026-01-10', cents: 5000 }, { from: '2026-03-01', cents: 9000 }] })
  assert.deepEqual([priceNow(once, '2026-05-01'), priceNow({ ...once, recurrence: 'monthly' }, '2026-05-01')], [5000, 9000])
})

const measured = (patch: Partial<Measured> = {}): Measured => ({ month: '2026-06', machine: 'vps-dev', machineName: 'vps-dev', provider: 'magalu', source: 'magalu-consumption', currency: 'BRL', cents: 4323, until: '2026-06-30', at: 1, ...patch })
const from = (month: string, source: SourceChoice['source'], machine = 'vps-dev'): SourceChoice => ({ machine, from: month, source })
const total = (value: Book, month = '2026-06') => Object.fromEntries(Object.entries(monthTotals(value, month)).map(([currency, amount]) => [currency, amount.cents]))

test('informado e medido da mesma máquina: o total do mês é um dos dois, e nunca a soma', () => {
  const both = book({ items: [item()], measured: [measured()] })
  assert.deepEqual([total(both), total({ ...both, sources: [from('2026-06', 'measured')] }), total({ ...both, items: [] })], [{ BRL: 5000 }, { BRL: 4323 }, { BRL: 4323 }])
  assert.deepEqual(compareMonth(both, '2026-06').map(({ informed, measured, counts, difference }) => ({ informed, measured, counts, difference })), [{ informed: [{ currency: 'BRL', cents: 5000 }], measured: [{ currency: 'BRL', cents: 4323 }], counts: 'informed', difference: { currency: 'BRL', cents: -677 } }])
  // Without what was chosen, the other one: a machine does not disappear from the total because the provider did not answer.
  assert.deepEqual(total({ ...both, measured: [], sources: [from('2026-01', 'measured')] }), { BRL: 5000 })
  // Informed as zero is informed. Two informed costs of the same machine are one source, and the domain counts beside either.
  assert.deepEqual(total({ ...both, items: [item({ prices: [{ from: '2026-01-10', cents: 0 }] })] }), {})
  const more = [item(), item({ id: 'b', category: 'backup', prices: [{ from: '2026-01-10', cents: 1000 }] }), item({ id: 'c', category: 'domain', prices: [{ from: '2026-01-10', cents: 300 }] })]
  assert.deepEqual([total({ ...both, items: more }), total({ ...both, items: more, sources: [from('2026-01', 'measured')] })], [{ BRL: 6300 }, { BRL: 4623 }])
  // What the machine says of itself and the whole year follow the same choice.
  const chosen = { ...both, sources: [from('2026-06', 'measured')] }
  assert.deepEqual([machineCost(chosen, 'vps-dev', '2026-06-15').monthly.BRL?.cents, machineCost(both, 'vps-dev', '2026-06-15').monthly.BRL?.cents, summarize(chosen, '2026-06-15').year.BRL?.cents], [4323, 5000, 11 * 5000 + 4323])
})

test('a troca vale do mês em diante: os meses de antes ficam com o que tinham', () => {
  const months = ['2026-05', '2026-06', '2026-07', '2026-08'], all = book({ items: [item()], measured: months.map(month => measured({ month })), sources: [from('2026-06', 'measured'), from('2026-08', 'informed')] })
  assert.deepEqual(months.map(month => total(all, month).BRL), [5000, 4323, 4323, 5000])
  assert.deepEqual(months.map(month => total({ ...all, sources: undefined }, month).BRL), [5000, 5000, 5000, 5000])
})

test('moedas diferentes não se somam nem se comparam', () => {
  const dollars = book({ items: [item()], measured: [measured({ currency: 'USD', cents: 1148 }), measured({ machine: 'outra', machineName: 'outra', currency: 'USD', cents: 700 })] })
  assert.equal(compareMonth(dollars, '2026-06')[0]!.difference, undefined)
  assert.deepEqual([total(dollars), total({ ...dollars, sources: [from('2026-01', 'measured')] })], [{ BRL: 5000, USD: 700 }, { USD: 1848 }])
})

test('Outros da conta: crédito negativo entra, sem rateio, e só quando nenhuma máquina dela conta pelo informado', () => {
  const rest = measured({ machine: null, machineName: null, cents: -150, of: ['vps-dev', 'outra'] }), all = book({ measured: [measured(), rest] })
  assert.deepEqual([total(all), accountRows(all, '2026-06')[0]!.counts, summarize(all, '2026-06-15').byCategory.map(row => [row.category, row.totals.BRL!.cents])], [{ BRL: 4173 }, true, [['server', 4323], ['account', -150]]])
  assert.deepEqual(summarize(all, '2026-06-15').byMachine.map(row => [row.machine, row.account ?? false]), [['vps-dev', false], [null, true]])
  for (const items of [[item()], [item({ machine: 'outra', machineName: 'outra' })]]) assert.equal(accountRows({ ...all, items }, '2026-06')[0]!.counts, false)
  // The informed domain of one of them says nothing about the bill.
  assert.equal(accountRows({ ...all, items: [item({ category: 'domain' })] }, '2026-06')[0]!.counts, true)
})

test('dois OTGs na mesma máquina são um custo só, em qualquer um que se informe, meça ou escolha', () => {
  const same = [['outra', 'vps-dev']], all = book({ items: [item({ machine: 'outra', machineName: 'outra' })], measured: [measured(), measured({ machine: null, machineName: null, cents: 90, of: ['vps-dev'] })], same })
  assert.deepEqual([total(all), total({ ...all, sources: [from('2026-06', 'measured', 'outra')] }), total({ ...all, items: [] })], [{ BRL: 5000 }, { BRL: 4413 }, { BRL: 4413 }])
  assert.deepEqual(['outra', 'vps-dev'].map(id => { const { monthly, compared, informed } = machineCost(all, id, '2026-06-15'); return [monthly.BRL?.cents, compared?.counts, informed] }), [[5000, 'informed', true], [5000, 'informed', true]])
  // Whoever reaches only one of them, or none, has the same total.
  for (const hidden of [['outra'], ['vps-dev'], ['outra', 'vps-dev']]) {
    const cut = bookFor(all, machine => hidden.includes(machine) ? 'other' : undefined)
    assert.deepEqual(total(cut), { BRL: 5000 }, hidden.join())
    for (const id of hidden) assert.ok(!JSON.stringify(cut).includes(id), id)
  }
})

test('de máquina fora do alcance conta uma das duas fontes, sem dizer qual máquina nem qual provedor', () => {
  const all = book({ items: [item(), item({ id: 'casa', machine: 'casa', machineName: 'casa', prices: [{ from: '2026-01-10', cents: 100 }] })], measured: [measured(), measured({ machine: null, machineName: null, cents: 90, of: ['vps-dev'] })], sources: [from('2026-01', 'measured')],
    suggestions: [{ machine: 'vps-dev', machineName: 'vps-dev', provider: 'magalu', kind: 'list', currency: 'BRL', cents: 9, at: 1 }], clouds: [{ provider: 'magalu', machines: [{ id: 'vps-dev', name: 'vps-dev' }], state: 'measured' }] })
  const cut = bookFor(all, machine => machine === 'vps-dev' ? 'other' : undefined)
  assert.deepEqual([total(cut), total(all)], [{ BRL: 4513 }, { BRL: 4513 }])
  assert.doesNotMatch(JSON.stringify(cut), /vps-dev|magalu/)
  assert.deepEqual([cut.suggestions, cut.clouds], [[], []])
})
