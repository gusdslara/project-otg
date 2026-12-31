import { LOCAL_OWNER, type AuditEntry, type Text } from '../../shared/contract.ts'
import { HttpError, object, string, type Data } from '../common.ts'
import type { RelayContext } from '../relay-modules.ts'
import { delegated, fqdnOf, NAME, surrounds, typeOf, ZONE, type Book, type Found, type Wanted } from './book.ts'
import { reserved } from './rules.ts'
import type { NamesStore, Owner } from './store.ts'
import { DISABLED, NOT_IN_ACCOUNT, refusal, say, text } from './text.ts'

/** What a conversation asks of the DNS. The machine says who spoke last in it; everything else is decided here. */
export type DomainsAsk = { user: string } & (
  | { action: 'list'; domain?: string }
  | { action: 'point'; name: string; machine?: string; value?: string; confirmed?: DomainsChange[] }
  | { action: 'remove'; name: string; confirmed?: DomainsChange[] })
export interface DomainsChange { do: 'create' | 'remove'; name: string; type: string; value: string }
/** "confirm": nothing was done, and the same request has to come back with these changes after a person read them. */
export type DomainsAnswer =
  | { state: 'list'; domains: { name: string; status: string }[]; machines: { name: string; address: string | null; here?: true }[] }
  | { state: 'records'; domain: string; records: { name: string; type: string; value: string; otg?: true; disabled?: true }[]; more?: number }
  | { state: 'ready' | 'done' | 'confirm'; name: string; changes: DomainsChange[]; why?: string[] }

/** New names a day that nobody has to look at. From there on each one asks for the word of the person. */
export const TALK_LIMIT = { day: 40 }
const MOST = 300, ADDRESS = ['A', 'AAAA', 'CNAME']
const ONLY_ADMIN = 'Só um administrador mexe nos domínios.', PAIRED = 'Este acesso não mexe nos domínios. Entre com a senha do painel e peça de novo.'
const CHANGED = 'O DNS mudou desde que a pessoa confirmou. Mostre a mudança nova e pergunte de novo.'

interface Deps {
  context: RelayContext; store: NamesStore; book: Book
  addressOf(machine: string): Promise<{ value?: string; sure: boolean }>
  nameOf(machine: string): string
  tell(who: NonNullable<AuditEntry['user']>, action: string, target: string, machine: string | null, result?: 'ok' | 'failed'): void
}

/**
 * The domains as an AI uses them in a conversation, in any machine. A free name that points to a machine whose address a person already confirmed
 * is created at once. Everything else is only told, and waits for the word of the person. Mail, NS and TXT are never written.
 */
export function createDomains({ context, store, book, addressOf, nameOf, tell }: Deps) {
  /** The role of now, from the register. The machine only says who it is. */
  function personOf(user: string, machine: string) {
    if (user === LOCAL_OWNER && context.directory?.known()) throw new HttpError(403, PAIRED)
    const who = context.standing(user, machine)
    if (who?.role !== 'admin') throw new HttpError(403, ONLY_ADMIN)
    return { id: who.id, name: who.name }
  }
  function machineOf(wanted: string): string {
    const all = context.machines.list().map(({ id }) => ({ id, name: nameOf(id) })), clean = wanted.trim().toLowerCase()
    const exact = all.filter(item => item.id.toLowerCase() === clean || item.name.toLowerCase() === clean), found = exact.length ? exact : all.filter(item => item.name.toLowerCase().includes(clean))
    if (!clean || found.length !== 1) throw new HttpError(404, (found.length > 1 ? 'Há mais de uma máquina com esse nome. ' : 'Máquina não encontrada. ') + 'As do painel são: ' + all.map(({ name }) => name).join(', ') + '.')
    return found[0]!.id
  }
  async function placeOf(given: unknown) {
    const fqdn = string(given, 'Nome', 253).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/.]+$/, ''), at = await book.split(fqdn)
    if (!at) throw new HttpError(404, 'O domínio de ' + fqdn + ' não está na conta conectada ao painel. Os que estão: ' + ((await book.zones()).map(({ name }) => name).join(', ') || 'nenhum') + '.')
    if (!NAME.test(at.name.replace(/^\*\.?/, '') || '@')) throw new HttpError(400, 'Nome inválido.')
    return { ...at, fqdn: fqdnOf(at.name, at.zone) }
  }
  const same = (one: DomainsChange[], other: DomainsChange[] | undefined) => {
    const flat = (list: DomainsChange[]) => JSON.stringify(list.map(item => [item.do, item.name, item.type, item.value]).sort())
    return other !== undefined && flat(one) === flat(other)
  }

  async function list(machine: string, domain?: string): Promise<DomainsAnswer> {
    if (domain === undefined) return { state: 'list', domains: (await book.zones()).map(({ name, status }) => ({ name, status })),
      machines: await Promise.all(context.machines.list().map(async ({ id }) => ({ name: nameOf(id), address: (await addressOf(id)).value ?? null, ...(id === machine ? { here: true as const } : {}) }))) }
    const zone = domain.trim().toLowerCase()
    if (!(await book.zones()).some(({ name }) => name === zone)) throw refusal(404, NOT_IN_ACCOUNT, { zone })
    const notes = (await store.notes()).filter(note => note.zone === zone), rows = await book.read(zone, true)
    const records = rows.slice(0, MOST).map(({ name, type, raw, value, disabled }) => ({ name: fqdnOf(name, zone), type, value: raw.slice(0, 300), ...(notes.some(note => note.name === name && note.type === type && note.value === value) ? { otg: true as const } : {}), ...(disabled ? { disabled: true as const } : {}) }))
    return { state: 'records', domain: zone, records, ...(rows.length > MOST ? { more: rows.length - MOST } : {}) }
  }

  async function point(here: string, who: { id: string; name: string }, ask: Extract<DomainsAsk, { action: 'point' }>): Promise<DomainsAnswer> {
    const { zone, name, fqdn } = await placeOf(ask.name), why: Text[] = []
    if (ask.machine !== undefined && ask.value !== undefined) throw new HttpError(400, 'Informe a máquina ou o destino, e não os dois.')
    let machine: string | null = null, value: string, unsure = false
    if (ask.value === undefined) {
      machine = ask.machine === undefined ? here : machineOf(string(ask.machine, 'Máquina', 128))
      const known = await addressOf(machine)
      if (!known.value) throw new HttpError(409, 'O painel não sabe o IP público de ' + nameOf(machine) + '. Informe-o em value.')
      value = known.value; unsure = !known.sure
    } else {
      value = string(ask.value, 'Destino', 253).trim().toLowerCase().replace(/\.$/, '')
      for (const { id } of context.machines.list()) { const known = await addressOf(id); if (known.value === value && (!machine || known.sure)) { machine = id; unsure = !known.sure } }
      if (!machine) why.push(text('{{value}} não é o endereço de uma máquina deste painel.', { value }))
    }
    if (machine && unsure) why.push(text('O IP de {{machine}} foi dito por ela mesma e ainda não foi confirmado.', { machine: nameOf(machine) }))
    const type = typeOf(value) ?? (ZONE.test(value) ? 'CNAME' : undefined)
    if (!type) throw new HttpError(400, 'Destino inválido. Use um IP ou um nome, como app.exemplo.com.')
    const wanted: Wanted = { name, type, value }, rows = await book.read(zone, true), { addresses, others } = surrounds(rows, name)
    // What is served elsewhere, or is off at the provider, is not changed by any word.
    const elsewhere = delegated(rows, zone, name)
    if (addresses.some(row => row.disabled)) throw refusal(409, DISABLED, { name: fqdn })
    if (elsewhere) throw refusal(409, elsewhere.text, elsewhere.params!)
    if (type === 'CNAME' && (name === '@' || others.length)) throw new HttpError(409, fqdn + ' tem outros registros, como os de e-mail, e não pode ser um CNAME. Aponte para um IP.')
    if (addresses.length === 1 && addresses[0]!.type === type && addresses[0]!.value === value) return { state: 'ready', name: fqdn, changes: [] }

    const before = addresses.filter(row => !(row.type === type && row.value === value))
    const changes: DomainsChange[] = [...before.map(row => ({ do: 'remove' as const, name: fqdn, type: row.type, value: row.raw })), ...(before.length === addresses.length ? [{ do: 'create' as const, name: fqdn, type, value }] : [])]
    if (before.length) why.push(text('{{name}} já está no ar, e quem o usa passa a chegar em outro lugar.', { name: fqdn }))
    else if (name === '@' || name.startsWith('*') || reserved(name)) why.push(text('{{name}} é um nome principal do domínio, ou costuma ser do e-mail.', { name: fqdn }))
    if (!why.length && await store.madeToday() >= TALK_LIMIT.day) why.push(text('As IAs já criaram {{n}} endereços hoje.', { n: TALK_LIMIT.day }))
    if (why.length && !same(changes, ask.confirmed)) return { state: 'confirm', name: fqdn, changes, why: [...(ask.confirmed ? [CHANGED] : []), ...why.map(say)] }

    const owner: Owner = { machine, by: { kind: 'ai', id: who.id, name: who.name } }
    if (addresses.length || others.length) await book.replace(zone, wanted, addresses, owner); else await book.create(zone, [wanted], owner)
    for (const change of changes) tell(who, change.do, change.type + ' ' + fqdn + ' ' + change.value, machine)
    if (machine && unsure) await store.keepAddress(machine, value)
    return { state: 'done', name: fqdn, changes }
  }

  async function remove(who: { id: string; name: string }, ask: Extract<DomainsAsk, { action: 'remove' }>): Promise<DomainsAnswer> {
    const { zone, name, fqdn } = await placeOf(ask.name), { addresses } = surrounds(await book.read(zone, true), name), notes = (await store.notes()).filter(note => note.zone === zone && note.name === name)
    if (!addresses.length) { for (const note of notes) await store.forget(note.id); return { state: 'ready', name: fqdn, changes: [] } }
    const mine = (row: Found) => notes.find(note => note.type === row.type && note.value.toLowerCase() === row.value.toLowerCase())
    if (addresses.some(row => row.disabled || !mine(row))) throw new HttpError(409, 'O OTG só apaga o que ele mesmo criou, e ' + fqdn + ' não é dele. A pessoa apaga no painel da Hostinger.')
    const changes = addresses.map((row): DomainsChange => ({ do: 'remove', name: fqdn, type: row.type, value: row.raw }))
    if (!same(changes, ask.confirmed)) return { state: 'confirm', name: fqdn, changes, why: [...(ask.confirmed ? [CHANGED] : []), 'Quem usa este endereço deixa de chegar nele.'] }
    for (const row of addresses) { const note = mine(row)!; await book.drop(note); if (name.startsWith('*.')) await store.dropDev(zone, name.slice(2)); tell(who, 'remove', row.type + ' ' + fqdn + ' ' + row.raw, note.machine) }
    return { state: 'done', name: fqdn, changes }
  }

  /** One at a time: what one creates is already there for the next. */
  let line: Promise<unknown> = Promise.resolve()
  return (machine: string, data: Data): Promise<DomainsAnswer> => {
    const next = line.then(async () => {
      const ask = object(data) as unknown as DomainsAsk, who = personOf(string(ask.user, 'Pessoa', 128), machine)
      if (ask.action === 'list') return list(machine, ask.domain === undefined ? undefined : string(ask.domain, 'Domínio', 253))
      if ('confirmed' in ask && ask.confirmed !== undefined && !Array.isArray(ask.confirmed)) throw new HttpError(400, 'Confirmação inválida.')
      if (ask.action === 'point') return point(machine, who, ask)
      if (ask.action === 'remove') return remove(who, ask)
      throw new HttpError(400, 'Ação inválida.')
    })
    line = next.catch(() => {})
    return next
  }
}
