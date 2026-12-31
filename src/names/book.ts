import { isIPv4, isIPv6 } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Text } from '../../shared/contract.ts'
import type { NameRecord } from '../../shared/dev.ts'
import { CloudFailure } from '../cloud/driver.ts'
import type { HostingerCaller, HostingerRequest } from '../cloud/service.ts'
import { HttpError, type Data } from '../common.ts'
import type { NamesStore, Note, Owner } from './store.ts'
import { DISABLED, IN_USE, NOT_IN_ACCOUNT, NOT_SHOWN, refusal, text } from './text.ts'

/** The tests move these. */
export const bookTiming = { zonesMs: 300_000, rowsMs: 60_000, againMs: 1000 }
export const TTL = 300

/** One value of the zone, as it is there now. raw: as the provider wrote it, which is how it has to be named to be changed. */
export interface Found { name: string; type: string; ttl: number; value: string; raw: string; disabled: boolean }
export type Wanted = Pick<Note, 'name' | 'type' | 'value'> & { ttl?: number }
/** Free, already as wanted, or what is in the way, in a sentence. */
export type Verdict = 'free' | 'ready' | { taken: Text }
type Zone = { name: string; account?: string; status: string; expiresAt: string | null }

export const NAME = /^(?:@|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)$/
export const ZONE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
export const fqdnOf = (name: string, zone: string) => name === '@' ? zone : name + '.' + zone
const plain = (type: string, value: string) => ['CNAME', 'NS'].includes(type) ? value.replace(/\.$/, '').toLowerCase() : type === 'AAAA' ? value.toLowerCase() : value
export const typeOf = (address: string): 'A' | 'AAAA' | undefined => isIPv4(address) ? 'A' : isIPv6(address) ? 'AAAA' : undefined

/** An address below a delegation belongs to another zone, and would never answer. */
export function delegated(rows: Found[], zone: string, name: string): Text | undefined {
  for (let up = name; up && up !== '@'; up = up.includes('.') ? up.slice(up.indexOf('.') + 1) : '') {
    if (rows.some(row => row.type === 'NS' && row.name === up)) return text('{{name}} é cuidado por outros servidores de DNS (NS). Crie o endereço lá.', { name: fqdnOf(up, zone) })
  }
}
/** Where a name leads now, and what else it has, such as the mail of the domain, which stays as it is. */
export const surrounds = (rows: Found[], name: string) => { const here = rows.filter(row => row.name === name), leads = (row: Found) => ['A', 'AAAA', 'CNAME'].includes(row.type); return { addresses: here.filter(leads), others: here.filter(row => !leads(row)) } }

/** What the name has, with any type. */
export function judge(rows: Found[], zone: string, { name, type, value }: Pick<Wanted, 'name' | 'type' | 'value'>): Verdict {
  const fqdn = fqdnOf(name, zone), here = rows.filter(row => row.name === name)
  const elsewhere = delegated(rows, zone, name)
  if (elsewhere) return { taken: elsewhere }
  if (here.some(row => row.disabled)) return { taken: text(DISABLED, { name: fqdn }) }
  if (here.length === 1 && here[0].type === type && here[0].value === plain(type, value)) return 'ready'
  if (here.length) return { taken: text(IN_USE, { name: fqdn, records: here.slice(0, 3).map(row => row.type + ' ' + row.raw.slice(0, 80)).join(', ') }) }
  return 'free'
}

/**
 * Reads and writes the zones. One writing at a time in each zone, always between two readings. What is not in the notes, or no longer has the value
 * noted, is never changed: it is only told.
 */
export function createBook(store: NamesStore, caller: () => HostingerCaller | undefined) {
  let zoned: { at: number; list: Promise<Zone[]> } | undefined
  const cache = new Map<string, { at: number; rows: Promise<Found[]> }>(), lines = new Map<string, Promise<unknown>>()

  async function ask(request: HostingerRequest): Promise<any> {
    const call = caller()
    if (!call) throw new HttpError(409, 'O painel ainda não tem uma conta de DNS. Abra uma máquina e conecte a Hostinger em Ajustes, Provedor.', { setup: true })
    try { return await call(request) } catch (error) {
      // Whoever tries again with another value has to know that this one was refused, and not that the provider is away.
      if (error instanceof CloudFailure && (error.code === 409 || error.code === 422)) throw refusal(error.code, 'A Hostinger recusou: {{reason}}', { reason: error.said ?? error.message })
      throw error
    }
  }

  function zones(): Promise<Zone[]> {
    if (!zoned || Date.now() - zoned.at > bookTiming.zonesMs) {
      const list = (async () => {
        const accounts = caller()?.accounts() ?? [], all: Zone[] = []
        for (const account of accounts.length ? accounts.map(({ id }) => id) : [undefined]) {
          const rows = await ask({ method: 'GET', path: '/api/domains/v1/portfolio', ...(account ? { account } : {}) })
          for (const row of Array.isArray(rows) ? rows as Data[] : []) if (row.domain) all.push({ name: String(row.domain).toLowerCase(), account, status: String(row.status ?? ''), expiresAt: row.expires_at ?? null })
        }
        return all
      })()
      zoned = { at: Date.now(), list }
      list.catch(() => { if (zoned?.list === list) zoned = undefined })
    }
    return zoned.list
  }
  const known = async (zone: string): Promise<Zone> => {
    const found = (await zones()).find(({ name }) => name === zone)
    if (!found) throw refusal(404, NOT_IN_ACCOUNT, { zone })
    return found
  }
  const request = async (zone: string, method: HostingerRequest['method'], path: string, body?: unknown) => {
    const { account } = await known(zone)
    return ask({ method, path: '/api/dns/v1/zones/' + zone + path, ...(body === undefined ? {} : { body }), ...(account ? { account } : {}) })
  }

  /** now: what is about to be changed is never decided by an old reading. */
  function read(zone: string, now = false): Promise<Found[]> {
    const kept = cache.get(zone)
    if (!now && kept && Date.now() - kept.at < bookTiming.rowsMs) return kept.rows
    const rows = request(zone, 'GET', '').then(answer => (Array.isArray(answer) ? answer as Data[] : []).flatMap(row => {
      const said = String(row.name ?? '@').toLowerCase().replace(/\.$/, ''), name = said === zone || !said ? '@' : said.endsWith('.' + zone) ? said.slice(0, -zone.length - 1) : said, type = String(row.type ?? '').toUpperCase()
      return (Array.isArray(row.records) ? row.records as Data[] : []).map(item => ({ name, type, ttl: Number(row.ttl) || TTL, raw: String(item.content ?? ''), value: plain(type, String(item.content ?? '')), disabled: item.is_disabled === true }))
    }))
    cache.set(zone, { at: Date.now(), rows })
    rows.catch(() => { if (cache.get(zone)?.rows === rows) cache.delete(zone) })
    return rows
  }
  function turn<T>(zone: string, work: () => Promise<T>): Promise<T> {
    const next = (lines.get(zone) ?? Promise.resolve()).then(work, work)
    lines.set(zone, next.catch(() => {}))
    return next
  }
  const remove = (zone: string, { name, type, raw }: Found) => request(zone, 'DELETE', '', { filters: [{ name, type, content: raw }] })
  /** Right after a writing, the reading may still be the one from before. */
  async function seen(zone: string, wanted: (rows: Found[]) => boolean): Promise<Found[]> {
    let rows = await read(zone, true)
    for (let tries = 0; !wanted(rows) && tries < 2; tries++) { await sleep(bookTiming.againMs); rows = await read(zone, true) }
    return rows
  }

  /** Creates only what is free, and stays with it only if it is alone there: adding is what this provider does to a name that already exists. All of them, or none when one is taken. */
  const create = (zone: string, list: Wanted[], owner: Owner): Promise<{ created: Wanted[] }> => turn(zone, async () => {
    const before = await read(zone, true), judged = list.map(one => ({ one, verdict: judge(before, zone, one) })), taken = judged.find(({ verdict }) => typeof verdict === 'object')?.verdict as { taken: Text } | undefined
    if (taken) throw refusal(409, taken.taken.text, taken.taken.params!)
    const sent: { one: Wanted; id: string; lost?: unknown }[] = [], is = (row: Found, { name, type, value }: Wanted) => row.name === name && row.type === type && row.value === plain(type, value) && !row.disabled
    let failed: unknown
    for (const { one } of judged.filter(({ verdict }) => verdict === 'free')) {
      const { name, type, value, ttl = TTL } = one, id = await store.add({ zone, name, type, value }, owner)
      try { await request(zone, 'POST', '/records', { name, type, content: value, ttl }); sent.push({ one, id }) } catch (error) {
        failed = error
        // Only silence may have been obeyed. Everything else is an answer, and nothing was written.
        if (error instanceof CloudFailure && error.problem === 'unreachable') sent.push({ one, id, lost: error }); else await store.forget(id)
        break
      }
    }
    if (!sent.length) { if (failed) throw failed; return { created: [] } }
    let rows: Found[]
    try { rows = await seen(zone, rows => sent.every(({ one }) => rows.some(row => is(row, one)))) } catch (error) {
      // It was accepted and only the look afterwards failed. The note stays, and the next reading tells how it is.
      if (failed) throw failed
      console.error('Nomes: não deu para reler ' + zone + ':', error instanceof Error ? error.message : 'erro desconhecido')
      return { created: sent.map(({ one }) => one) }
    }
    const created: Wanted[] = []
    for (const { one, id, lost } of sent) {
      const found = rows.find(row => is(row, one)), fqdn = fqdnOf(one.name, zone)
      if (!found) {
        if (lost) await store.forget(id); else failed ??= refusal(502, NOT_SHOWN, { name: fqdn })
      } else if (rows.some(row => row.name === one.name && row !== found)) {
        await remove(zone, found)
        await store.forget(id)
        cache.delete(zone)
        failed = refusal(409, 'Outro registro surgiu em {{name}} ao mesmo tempo. O do OTG foi retirado, e o outro ficou como estava.', { name: fqdn })
      } else { created.push(one); if (lost && failed === lost) failed = undefined }
    }
    if (failed) throw failed
    return { created }
  })

  /**
   * Makes a name lead only to `wanted`, in the place of `expected`, which is what a person read before saying yes: anything else that is there by now
   * stops it. What the name has besides addresses stays. When the new one is refused after the old ones left, they come back.
   */
  const replace = (zone: string, wanted: Wanted, expected: Found[], owner: Owner): Promise<void> => turn(zone, async () => {
    const { name, type, value } = wanted, fqdn = fqdnOf(name, zone), key = (row: Found) => row.type + ' ' + row.raw, list = (rows: Found[]) => rows.map(key).sort().join('\n')
    const now = surrounds(await read(zone, true), name).addresses, is = (row: Found) => row.type === type && row.value === plain(type, value)
    if (list(now) !== list(expected) || now.some(row => row.disabled)) throw new HttpError(409, 'O DNS mudou desde a prévia. Confira a nova antes de continuar.')
    const add = (row: { type: string; content: string; ttl: number }) => request(zone, 'POST', '/records', { name, ...row })
    const kept = now.find(is), turned = kept ? undefined : now.find(row => row.type === type), old = now.filter(row => row !== kept && row !== turned), notes = (await store.notes()).filter(note => note.zone === zone && note.name === name)
    const id = await store.add({ zone, name, type, value }, owner), gone: Found[] = []
    try {
      if (turned) await request(zone, 'PATCH', '/records', { name, type, content: turned.raw, new_content: value, ttl: wanted.ttl ?? TTL })
      // A CNAME stands alone, so what was there leaves first.
      for (const row of old) { await remove(zone, row); gone.push(row) }
      if (!kept && !turned) await add({ type, content: value, ttl: wanted.ttl ?? TTL })
    } catch (error) {
      // Silence may have been obeyed, so what is there now decides. When not even that can be read, the note stays, and the next reading tells how it is.
      const left = surrounds(await seen(zone, rows => rows.some(row => row.name === name && is(row))).catch(() => { throw error }), name).addresses
      if (!left.some(is)) { for (const row of gone) if (!left.some(item => key(item) === key(row))) await add({ type: row.type, content: row.raw, ttl: row.ttl }); await store.forget(id) }
      cache.delete(zone)
      if (left.length !== 1 || !is(left[0]!)) throw error
    }
    for (const note of notes) if (note.id !== id) await store.forget(note.id)
    cache.delete(zone)
    const done = (rows: Found[]) => { const { addresses } = surrounds(rows, name); return addresses.length === 1 && is(addresses[0]!) }
    if (!done(await seen(zone, done))) throw refusal(502, NOT_SHOWN, { name: fqdn })
  })

  /** Changes the value of notes of one zone, each one only if what is there is still what was noted. left: the ones that are not ours any more, with what was found. */
  const change = (zone: string, notes: Note[], value: string): Promise<{ changed: Note[]; left: { note: Note; found: string }[] }> => turn(zone, async () => {
    const rows = await read(zone, true), of = (rows: Found[], { name, type }: Note) => rows.filter(row => row.name === name && row.type === type), is = (row: Found, { type }: Note, value: string) => row.value === plain(type, value) && !row.disabled
    const left: { note: Note; found: string }[] = [], ready: { note: Note; row: Found }[] = [], changed: Note[] = []
    for (const note of notes) {
      const here = of(rows, note), row = here.find(row => is(row, note, note.value))
      if (here.length === 1 && is(here[0], note, value)) { await store.changed(note.id, value); changed.push(note) } else if (row && !here.some(row => is(row, note, value))) ready.push({ note, row }); else left.push({ note, found: here.map(row => row.raw).join(', ') })
    }
    // The provider takes one at a time. The value is noted right after it was accepted, so stopping in the middle leaves each note true.
    for (const { note, row } of ready) { await request(zone, 'PATCH', '/records', { name: note.name, type: note.type, content: row.raw, new_content: value, ttl: row.ttl }); await store.changed(note.id, value); changed.push(note) }
    cache.delete(zone)
    if (ready.length) {
      const after = await seen(zone, rows => ready.every(({ note }) => of(rows, note).some(row => is(row, note, value)))), missing = ready.find(({ note }) => !of(after, note).some(row => is(row, note, value)))
      if (missing) throw refusal(502, NOT_SHOWN, { name: fqdnOf(missing.note.name, zone) })
    }
    return { changed, left }
  })

  /** Takes out only the value of the note. When it is no longer there, only the note goes away. */
  const drop = (note: Note): Promise<{ removed: boolean }> => turn(note.zone, async () => {
    const mine = (await read(note.zone, true)).find(row => row.name === note.name && row.type === note.type && row.value === plain(note.type, note.value))
    if (mine) await remove(note.zone, mine)
    await store.forget(note.id)
    cache.delete(note.zone)
    return { removed: Boolean(mine) }
  })

  return {
    zones, read, create, replace, change, drop,
    /** The zone of the account where a name lives, and the part before it. */
    async split(fqdn: string): Promise<{ zone: string; name: string } | undefined> {
      const clean = fqdn.toLowerCase().replace(/\.$/, ''), zone = (await zones()).map(({ name }) => name).filter(name => clean === name || clean.endsWith('.' + name)).sort((a, b) => b.length - a.length)[0]
      return zone === undefined ? undefined : { zone, name: clean === zone ? '@' : clean.slice(0, -zone.length - 1) }
    },
    /** Asks without writing. Hostinger does not say in its documentation whether it takes an asterisk. */
    async accepts(zone: string, { name, type, value, ttl = TTL }: Wanted): Promise<boolean> {
      try { await request(zone, 'POST', '/validate', { overwrite: false, zone: [{ name, type, ttl, records: [{ content: value }] }] }); return true } catch (error) {
        if (error instanceof HttpError && error.status === 422) return false
        throw error
      }
    },
    /** What is in the zones, next to the notes. Everything that is not ours comes only to be read. */
    async records(zone: string, notes: Note[]): Promise<NameRecord[]> {
      const rows = await read(zone), told = new Set<Found>()
      const ours = notes.filter(note => note.zone === zone).map(({ id, name, type, value, machine, project, card, by, at }): NameRecord => {
        const here = rows.filter(row => row.name === name && row.type === type), mine = here.find(row => row.value === plain(type, value))
        for (const row of mine ? [mine] : here) told.add(row)
        return { id, zone, name, type, value, owned: Boolean(mine), ...(machine ? { machine } : {}), ...(project ? { project } : {}), ...(card ? { card } : {}), ...(by ? { by } : {}), at,
          ...(mine ? {} : { found: here.map(row => row.raw).join(', ') }), ...(mine?.disabled ? { disabled: true as const } : {}) }
      })
      return [...ours, ...rows.filter(row => !told.has(row) && ['A', 'AAAA', 'CNAME'].includes(row.type)).map((row): NameRecord => ({ id: [zone, row.name, row.type, row.raw].join(' '), zone, name: row.name, type: row.type as 'A', value: row.raw, owned: false, ...(row.disabled ? { disabled: true as const } : {}) }))]
        .sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type))
    },
    /** Another account, or another key: what was read belongs to the one before. */
    forget() { zoned = undefined; cache.clear() },
  }
}
export type Book = ReturnType<typeof createBook>
