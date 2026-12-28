import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addMonths, type Book, type CloudCosts, type CostItem, type Device, type Energy, type EnergyRate, type FinanceAccess, type Measured } from '../../../../shared/finance'
import { access } from '@/features/auth/access'
import * as api from '@/lib/api'
import { ROLES } from '@/lib/contract'
import { setLanguage } from '@/lib/i18n'
import { listMachines, machine } from '@/test/machines'
import { Dialogs } from '@/features/shell/feedback'
import { mount } from '@/test/render'
import DeviceSheet from './DeviceSheet'
import EnergySheet from './EnergySheet'
import FinancePage from './FinancePage'
import FinanceSettingsSheet from './FinanceSettingsSheet'
import ItemSheet from './ItemSheet'
import { MachineCost } from './MachineCost'
import MachineCostsSheet from './MachineCostsSheet'
import { cash, centsOf, dayText, today, typed, unitsOf } from './money'

const casa = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
const item = (change: Partial<CostItem> = {}): CostItem => ({ id: 'c1', name: 'Servidor', machine: 'casa', machineName: 'Casa', category: 'server', currency: 'BRL', recurrence: 'monthly', start: '2024-01-10', end: null, dueDay: null, supplier: null, note: null, prices: [{ from: '2024-01-10', cents: 5490 }], ...change })
const device = (change: Partial<Device> = {}): Device => ({ id: 'd1', name: 'Notebook', machine: 'casa', machineName: 'Casa', state: 'owned', origin: 'bought', date: null, cents: 320_000, currency: 'BRL', supplier: null, note: null, parts: [], ...change })
const book = (change: Partial<Book> = {}): Book => ({ items: [], devices: [], energy: [], settings: { base: 'BRL', quotes: [] }, ...change })
const power = (change: Partial<Energy> = {}, rate: Partial<EnergyRate> = {}): Energy => ({ machine: 'casa', machineName: 'Casa', rates: [{ from: '2024-01-01', end: null, currency: 'BRL', watts: 100, hours: 24, tariff: 10_000, ...rate }], ...change })
const send = vi.fn()
const ALL: FinanceAccess = { view: true, manage: true, ready: true }
function open(ui: React.ReactElement, { can = ALL, data = book() }: { can?: FinanceAccess; data?: Book } = {}) {
  send.mockImplementation((_device: unknown, path: string) => Promise.resolve(path === 'finance/access' ? can : path.startsWith('finance') ? data : { items: [] }))
  return mount(ui, '/', queries => {
    queries.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } })
    queries.setQueryData(['me', 'casa'], { user: { id: 'u1', name: 'Ana', role: 'admin', language: 'pt-BR' }, machines: [{ id: 'casa', can: ROLES.admin.can }], can: ROLES.admin.can })
    listMachines(queries, [machine()])
  })
}
const calls = () => send.mock.calls.map(call => call[1] as string)
const changes = () => send.mock.calls.filter(call => call[2] !== undefined || (call[3] as { method?: string } | undefined)?.method).map(call => [call[1], call[2], (call[3] as { method: string }).method])
beforeEach(() => { access.set({ ready: true, passwordLogin: true, devices: [casa], adding: false, locked: false }); send.mockReset(); vi.spyOn(api, 'rootRequest').mockImplementation(send as never) })
afterEach(async () => { vi.restoreAllMocks(); access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false }); await setLanguage('pt-BR', false) })

it('valor e data saem no formato de cada idioma, sem perder um centavo', async () => {
  const seen: string[][] = []
  for (const id of ['pt-BR', 'es', 'en', 'fr'] as const) { await setLanguage(id, false); seen.push([cash(123_456, 'BRL'), dayText('2026-03-09'), typed(123_456)]) }
  expect(seen).toEqual([['R$ 1.234,56', '09/03/2026', '1234,56'], ['1234,56 BRL', '09/03/2026', '1234,56'], ['R$1,234.56', '03/09/2026', '1234.56'], ['1 234,56 R$', '09/03/2026', '1234,56']])
  await setLanguage('pt-BR', false)
  expect(cash(99_999_999_999, 'BRL')).toBe('R$ 999.999.999,99')
})
it('o que se digita vira centavos inteiros, e o que não é valor não vira zero', () => {
  expect(['54,90', '54.9', '1.234,56', '1,234.56', '1234', '1.234', '0,05', '1 234,5'].map(centsOf)).toEqual([5490, 5490, 123_456, 123_456, 123_400, 123_400, 5, 123_450])
  expect(['', 'abc', '-5', '1,2,3', '1234,567', 'R$ 5', '9999999999'].map(centsOf)).toEqual([null, null, null, null, null, null, null])
  expect([unitsOf('0,9234', 4), unitsOf('0.92345', 4), unitsOf('5,4321', 6), unitsOf('0', 4), typed(9234, 4), typed(5_000_000, 6)]).toEqual([9234, null, 5_432_100, null, '0,9234', '5,00'])
})

it('sem permissão nada aparece no bloco, e o pedido dos valores nem sai', async () => {
  const { container } = open(<MachineCost pc="casa" />, { can: { view: false, manage: false, ready: true }, data: book({ items: [item()] }) })
  await waitFor(() => expect(calls()).toEqual(['finance/access']))
  await new Promise(done => setTimeout(done, 20))
  expect(container).toBeEmptyDOMElement()
  expect(calls()).toEqual(['finance/access'])
})
it('grátis, comprado e não informado são três coisas diferentes; quem só vê não recebe "Informar custo"', async () => {
  const line = async (data: Book, can?: FinanceAccess) => { const view = open(<MachineCost pc="casa" />, { data, can }); await waitFor(() => expect(calls()).toContain('finance')); await new Promise(done => setTimeout(done, 20)); const text = view.container.textContent; view.unmount(); send.mockReset(); return text }
  expect(await line(book({ devices: [device({ origin: 'free', cents: null })] }))).toBe('Custo: Grátis')
  expect(await line(book({ items: [item()], devices: [device()] }))).toBe('Custo: R$ 54,90 por mês · Comprado por R$ 3.200,00')
  expect(await line(book({ devices: [device({ cents: null })] }))).toBe('Custo: Comprado, valor não informado')
  expect(await line(book())).toBe('Custo: Informar custo')
  expect(await line(book(), { ...ALL, manage: false })).toBe('')
})
it('a energia aparece sempre como estimativa, fora do valor pago', async () => {
  open(<MachineCost pc="casa" />, { data: book({ items: [item()], energy: [power()] }) })
  expect(await screen.findByRole('button')).toHaveTextContent(/^Custo: R\$ 54,90 por mês · energia R\$ \d+,\d\d, estimativa$/)
})

it('o preço muda na própria lista, a partir de uma data', async () => {
  open(<FinancePage />, { data: book({ items: [item()] }) })
  await userEvent.click(await screen.findByRole('button', { name: 'Mudar o preço de Servidor' }))
  await userEvent.type(screen.getByRole('textbox', { name: /^Preço novo/ }), '60,00')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar preço' }))
  await waitFor(() => expect(changes()).toEqual([['finance/items/c1/prices', { from: today(), cents: 6000 }, 'POST']]))
})
it('duas moedas não se somam sem cotação, e com cotação a data dela aparece', async () => {
  const items = [item(), item({ id: 'c2', name: 'Assinatura', currency: 'USD', prices: [{ from: '2024-01-10', cents: 2000 }] })]
  const first = open(<FinancePage />, { data: book({ items }) })
  const month = await screen.findByRole('region', { name: 'Este mês' })
  expect(month).toHaveTextContent('R$ 54,90'); expect(month).toHaveTextContent('US$ 20,00'); expect(month).toHaveTextContent('Sem cotação de USD, as moedas não são somadas.')
  first.unmount()
  open(<FinancePage />, { data: book({ items, settings: { base: 'BRL', quotes: [{ currency: 'USD', micros: 5_000_000, date: '2026-01-02' }] } }) })
  expect(await screen.findByRole('region', { name: 'Este mês' })).toHaveTextContent('Tudo em BRL: R$ 154,90, com a cotação que você informou em 02/01/2026.')
})
it('com cotação, a energia continua fora do que se paga e dita como estimativa', async () => {
  const items = [item(), item({ id: 'c2', name: 'Assinatura', currency: 'USD', prices: [{ from: '2024-01-10', cents: 2000 }] })]
  open(<FinancePage />, { data: book({ items, energy: [power()], settings: { base: 'BRL', quotes: [{ currency: 'USD', micros: 5_000_000, date: '2026-01-02' }] } }) })
  expect((await screen.findByRole('region', { name: 'Este mês' })).textContent).toMatch(/Tudo em BRL: R\$ 154,90, com a cotação que você informou em 02\/01\/2026\. À parte, R\$ \d+,\d\d de energia, estimativa\./)
})
it('máquina fora do alcance aparece como "Outros", sem abrir nem mudar; a que só não está na lista não é chamada de removida', async () => {
  const other = { machine: '*', machineName: 'Outros', away: 'other' as const }
  open(<FinancePage />, { data: book({ items: [item({ id: 'c2', name: 'Outros', ...other }), item({ id: 'c3', name: 'Backup', machine: 'nova', machineName: 'vps-nova' })], energy: [power(other), power(other)] }) })
  const costs = await screen.findByRole('region', { name: 'Custos' })
  expect(costs).toHaveTextContent('Outros · Servidor'); expect(costs).toHaveTextContent('vps-nova · Servidor')
  expect(document.body).not.toHaveTextContent('removida')
  expect(within(costs).getAllByRole('link').map(link => link.textContent)).toEqual(['Backup'])
  expect(within(costs).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['Mudar o preço de Backup'])
  expect(within(screen.getByRole('region', { name: 'Energia (estimativa)' })).queryByRole('link')).toBeNull()
})
it('em um custo único a edição corrige o preço do dia da compra, sem pedir data', async () => {
  open(<FinancePage />, { data: book({ items: [item({ name: 'Placa', recurrence: 'once', start: '2024-05-01', prices: [{ from: '2024-05-01', cents: 50_000 }, { from: '2024-06-01', cents: 90_000 }] })] }) })
  expect(await screen.findByRole('region', { name: 'Custos' })).toHaveTextContent('R$ 500,00')
  await userEvent.click(screen.getByRole('button', { name: 'Mudar o preço de Placa', hidden: true }))
  expect(screen.queryByLabelText('Vale a partir de')).toBeNull()
  await userEvent.type(screen.getByRole('textbox', { name: /^Preço certo/, hidden: true }), '600')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar preço', hidden: true }))
  await waitFor(() => expect(changes()).toEqual([['finance/items/c1/prices', { from: '2024-05-01', cents: 60_000 }, 'POST']]))
})
it('mudar a recorrência de um custo antigo diz quais meses mudam e só envia com um sim', async () => {
  open(<><ItemSheet pc="" item="c1" onClose={() => {}} /><Dialogs /></>, { data: book({ items: [item()] }) })
  await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Quando se paga' }), 'yearly')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  expect(await screen.findByText(/de 01\/2024 a .*informe o fim deste custo e crie outro/)).toBeInTheDocument()
  expect(changes()).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Mudar mesmo assim' }))
  await waitFor(() => expect(changes()).toEqual([['finance/items/c1', { recurrence: 'yearly', today: today(), past: true }, 'PATCH']]))
})
it('mudar só o vencimento não pergunta nada; tirar um preço que já valeu pergunta', async () => {
  const data = book({ items: [item({ prices: [{ from: '2024-01-10', cents: 5490 }, { from: '2024-03-01', cents: 6000 }] })] })
  open(<><ItemSheet pc="" item="c1" onClose={() => {}} /><Dialogs /></>, { data })
  await userEvent.type(await screen.findByLabelText(/^Dia do vencimento/), '5')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(changes()).toEqual([['finance/items/c1', { dueDay: 5, today: today() }, 'PATCH']]))
  await userEvent.click(screen.getByRole('button', { name: 'Tirar o preço de 10/01/2024' }))
  expect(await screen.findByText('Ele já valeu: o que foi contado de 01/2024 a 02/2024 passa a ter outro preço.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Tirar' }))
  await waitFor(() => expect(changes()[1]).toEqual(['finance/items/c1/prices/2024-01-10?today=' + today() + '&past=1', undefined, 'DELETE']))
})
it('energia: mudar só o fim encerra o mesmo período; parada, volta em um período novo', async () => {
  const gone = { machine: 'sumiu', machineName: 'antiga', away: 'removed' as const }
  const first = open(<EnergySheet pc="sumiu" item="" onClose={() => {}} />, { data: book({ energy: [power(gone)] }) })
  expect(await screen.findByRole('button', { name: 'Salvar' })).toBeDisabled()
  expect(screen.queryByLabelText(/^Vale a partir de/)).toBeNull()
  await userEvent.type(screen.getByLabelText(/^Fim, se houver/), '2024-06-30')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  const same = { machine: 'sumiu', currency: 'BRL', watts: 100, hours: 24, tariff: 10_000 }
  await waitFor(() => expect(changes()).toEqual([['finance/energy', { ...same, from: '2024-01-01', end: '2024-06-30' }, 'POST']]))
  first.unmount(); send.mockReset()
  open(<EnergySheet pc="sumiu" item="" onClose={() => {}} />, { data: book({ energy: [power(gone, { end: '2024-06-30' })] }) })
  expect(await screen.findByLabelText(/^Fim, se houver/)).toHaveValue('')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(changes()).toEqual([['finance/energy', { ...same, from: today(), end: null }, 'POST']]))
})
it('acesso retirado com a tela aberta: a recusa dos valores já esconde o que estava no bloco', async () => {
  const { container, queries } = open(<MachineCost pc="casa" />, { data: book({ items: [item()] }) })
  await waitFor(() => expect(container).toHaveTextContent('R$ 54,90 por mês'))
  // Nem a resposta do acesso chegou ainda: basta a recusa.
  send.mockImplementation((_device: unknown, path: string) => path === 'finance' ? Promise.reject(new api.ApiError('Seu acesso não permite isto.', 403)) : new Promise(() => {}))
  send.mockClear()
  await queries.invalidateQueries({ queryKey: ['finance'] })
  await waitFor(() => expect(container).toBeEmptyDOMElement())
  expect(calls()).toEqual(['finance', 'finance/access'])
})
it('ao chegar, o aparelho recebe a data de hoje, e não a de quando se pretendia comprar', async () => {
  const plan = device({ machine: null, machineName: null, state: 'planned', date: '2199-06-30' })
  const first = open(<MachineCostsSheet pc="casa" item="" onClose={() => {}} />, { data: book({ devices: [plan] }) })
  await userEvent.click(await screen.findByRole('button', { name: /^É o planejado/ }))
  await waitFor(() => expect(changes()).toEqual([['finance/devices/d1', { state: 'owned', machine: 'casa', date: today() }, 'PATCH']]))
  first.unmount(); send.mockReset()
  open(<DeviceSheet pc="" item="d1/chegou" onClose={() => {}} />, { data: book({ devices: [plan] }) })
  expect(await screen.findByLabelText('Data')).toHaveValue(today())
})
it('o planejado que chegou vira a máquina sem digitar nada de novo', async () => {
  const plan = device({ machine: null, machineName: null, state: 'planned', origin: 'built', cents: null, supplier: 'Loja Exemplo', note: 'Com garantia', parts: [{ name: 'Placa', cents: 40_000 }] })
  open(<DeviceSheet pc="" item="d1/chegou" onClose={() => {}} />, { data: book({ devices: [plan] }) })
  await userEvent.selectOptions(await screen.findByRole('combobox', { name: /^Máquina/ }), 'casa')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(changes()).toEqual([['finance/devices/d1', { name: 'Notebook', machine: 'casa', state: 'owned', origin: 'built', date: today(), currency: 'BRL', supplier: 'Loja Exemplo', note: 'Com garantia', cents: null, parts: [{ name: 'Placa', cents: 40_000 }] }, 'PATCH']]))
})
it('valor ilegível não salva, e o custo novo já vem com a máquina de onde foi aberto', async () => {
  open(<ItemSheet pc="" item="novo/casa" onClose={() => {}} />)
  await userEvent.type(await screen.findByRole('textbox', { name: /^Nome/ }), 'Servidor')
  await userEvent.type(screen.getByRole('textbox', { name: /^Valor/ }), 'dez')
  expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled()
  await userEvent.clear(screen.getByRole('textbox', { name: /^Valor/ }))
  await userEvent.type(screen.getByRole('textbox', { name: /^Valor/ }), '1.054,90')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(changes()).toEqual([['finance/items', { name: 'Servidor', machine: 'casa', category: 'server', currency: 'BRL', recurrence: 'monthly', start: today(), end: null, dueDay: null, supplier: null, note: null, cents: 105_490 }, 'POST']]))
})
it('o custo de máquina removida continua na lista, com o nome que ela tinha; quem só vê não muda nada', async () => {
  open(<FinancePage />, { can: { ...ALL, manage: false }, data: book({ items: [item({ machine: 'sumiu', machineName: 'vps-antiga', away: 'removed' })] }) })
  const costs = await screen.findByRole('region', { name: 'Custos' })
  expect(costs).toHaveTextContent('vps-antiga (removida)')
  expect(within(costs).queryByRole('button')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Custo' })).toBeNull()
})
it('o administrador decide ali quem mais vê', async () => {
  open(<FinanceSettingsSheet />, { can: { ...ALL, people: [{ id: 'u2', name: 'Caio Reis', role: 'dev', level: 'none' }] } })
  await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'O que Caio Reis pode no Financeiro' }), 'view')
  await waitFor(() => expect(changes()).toEqual([['finance/access/u2', { level: 'view' }, 'PATCH']]))
})

const month = () => today().slice(0, 7)
const measured = (change: Partial<Measured> = {}): Measured => ({ month: month(), machine: 'casa', machineName: 'Casa', provider: 'magalu', source: 'magalu-consumption', currency: 'BRL', cents: 4323, until: today(), at: 1, ...change })
const cloud = (change: Partial<CloudCosts> = {}): CloudCosts => ({ id: 'n1', name: 'Conta', provider: 'magalu', machines: [{ id: 'casa', name: 'Casa' }], state: 'measured', at: 1, ...change })
const region = (name: string | RegExp) => within(screen.getByRole('region', { name }))
it('um crédito aparece com o sinal, também o de poucos centavos', () => { expect([-125, -5, -100_000].map(cents => cash(cents, 'BRL'))).toEqual(['-R$ 1,25', '-R$ 0,05', '-R$ 1.000,00']) })
it('informado e medido lado a lado: o total do mês é um dos dois, nunca a soma, e a troca vale deste mês em diante', async () => {
  const data = book({ items: [item()], measured: [measured()], clouds: [cloud()] })
  open(<FinancePage />, { data })
  await screen.findByRole('region', { name: 'Medido pelos provedores' })
  expect(region('Este mês').getByText('R$ 54,90')).toBeVisible()
  const card = region('Medido pelos provedores')
  for (const text of ['R$ 54,90', 'R$ 43,23', 'R$ 11,67', 'medido abaixo do informado', 'No total: informado', 'Magalu Cloud']) expect(card.getByText(text)).toBeVisible()
  expect(document.body.textContent).not.toMatch(/98,13/)
  await userEvent.click(card.getByRole('button', { name: 'Trocar' }))
  expect(within(card.getByLabelText('A partir de')).getAllByRole('option').map(option => (option as HTMLOptionElement).value)).toEqual([month(), addMonths(month(), 1)])
  send.mockImplementation((_device: unknown, path: string) => Promise.resolve(path === 'finance/sources' ? { ...data, sources: [{ machine: 'casa', from: month(), source: 'measured' }] } : path === 'finance/access' ? ALL : data))
  await userEvent.click(card.getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(region('Este mês').getByText('R$ 43,23')).toBeVisible())
  expect(changes()).toEqual([['finance/sources', { machine: 'casa', from: month(), source: 'measured', today: today() }, 'POST']])
  expect(document.body.textContent).not.toMatch(/98,13/)
})
it('medido sem informado conta, e a tela diz isso; o resto da conta fica à parte, com o crédito negativo', async () => {
  open(<FinancePage />, { data: book({ measured: [measured(), measured({ machine: null, machineName: null, cents: -125, of: ['casa'] })], clouds: [cloud()] }) })
  expect(await screen.findByText('Conta o medido porque ninguém informou o valor.')).toBeVisible()
  expect(region('Este mês').getByText('R$ 41,98')).toBeVisible()
  const card = region('Medido pelos provedores')
  expect(card.getByText('-R$ 1,25')).toBeVisible()
  expect(card.getByText(/sem dividir entre elas\. Entra no total\./)).toBeVisible()
  expect(card.queryByRole('button', { name: 'Trocar' })).toBeNull()
})
it('mês que acabou sem a última leitura diz que está incompleto; dois OTGs na mesma máquina mostram o mesmo custo e mudam o mesmo preço', async () => {
  const past = addMonths(month(), -1), data = book({ items: [item({ machine: 'gemea', machineName: 'Gêmea' })], measured: [measured(), measured({ month: past, until: past + '-20', partial: true })], clouds: [cloud()], same: [['casa', 'gemea']],
    suggestions: [{ machine: 'casa', machineName: 'Casa', provider: 'hostinger', kind: 'plan', currency: 'BRL', cents: 5999, at: 1 }] })
  const first = open(<FinancePage />, { data })
  await screen.findByRole('region', { name: 'Medido pelos provedores' })
  expect(region('Este mês').getByText('R$ 54,90')).toBeVisible()
  expect(screen.queryByText(/^Valor incompleto/)).toBeNull()
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Mês' }), past)
  expect(screen.getByText('Valor incompleto: falta a última leitura deste mês.')).toBeVisible()
  first.unmount(); send.mockReset()
  open(<><MachineCostsSheet pc="casa" item="" onClose={() => {}} /><Dialogs /></>, { data })
  await userEvent.click(await screen.findByRole('button', { name: 'Usar este valor' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Usar o preço do provedor?' })).getByRole('button', { name: 'Usar este valor' }))
  await waitFor(() => expect(changes()).toEqual([['finance/items/c1/prices', { from: today(), cents: 5999 }, 'POST']]))
})
it('moedas diferentes não viram uma diferença nem uma soma', async () => {
  open(<FinancePage />, { data: book({ items: [item()], measured: [measured({ currency: 'USD', cents: 1148 })] }) })
  expect(await screen.findByText('Moedas diferentes')).toBeVisible()
  expect(region('Este mês').queryByText(/US\$/)).toBeNull()
})
it('no bloco, o medido diz até quando vai', async () => {
  open(<MachineCost pc="casa" />, { data: book({ measured: [measured()] }) })
  expect(await screen.findByRole('button')).toHaveTextContent('Custo: R$ 43,23 neste mês, medido até ' + dayText(today()))
})
it('"Usar este valor" muda o preço do custo que já existe só depois do sim, ou abre um novo já preenchido', async () => {
  const suggestions: Book['suggestions'] = [{ machine: 'casa', machineName: 'Casa', provider: 'hostinger', kind: 'plan', currency: 'BRL', cents: 5999, renewal: 9999, renews: '2027-01-05', at: 1 }], clouds = [cloud({ provider: 'hostinger', state: 'suggested' })]
  const first = open(<><MachineCostsSheet pc="casa" item="" onClose={() => {}} /><Dialogs /></>, { data: book({ items: [item()], suggestions, clouds }) })
  expect(await screen.findByText('Preço do plano no provedor: R$ 59,99 por mês. Na renovação, em 05/01/2027, passa a R$ 99,99.')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Usar este valor' }))
  expect(changes()).toEqual([])
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Usar o preço do provedor?' })).getByRole('button', { name: 'Usar este valor' }))
  await waitFor(() => expect(changes()).toEqual([['finance/items/c1/prices', { from: today(), cents: 5999 }, 'POST']]))
  first.unmount(); send.mockReset()
  open(<ItemSheet pc="" item="novo/casa/sugestao" onClose={() => {}} />, { data: book({ suggestions, clouds }) })
  expect(await screen.findByLabelText('Valor')).toHaveValue('59,99')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(changes()).toHaveLength(1))
  expect(changes()[0]![1]).toMatchObject({ machine: 'casa', cents: 5999, currency: 'BRL', recurrence: 'monthly', category: 'server', supplier: 'Hostinger' })
})
it('a consulta cobrada da Amazon só liga depois de ler o preço; o Google diz que não informa', async () => {
  const clouds = [cloud({ id: 'n2', name: 'Minha Amazon', provider: 'aws-ec2', state: 'off', explorer: false }), cloud({ id: 'n3', provider: 'google', state: 'untold' })]
  const first = open(<MachineCostsSheet pc="casa" item="" onClose={() => {}} />, { data: book({ clouds: [clouds[1]!] }) })
  expect(await screen.findByText('O Google não informa o gasto. Use o valor da fatura.')).toBeVisible()
  first.unmount()
  open(<><FinanceSettingsSheet /><Dialogs /></>, { data: book({ clouds }) })
  await userEvent.click(await screen.findByRole('switch', { name: 'Minha Amazon' }))
  const ask = within(await screen.findByRole('dialog', { name: 'Ligar a consulta de custo da Amazon?' }))
  expect(ask.getByText(/US\$ 0,01 por página/)).toBeVisible()
  expect(changes()).toEqual([])
  await userEvent.click(ask.getByRole('button', { name: 'Ligar a consulta' }))
  await waitFor(() => expect(changes()).toEqual([['finance/clouds/n2', { explorer: true }, 'PATCH']]))
})
