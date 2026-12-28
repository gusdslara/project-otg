import type { Book, CostItem, Currency, Device, DeviceInput, Energy, EnergyInput, FinanceLevel, FinanceSettings, ItemInput, Price, SourceChoice } from '../../shared/finance.ts'
import { HttpError, type Data } from '../common.ts'
import { bypasses, migrate, migrationFiles, type Target } from '../kanban/migrate.ts'

/** Single-tenant installation: the same one of the board and of the accounts, never taken from a request. */
const TENANT = '00000000-0000-4000-8000-000000000001'
export const FINANCE: Target = { schema: 'finance', role: 'otg_finance_app', lock: 7_061_202_615, name: 'do Financeiro' }

/** The machine and its name of now, or null for what is of no machine. */
export type Place = { machine: string | null; machineName: string | null }
/** Every query already carries the tenant as $1. */
type Query = (text: string, values?: unknown[]) => Promise<Data[]>

const COLUMNS = { name: 'name', machine: 'machine', machineName: 'machine_name', category: 'category', currency: 'currency', recurrence: 'recurrence', start: 'starts_on', end: 'ends_on', dueDay: 'due_day',
  supplier: 'supplier', note: 'note', state: 'state', origin: 'origin', date: 'acquired_on', cents: 'cents' } as const
/** The columns of what came, and the values in the same order. The names come from the list above, never from the request. */
const columnsOf = (patch: object) => (Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).filter(key => (patch as Data)[key] !== undefined).map(key => ({ column: COLUMNS[key], value: (patch as Data)[key] }))
const gone = (what: string) => new HttpError(404, what)
const NO_ITEM = 'Este custo não existe mais.', NO_DEVICE = 'Este aparelho não existe mais.'

/** What the machines cost, in the same Postgres of the accounts. Nothing is answered while it is out: a wrong total is worse than none. */
export function createFinanceStore({ databaseUrl, migrationUrl, tenantId = TENANT, onError }: { databaseUrl: string; migrationUrl?: string; tenantId?: string; onError?: (error: unknown) => void }) {
  let pool: { connect: () => Promise<any>; end: () => Promise<void> } | undefined, demote = false

  async function transaction<T>(work: (query: Query) => Promise<T>, begin = 'begin'): Promise<T> {
    if (!pool) throw new HttpError(503, 'O banco do Financeiro está fora do ar. Tente de novo em um minuto.')
    const client = await pool.connect()
    let broken: Error | undefined
    try {
      await client.query(begin)
      if (demote) await client.query('set local role ' + FINANCE.role)
      await client.query("select set_config('app.tenant_id', $1, true)", [tenantId])
      const result = await work(async (text, values = []) => (await client.query(text, [tenantId, ...values])).rows)
      await client.query('commit')
      return result
    } catch (error) {
      await client.query('rollback').catch((failure: Error) => { broken = failure })
      if ((error as Data)?.code === '23505' && (error as Data).constraint === 'devices_machine') throw new HttpError(409, 'Esta máquina já tem a compra informada. Mude a que existe.')
      throw error
    } finally { client.release(broken) }
  }
  const insert = async (query: Query, table: string, values: object) => {
    const list = columnsOf(values)
    const [row] = await query(`insert into finance.${table} (tenant_id, ${list.map(item => item.column).join(', ')}) values ($1, ${list.map((_, index) => '$' + (index + 2)).join(', ')}) returning id`, list.map(item => item.value))
    return row.id as string
  }
  /** Gives back the name, for the log. */
  const update = async (query: Query, table: string, id: string, values: object, missing: string) => {
    const list = columnsOf(values)
    const [row] = await query(`update finance.${table} set ${['tenant_id = tenant_id', ...list.map((item, index) => item.column + ' = $' + (index + 3))].join(', ')} where tenant_id = $1 and id = $2 returning name`, [id, ...list.map(item => item.value)])
    if (!row) throw gone(missing)
    return row.name as string
  }
  const remove = async (table: string, id: string, missing: string) => {
    const [row] = await transaction(query => query(`delete from finance.${table} where tenant_id = $1 and id = $2 returning name`, [id]))
    if (!row) throw gone(missing)
    return row.name as string
  }
  const parts = async (query: Query, id: string, list: Device['parts']) => {
    await query('delete from finance.device_parts where tenant_id = $1 and device_id = $2', [id])
    for (const [position, part] of list.entries()) await query('insert into finance.device_parts (tenant_id, device_id, position, name, cents) values ($1, $2, $3, $4, $5)', [id, position, part.name, part.cents])
  }

  return {
    /** Applies the migrations. It throws while the database is out, and may be called again. */
    async open() {
      const { default: pg } = await import('pg')
      const master = new pg.Client({ connectionString: migrationUrl ?? databaseUrl, connectionTimeoutMillis: 10_000 })
      await master.connect()
      try { await migrate(master, migrationFiles(new URL('./migrations/', import.meta.url)), FINANCE) } finally { await master.end() }
      const opened = new pg.Pool({ connectionString: databaseUrl, max: 3, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000, statement_timeout: 20_000 })
      opened.on('error', (error: unknown) => onError?.(error))
      try { demote = await bypasses(opened); pool = opened } catch (error) { await opened.end(); throw error }
    },
    transaction,

    /** Everything in one look at the database, so the totals never mix two moments. */
    book: (): Promise<Book> => transaction(async query => {
      const items = await query("select *, starts_on::text as start, ends_on::text as end from finance.items where tenant_id = $1 order by lower(name), id")
      const prices = await query('select item_id, valid_from::text as from, cents from finance.item_prices where tenant_id = $1 order by valid_from')
      const dues = await query("select item_id, to_char(until_month, 'YYYY-MM') as until, due_day from finance.item_dues where tenant_id = $1 order by until_month")
      const devices = await query('select *, acquired_on::text as date from finance.devices where tenant_id = $1 order by lower(name), id')
      const pieces = await query('select * from finance.device_parts where tenant_id = $1 order by position')
      const energy = await query('select * from finance.energy where tenant_id = $1 order by machine')
      const sources = await query("select machine, to_char(from_month, 'YYYY-MM') as from, source from finance.sources where tenant_id = $1 order by from_month")
      const rates = await query('select *, valid_from::text as from, ends_on::text as end from finance.energy_rates where tenant_id = $1 order by valid_from')
      return {
        items: items.map((row, _index, _all, before = dues.filter(due => due.item_id === row.id)): CostItem => ({ id: row.id, name: row.name, machine: row.machine, machineName: row.machine_name, category: row.category, currency: row.currency, recurrence: row.recurrence, start: row.start, end: row.end,
          dueDay: row.due_day, ...(before.length ? { dueBefore: before.map(due => ({ until: due.until, day: due.due_day })) } : {}), supplier: row.supplier, note: row.note, prices: prices.filter(price => price.item_id === row.id).map(price => ({ from: price.from, cents: Number(price.cents) })) })),
        devices: devices.map((row): Device => ({ id: row.id, name: row.name, machine: row.machine, machineName: row.machine_name, state: row.state, origin: row.origin, date: row.date, cents: row.cents === null ? null : Number(row.cents),
          currency: row.currency, supplier: row.supplier, note: row.note, parts: pieces.filter(part => part.device_id === row.id).map(part => ({ name: part.name, cents: Number(part.cents) })) })),
        energy: energy.map((row): Energy => ({ machine: row.machine, machineName: row.machine_name,
          rates: rates.filter(rate => rate.machine === row.machine).map(rate => ({ from: rate.from, end: rate.end, currency: rate.currency, watts: rate.watts, hours: rate.hours, tariff: rate.tariff })) })),
        settings: await settings(query),
        ...(sources.length ? { sources: sources.map(({ machine, from, source }): SourceChoice => ({ machine, from, source })) } : {}),
      }
    }, 'begin isolation level repeatable read read only'),

    addItem: ({ cents, ...item }: ItemInput & Place) => transaction(async query => {
      const id = await insert(query, 'items', item)
      await query('insert into finance.item_prices (tenant_id, item_id, valid_from, cents) values ($1, $2, $3, $4)', [id, item.start, cents])
      return id
    }),
    changeItem: (id: string, { dueBefore = [], ...patch }: Partial<Omit<ItemInput, 'cents'> & Place> & Pick<CostItem, 'dueBefore'>) => transaction(async query => {
      const name = await update(query, 'items', id, patch, NO_ITEM)
      for (const { until, day } of dueBefore) await query('insert into finance.item_dues (tenant_id, item_id, until_month, due_day) values ($1, $2, $3, $4) on conflict do nothing', [id, until + '-01', day])
      return name
    }),
    removeItem: (id: string) => remove('items', id, NO_ITEM),
    setPrice: (id: string, { from, cents }: Price) => transaction(async query => {
      const name = await update(query, 'items', id, {}, NO_ITEM)
      await query('insert into finance.item_prices (tenant_id, item_id, valid_from, cents) values ($1, $2, $3, $4) on conflict (tenant_id, item_id, valid_from) do update set cents = excluded.cents', [id, from, cents])
      return name
    }),
    removePrice: (id: string, from: string) => transaction(async query => {
      // Holds the item, so two removals at once cannot leave it without a price.
      const name = await update(query, 'items', id, {}, NO_ITEM)
      const [{ count }] = await query('select count(*) as count from finance.item_prices where tenant_id = $1 and item_id = $2 and valid_from <> $3', [id, from])
      if (!Number(count)) throw new HttpError(409, 'O custo precisa de pelo menos um preço.')
      await query('delete from finance.item_prices where tenant_id = $1 and item_id = $2 and valid_from = $3', [id, from])
      return name
    }),

    addDevice: ({ parts: list, ...device }: DeviceInput & Place) => transaction(async query => {
      const id = await insert(query, 'devices', device)
      await parts(query, id, list)
      return id
    }),
    changeDevice: (id: string, { parts: list, ...patch }: Partial<DeviceInput & Place>) => transaction(async query => {
      const name = await update(query, 'devices', id, patch, NO_DEVICE)
      if (list) await parts(query, id, list)
      return name
    }),
    removeDevice: (id: string) => remove('devices', id, NO_DEVICE),

    setEnergy: ({ machine, currency, end, from, watts, hours, tariff }: EnergyInput, name: string | null) => transaction(async query => {
      await query('insert into finance.energy (tenant_id, machine, machine_name) values ($1, $2, $3) on conflict (tenant_id, machine) do update set machine_name = excluded.machine_name', [machine, name])
      await query('insert into finance.energy_rates (tenant_id, machine, valid_from, ends_on, currency, watts, hours, tariff) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (tenant_id, machine, valid_from) do update set ends_on = excluded.ends_on, currency = excluded.currency, watts = excluded.watts, hours = excluded.hours, tariff = excluded.tariff', [machine, from, end, currency, watts, hours, tariff])
    }),
    removeEnergy: async (machine: string) => {
      const [row] = await transaction(query => query('delete from finance.energy where tenant_id = $1 and machine = $2 returning machine', [machine]))
      if (!row) throw gone('A energia desta máquina não foi informada.')
    },

    /** The choices for later months are of who changed their mind before they came. */
    setSource: ({ machine, from, source }: SourceChoice, same: string[] = [machine]) => transaction(async query => {
      await query('delete from finance.sources where tenant_id = $1 and machine = any($2) and from_month >= $3', [same, from + '-01'])
      await query('insert into finance.sources (tenant_id, machine, from_month, source) values ($1, $2, $3, $4)', [machine, from + '-01', source])
    }),

    changeSettings: ({ base, quotes }: Partial<FinanceSettings>) => transaction(async query => {
      if (base) await query('insert into finance.settings (tenant_id, base) values ($1, $2) on conflict (tenant_id) do update set base = excluded.base', [base])
      if (quotes) {
        await query('delete from finance.quotes where tenant_id = $1')
        for (const quote of quotes) await query('insert into finance.quotes (tenant_id, currency, micros, quoted_on) values ($1, $2, $3, $4)', [quote.currency, quote.micros, quote.date])
      }
    }),

    levelOf: async (user: string): Promise<FinanceLevel> => (await transaction(query => query('select level from finance.access where tenant_id = $1 and user_id = $2', [user])))[0]?.level as FinanceLevel ?? 'none',
    levels: async () => new Map((await transaction(query => query('select user_id, level from finance.access where tenant_id = $1'))).map(row => [row.user_id as string, row.level as FinanceLevel])),
    setLevel: (user: string, level: FinanceLevel) => transaction(query => level === 'none' ? query('delete from finance.access where tenant_id = $1 and user_id = $2', [user])
      : query('insert into finance.access (tenant_id, user_id, level) values ($1, $2, $3) on conflict (tenant_id, user_id) do update set level = excluded.level', [user, level])),
    async close() { const closing = pool; pool = undefined; await closing?.end() },
  }

  async function settings(query: Query): Promise<FinanceSettings> {
    const [row] = await query('select base from finance.settings where tenant_id = $1')
    const quotes = await query('select currency, micros, quoted_on::text as date from finance.quotes where tenant_id = $1 order by currency')
    return { base: (row?.base ?? 'BRL') as Currency, quotes: quotes.map(quote => ({ currency: quote.currency, micros: Number(quote.micros), date: quote.date })) }
  }
}
export type FinanceStore = ReturnType<typeof createFinanceStore>
