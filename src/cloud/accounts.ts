import { randomUUID } from 'node:crypto'
import type { CloudAccount, CloudProvider } from '../../shared/cloud.ts'
import { digest, HttpError, object, string, type Data } from '../common.ts'
import type { SecretBox } from '../secret-box.ts'
import type { Limiter } from './caller.ts'
import { CloudFailure, type CloudAbilities, type CloudDriver } from './driver.ts'
import { createHostinger, hostingerRule } from './hostinger.ts'
import { providers, type Provider } from './providers.ts'
import type { HostingerCaller } from './service.ts'
import { TENANT, type Account, type Can, type CloudStore } from './store.ts'
export type { Can }

const DAY = 86_400_000
/** How long before the end the person is told. 0 is the day it ends. */
export const WARN_DAYS = [30, 7, 1, 0]
const NO_ACCOUNT = 'Esta conta não está mais conectada.'

function providerOf(name: unknown): [CloudProvider, Provider] {
  const found = typeof name === 'string' && Object.hasOwn(providers, name) ? providers[name as CloudProvider] : undefined
  if (!found) throw new HttpError(400, 'O OTG ainda não se conecta a este provedor.')
  return [name as CloudProvider, found]
}
/** Only the fields of that provider, and none of them in the message of what is wrong. */
function secretOf({ fields }: Provider, value: unknown): Record<string, string> {
  const given = object(value)
  return Object.fromEntries(Object.entries(fields).flatMap(([name, { test, optional, read }]) => {
    const text = typeof given[name] === 'string' ? given[name].trim() : ''
    if (!text && optional) return []
    const kept = test.test(text) ? read ? read(text) : { [name]: text } : undefined
    if (!kept) throw new HttpError(400, 'Confira a chave: ela não tem o formato que este provedor usa.', { field: name })
    return Object.entries(kept)
  }))
}
function expiryOf(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (!Number.isSafeInteger(value) || (value as number) < Date.now() - DAY || (value as number) > Date.now() + 20 * 365 * DAY) throw new HttpError(400, 'Validade da chave inválida.')
  return value as number
}

/** The accounts of the providers. A key comes in, is tried, is sealed, and never comes out through any route. */
export function createAccounts({ store, secrets, tell }: { store: CloudStore; secrets: SecretBox; tell(notice: 'expiry' | 'refused', account: Account, days?: number): void }) {
  const bound = ({ id, provider }: Pick<Account, 'id' | 'provider'>) => [TENANT, id, provider]
  const open = (account: Pick<Account, 'id' | 'provider' | 'secret'>): Record<string, string> => JSON.parse(secrets.open('cloud', account.secret, bound(account)))
  /** By what the key is, and not by the account: the same one connected twice still has a single limit at the provider. */
  const limiters = new Map<string, Limiter>(), abilities = new Map<CloudProvider, CloudAbilities>()
  function limiterOf(provider: Provider, name: string, secret: Record<string, string>) {
    const key = name + ':' + digest(JSON.stringify(secret)), known = limiters.get(key) ?? provider.limiter()
    limiters.set(key, known)
    return known
  }
  const known = (id: string): Account => { const found = store.account(id); if (!found) throw new HttpError(404, NO_ACCOUNT); return found }
  const readable = (account: Account) => { try { open(account); return true } catch { return false } }

  function stateOf(account: Account, now = Date.now()): CloudAccount['state'] {
    if (!readable(account)) return 'unreadable'
    if (account.expiresAt !== null && account.expiresAt <= now) return 'expired'
    if (account.refusedAt !== null) return 'refused'
    return account.expiresAt !== null && account.expiresAt - now < WARN_DAYS[0] * DAY ? 'expiring' : 'ok'
  }
  /** Notes when the provider refuses the key, and when it takes it again. The person is told once. */
  async function noted<T>(id: string, work: () => Promise<T>): Promise<T> {
    const mark = async (refusedAt: number | null) => {
      const account = store.account(id)
      if (!account || (account.refusedAt === null) === (refusedAt === null)) return
      const next = { ...account, refusedAt }
      await store.saveAccount(next).catch(() => {})
      if (refusedAt !== null) tell('refused', next)
    }
    try { const answer = await work(); await mark(null); return answer } catch (error) {
      if (error instanceof CloudFailure && error.problem === 'credential') await mark(Date.now())
      throw error
    }
  }

  const made = new Map<string, { secret: string; driver: CloudDriver; call?: ReturnType<typeof createHostinger>['call'] }>()
  function connection(id: string) {
    const account = known(id), kept = made.get(id)
    if (kept?.secret === account.secret) return kept
    const [name, provider] = providerOf(account.provider), limiter = limiterOf(provider, name, open(account)), read = () => open(known(id))
    const real = provider.driver(read, limiter)
    // Every call says whether the key still works, and only here. Except the ones of money: a provider may refuse a good key there, and the machines go on.
    const driver = Object.fromEntries(Object.entries(real).map(([key, value]) => [key, ['costs', 'prices', 'bills'].includes(key) ? value : typeof value === 'function' ? (...args: unknown[]) => noted(id, () => (value as (...args: unknown[]) => Promise<unknown>)(...args))
      : key === 'snapshots' ? { list: (ref: string) => noted(id, () => real.snapshots!.list(ref)), create: (ref: string, title: string) => noted(id, () => real.snapshots!.create(ref, title)) } : value])) as unknown as CloudDriver
    const next = { secret: account.secret, driver, ...(name === 'hostinger' ? { call: createHostinger(read, limiter).call } : {}) }
    made.set(id, next)
    return next
  }

  /** Tried before it is kept: a key that does not work is not written down. */
  async function tried(provider: Provider, name: string, secret: Record<string, string>) {
    const { can, account } = await provider.driver(() => secret, limiterOf(provider, name, secret)).check()
    if (can.view === false) throw new CloudFailure('denied')
    return { can, account }
  }
  const tailOf = ({ fields }: Provider, secret: Record<string, string>) => { const [name, field] = Object.entries(fields).find(([, { tail }]) => tail) ?? []; return (secret[typeof field?.tail === 'string' ? field.tail : name!] ?? '').slice(-4) }
  const nameOf = (value: unknown, otherwise: string) => value === undefined || value === '' ? otherwise : string(value, 'Nome da conta', 60).trim()

  return {
    stateOf,
    view(account: Account, machines: string[]): CloudAccount {
      const { id, provider, name, tail, savedAt, expiresAt, can } = account
      return { id, provider, name, tail, savedAt, expiresAt, state: stateOf(account), can, machines }
    },
    known,
    driver: (id: string): CloudDriver => connection(id).driver,
    /** To take them out of a text that came from the machine. They go nowhere else. */
    words: (id: string): string[] => Object.values(open(known(id))).filter(word => word.length >= 16),
    /** What the provider lets be done, which does not depend on the key. */
    abilities(name: CloudProvider): CloudAbilities {
      const known = abilities.get(name) ?? providerOf(name)[1].driver(() => ({}), providers[name]!.limiter()).abilities
      abilities.set(name, known)
      return known
    },
    async add(data: Data): Promise<Account> {
      const [name, provider] = providerOf(data.provider), secret = secretOf(provider, data.secret), expiresAt = expiryOf(data.expiresAt)
      secrets.ready('cloud')
      const { can, account: label } = await tried(provider, name, secret), id = randomUUID()
      const account: Account = { id, provider: name, name: nameOf(data.name, label ? provider.name + ' ' + label : provider.name).slice(0, 60), secret: secrets.seal('cloud', JSON.stringify(secret), bound({ id, provider: name })), tail: tailOf(provider, secret), can,
        savedAt: Date.now(), expiresAt, refusedAt: null, warned: null }
      await store.saveAccount(account)
      return account
    },
    async change(id: string, data: Data): Promise<Account> {
      const account = known(id), [name, provider] = providerOf(account.provider)
      const next = { ...account, name: nameOf(data.name, account.name), ...(data.expiresAt === undefined ? {} : { expiresAt: expiryOf(data.expiresAt), warned: null }) }
      if (data.secret === undefined) { await store.saveAccount(next); return next }
      const secret = secretOf(provider, data.secret), { can } = await tried(provider, name, secret)
      // The end of the key before says nothing about this one.
      Object.assign(next, { can, secret: secrets.seal('cloud', JSON.stringify(secret), bound(account)), tail: tailOf(provider, secret), savedAt: Date.now(), refusedAt: null, warned: null }, data.expiresAt === undefined ? { expiresAt: null } : {})
      await store.saveAccount(next, true)
      return next
    },
    async remove(id: string) {
      known(id)
      await store.removeAccount(id)
      made.delete(id)
    },
    /** Without its end the machine could be stopped and not come back, so the person is told 30, 7 and 1 day before, and on the day. */
    async warn(now = Date.now()) {
      for (const account of store.accounts()) {
        if (account.expiresAt === null) continue
        const left = (account.expiresAt - now) / DAY, days = WARN_DAYS.findLast(limit => left <= limit)
        if (days === undefined || (account.warned !== null && account.warned <= days)) continue
        await store.saveAccount({ ...account, warned: days })
        tell('expiry', account, days)
      }
    },
    /** For the DNS as well: the limit is of the person who owns the key. */
    hostinger: Object.assign(async (request: Parameters<HostingerCaller>[0]) => {
      // What is not in the list is refused before anybody looks for a key.
      hostingerRule(request)
      const all = store.accounts().filter(({ provider }) => provider === 'hostinger'), account = request.account ? all.find(({ id }) => id === request.account) : all[0]
      if (!account) throw new HttpError(409, request.account ? NO_ACCOUNT : 'Nenhuma conta da Hostinger está conectada ao painel.')
      if (!request.account && all.length > 1) throw new HttpError(409, 'Há mais de uma conta da Hostinger conectada. Escolha qual usar.')
      return noted(account.id, () => connection(account.id).call!(request))
    }, { accounts: () => store.accounts().filter(({ provider }) => provider === 'hostinger').map(({ id, name }) => ({ id, name })) }) satisfies HostingerCaller as HostingerCaller,
  }
}
export type Accounts = ReturnType<typeof createAccounts>
