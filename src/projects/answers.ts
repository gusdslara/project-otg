import { lookup } from 'node:dns/promises'
import { request as plain, type IncomingHttpHeaders } from 'node:http'
import { request as secure } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Text } from '../../shared/contract.ts'
import type { SiteCheck } from '../../shared/published.ts'

/**
 * Whether a public address answers. The address may have been written by anybody, so nothing of the inner network is ever reached: the name is
 * resolved once, every IP of it has to be public, the connection goes to that same IP, and a redirect is an answer and is not followed.
 */

type Address = { address: string; family: number }
/** The tests move these. dial: where a public IP is really connected to. */
export const answering = { ms: 8000, againMs: 3000, okMs: 5 * 60_000, badMs: 60_000, resolve: (host: string): Promise<Address[]> => lookup(host, { all: true }), dial: undefined as undefined | ((port: number) => { address: string; port: number }), ca: undefined as string | undefined }

const inner = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) inner.addSubnet(net, bits, 'ipv4')
// Only the global unicast is public, without the ways of writing an IPv4 inside of it (6to4, Teredo).
const outer = new BlockList()
outer.addSubnet('2000::', 3, 'ipv6')
for (const [net, bits] of [['2001::', 32], ['2002::', 16]] as const) inner.addSubnet(net, bits, 'ipv6')
export function isOutside(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1] ?? address
  return isIP(mapped) === 4 ? !inner.check(mapped, 'ipv4') : isIP(mapped) === 6 && outer.check(mapped, 'ipv6') && !inner.check(mapped, 'ipv6')
}

export class Unreached extends Error {
  why: Text; /** The fault may be of this machine, and not of the address. */ here: boolean
  constructor(text: string, here = false, params?: Text['params']) { super(text); this.why = { text, ...(params ? { params } : {}) }; this.here = here }
}
const INNER = 'O endereço leva a uma rede particular, e o OTG não confere esses.'
function reason(error: unknown): Unreached {
  if (error instanceof Unreached) return error
  const { code = '', message = '' } = error as NodeJS.ErrnoException
  if (['ENOTFOUND', 'ENODATA'].includes(code)) return new Unreached('O domínio não existe no DNS.')
  if (['EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'EMFILE'].includes(code)) return new Unreached('Esta máquina não conseguiu sair para a internet.', true)
  if (code === 'CERT_HAS_EXPIRED') return new Unreached('O certificado HTTPS venceu.')
  if (/CERT|TLS|SSL|SIGNATURE|ISSUER|EPROTO/.test(code) || /certificate|ssl|tls/i.test(message)) return new Unreached('O certificado HTTPS não é válido.')
  if (code === 'ECONNREFUSED') return new Unreached('O servidor recusou a conexão.')
  return new Unreached('O servidor cortou a conexão sem responder.')
}

export interface Got { status: number; headers: IncomingHttpHeaders; body: string }
/** One question to a public address. read: how much of the answer to keep; without it only the status matters, and the rest is not downloaded. */
export async function ask(text: string, { read = 0, signal }: { read?: number; signal?: AbortSignal } = {}): Promise<Got> {
  const url = new URL(text), https = url.protocol === 'https:', host = url.hostname.replace(/^\[|\]$/g, ''), stop = AbortSignal.any([AbortSignal.timeout(answering.ms), ...(signal ? [signal] : [])])
  // Another port is a service of somebody, and not a site.
  if ((!https && url.protocol !== 'http:') || url.port || url.username || url.password) throw new Unreached('O OTG só confere endereços comuns de http e https.', true)
  const late = new Promise<never>((_, fail) => stop.addEventListener('abort', () => fail(new Unreached('O servidor demorou demais para responder.')), { once: true }))
  late.catch(() => {})
  try {
    const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await Promise.race([answering.resolve(host), late])
    if (!found.length) throw new Unreached('O domínio não existe no DNS.')
    if (!found.every(({ address }) => isOutside(address))) throw new Unreached(INNER, true)
    const port = https ? 443 : 80, dialed = answering.dial?.(port)
    return await Promise.race([late, new Promise<Got>((done, fail) => {
      const sent = (https ? secure : plain)({
        host, port: dialed?.port ?? port, path: url.pathname + url.search, method: 'GET', agent: false, signal: stop, ...(answering.ca ? { ca: answering.ca } : {}),
        headers: { Host: url.host, 'User-Agent': 'project-otg', Accept: '*/*', 'Cache-Control': 'no-cache' },
        // The same IPs that were checked: asking the name again could give another one.
        lookup: (_name: string, options: { all?: boolean }, answer: (error: null, address: any, family?: number) => void) => {
          const list = dialed ? [{ address: dialed.address, family: 4 }] : found
          if (options.all) answer(null, list); else answer(null, list[0]!.address, list[0]!.family)
        },
      } as never, answer => {
        const parts: Buffer[] = [], end = () => done({ status: answer.statusCode ?? 0, headers: answer.headers, body: Buffer.concat(parts).toString('utf8') })
        if (!read) { end(); answer.destroy(); return }
        let size = 0
        answer.on('data', (part: Buffer) => { size += part.length; if (size > read) { answer.destroy(); fail(new Unreached('O servidor cortou a conexão sem responder.')) } else parts.push(part) })
        answer.on('end', end)
        answer.on('error', fail)
      })
      sent.on('error', fail)
      sent.end()
    })])
  } catch (error) { throw reason(error) }
}

/** Any answer of a server that works is being on air, also the one that asks for a password. */
export async function checkSite(url: string, signal?: AbortSignal, now: () => number = Date.now): Promise<SiteCheck> {
  for (let last = false; ; last = true) {
    try {
      const { status } = await ask(url, { signal })
      if (status < 500) return { ok: true, at: now(), status }
      if (last) return { ok: false, at: now(), status, why: { text: 'O servidor respondeu com o erro {{status}}.', params: { status } } }
    } catch (error) {
      const { why, here } = error as Unreached
      if (here || last || signal?.aborted) return { ok: here || signal?.aborted ? null : false, at: now(), why }
    }
    // One stumble is not being down.
    await sleep(answering.againMs, undefined, { signal }).catch(() => {})
  }
}

const AT_ONCE = 4, TELL_MS = 10 * 60_000
/** The last check of each address, made again from time to time. Nobody waits for it. changed: an address began to answer or stopped, or what was told of its time got old. */
export function createAnswers(changed: () => void, now: () => number = Date.now) {
  const last = new Map<string, SiteCheck>(), told = new Map<string, number>(), busy = new Set<string>(), ending = new AbortController()
  let wanted = new Set<string>(), news = false
  async function one(url: string) {
    if (busy.has(url)) return
    busy.add(url)
    try {
      const before = last.get(url), said = await checkSite(url, ending.signal, now)
      if (ending.signal.aborted || !wanted.has(url)) return
      // Without internet here, what was known of the address stands, with its own time.
      if (said.ok === null && before && before.ok !== null && now() - before.at < 60 * 60_000) return
      last.set(url, said)
      if (before?.ok !== said.ok || before?.why?.text !== said.why?.text || said.at - (told.get(url) ?? 0) > TELL_MS) { told.set(url, said.at); news = true }
    } finally { busy.delete(url) }
  }
  async function several(urls: string[]) {
    const line = [...urls]
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let url = line.shift(); url && !ending.signal.aborted; url = line.shift()) await one(url) }))
    if (news && !ending.signal.aborted) { news = false; changed() }
  }
  return {
    of: (url: string) => last.get(url),
    /** Only these are checked from now on. */
    want(urls: Iterable<string>) { wanted = new Set(urls); for (const url of last.keys()) if (!wanted.has(url)) { last.delete(url); told.delete(url) } },
    /** What is due. */
    beat: () => several([...wanted].filter(url => { const said = last.get(url); return !said || now() - said.at >= (said.ok ? answering.okMs : answering.badMs) })),
    /** Now, because somebody asked. */
    now: (urls: string[]) => several(urls.filter(url => wanted.has(url))),
    close() { ending.abort() },
  }
}
export type Answers = ReturnType<typeof createAnswers>
