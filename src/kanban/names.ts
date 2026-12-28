import { DISABLED, IN_USE, refusal } from '../names/text.ts'
import { HttpError, string, type Data } from '../common.ts'

/** Where addresses of new projects are created. The adapter owns the credential and the server the name points to. */
export type NamesPort = {
  /** Values that already answer for this name, whatever the record type. */
  lookup: (domain: string, name: string) => Promise<{ type: string; value: string; disabled?: boolean }[]>
  create: (record: { domain: string; name: string; value: string; ttl: number }) => Promise<void>
  /** IPv4 address of the server where projects are published. */
  target: string
  /** Notes that this domain is of this project, once a person with the permission for it created its address there. */
  belongs?: (project: string, domain: string) => Promise<void>
}

const DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i

/** Creates the address only when it is free. Asking again for one that already points to our server changes nothing. */
export async function provision(port: NamesPort, data: Data): Promise<{ fqdn: string; ttl: number | null; created: boolean }> {
  const domain = string(data.domain, 'Domínio', 253).toLowerCase()
  if (!DOMAIN.test(domain)) throw new HttpError(400, 'Domínio inválido.')
  const name = string(data.name, 'Nome', 63).toLowerCase()
  if (name !== '@' && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) throw new HttpError(400, 'Nome inválido.')
  if (data.ttl !== undefined && (!Number.isInteger(data.ttl) || data.ttl < 60 || data.ttl > 86_400)) throw new HttpError(400, 'TTL inválido.')
  const fqdn = name === '@' ? domain : name + '.' + domain
  const owned = async () => {
    const found = await port.lookup(domain, name)
    if (found.some(record => record.disabled)) throw refusal(409, DISABLED, { name: fqdn })
    const other = found.find(record => record.type !== 'A' || record.value !== port.target)
    if (other) throw refusal(409, IN_USE, { name: fqdn, records: other.type + ' ' + other.value })
    return found.length > 0
  }
  if (await owned()) return { fqdn, ttl: null, created: false }
  const ttl = data.ttl ?? 60
  const record = { domain, name, value: port.target }
  try {
    await port.create({ ...record, ttl })
    return { fqdn, ttl, created: true }
  } catch (error) {
    // Some plans refuse 60 s, and say so. Anything else would fail again just the same, and insisting after a 429 is what gets an address blocked.
    if (ttl >= 300 || !(error instanceof HttpError) || ![400, 422].includes(error.status)) throw error
    if (await owned()) return { fqdn, ttl, created: true }
    await port.create({ ...record, ttl: 300 })
    return { fqdn, ttl: 300, created: true }
  }
}

/** Connects the port to createDns(...).action of src/dns.ts. */
export function namesFromDns(action: (data: Data) => Promise<Data>, target: string, provider = 'hostinger'): NamesPort {
  return {
    target,
    async lookup(domain, name) {
      const { records } = await action({ action: 'list-records', provider, domain })
      const names = name === '@' ? ['@', domain] : [name, name + '.' + domain]
      return (records as Data[]).filter(row => names.includes(String(row.name).toLowerCase().replace(/\.$/, '')))
        .flatMap(row => [...(row.values as string[]).map(value => ({ type: row.type as string, value })), ...(row.disabled as string[] | undefined ?? []).map(value => ({ type: row.type as string, value, disabled: true }))])
    },
    async create({ domain, name, value, ttl }) {
      await action({ action: 'upsert-record', provider, domain, name, type: 'A', value, ttl, onlyIfFree: true })
    },
  }
}
