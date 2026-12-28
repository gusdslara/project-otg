import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { resolve4, resolve6, resolveCname } from 'node:dns/promises'
import { accessSync, constants, statSync } from 'node:fs'
import { isIPv4, isIPv6 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { HttpError, object, string, type Data } from './common.ts'
import { DISABLED, HOSTINGER_HERE, refusal } from './names/text.ts'
import { namesFromDns, provision } from './kanban/names.ts'
import type { Store } from './store.ts'

const exec = promisify(execFile)

const HOSTINGER_DEFAULT_BASE = 'https://developers.hostinger.com'
const CLOUDFLARE_DEFAULT_BASE = 'https://api.cloudflare.com/client/v4'

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i
const SUBDOMAIN_RE = /^[a-z0-9_*](?:[a-z0-9._-]{0,61}[a-z0-9])?$/i
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,40}$/i

const CREDENTIAL_KEYS = ['hostingerToken', 'cloudflareToken', 'webhookUrl', 'webhookSecret'] as const
const STORE_PREFIX = 'dns:'

export type DnsRecordType = 'A' | 'AAAA' | 'CNAME'
export type DnsProvider = 'hostinger' | 'cloudflare' | 'webhook' | 'manual'

export type LocalRoute = {
  slug: string
  port: number
  url: string
  mode: 'dev-proxy'
  group?: string
  role?: string
  framework?: string
  manual?: boolean
  alive?: boolean
}

export type MdnsRoute = {
  slug: string
  port: number
  hostname: string
  ip: string
  url: string
  caddySnippet: string
  avahiActive: boolean
  pid: number | null
  startedAt: number
}

export type DnsResolver = {
  resolve4: (hostname: string) => Promise<string[]>
  resolve6: (hostname: string) => Promise<string[]>
  resolveCname: (hostname: string) => Promise<string[]>
}

export type DnsOptions = {
  hostingerBase?: string
  cloudflareBase?: string
  resolver?: Partial<DnsResolver>
}

type MdnsRecord = MdnsRoute & {
  child?: ChildProcess
}

function findBinary(name: string): string | undefined {
  const pathEnv = process.env.PATH ?? ''
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, name)
    try {
      if (statSync(candidate).isFile()) {
        accessSync(candidate, constants.X_OK)
        return candidate
      }
    } catch {
      // Ignore missing or non-executable entries.
    }
  }
  return undefined
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false
  if (parts[0] === 10) return true
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
  if (parts[0] === 192 && parts[1] === 168) return true
  return false
}

function detectLanIp(): string | null {
  const interfaces = networkInterfaces()
  let fallback: string | null = null
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      const family = String(entry.family)
      if ((family === 'IPv4' || family === '4') && !entry.internal) {
        if (isPrivateIpv4(entry.address)) return entry.address
        if (!fallback) fallback = entry.address
      }
    }
  }
  return fallback
}

function validateDomain(value: unknown): string {
  const raw = string(value, 'Domínio', 253).trim().toLowerCase()
  if (!DOMAIN_RE.test(raw)) throw new HttpError(400, 'Domínio inválido.')
  return raw
}

function validateRecordName(value: unknown): string {
  if (value === undefined || value === null || String(value).trim() === '') return '@'
  const raw = string(value, 'Subdomínio', 253).trim().toLowerCase()
  if (raw === '@') return '@'
  if (raw.includes('..') || !SUBDOMAIN_RE.test(raw)) throw new HttpError(400, 'Subdomínio inválido.')
  return raw
}

function validateRecordType(value: unknown): DnsRecordType {
  const raw = string(value, 'Tipo de registro', 16).trim().toUpperCase()
  if (raw !== 'A' && raw !== 'AAAA' && raw !== 'CNAME') {
    throw new HttpError(400, 'Tipo de registro inválido. Use A, AAAA ou CNAME.')
  }
  return raw
}

function validateRecordValue(type: DnsRecordType, value: unknown): string {
  const raw = string(value, 'Destino', 253).trim()
  if (type === 'A') {
    if (!isIPv4(raw)) throw new HttpError(400, 'Registro A exige um endereço IPv4 válido.')
    return raw
  }
  if (type === 'AAAA') {
    if (!isIPv6(raw)) throw new HttpError(400, 'Registro AAAA exige um endereço IPv6 válido.')
    return raw
  }
  const host = raw.replace(/\.$/, '').toLowerCase()
  if (!host || isIPv4(host) || isIPv6(host) || !DOMAIN_RE.test(host)) {
    throw new HttpError(400, 'Registro CNAME exige um hostname válido.')
  }
  return host
}

function validateTtl(value: unknown): number {
  if (value === undefined || value === null || value === '') return 300
  const ttl = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  if (!Number.isSafeInteger(ttl) || ttl < 60 || ttl > 86_400) {
    throw new HttpError(400, 'TTL inválido (use um inteiro entre 60 e 86400).')
  }
  return ttl
}

function validateSlug(value: unknown): string {
  const raw = string(value, 'Slug', 64).trim().toLowerCase()
  if (!SLUG_RE.test(raw)) {
    throw new HttpError(400, 'Slug inválido (use letras minúsculas, números e hífen, até 41 caracteres).')
  }
  return raw
}

function validatePort(value: unknown): number {
  const port = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new HttpError(400, 'Porta inválida (use um número entre 1 e 65535).')
  }
  return port
}

function validateWebhookUrl(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length > 2048) throw new HttpError(400, 'URL do webhook muito longa.')
  const sanitizedForParse = trimmed.replace(/\{(?:domain|name|fqdn|type|value|ttl)\}/g, 'placeholder')
  let url: URL
  try {
    url = new URL(sanitizedForParse)
  } catch {
    throw new HttpError(400, 'URL do webhook inválida.')
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))) {
    throw new HttpError(400, 'URL do webhook deve usar HTTPS (ou HTTP em loopback durante desenvolvimento).')
  }
  return trimmed
}

function validateDefaultTargetIp(value: string): string {
  const trimmed = value.trim()
  if (!isIPv4(trimmed) && !isIPv6(trimmed)) {
    throw new HttpError(400, 'IP padrão inválido. Informe um endereço IPv4 ou IPv6 válido.')
  }
  return trimmed
}

function buildFqdn(domain: string, name: string): string {
  return name === '@' ? domain : `${name}.${domain}`
}

function normalizeIpv6(addr: string): string {
  return addr.toLowerCase()
}

function parseDevProxyRoutes(stdout: string, fallbackDomain?: string): LocalRoute[] {
  const trimmed = stdout.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed) as Data
    const domain = typeof parsed.domain === 'string' && parsed.domain.trim()
      ? parsed.domain.trim()
      : (fallbackDomain?.trim() || process.env.OTG_DEV_PROXY_DOMAIN?.trim() || 'localhost')
    const rawItems = Array.isArray(parsed.services)
      ? parsed.services
      : Array.isArray(parsed.routes)
        ? parsed.routes
        : Array.isArray(parsed.groups)
          ? parsed.groups.flatMap((g: Data) => Array.isArray(g.services) ? g.services : [])
          : []
    const routes: LocalRoute[] = []
    for (const item of rawItems) {
      if (!item || typeof item !== 'object') continue
      const slug = typeof item.slug === 'string' ? item.slug : typeof item.name === 'string' ? item.name : ''
      const port = Number(item.port)
      if (!slug || !Number.isSafeInteger(port) || port < 1 || port > 65_535) continue
      const url = typeof item.url === 'string' && item.url ? item.url : `http://${domain}/p/${slug}/`
      routes.push({
        slug,
        port,
        url,
        mode: 'dev-proxy',
        ...(typeof item.group === 'string' ? { group: item.group } : {}),
        ...(typeof item.role === 'string' ? { role: item.role } : {}),
        ...(typeof item.framework === 'string' ? { framework: item.framework } : {}),
        ...(typeof item.manual === 'boolean' ? { manual: item.manual } : {}),
        ...(typeof item.alive === 'boolean' ? { alive: item.alive } : {}),
      })
    }
    return routes
  } catch {
    // Tolerate plain text status output when --json is not supported.
    const routes: LocalRoute[] = []
    for (const line of trimmed.split(/\r?\n/)) {
      const urlMatch = /https?:\/\/[^\s"'<>]+/i.exec(line)
      const portMatch = /:(\d{2,5})\b/.exec(line)
      if (!urlMatch || !portMatch) continue
      const port = Number(portMatch[1])
      if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) continue
      const slugFromPath = /\/p\/([a-z0-9-]+)\/?/i.exec(urlMatch[0])?.[1]
      const slugFromHost = /^https?:\/\/([a-z0-9-]+)\./i.exec(urlMatch[0])?.[1]
      const slug = (slugFromPath || slugFromHost || `app-${port}`).toLowerCase()
      routes.push({ slug, port, url: urlMatch[0], mode: 'dev-proxy' })
    }
    return routes
  }
}

async function apiJson(url: string, init: RequestInit & { timeoutMs?: number }, providerLabel: string): Promise<Data> {
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(init.timeoutMs ?? 10_000),
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new HttpError(504, `${providerLabel} demorou demais para responder.`)
    }
    throw new HttpError(502, `Não foi possível conectar à API ${providerLabel}.`)
  }
  const text = await response.text().catch(() => '')
  let json: Data = {}
  if (text) {
    try {
      json = JSON.parse(text) as Data
    } catch {
      json = { message: text.slice(0, 300) }
    }
  }
  if (!response.ok || json?.success === false) {
    const cfError = Array.isArray(json?.errors) ? json.errors.map((e: Data) => e?.message).filter(Boolean).join('; ') : ''
    const detail = cfError || json?.message || json?.error || `HTTP ${response.status}`
    // The key of the provider was refused. A 401 would end the login of who asked.
    const status = response.status === 401 ? 409 : [403, 404, 409, 422, 429].includes(response.status) ? response.status : 502
    const seconds = Number(response.headers.get('retry-after'))
    throw new HttpError(status, `${providerLabel}: ${String(detail).slice(0, 300)}`, status === 429 && seconds > 0 ? { retryAfter: Math.ceil(seconds) } : {})
  }
  return json
}

export function createDns(store: Store, options: DnsOptions = {}) {
  const hostingerBase = (options.hostingerBase ?? HOSTINGER_DEFAULT_BASE).replace(/\/$/, '')
  const cloudflareBase = (options.cloudflareBase ?? CLOUDFLARE_DEFAULT_BASE).replace(/\/$/, '')
  const resolver: DnsResolver = {
    resolve4: options.resolver?.resolve4 ?? resolve4,
    resolve6: options.resolver?.resolve6 ?? resolve6,
    resolveCname: options.resolver?.resolveCname ?? resolveCname,
  }

  const mdns = new Map<string, MdnsRecord>()

  function getSetting(name: string): string | undefined {
    return store.setting(STORE_PREFIX + name)
  }

  function setSetting(name: string, value: string) {
    store.configure(STORE_PREFIX + name, value)
  }

  function mdnsPublic(entry: MdnsRecord): MdnsRoute {
    return {
      slug: entry.slug,
      port: entry.port,
      hostname: entry.hostname,
      ip: entry.ip,
      url: entry.url,
      caddySnippet: entry.caddySnippet,
      avahiActive: entry.avahiActive,
      pid: entry.pid,
      startedAt: entry.startedAt,
    }
  }

  function stopMdns(slug: string) {
    const entry = mdns.get(slug)
    if (!entry) return false
    mdns.delete(slug)
    try {
      entry.child?.kill('SIGTERM')
    } catch {
      // Ignore already exited avahi process.
    }
    return true
  }

  async function readDevProxyOutput(): Promise<string> {
    if (!findBinary('dev-proxy')) return ''
    try {
      const { stdout } = await exec('dev-proxy', ['status', '--json'], { timeout: 3000, maxBuffer: 512 * 1024 })
      return stdout
    } catch {
      try {
        const { stdout } = await exec('dev-proxy', ['status'], { timeout: 3000, maxBuffer: 512 * 1024 })
        return stdout
      } catch {
        return ''
      }
    }
  }

  async function readDevProxyRoutes(): Promise<LocalRoute[]> {
    const stdout = await readDevProxyOutput()
    return parseDevProxyRoutes(stdout, getSetting('devProxyDomain'))
  }

  async function readDevProxyDomain(): Promise<string | undefined> {
    const stdout = (await readDevProxyOutput()).trim()
    if (!stdout) return undefined
    try {
      const parsed = JSON.parse(stdout) as Data
      if (typeof parsed.domain === 'string' && parsed.domain.trim()) return parsed.domain.trim()
    } catch {
      // Ignore non-JSON status output.
    }
    return undefined
  }

  async function status() {
    const configured = CREDENTIAL_KEYS.filter(key => Boolean(getSetting(key)))
    const defaultTargetIp = getSetting('defaultTargetIp') ?? ''
    const lanIp = detectLanIp()
    const devProxyAvailable = Boolean(findBinary('dev-proxy'))
    const avahiAvailable = Boolean(findBinary('avahi-publish-address'))
    const localRoutes = await readDevProxyRoutes()
    const mdnsRoutes = [...mdns.values()].map(mdnsPublic)
    return {
      configured,
      defaultTargetIp,
      lanIp,
      devProxyAvailable,
      avahiAvailable,
      localRoutes,
      mdnsRoutes,
    }
  }

  async function configure(data: Data) {
    // Everything that runs as this user reads what is saved here, the AIs too. The key lives in the panel; one that is still here can only be erased.
    if (typeof data.hostingerToken === 'string' && data.hostingerToken.trim()) throw new HttpError(409, HOSTINGER_HERE)
    const stringFields = ['hostingerToken', 'cloudflareToken', 'webhookSecret'] as const
    for (const field of stringFields) {
      if (data[field] === undefined) continue
      if (typeof data[field] !== 'string' || data[field].length > 4096) {
        throw new HttpError(400, `Campo ${field} inválido.`)
      }
      setSetting(field, data[field].trim())
    }
    if (data.webhookUrl !== undefined) {
      if (typeof data.webhookUrl !== 'string' || data.webhookUrl.length > 2048) {
        throw new HttpError(400, 'URL do webhook inválida.')
      }
      const trimmed = data.webhookUrl.trim(), next = trimmed ? validateWebhookUrl(trimmed) : ''
      // The secret belongs to who received it until now: another address only gets one typed together with it.
      const place = (url: string) => /^https?:\/\/[^/?#]*/i.exec(url)?.[0].toLowerCase()
      if (data.webhookSecret === undefined && place(next) !== place(getSetting('webhookUrl') ?? '')) setSetting('webhookSecret', '')
      setSetting('webhookUrl', next)
    }
    if (data.defaultTargetIp !== undefined) {
      if (typeof data.defaultTargetIp !== 'string' || data.defaultTargetIp.length > 128) {
        throw new HttpError(400, 'IP padrão inválido.')
      }
      const trimmed = data.defaultTargetIp.trim()
      setSetting('defaultTargetIp', trimmed ? validateDefaultTargetIp(trimmed) : '')
    }
    if (data.devProxyDomain !== undefined) {
      if (typeof data.devProxyDomain !== 'string' || data.devProxyDomain.length > 253) {
        throw new HttpError(400, 'Domínio do dev-proxy inválido.')
      }
      const trimmed = data.devProxyDomain.trim()
      setSetting('devProxyDomain', trimmed ? validateDomain(trimmed) : '')
    }
    return status()
  }

  function requireProvider(raw: unknown): DnsProvider {
    const provider = string(raw, 'Provedor', 32).trim().toLowerCase()
    if (provider !== 'hostinger' && provider !== 'cloudflare' && provider !== 'webhook' && provider !== 'manual') {
      throw new HttpError(400, 'Provedor DNS inválido.')
    }
    return provider
  }

  async function resolveCloudflareZoneId(domain: string, token: string): Promise<string> {
    const json = await apiJson(
      `${cloudflareBase}/zones?name=${encodeURIComponent(domain)}`,
      { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
      'Cloudflare',
    )
    const zones = Array.isArray(json.result) ? json.result : []
    const match = zones.find((z: Data) => String(z.name).toLowerCase() === domain)
    if (!match?.id) throw new HttpError(404, `Domínio ${domain} não encontrado na Cloudflare.`)
    return String(match.id)
  }

  async function listDomains(data: Data) {
    const provider = requireProvider(data.provider)
    if (provider === 'hostinger') {
      const token = getSetting('hostingerToken')
      if (!token) throw new HttpError(400, 'Token da Hostinger não configurado.')
      const json = await apiJson(
        `${hostingerBase}/api/domains/v1/portfolio`,
        { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
        'Hostinger',
      )
      const rows = Array.isArray(json) ? json : Array.isArray(json.data) ? json.data : Array.isArray(json.domains) ? json.domains : []
      return {
        provider,
        domains: rows.map((row: Data) => ({
          domain: String(row.domain ?? row.name ?? ''),
          status: String(row.status ?? ''),
          expiresAt: row.expires_at ?? row.expiresAt ?? null,
        })).filter((row: Data) => Boolean(row.domain)),
      }
    }
    if (provider === 'cloudflare') {
      const token = getSetting('cloudflareToken')
      if (!token) throw new HttpError(400, 'Token da Cloudflare não configurado.')
      const json = await apiJson(
        `${cloudflareBase}/zones?per_page=50`,
        { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
        'Cloudflare',
      )
      const rows = Array.isArray(json.result) ? json.result : []
      return {
        provider,
        domains: rows.map((row: Data) => ({
          id: String(row.id ?? ''),
          domain: String(row.name ?? ''),
          status: String(row.status ?? ''),
        })).filter((row: Data) => Boolean(row.domain)),
      }
    }
    throw new HttpError(400, 'Listagem automática de domínios disponível apenas para Hostinger e Cloudflare.')
  }

  async function listRecords(data: Data) {
    const provider = requireProvider(data.provider)
    const domain = validateDomain(data.domain)
    // With a name, only what that address has: a zone may hold more than one page of records.
    const name = data.name === undefined ? undefined : validateRecordName(data.name), fqdn = name === undefined ? undefined : buildFqdn(domain, name)
    if (provider === 'hostinger') {
      const token = getSetting('hostingerToken')
      if (!token) throw new HttpError(400, 'Token da Hostinger não configurado.')
      const json = await apiJson(
        `${hostingerBase}/api/dns/v1/zones/${encodeURIComponent(domain)}`,
        { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
        'Hostinger',
      )
      const rows = Array.isArray(json) ? json : Array.isArray(json.zone) ? json.zone : Array.isArray(json.data) ? json.data : []
      return {
        provider,
        domain,
        records: rows.map((row: Data) => ({
          name: String(row.name ?? '@'),
          type: String(row.type ?? ''),
          ttl: Number(row.ttl ?? 300),
          values: Array.isArray(row.records)
            ? row.records.filter((r: Data) => r?.is_disabled !== true).map((r: Data) => String(typeof r === 'string' ? r : (r.content ?? '')))
            : Array.isArray(row.values)
              ? row.values.map(String)
              : [],
          // They are in the zone and answer nobody.
          disabled: Array.isArray(row.records) ? row.records.filter((r: Data) => r?.is_disabled === true).map((r: Data) => String(r.content ?? '')) : [],
        })).filter((row: Data) => name === undefined || row.name === name || row.name === fqdn),
      }
    }
    if (provider === 'cloudflare') {
      const token = getSetting('cloudflareToken')
      if (!token) throw new HttpError(400, 'Token da Cloudflare não configurado.')
      const zoneId = await resolveCloudflareZoneId(domain, token)
      const json = await apiJson(
        `${cloudflareBase}/zones/${encodeURIComponent(zoneId)}/dns_records?per_page=100${fqdn ? '&name=' + encodeURIComponent(fqdn) : ''}`,
        { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
        'Cloudflare',
      )
      const rows = Array.isArray(json.result) ? json.result : []
      return {
        provider,
        domain,
        zoneId,
        records: rows.map((row: Data) => ({
          id: String(row.id ?? ''),
          name: String(row.name ?? ''),
          type: String(row.type ?? ''),
          ttl: Number(row.ttl ?? 300),
          values: row.content ? [String(row.content)] : [],
          proxied: Boolean(row.proxied),
        })),
      }
    }
    throw new HttpError(400, 'Listagem de registros disponível apenas para Hostinger e Cloudflare.')
  }

  async function upsertRecord(data: Data) {
    const provider = requireProvider(data.provider)
    const domain = validateDomain(data.domain)
    const name = validateRecordName(data.name)
    const type = validateRecordType(data.type)
    const value = validateRecordValue(type, data.value)
    const ttl = validateTtl(data.ttl)
    const fqdn = buildFqdn(domain, name)

    if (provider === 'hostinger') {
      const token = getSetting('hostingerToken')
      if (!token) throw new HttpError(400, 'Token da Hostinger não configurado.')
      const zone = (await listRecords({ provider, domain })).records as Data[]
      const here = zone.filter(row => row.name === name || row.name === fqdn)
      const conflict = here.find(row => row.values.length && row.type !== type && (row.type === 'CNAME' || type === 'CNAME'))
      if (conflict) throw new HttpError(409, `${fqdn} já tem um registro ${conflict.type}. Remova-o antes de criar um ${type}.`)
      if (here.some(row => row.type === type && row.disabled.length)) throw refusal(409, DISABLED, { name: fqdn })
      const other = data.onlyIfFree === true ? here.find(row => row.type !== type) : undefined
      if (other) throw new HttpError(409, `${fqdn} já tem um registro ${other.type}.`)
      const current = here.find(row => row.type === type)
      const same = (item: string) => item.replace(/\.$/, '').toLowerCase() === value.toLowerCase()
      const previous: string[] = current?.values ?? []
      const found = previous.find(same)
      // Here nobody knows who made what is there, so it is never changed: it may be the site of somebody.
      if (previous.length && !found) throw new HttpError(409, `${fqdn} já aponta para ${previous.join(', ')}. Ajuste no painel da Hostinger.`)
      if (found) return { ok: true, provider, domain, name, fqdn, type, value, ttl: Number(current?.ttl) || ttl, previous, unchanged: true }
      await apiJson(
        `${hostingerBase}/api/dns/v1/zones/${encodeURIComponent(domain)}/records`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ name, type, content: value, ttl }),
        },
        'Hostinger',
      )
      return { ok: true, provider, domain, name, fqdn, type, value, ttl, previous }
    }

    if (provider === 'cloudflare') {
      const token = getSetting('cloudflareToken')
      if (!token) throw new HttpError(400, 'Token da Cloudflare não configurado.')
      const zoneId = await resolveCloudflareZoneId(domain, token)
      const existingJson = await apiJson(
        `${cloudflareBase}/zones/${encodeURIComponent(zoneId)}/dns_records?name=${encodeURIComponent(fqdn)}`,
        { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
        'Cloudflare',
      )
      const here = Array.isArray(existingJson.result) ? existingJson.result as Data[] : []
      const already = here.find(row => row.type === type && String(row.content).toLowerCase() === value.toLowerCase())
      const taken = here.find(row => row !== already)
      // Without a note of who made it, what is there is never changed from here: it may be the site or the mail of somebody.
      if (taken) throw new HttpError(409, `${fqdn} já tem um registro ${taken.type} (${taken.content}). Ajuste no painel da Cloudflare.`)
      const proxied = Boolean(data.proxied)
      if (already) return { ok: true, provider, domain, name, fqdn, type, value, ttl: Number(already.ttl), proxied: Boolean(already.proxied), updated: false, unchanged: true, recordId: already.id ?? null }
      const payload = { type, name: fqdn, content: value, ttl, proxied }
      const upserted = await apiJson(
        `${cloudflareBase}/zones/${encodeURIComponent(zoneId)}/dns_records`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
        },
        'Cloudflare',
      )
      return {
        ok: true,
        provider,
        domain,
        name,
        fqdn,
        type,
        value,
        ttl,
        proxied,
        updated: false,
        recordId: upserted?.result?.id ?? null,
      }
    }

    if (provider === 'webhook') {
      const template = getSetting('webhookUrl')
      if (!template) throw new HttpError(400, 'URL de Webhook DNS não configurada.')
      const targetUrl = validateWebhookUrl(
        template
          .replaceAll('{domain}', encodeURIComponent(domain))
          .replaceAll('{name}', encodeURIComponent(name))
          .replaceAll('{fqdn}', encodeURIComponent(fqdn))
          .replaceAll('{type}', encodeURIComponent(type))
          .replaceAll('{value}', encodeURIComponent(value))
          .replaceAll('{ttl}', encodeURIComponent(String(ttl))),
      )
      const webhookSecret = getSetting('webhookSecret')
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }
      if (webhookSecret) headers.Authorization = `Bearer ${webhookSecret}`

      let response: Response
      try {
        response = await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ domain, name, fqdn, type, value, ttl }),
          signal: AbortSignal.timeout(8000),
        })
      } catch (error) {
        if (error instanceof Error && error.name === 'TimeoutError') {
          throw new HttpError(504, 'Webhook DNS demorou demais para responder.')
        }
        throw new HttpError(502, 'Não foi possível acionar o Webhook DNS.')
      }
      if (!response.ok) {
        throw new HttpError(502, `Webhook DNS retornou HTTP ${response.status}.`)
      }
      return { ok: true, provider, domain, name, fqdn, type, value, ttl, status: response.status }
    }

    return {
      ok: true,
      manual: true,
      provider,
      fqdn,
      record: { type, name, value, ttl },
      instructions: `Crie ou atualize um registro ${type} no painel do seu provedor DNS:\n• Tipo: ${type}\n• Nome / Host: ${name}\n• Valor / Destino: ${value}\n• TTL: ${ttl}s\n• Endereço final: ${fqdn}`,
    }
  }

  async function verify(data: Data) {
    const domain = validateDomain(data.domain)
    const name = validateRecordName(data.name)
    const type = validateRecordType(data.type)
    const value = validateRecordValue(type, data.value)
    const fqdn = buildFqdn(domain, name)

    try {
      let actual: string[] = []
      if (type === 'A') {
        actual = await resolver.resolve4(fqdn)
      } else if (type === 'AAAA') {
        actual = await resolver.resolve6(fqdn)
      } else {
        actual = await resolver.resolveCname(fqdn)
      }
      const normalizedExpected = type === 'CNAME'
        ? value.replace(/\.$/, '').toLowerCase()
        : type === 'AAAA'
          ? normalizeIpv6(value)
          : value
      const matched = actual.some(item => {
        if (type === 'CNAME') return item.replace(/\.$/, '').toLowerCase() === normalizedExpected
        if (type === 'AAAA') return normalizeIpv6(item) === normalizedExpected
        return item === normalizedExpected
      })
      return { fqdn, type, expected: value, actual, matched }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Registro DNS ainda não encontrado.'
      return { fqdn, type, expected: value, actual: [] as string[], matched: false, error: msg }
    }
  }

  async function localExpose(data: Data) {
    const port = validatePort(data.port)
    const slug = validateSlug(data.slug)
    const rawMode = data.mode === undefined ? 'auto' : string(data.mode, 'Modo', 24).trim().toLowerCase()
    if (rawMode !== 'auto' && rawMode !== 'dev-proxy' && rawMode !== 'mdns') {
      throw new HttpError(400, 'Modo de exposição local inválido.')
    }

    const hasDevProxy = Boolean(findBinary('dev-proxy'))
    if (rawMode === 'dev-proxy' && !hasDevProxy) {
      throw new HttpError(400, 'dev-proxy não está instalado no PATH desta máquina.')
    }

    if (rawMode === 'dev-proxy' || (rawMode === 'auto' && hasDevProxy)) {
      try {
        const { stdout, stderr } = await exec('dev-proxy', ['expose', String(port), '--name', slug], {
          timeout: 10_000,
          maxBuffer: 512 * 1024,
        })
        const output = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n')
        const urlMatch = /https?:\/\/[^\s"'<>]+/i.exec(output)
        let url = urlMatch?.[0]
        if (!url) {
          const domain = getSetting('devProxyDomain') || process.env.OTG_DEV_PROXY_DOMAIN?.trim() || (await readDevProxyDomain())
          url = domain ? `https://${slug}.${domain}` : `http://${slug}.localhost:${port}`
        }
        return { ok: true, mode: 'dev-proxy', slug, port, url, ...(output ? { output } : {}) }
      } catch (error) {
        const err = error as { stderr?: string; stdout?: string; message?: string }
        const msg = (err.stderr || err.stdout || err.message || 'Falha ao expor domínio via dev-proxy.').trim()
        throw new HttpError(502, msg.slice(0, 400))
      }
    }

    const ip = detectLanIp() ?? '127.0.0.1'
    const hostname = `${slug}.local`
    const url = `http://${hostname}:${port}`
    const caddySnippet = `${hostname} { reverse_proxy 127.0.0.1:${port} }`

    stopMdns(slug)

    let child: ChildProcess | undefined
    let avahiActive = false
    if (findBinary('avahi-publish-address')) {
      child = spawn('avahi-publish-address', ['-R', hostname, ip], { stdio: 'ignore' })
      avahiActive = Boolean(child.pid)
      const record: MdnsRecord = {
        slug,
        port,
        hostname,
        ip,
        url,
        caddySnippet,
        avahiActive,
        pid: child.pid ?? null,
        startedAt: Date.now(),
        child,
      }
      mdns.set(slug, record)
      child.on('error', () => {
        record.avahiActive = false
        record.pid = null
      })
      child.on('exit', () => {
        record.avahiActive = false
        record.pid = null
      })
      return { ok: true, mode: 'mdns', ...mdnsPublic(record) }
    }

    const record: MdnsRecord = {
      slug,
      port,
      hostname,
      ip,
      url,
      caddySnippet,
      avahiActive: false,
      pid: null,
      startedAt: Date.now(),
    }
    mdns.set(slug, record)
    return { ok: true, mode: 'mdns', ...mdnsPublic(record) }
  }

  async function localUnexpose(data: Data) {
    const slug = validateSlug(data.slug)
    const rawMode = data.mode === undefined ? 'auto' : string(data.mode, 'Modo', 24).trim().toLowerCase()
    if (rawMode !== 'auto' && rawMode !== 'dev-proxy' && rawMode !== 'mdns') {
      throw new HttpError(400, 'Modo inválido.')
    }

    const removedMdns = stopMdns(slug)
    const hasDevProxy = Boolean(findBinary('dev-proxy'))

    if (rawMode === 'dev-proxy') {
      if (!hasDevProxy) throw new HttpError(400, 'dev-proxy não está instalado no PATH desta máquina.')
      try {
        await exec('dev-proxy', ['unexpose', slug], { timeout: 5000, maxBuffer: 512 * 1024 })
      } catch (error) {
        const err = error as { stderr?: string; stdout?: string; message?: string }
        const msg = (err.stderr || err.stdout || err.message || 'Falha ao remover rota do dev-proxy.').trim()
        throw new HttpError(502, msg.slice(0, 400))
      }
    } else if (rawMode === 'auto' && hasDevProxy && !removedMdns) {
      try {
        await exec('dev-proxy', ['unexpose', slug], { timeout: 5000, maxBuffer: 512 * 1024 })
      } catch {
        // Ignore if slug was not registered in dev-proxy.
      }
    }

    return { ok: true, slug }
  }

  async function action(raw: Data): Promise<Data> {
    const data = object(raw)
    const op = string(data.action, 'Ação', 40)
    if (op === 'configure') return configure(data)
    if (op === 'list-domains') return listDomains(data)
    if (op === 'list-records') return listRecords(data)
    if (op === 'upsert-record') return upsertRecord(data)
    if (op === 'provision') {
      // The address of a project, with the same rules of the relay: only when it is free, and never over another record.
      const target = getSetting('defaultTargetIp') ?? ''
      if (!getSetting('hostingerToken')) throw new HttpError(400, HOSTINGER_HERE)
      if (!isIPv4(target)) throw new HttpError(400, 'Informe o IP padrão da VPS na aba Rede da máquina, em Credenciais DNS.')
      return provision(namesFromDns(action, target), data)
    }
    if (op === 'verify') return verify(data)
    if (op === 'local-expose') return localExpose(data)
    if (op === 'local-unexpose') return localUnexpose(data)
    throw new HttpError(404, 'Ação DNS desconhecida.')
  }

  function close() {
    for (const slug of [...mdns.keys()]) stopMdns(slug)
  }

  return { status, action, close }
}
