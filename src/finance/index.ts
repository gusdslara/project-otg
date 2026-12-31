import { bookFor, informedIn, rewritten, withDueDay, type Away, type Book, type Consent, type CostItem, type Device, type FinanceAccess, type FinanceCapability, type FinanceRoute } from '../../shared/finance.ts'
import { HttpError, reply, type Data, type Reply } from '../common.ts'
import type { RelayCall, RelayModuleFactory } from '../relay-modules.ts'
import { consent, day, deviceInput, devicePatch, energyInput, itemInput, itemPatch, levelInput, ordered, priceInput, settingsInput, settle, sourceInput } from './input.ts'
import type { FinanceStore, Place } from './store.ts'

const NO_DATABASE = 'O Financeiro fica no Postgres. Configure o banco do intermediador para usar isto.', NO_ITEM = 'Este custo não existe mais.', NO_DEVICE = 'Este aparelho não existe mais.'
const PAST = 'Esta mudança altera meses que já passaram. Confirme a correção, ou informe o fim deste custo e crie outro.'
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** What the machines cost. Only an administrator enters, and whoever an administrator lets in; the check comes before any reading. */
export const financeModule = (store?: FinanceStore): RelayModuleFactory => ({ audit, accounts, directory, machines, services }) => {
  const db = (): FinanceStore => { if (!store) throw new HttpError(422, NO_DATABASE); return store }
  if (store) services.informed = async month => informedIn(await store.book(), month)
  const administrator = ({ who }: RelayCall) => Boolean(who) && (!who!.account || who!.account.role === 'admin')

  async function reach(call: RelayCall): Promise<Record<'view' | 'manage', boolean>> {
    if (administrator(call)) return { view: true, manage: true }
    const level = store && call.who?.account ? await store.levelOf(call.who.account.id) : 'none'
    return { view: level !== 'none', manage: level === 'manage' }
  }
  async function need(call: RelayCall, capability: FinanceCapability) {
    const { view, manage } = await reach(call)
    if (!(capability === 'finance.manage' ? manage : view)) throw new HttpError(403, 'Seu acesso não permite isto. Peça a um administrador.', { capability })
  }

  /**
   * By the grant, and not by the list of machines, which leaves out one that has not called since the relay started. The grant goes away with
   * a removed machine, so its name stays only with administrators.
   */
  function awayFor(call: RelayCall): (machine: string) => Away | undefined {
    const all = administrator(call)
    return machine => !all && !directory?.reach(call.who!.account!.id, machine) ? 'other' : machines.get(machine) ? undefined : 'removed'
  }
  /** What somebody asks to change, when it is theirs to see. Out of reach is the same as not there. */
  async function known<K extends 'items' | 'devices'>(call: RelayCall, kind: K): Promise<K extends 'items' ? CostItem : Device> {
    const missing = kind === 'items' ? NO_ITEM : NO_DEVICE, { id } = call.params
    const found = UUID.test(id) ? (await db().book())[kind].find(item => item.id === id) : undefined
    if (!found || (found.machine !== null && awayFor(call)(found.machine) === 'other')) throw new HttpError(404, missing)
    return found as K extends 'items' ? CostItem : Device
  }
  /** Refuses to rewrite a month that is over without a yes. With it, the log says so. */
  function settled(before: CostItem, after: CostItem, { today, past }: Required<Consent>) {
    if (!rewritten(before, after, today).length) return undefined
    if (!past) throw new HttpError(409, PAST, { past: true })
    return { past: true }
  }

  /** The machine has to be one this person sees when it is chosen. What already pointed to one that left keeps the name it had. */
  function place({ who }: RelayCall, machine: string | null): Place {
    if (machine === null) return { machine, machineName: null }
    const found = accounts.machines(who!).find(item => item.id === machine)
    if (!found) throw new HttpError(404, 'Máquina indisponível.')
    return { machine, machineName: found.name }
  }

  /** A change with its line in the log, also when it is refused. The line has the name of what changed and never an amount. */
  const change = (action: string, work: (call: RelayCall, note: (target: string, machine?: string | null, params?: Data) => void) => Promise<Reply>) => async (call: RelayCall): Promise<Reply> => {
    let target: string | undefined = typeof call.body?.name === 'string' ? call.body.name.slice(0, 120) : call.params.id ?? call.params.machine, machine: string | null = null, params: Data | undefined
    const { who } = call, end = (result: 'ok' | 'denied' | 'failed', detail?: string) =>
      audit({ user: who?.account ? { id: who.account.id, name: who.account.name } : null, ip: call.ip ?? null, machine, action, target, result, ...(params ? { params } : {}), ...(detail ? { detail } : {}) })
    try {
      await need(call, 'finance.manage')
      const answer = await work(call, (name, where, more) => { target = name; machine = where ?? null; params = more })
      end('ok')
      return answer
    } catch (error) {
      const known = error instanceof HttpError
      end(known && error.status === 403 ? 'denied' : 'failed', known ? error.message : undefined)
      throw error
    }
  }
  /** What the providers measured, beside what was informed. Which account it is, and the paid question, are of administrators. */
  async function whole(call: RelayCall): Promise<Book> {
    const [book, found] = await Promise.all([db().book(), services.costs?.report()]), admin = administrator(call), names = new Map(accounts.machines(call.who!).map(item => [item.id, item.name])), nameOf = (machine: string) => names.get(machine) ?? null
    if (!found || !(found.measured.length || found.clouds.length)) return book
    const named = <T extends { machine: string | null; machineName: string | null }>(row: T): T => ({ ...row, machineName: row.machine === null ? null : nameOf(row.machine) })
    return { ...book, ...(found.same.length ? { same: found.same } : {}), measured: found.measured.map(named), suggestions: found.suggestions.map(named),
      clouds: found.clouds.map(({ id, name, explorer, machines: list, ...cloud }) => ({ ...cloud, ...(admin ? { id, name, ...(explorer === undefined ? {} : { explorer }) } : {}), machines: list.map(item => ({ id: item.id, name: nameOf(item.id) })) })) }
  }
  const done = async (call: RelayCall) => reply({ ...bookFor(await whole(call), awayFor(call)) })

  const routes: Record<FinanceRoute, (call: RelayCall) => Promise<Reply>> = {
    'GET finance': async call => { await need(call, 'finance.view'); return done(call) },
    'GET finance/access': async call => {
      const ready = Boolean(store), found: FinanceAccess = { ...await reach(call), ready }
      if (!ready || !directory || !administrator(call)) return reply({ ...found })
      const levels = await store!.levels()
      return reply({ ...found, people: directory.users().filter(user => user.role !== 'admin' && user.state !== 'disabled').map(({ id, name, role }) => ({ id, name, role, level: levels.get(id) ?? 'none' })) })
    },
    'PATCH finance/access/:id': change('finance/access', async (call, note) => {
      if (!administrator(call)) throw new HttpError(403, 'Só um administrador decide quem vê o Financeiro.')
      const user = directory?.user(call.params.id), level = levelInput(call.body!)
      if (!user) throw new HttpError(404, 'Pessoa não encontrada.')
      note(user.name, null, { level })
      if (user.role === 'admin') throw new HttpError(409, 'Um administrador já vê e muda o Financeiro.')
      await db().setLevel(user.id, level)
      return routes['GET finance/access'](call)
    }),

    'POST finance/items': change('finance/items', async (call, note) => {
      const input = itemInput(call.body!), where = place(call, input.machine)
      note(input.name, input.machine)
      await db().addItem({ ...input, ...where })
      return done(call)
    }),
    'PATCH finance/items/:id': change('PATCH finance/items', async (call, note) => {
      const before = await known(call, 'items'), patch = itemPatch(call.body!), when = consent(call.body!)
      const { dueBefore, ...due } = withDueDay(before, patch.dueDay === undefined ? before.dueDay : patch.dueDay, when.today), next = ordered({ ...due, dueBefore, ...patch })
      note(next.name, next.machine)
      note(next.name, next.machine, settled(before, next, when))
      await db().changeItem(before.id, { ...patch, dueBefore, ...(next.machine === before.machine ? {} : place(call, next.machine)) })
      return done(call)
    }),
    'DELETE finance/items/:id': change('DELETE finance/items', async (call, note) => { const { id, machine } = await known(call, 'items'); note(await db().removeItem(id), machine); return done(call) }),
    'POST finance/items/:id/prices': change('finance/prices', async (call, note) => { const { id, machine } = await known(call, 'items'); note(await db().setPrice(id, priceInput(call.body!)), machine); return done(call) }),
    'DELETE finance/items/:id/prices/:from': change('DELETE finance/prices', async (call, note) => {
      const before = await known(call, 'items'), from = day(call.params.from), prices = before.prices.filter(price => price.from !== from)
      note(before.name, before.machine)
      if (prices.length) note(before.name, before.machine, settled(before, { ...before, prices }, consent(call.query ?? {})))
      await db().removePrice(before.id, from)
      return done(call)
    }),

    'POST finance/devices': change('finance/devices', async (call, note) => {
      const input = deviceInput(call.body!), where = place(call, input.machine)
      note(input.name, input.machine)
      await db().addDevice({ ...input, ...where })
      return done(call)
    }),
    'PATCH finance/devices/:id': change('PATCH finance/devices', async (call, note) => {
      const before = await known(call, 'devices'), patch = devicePatch(call.body!), next = settle({ ...before, ...patch })
      note(next.name, next.machine)
      await db().changeDevice(before.id, { ...patch, cents: next.cents, parts: next.parts, ...(next.machine === before.machine ? {} : place(call, next.machine)) })
      return done(call)
    }),
    'DELETE finance/devices/:id': change('DELETE finance/devices', async (call, note) => { const { id, machine } = await known(call, 'devices'); note(await db().removeDevice(id), machine); return done(call) }),

    'POST finance/energy': change('finance/energy', async (call, note) => {
      // The one of a machine that left can still be ended or corrected, like its costs. Only the first one asks for a machine that is here.
      const input = energyInput(call.body!), kept = awayFor(call)(input.machine) === 'removed' ? (await db().book()).energy.find(item => item.machine === input.machine) : undefined
      const { machineName } = kept ?? place(call, input.machine)
      note(machineName ?? input.machine, input.machine)
      await db().setEnergy(input, machineName)
      return done(call)
    }),
    'DELETE finance/energy/:machine': change('DELETE finance/energy', async (call, note) => {
      const { machine } = call.params
      note(machine, machine)
      if (awayFor(call)(machine) === 'other') throw new HttpError(404, 'Máquina indisponível.')
      await db().removeEnergy(machine)
      return done(call)
    }),
    'POST finance/sources': change('finance/sources', async (call, note) => {
      const choice = sourceInput(call.body!), gone = awayFor(call)(choice.machine) === 'removed' && (await whole(call)).measured?.some(row => row.machine === choice.machine)
      note(gone ? choice.machine : place(call, choice.machine).machineName!, choice.machine, { source: choice.source, from: choice.from })
      // A choice made by another OTG of the same machine is about the same cost.
      await db().setSource(choice, (await services.costs?.report())?.same.find(group => group.includes(choice.machine)))
      return done(call)
    }),
    'PATCH finance/clouds/:id': change('finance/clouds', async (call, note) => {
      if (!administrator(call)) throw new HttpError(403, 'Só um administrador liga a consulta de custo cobrada.')
      if (typeof call.body?.explorer !== 'boolean') throw new HttpError(400, 'Diga se a consulta fica ligada.')
      const { costs } = services, found = (await costs?.report())?.clouds.find(cloud => cloud.id === call.params.id)
      if (!costs || !found) throw new HttpError(404, 'Esta conta de nuvem não está conectada a nenhuma máquina.')
      note(found.name!, null, { explorer: call.body.explorer })
      await costs.explorer(call.params.id, call.body.explorer)
      return done(call)
    }),
    'PATCH finance/settings': change('finance/settings', async call => { await db().changeSettings(settingsInput(call.body as Data)); return done(call) }),
  }
  return { routes }
}
