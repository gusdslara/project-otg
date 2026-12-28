// Financeiro: custos, aparelhos, energia e quem vê. Todos os valores são inventados.
import { bookFor, rewritten, validDay, withDueDay, type Book, type CloudCosts, type CostItem, type Device, type EnergyRate, type FinanceLevel, type Measured, type SourceChoice } from '../../../shared/finance.ts'
import { Fail, world, type Part } from '../core'
import type { Row } from '../data'
import { capsOn, person } from './contas'

const day = (months: number, date: number) => { const now = new Date(), at = new Date(Date.UTC(now.getFullYear(), now.getMonth() + months, date)); return at.toISOString().slice(0, 10) }
const item = (id: string, name: string, cents: number, more: Partial<CostItem> = {}): CostItem => { const start = more.start ?? day(-14, 10); return { id, name, machine: null, machineName: null, category: 'other', currency: 'BRL', recurrence: 'monthly', start, end: null, dueDay: null, supplier: null, note: null, prices: [{ from: start, cents }], ...more } }
const device = (id: string, name: string, more: Partial<Device>): Device => ({ id, name, machine: null, machineName: null, state: 'owned', origin: 'bought', date: null, cents: null, currency: 'BRL', supplier: null, note: null, parts: [], ...more })
const start = (): Book => ({
  items: [
    item('c-vps', 'Servidor de produção', 8990, { machine: 'vps', machineName: 'VPS de produção', category: 'server', supplier: 'Provedor Exemplo', dueDay: 10, prices: [{ from: day(-14, 10), cents: 7990 }, { from: day(-3, 1), cents: 8990 }] }),
    item('c-dominio', 'exemplo.com', 6000, { category: 'domain', recurrence: 'yearly', supplier: 'Registro Exemplo' }),
    item('c-ia', 'Assinatura de IA', 2000, { category: 'ai', currency: 'USD', dueDay: 28 }),
    item('c-antigo', 'Servidor antigo', 4500, { machine: 'aposentada', machineName: 'vps-antiga', category: 'server', end: day(-2, 9) }),
  ],
  devices: [
    device('d-casa', 'Desktop de casa', { machine: 'casa', machineName: 'Desktop de casa', origin: 'built', date: day(-20, 3), parts: [{ name: 'Processador', cents: 120000 }, { name: 'Memória', cents: 45050 }, { name: 'Gabinete e fonte', cents: 60000 }] }),
    device('d-celular', 'Celular antigo', { machine: 'termux', machineName: 'Celular', origin: 'free' }),
    device('d-plano', 'Notebook que quero comprar', { state: 'planned', cents: 450000, supplier: 'Loja Exemplo', note: 'Com 32 GB de memória' }),
  ],
  energy: [{ machine: 'casa', machineName: 'Desktop de casa', rates: [{ from: day(-10, 1), end: null, currency: 'BRL', watts: 90, hours: 10, tariff: 9234 }] }],
  settings: { base: 'BRL', quotes: [] },
})
/** O que os provedores mediram, com um caso de cada: igual ao informado não, sem informado, só o preço do plano, consulta desligada e o que não informa. */
const measuredBook = (): Pick<Book, 'measured' | 'suggestions' | 'clouds'> => {
  const at = Date.now() - 3 * 3_600_000, yesterday = day(0, new Date().getDate() - 1), month = (back: number) => day(-back, 1).slice(0, 7)
  const row = (more: Partial<Measured>): Measured => ({ month: month(0), machine: 'vps', machineName: 'VPS de produção', provider: 'magalu', source: 'magalu-consumption', currency: 'BRL', cents: 7235, until: yesterday < day(0, 1) ? day(0, 1) : yesterday, at, ...more })
  const cloud = (id: string, name: string, provider: CloudCosts['provider'], state: CloudCosts['state'], machine: string, more: Partial<CloudCosts> = {}): CloudCosts => ({ id, name, provider, state, machines: [{ id: machine, name: null }], at, ...more })
  const casa = { machine: 'casa', machineName: 'Desktop de casa', provider: 'azure', source: 'azure-cost-management' } as const
  return {
    measured: [row({ month: month(1), cents: 8110, until: day(0, 0) }), row({}), row({ ...casa, cents: 4323 }), row({ ...casa, machine: null, machineName: null, cents: -125, of: ['casa'] }), row({ machine: null, machineName: null, cents: 1290, of: ['vps'] })],
    suggestions: [{ machine: 'notebook', machineName: null, provider: 'hostinger', kind: 'plan', currency: 'BRL', cents: 5999, renewal: 9999, renews: day(4, 5), at }],
    clouds: [cloud('n-magalu', 'Magalu Cloud', 'magalu', 'measured', 'vps'), cloud('n-azure', 'Microsoft Azure', 'azure', 'measured', 'casa'), cloud('n-hostinger', 'Hostinger', 'hostinger', 'suggested', 'notebook'), cloud('n-amazon', 'Amazon EC2', 'aws-ec2', 'off', 'vazia', { explorer: false }), cloud('n-google', 'Google Cloud', 'google', 'untold', 'termux')],
  }
}
const state: { book: Book; levels: Map<string, FinanceLevel>; ready: boolean } = { book: start(), levels: new Map(), ready: true }

const level = (): FinanceLevel => person().role === 'admin' ? 'manage' : state.levels.get(person().id) ?? 'none'
const refuse = (capability: string) => new Fail(403, 'Seu acesso não permite isto. Peça a um administrador.', { capability })
/** Quem não alcança a máquina recebe "Outros". Só o administrador sabe que uma foi removida. */
const awayOf = (machine: string) => world.pcs.has(machine) ? capsOn(machine).length ? undefined : 'other' : person().role === 'admin' ? 'removed' : 'other'
/** Reescrever um mês que já passou pede o sim da pessoa, como no servidor. */
const settle = (before: CostItem, after: CostItem, today: unknown, past: boolean) => { if (!past && rewritten(before, after, validDay(today) ? today : day(0, new Date().getDate())).length) throw new Fail(409, 'Esta mudança altera meses que já passaram. Confirme a correção, ou informe o fim deste custo e crie outro.', { past: true }) }
const book = (): Row => { if (level() === 'none') throw refuse('finance.view'); if (!state.ready) throw new Fail(422, 'O Financeiro fica no Postgres. Configure o banco do intermediador para usar isto.'); 
  const told = structuredClone(state.book)
  for (const row of [...told.measured ?? [], ...told.suggestions ?? []]) if (row.machine) row.machineName = nameOf(row.machine)
  for (const cloud of told.clouds ?? []) { for (const machine of cloud.machines) machine.name = nameOf(machine.id); if (person().role !== 'admin') { delete cloud.id; delete cloud.name; delete cloud.explorer } }
  return bookFor(told, awayOf)
}
const nameOf = (machine: string): string | null => { const pc = world.pcs.get(machine); return pc ? pc.data.info?.name ?? pc.data.machine.name : null }
/** Muda e responde com tudo, como o servidor. */
const change = (work: () => void) => { if (level() !== 'manage') throw refuse('finance.manage'); book(); work(); return book() }
const one = <T extends { id: string }>(list: T[], id: string, gone: string): T => { const found = list.find(entry => entry.id === id); if (!found) throw new Fail(404, gone); return found }
const GONE = 'Este custo não existe mais.', NO_DEVICE = 'Este aparelho não existe mais.'
const named = (machine: string | null) => { if (machine === null) return null; const pc = world.pcs.get(machine); if (!pc) throw new Fail(404, 'Máquina indisponível.'); return (pc.data.info?.name ?? pc.data.machine.name) as string }
const sorted = <T extends { from: string }>(list: T[], next: T) => [...list.filter(entry => entry.from !== next.from), next].sort((a, b) => a.from.localeCompare(b.from))
const fresh = () => crypto.randomUUID()
/** Uma compra por máquina, e o grátis nunca guarda valor. */
const settled = (next: Device): Device => {
  if (next.state === 'planned' && next.machine) throw new Fail(400, 'Um aparelho planejado ainda não é uma máquina. Marque que ele chegou para ligar os dois.')
  if (next.machine && state.book.devices.some(entry => entry.id !== next.id && entry.machine === next.machine)) throw new Fail(409, 'Esta máquina já tem a compra informada. Mude a que existe.')
  const parts = next.origin === 'built' ? next.parts : []
  return { ...next, parts, cents: next.origin === 'free' || parts.length ? null : next.cents }
}
const accessOf = (): Row => ({ view: level() !== 'none', manage: level() === 'manage', ready: state.ready,
  ...(person().role === 'admin' && state.ready ? { people: world.users.filter(user => user.role !== 'admin' && user.state !== 'disabled').map(({ id, name, role }) => ({ id, name, role, level: state.levels.get(id) ?? 'none' })) } : {}) })

export const financeiro: Part = {
  relay: {
    'GET finance': () => book(),
    'GET finance/access': accessOf,
    'PATCH finance/access/:id': ({ id, body }) => {
      if (person().role !== 'admin') throw new Fail(403, 'Só um administrador decide quem vê o Financeiro.')
      if (body.level === 'none') state.levels.delete(id); else state.levels.set(id, body.level)
      return accessOf()
    },
    'POST finance/items': ({ body }) => change(() => { const { cents, ...rest } = body; state.book.items.push({ ...rest, id: fresh(), machineName: named(rest.machine), prices: [{ from: rest.start, cents }] } as CostItem) }),
    'PATCH finance/items/:id': ({ id, body }) => change(() => {
      const found = one(state.book.items, id, GONE), { today, past, ...patch } = body
      const next = { ...withDueDay(found, patch.dueDay === undefined ? found.dueDay : patch.dueDay as number | null, validDay(today) ? today : day(0, new Date().getDate())), ...patch } as CostItem
      settle(found, next, today, past === true)
      Object.assign(found, next, body.machine === undefined || body.machine === found.machine ? {} : { machineName: named(body.machine) }) }),
    'DELETE finance/items/:id': ({ id }) => change(() => { one(state.book.items, id, GONE); state.book.items = state.book.items.filter(entry => entry.id !== id) }),
    'POST finance/items/:id/prices': ({ id, body }) => change(() => { const found = one(state.book.items, id, GONE); found.prices = sorted(found.prices, { from: body.from, cents: body.cents }) }),
    'DELETE finance/items/:id/prices/:from': ({ id, second, url }) => change(() => { const found = one(state.book.items, id, GONE); if (found.prices.length < 2) throw new Fail(409, 'O custo precisa de pelo menos um preço.');
      const prices = found.prices.filter(price => price.from !== second)
      settle(found, { ...found, prices }, url.searchParams.get('today'), url.searchParams.get('past') === '1')
      found.prices = prices }),
    'POST finance/devices': ({ body }) => change(() => { state.book.devices.push(settled({ ...body, id: fresh(), machineName: named(body.machine) } as Device)) }),
    'PATCH finance/devices/:id': ({ id, body }) => change(() => { const found = one(state.book.devices, id, NO_DEVICE); Object.assign(found, settled({ ...found, ...body, ...(body.machine === undefined || body.machine === found.machine ? {} : { machineName: named(body.machine) }) })) }),
    'DELETE finance/devices/:id': ({ id }) => change(() => { one(state.book.devices, id, NO_DEVICE); state.book.devices = state.book.devices.filter(entry => entry.id !== id) }),
    'POST finance/energy': ({ body }) => change(() => {
      const { machine, ...rate } = body as unknown as EnergyRate & { machine: string }, before = state.book.energy.find(entry => entry.machine === machine)
      state.book.energy = [...state.book.energy.filter(entry => entry !== before), { machine, machineName: before && !world.pcs.has(machine) ? before.machineName : named(machine), rates: sorted(before?.rates ?? [], rate) }]
    }),
    'DELETE finance/energy/:machine': ({ id }) => change(() => { state.book.energy = state.book.energy.filter(entry => entry.machine !== id) }),
    'PATCH finance/settings': ({ body }) => change(() => { Object.assign(state.book.settings, body) }),
    'POST finance/sources': ({ body }) => change(() => {
      const { machine, from, source } = body as unknown as SourceChoice
      if (!/^\d{4}-\d{2}$/.test(from ?? '') || from < day(0, 1).slice(0, 7)) throw new Fail(400, 'A troca vale deste mês em diante: os meses que já passaram não mudam.')
      if (source !== 'informed' && source !== 'measured') throw new Fail(400, 'Diga se conta o informado ou o medido.')
      named(machine)
      state.book.sources = [...(state.book.sources ?? []).filter(choice => choice.machine !== machine || choice.from < from), { machine, from, source }]
    }),
    'PATCH finance/clouds/:id': ({ id, body }) => change(() => {
      if (person().role !== 'admin') throw new Fail(403, 'Só um administrador liga a consulta de custo cobrada.')
      const cloud = one((state.book.clouds ?? []) as (CloudCosts & { id: string })[], id, 'Esta conta de nuvem não está conectada a nenhuma máquina.')
      if (cloud.provider !== 'aws-ec2') throw new Fail(409, 'Só a consulta de custo da Amazon é cobrada, e só ela se liga aqui.')
      Object.assign(cloud, { explorer: body.explorer, state: body.explorer ? 'waiting' : 'off' })
    }),
  },
  control: {
    /** Começa sem nada informado, sem o Postgres, ou com o que os provedores mediram. */
    financeiro: body => { if (body.empty) state.book = { items: [], devices: [], energy: [], settings: { base: 'BRL', quotes: [] } }; if (body.measured) Object.assign(state.book, measuredBook()); if (body.ready === false) state.ready = false },
  },
  reset() { state.book = start(); state.levels = new Map(); state.ready = true },
}
