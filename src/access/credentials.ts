import { randomBytes } from 'node:crypto'
import { digest, HttpError } from '../common.ts'
import { CONFIRM_LIMIT_MS, confirmedWithin, FRESH_MS, HOUR_MS } from '../routes.ts'
import type { Directory } from './directory.ts'

/** user null: created before there were accounts, so it is of the owner. machine: a device that lives in the host of that machine. */
export type CredentialRecord = { kind: 'web' | 'device'; user: string | null; name: string; ip?: string; createdAt: number; seenAt: number; expiresAt?: number; machine?: string
  /**
   * Its token was made by the machine, with a code or by version 0.3.1: it acts for `user`, inside that machine and with less than that person
   * may do, and never for anybody else. Every device with a machine is one of these, unless it is written that it was made here.
   */
  paired?: true
  /** Its token was made in the relay and no machine ever sees it, so it is worth everywhere its person is. */
  everywhere?: true
  /** Version 0.3.1 has it among the devices created with the password, and finds it there again if it comes back. */
  legacy?: true
  /** It opens nothing any more. It stays written until the host that knows it forgets it too. */
  ended?: true }
type Confirmation = { at: number; until: number }
/**
 * Kept between runs, always as hashes. The first four fields are the ones of version 0.3.1 and only ever have credentials of
 * administrators: going back to it works, and gives nobody more than they had.
 */
export type AccessRecord = {
  password?: string; sessions?: Record<string, number>; elevated?: Record<string, number>; owners?: string[]
  credentials?: Record<string, CredentialRecord>; confirmed?: Record<string, Confirmation>
  /** From which networks each person entered, and when for the last time. */
  known?: Record<string, number>
}

const HASH = /^[a-f0-9]{64}$/
/** A device version 0.3.1 kept without saying of which machine. It opens nothing until one of them has it, and then it is of that one. */
export const UNKNOWN_MACHINE = '-'
const LOGIN_MS = 8 * HOUR_MS
/** A login nobody uses ends before that. An open screen counts as use. */
const IDLE_MS = 2 * HOUR_MS
/** How long an expired login is remembered, to say that it expired instead of that it never existed. */
const REMEMBER_MS = 7 * 86_400_000
/** How long a network somebody entered from counts as theirs, so whoever guesses from outside does not hold them. */
const KNOWN_MS = 30 * 86_400_000, MAX_KNOWN = 2000
/** What changes at every request is written this often: a few minutes behind is enough. */
const SAVE_MS = 300_000

/** A home or a phone changes the end of its IPv6 address at will, so the network is what counts. */
export function network(ip: string | undefined): string {
  if (!ip) return 'local'
  if (!ip.includes(':') || ip.startsWith('::ffff:')) return ip.replace(/^::ffff:/, '')
  // "2001:db8::7" is written short: what "::" hides are zeros, and may be in the part that counts.
  const [start, end] = ip.split('::').map(part => part.split(':').filter(Boolean)), whole = end ? [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end] : start
  return whole.slice(0, 4).map(group => group.toLowerCase().replace(/^0+(?=.)/, '')).join(':')
}
/** Whoever has no account is the owner. */
const personOf = (user: string | null) => user ?? 'dono'

export function createCredentials({ access, password, devicesOf, exposed = () => false, directory, save, onDrop }: {
  access?: AccessRecord
  /** Changes when the password of relay.json changes, which only matters while there are no accounts. */
  password?: string
  /** The machines whose host knows this device. */
  devicesOf: (hash: string) => string[]
  /** Version 0.3.1 ran since the last time and may have handed this machine the tokens of its devices: from then on they are worth in it only. */
  exposed?: (machine: string) => boolean
  directory?: Directory
  save?: (access: AccessRecord) => void
  /** An expired login was forgotten: nothing else may go on in its name. */
  onDrop?: (hash: string) => void
}) {
  const now = Date.now()
  const records = new Map<string, CredentialRecord>()
  const confirmed = new Map<string, Confirmation>()
  /** The ones that were of an administrator when written. They are the only ones that count while the accounts are not known. */
  const ofAdmin = new Set<string>()
  const same = access?.password === password, accounts = directory?.known() === true
  const numbers = (list: unknown) => Object.entries(list && typeof list === 'object' ? list as Record<string, unknown> : {}).filter((entry): entry is [string, number] => HASH.test(entry[0]) && Number.isFinite(entry[1]))

  let narrowed = false
  for (const [hash, item] of Object.entries(access?.credentials ?? {})) {
    if (!HASH.test(hash) || !item || !['web', 'device'].includes(item.kind) || !Number.isFinite(item.createdAt)) continue
    const { kind, name, ip, createdAt, expiresAt, machine, ended, legacy } = item, user = typeof item.user === 'string' ? item.user : null
    const everywhere = kind === 'device' && item.everywhere === true && !(machine && exposed(String(machine))), paired = item.paired === true || (kind === 'device' && Boolean(machine) && !everywhere)
    if (item.everywhere === true && !everywhere) narrowed = true
    // Without accounts, another password in relay.json throws the logins away, as a restart did before they were kept.
    if (kind === 'web' && !same && !(accounts && user)) continue
    records.set(hash, { kind, user, name: String(name ?? ''), ...(ip ? { ip: String(ip) } : {}), createdAt, seenAt: Number(item.seenAt) || now, ...(kind === 'web' ? { expiresAt: Number(expiresAt) || 0 } : {}), ...(machine ? { machine: String(machine) } : {}), ...(paired ? { paired } : {}), ...(everywhere ? { everywhere } : {}), ...(legacy ? { legacy } : {}), ...(ended ? { ended } : {}) })
  }
  if (same) for (const [hash, until] of numbers(access?.sessions)) {
    ofAdmin.add(hash)
    // This number is until when it lasted without any other use. What is known of the login itself, with its own limit, says more.
    if (!records.has(hash)) records.set(hash, { kind: 'web', user: null, name: 'Navegador', createdAt: until - LOGIN_MS, seenAt: now, expiresAt: until })
  }
  for (const hash of (Array.isArray(access?.owners) ? access.owners : []).filter(hash => HASH.test(String(hash)))) {
    ofAdmin.add(hash)
    const record = records.get(hash)
    if (!record) records.set(hash, { kind: 'device', user: null, name: 'Aparelho', createdAt: now, seenAt: now, machine: devicesOf(hash)[0] ?? UNKNOWN_MACHINE, paired: true, legacy: true })
    else if (record.paired) record.legacy = true
  }
  if (same) for (const [hash, until] of numbers(access?.elevated)) {
    // Version 0.3.1 wrote until when, and not when the password came: enough for the hour, never for what asks for a recent one.
    if (records.has(hash)) confirmed.set(hash, { at: Math.min(until - HOUR_MS, now - FRESH_MS - 1), until })
  }
  if (same || accounts) for (const [hash, item] of Object.entries(access?.confirmed ?? {})) if (HASH.test(hash) && Number.isFinite(item?.at) && Number.isFinite(item?.until)) confirmed.set(hash, { at: item.at, until: item.until })

  const known = new Map(Object.entries(access?.known ?? {}).filter(([, at]) => Number.isFinite(at)))
  const remember = (user: string | null, ip: string | undefined, at = Date.now()) => { if (ip) { const key = personOf(user) + ' ' + network(ip); known.set(key, Math.max(known.get(key) ?? 0, at)) } }
  for (const { user, ip, seenAt } of records.values()) remember(user, ip, seenAt)

  /** Written by an administrator, or before there were accounts. */
  function administrates(record: CredentialRecord, hash: string) {
    if (record.ended) return false
    if (!directory?.known()) return record.user === null || ofAdmin.has(hash)
    const account = record.user === null ? directory.owner() : directory.user(record.user)
    return account?.state === 'active' && account.role === 'admin'
  }
  const ends = (record: CredentialRecord) => Math.min(record.expiresAt ?? Infinity, record.kind === 'web' ? record.seenAt + IDLE_MS : Infinity)

  let savedAt = 0, held = false
  function keep() {
    if (held) return
    const now = Date.now()
    savedAt = now
    const dropped = [...records].filter(([, record]) => ends(record) + REMEMBER_MS < now).map(([hash]) => hash)
    for (const hash of dropped) records.delete(hash)
    for (const [key] of [...known].filter(([, at]) => at < now - KNOWN_MS).concat([...known].sort(([, a], [, b]) => b - a).slice(MAX_KNOWN))) known.delete(key)
    for (const [hash, item] of confirmed) if (item.until < now) confirmed.delete(hash)
    const mine = [...records].filter(([hash, record]) => administrates(record, hash)), web = mine.filter(([, record]) => record.kind === 'web')
    save?.({
      password, sessions: Object.fromEntries(web.map(([hash, record]) => [hash, ends(record)])),
      elevated: Object.fromEntries(web.flatMap(([hash]) => confirmed.has(hash) ? [[hash, confirmed.get(hash)!.until]] : [])),
      owners: mine.filter(([, record]) => record.kind === 'device' && record.machine !== undefined && (record.everywhere || record.legacy)).map(([hash]) => hash),
      credentials: Object.fromEntries(records), confirmed: Object.fromEntries(confirmed), known: Object.fromEntries(known),
    })
    for (const hash of dropped) onDrop?.(hash)
  }
  const keepSoon = () => { if (Date.now() - savedAt > SAVE_MS) keep() }
  // What says that version 0.3.1 ran is gone after the first call of a machine, so this cannot wait for another change.
  if (narrowed) keep()

  return {
    save: keep,
    get: (hash: string) => records.get(hash),
    ofAdmin: (hash: string) => ofAdmin.has(hash),
    list: () => [...records],
    expired: (record: CredentialRecord) => record.ended === true || ends(record) <= Date.now(),
    /** The host it lived in does not know it any more, so it opens nothing. */
    gone: (hash: string, record: CredentialRecord) => record.machine !== undefined && !devicesOf(hash).length,
    /** This person entered from this network in the last days. */
    knows: (user: string | null, ip?: string) => Boolean(ip) && (known.get(personOf(user) + ' ' + network(ip)) ?? 0) > Date.now() - KNOWN_MS,
    /** Whatever had no name is of this person from now on. */
    adopt(user: string) {
      let changed = false
      for (const record of records.values()) if (record.user === null) { record.user = user; remember(user, record.ip, record.seenAt); changed = true }
      if (changed) keep()
    },
    signIn(user: string | null, { ip, name = 'Navegador' }: { ip?: string; name?: string } = {}): string {
      const token = randomBytes(32).toString('base64url'), now = Date.now(), hash = digest(token)
      records.set(hash, { kind: 'web', user, name, ...(ip ? { ip } : {}), createdAt: now, seenAt: now, expiresAt: now + LOGIN_MS })
      if (user === null) ofAdmin.add(hash)
      remember(user, ip)
      keep()
      return token
    },
    /**
     * Without a machine it lives only here, which is how the devices of whoever is not an administrator are. With one, it is worth only there:
     * `everywhere` is for a token made here, and nothing a machine says gets to choose it.
     */
    addDevice(hash: string, { user, name, machine, ip, everywhere }: { user: string | null; name: string; machine?: string; ip?: string; everywhere?: boolean }) {
      const now = Date.now()
      records.set(hash, { kind: 'device', user, name, createdAt: now, seenAt: now, ...(machine ? everywhere ? { machine, everywhere } : { machine, paired: true } : {}), ...(ip ? { ip } : {}) })
      if (user === null) ofAdmin.add(hash)
      keep()
    },
    /** Many changes, written once. */
    together(work: () => void) { held = true; try { work() } finally { held = false } keep() },
    settle(hash: string, machine: string) { const record = records.get(hash); if (record?.machine === UNKNOWN_MACHINE) { record.machine = machine; keep() } },
    /** The host stopped knowing this device, because its owner is not an administrator any more. */
    detach(hash: string) { const record = records.get(hash); if (record) { delete record.machine; ofAdmin.delete(hash); keep() } },
    /** Of a device whose host is away: it opens nothing from now on, and is removed when the host confirms. */
    end(hash: string) { const record = records.get(hash); if (record && !record.ended) { record.ended = true; confirmed.delete(hash); keep() } },
    remove(hash: string): boolean {
      const found = records.delete(hash)
      if (confirmed.delete(hash) || found) keep()
      return found
    },
    use(hash: string, ip?: string) {
      const record = records.get(hash)
      if (!record) return
      record.seenAt = Date.now()
      if (ip) { record.ip = ip; remember(record.user, ip) }
      keepSoon()
    },
    /** The password was typed just now. */
    confirm(hash: string) {
      const at = Date.now()
      confirmed.set(hash, { at, until: at + HOUR_MS })
      keep()
      return { expiresAt: at + HOUR_MS, freshUntil: at + FRESH_MS }
    },
    confirmation(hash: string): { at?: number; hour: boolean; fresh: boolean } {
      const item = confirmed.get(hash), now = Date.now()
      return { at: item?.at, hour: Boolean(item) && item!.until > now && confirmedWithin(item!.at, CONFIRM_LIMIT_MS, now), fresh: confirmedWithin(item?.at, FRESH_MS, now) }
    },
    /** It slides while in use, up to eight hours after the password. */
    slide(hash: string) {
      const item = confirmed.get(hash)
      if (!item) return
      const until = Math.min(Date.now() + HOUR_MS, item.at + CONFIRM_LIMIT_MS), far = until - item.until > SAVE_MS
      item.until = until
      if (far) keep()
    },
  }
}
export type Credentials = ReturnType<typeof createCredentials>

/** How many wrong ones go without a wait. An address alone never gets to slow the account: it is held first. */
const FREE = { ip: 5, account: 20 }, LONGEST_MS = 15 * 60_000, FORGET_MS = 3_600_000, MAX_KEYS = 20_000
/** An account somebody guesses from many addresses: one try at a time from who is not known, and how long the queue may get. */
const PACE_MS = 2000, QUEUE_MS = 20_000
/** Told about the same account at most this often. */
const TELL_MS = 6 * HOUR_MS

const hold = (count: number) => count < FREE.ip ? 0 : Math.min(LONGEST_MS, 1000 * 2 ** (count - FREE.ip + 1))
const refuse = (ms: number, text = 'Muitas tentativas. Espere um pouco antes de tentar de novo.', data: object = {}) => new HttpError(429, text, { ...data, retryAfter: Math.max(1, Math.ceil(ms / 1000)) })

/**
 * Guesses of a password or of a code. After the free ones the wait doubles, from two seconds to fifteen minutes, for the address. An account
 * is never closed because of somebody else: with many wrong ones from everywhere, who comes from a network that is not known gets a turn and
 * waits for it, and the right password then opens. Whoever entered from this network before counts apart and does not wait. The total only
 * bounds the cost of checking passwords, and does not hold who is known either.
 */
export function createAttempts(onAttack?: (who: string) => void) {
  const failures = new Map<string, { count: number; until: number; at: number }>(), told = new Map<string, number>()
  let start = 0, total = 0
  const write = (key: string, count: number, until: number, at: number) => { failures.delete(key); failures.set(key, { count, until, at }) }

  /** Counts as wrong until `right` says otherwise, so many at the same time do not go in before the first one ends. `wait`: how long until its turn. */
  return function attempt(who: string, ip: string | undefined, known = false): { right(): void; wait: number } {
    const now = Date.now(), from = network(ip), account = 'conta ' + who, keys = ['ip ' + from, ...(known ? [account + ' de ' + from] : [])]
    // The oldest come first.
    for (const [key, item] of failures) if (now - item.at > FORGET_MS || failures.size > MAX_KEYS) failures.delete(key); else break
    const held = Math.max(...keys.map(key => failures.get(key)?.until ?? 0)) - now
    if (held > 0) throw refuse(held)
    if (now - start >= 60_000) { start = now; total = 0 }
    if (!known && ++total > 300) throw refuse(start + 60_000 - now)
    for (const key of keys) { const count = (failures.get(key)?.count ?? 0) + 1; write(key, count, now + hold(count), now) }
    if (known) return { wait: 0, right() { for (const key of keys) failures.delete(key) } }
    const before = failures.get(account), count = (before?.count ?? 0) + 1, turn = Math.max(now, before?.until ?? 0), paced = count > FREE.account
    if (paced && turn - now > QUEUE_MS) throw refuse(PACE_MS)
    write(account, count, paced ? turn + PACE_MS : 0, now)
    if (paced && now - (told.get(who) ?? 0) > TELL_MS) {
      told.set(who, now)
      if (told.size > 1000) told.delete(told.keys().next().value!)
      onAttack?.(who)
    }
    return { wait: paced ? turn - now : 0, right() { for (const key of [...keys, account]) failures.delete(key) } }
  }
}
export type Attempts = ReturnType<typeof createAttempts>

/** A code has only a million values, so a day of silence passes before the wrong ones are forgotten. */
const FORGET_CODES_MS = 24 * HOUR_MS
/**
 * Wrong codes of the second factor typed with the right password. They count for the account, whatever the address: whoever has the password
 * and many addresses would otherwise go on guessing. After the free ones the wait doubles up to fifteen minutes, and the person is told that
 * somebody has the password. It is not asked for who comes from a network the person already entered from, nor for a recovery code, which
 * nobody guesses.
 */
export function createCodeGuard(onGuess?: (user: string) => void) {
  const failures = new Map<string, { count: number; until: number; at: number }>(), told = new Map<string, number>()
  /** Counts as wrong until `right` says otherwise, like the attempts. */
  return function guard(user: string): { right(): void } {
    const now = Date.now(), before = failures.get(user), count = before && now - before.at < FORGET_CODES_MS ? before.count + 1 : 1
    if (before && before.until > now) throw refuse(before.until - now, 'Muitos códigos errados. Espere um pouco, use um código de reserva ou entre de uma rede em que você já entrou.', { needsCode: true })
    failures.set(user, { count, until: now + hold(count), at: now })
    if (count >= FREE.ip && now - (told.get(user) ?? 0) > TELL_MS) { told.set(user, now); onGuess?.(user) }
    return { right() { failures.delete(user) } }
  }
}
export type CodeGuard = ReturnType<typeof createCodeGuard>
