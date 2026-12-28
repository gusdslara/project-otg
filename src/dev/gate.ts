import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { digest, HttpError } from '../common.ts'
import { tr } from '../i18n.ts'
import type { Row, Servers } from './servers.ts'

/** The door in loopback the web server asks. The helper with root only writes a block for one of these. */
export const GATE = { first: 18_470, last: 18_479 }
export const gateTiming = { ticketMs: 60_000, hourMs: 3_600_000, weekMs: 7 * 24 * 3_600_000 }
/** Names that had no certificate yet, by week: Let's Encrypt gives 50 for the whole domain, and the sites in production share them. */
const NEW_NAMES = 20
const COOKIE = '__Host-otg-dev', KEY = 'dev.key', FORGOTTEN = 'dev.forgotten', NAMES = 'dev.names', VISITS = 'dev.visits'
export const TICKET = 'otg-entrada'

/** The visitor may be a client who never opened the panel: the browser says the language, and one that is not known here gets English, as in the panel. */
const languageOf = (asked: string | undefined) => asked ? asked.split(',').map(one => ({ pt: 'pt-BR', en: 'en', es: 'es', fr: 'fr' })[one.trim().slice(0, 2).toLowerCase()]).find(Boolean) ?? 'en' : 'pt-BR'
const page = (language: string, title: string, text: string) => '<!doctype html><html lang="' + language + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>' + title
  + '</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:20vh auto 0;padding:0 1.5rem}h1{font-size:1.25rem}</style><h1>' + title + '</h1><p>' + text + '</p></html>'

/**
 * Tells the web server who may enter and where to. It never carries a page: it reads the name, the path and the cookie, and answers with a port
 * that is written in dev_servers and whose server is on. A name that is not there, a server that is stopped and a port asked for by the visitor get nothing.
 */
export function createGate({ db, servers, panel }: { db: DatabaseSync; servers: Servers; /** Where the panel gives a new entry to this server, and comes back. */ panel?: (row: Row) => string | undefined }) {
  const tickets = new Map<string, { server: string; user: string; until: number }>(), awaited = new Map<string, boolean>()
  let server: Server | undefined

  const setting = (name: string) => db.prepare('SELECT value FROM settings WHERE name = ?').get(name)?.value as string | undefined
  const keep = (name: string, value: string) => { db.prepare('INSERT OR REPLACE INTO settings(name, value) VALUES (?, ?)').run(name, value) }
  const object = (name: string): Record<string, number> => { try { return JSON.parse(setting(name) ?? '{}') } catch { return {} } }
  function secret(): Buffer {
    const kept = setting(KEY)
    if (kept) return Buffer.from(kept, 'hex')
    const made = randomBytes(32)
    keep(KEY, made.toString('hex'))
    return made
  }
  /** What is written in a cookie or in a link: whose it is, for which server and until when. Nobody but this machine writes one. */
  type Pass = { kind: 'team' | 'link'; server: string; user: string; at: number; until: number }
  const signed = (text: string) => createHmac('sha256', secret()).update(text).digest('base64url')
  const seal = (pass: Pass) => { const text = Buffer.from(JSON.stringify(pass)).toString('base64url'); return text + '.' + signed(text) }
  function open(value: string | undefined): Pass | undefined {
    const [text, mark, more] = String(value ?? '').split('.')
    if (!text || !mark || more !== undefined) return
    const right = Buffer.from(signed(text)), given = Buffer.from(mark)
    if (right.length !== given.length || !timingSafeEqual(right, given)) return
    try { return JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) } catch { return }
  }
  const cookieOf = (request: IncomingMessage) => /(?:^|;\s*)__Host-otg-dev=([^;\s]+)/.exec(request.headers.cookie ?? '')?.[1]

  /** Whether this pass still opens this server now. What changed since it was given counts: the access, the time, and who lost it. */
  function stands(pass: Pass | undefined, row: Row): boolean {
    if (!pass || pass.server !== row.id || pass.until <= Date.now()) return false
    if (pass.kind === 'link') return row.access === 'link' && row.accessUntil === pass.until
    return row.access !== 'public' && pass.at > (object(FORGOTTEN)[pass.user] ?? 0)
  }

  /** The server of a name, and the one that answers for this path when the address is shared by prefix. */
  function find(host: string, path: string): { row: Row; to: Row } | undefined {
    const zone = servers.zone()?.name, all = servers.rows()
    if (!zone || !host.endsWith('.' + zone)) return
    const slug = host.slice(0, -zone.length - 1), row = all.find(item => item.slug === slug)
    // The project may have been taken out of the panel a moment ago.
    if (!row || !servers.here(row)) return
    const shared = all.filter(item => item.id !== row.id && item.project === row.project && item.card === row.card && item.prefix && (path === item.prefix || path.startsWith(item.prefix + '/'))).sort((a, b) => b.prefix!.length - a.prefix!.length)[0]
    return { row, to: shared ?? row }
  }
  const nameOf = (value: unknown) => String(value ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')

  function verify(request: IncomingMessage, reply: ServerResponse, nginx = false) {
    const host = nameOf(request.headers['x-forwarded-host']), uri = String(request.headers['x-forwarded-uri'] ?? '/'), method = String(request.headers['x-forwarded-method'] ?? 'GET')
    const url = new URL(uri.startsWith('/') ? 'http://x' + uri : 'http://x/'), found = find(host, url.pathname)
    if (awaited.has(host)) awaited.set(host, true)
    const say = (status: number, title: string, text: string, headers: Record<string, string> = {}) => { reply.writeHead(nginx ? 401 : status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); const language = languageOf(request.headers['accept-language']); reply.end(page(language, tr(language, title), tr(language, text))) }
    const go = (to: string, headers: Record<string, string> = {}) => { reply.writeHead(nginx ? 401 : 302, { [nginx ? 'X-Otg-Location' : 'Location']: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers }); reply.end() }
    if (!found) return say(404, 'Endereço não encontrado', 'Nenhum servidor de desenvolvimento usa este nome.')
    const { row, to } = found, given = url.searchParams.get(TICKET)
    if (given !== null) {
      // Taken out of the address in any case, so it does not stay in the history nor go to the program.
      url.searchParams.delete(TICKET)
      const pass = enter(given, row), clean = url.pathname.replace(/^\/{2,}/, '/') + url.search
      if (pass) return go(clean, { 'Set-Cookie': COOKIE + '=' + seal(pass) + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + Math.max(1, Math.floor((pass.until - Date.now()) / 1000)) })
    }
    if (row.access !== 'public' && !stands(open(cookieOf(request)), row)) {
      const back = panel?.(row), reads = method === 'GET' && /text\/html/.test(String(request.headers.accept ?? '')) && !request.headers.upgrade
      // The panel gives a new entry to who still may come in, and comes back here.
      if (back && reads && given === null) return go(back)
      return say(401, 'Abra pelo painel', row.access === 'link' && given !== null ? 'Este link venceu ou foi trocado. Peça outro a quem o enviou.' : 'Este endereço é da equipe. Entre no OTG e abra o servidor por lá.')
    }
    const phase = servers.phase(to.id)
    if (phase === 'starting') return say(503, 'Servidor abrindo', 'Ele ainda está abrindo. Recarregue esta página em alguns segundos.', { 'Retry-After': '3' })
    if (phase !== 'running') return say(503, 'Servidor desligado', 'Ligue o servidor de desenvolvimento no OTG e recarregue esta página.', { 'Retry-After': '5' })
    servers.used(row)
    if (to.id !== row.id) servers.used(to)
    const local = 'localhost:' + to.port, origin = String(request.headers.origin ?? '')
    reply.writeHead(204, { 'X-Otg-Upstream': String(to.port), 'X-Otg-Host': to.local ? local : host, 'X-Otg-Origin': to.local && origin ? 'http://' + local : origin, 'Cache-Control': 'no-store' })
    reply.end()
  }

  function enter(given: string, row: Row): Pass | undefined {
    const link = open(given)
    if (link) return link.kind === 'link' && stands(link, row) ? link : undefined
    const ticket = tickets.get(digest(given)), at = Date.now()
    if (!ticket || ticket.server !== row.id) return
    tickets.delete(digest(given))
    if (ticket.until > at) keepVisits(all => { all[row.id + ' ' + ticket.user] = at })
    return ticket.until > at ? { kind: 'team', server: row.id, user: ticket.user, at, until: at + gateTiming.hourMs } : undefined
  }

  /** Who came in at each server, and when. Whoever loses the access may still hold a connection that began before, which the door does not see any more. */
  function keepVisits(change: (all: Record<string, number>) => void) {
    const all = object(VISITS)
    change(all)
    // A connection does not outlive the program it goes to, and an entry that began it is of one hour at most.
    for (const [key, at] of Object.entries(all)) if (at < Number(servers.get(key.split(' ')[0]!)?.started ?? Infinity) - gateTiming.hourMs) delete all[key]
    keep(VISITS, JSON.stringify(all))
  }

  /** Before a certificate: only for a name that is registered, and few new ones by week. */
  function ask(domain: string, reply: ServerResponse) {
    const host = nameOf(domain)
    if (awaited.has(host)) awaited.set(host, true)
    const end = (status: number) => { reply.writeHead(status).end() }
    if (!find(host, '/')) return end(403)
    const names = object(NAMES), week = Date.now() - gateTiming.weekMs
    if (names[host] === undefined) {
      if (Object.values(names).filter(at => at > week).length >= NEW_NAMES) return end(429)
      keep(NAMES, JSON.stringify({ ...names, [host]: Date.now() }))
    }
    end(200)
  }

  const answer = (request: IncomingMessage, reply: ServerResponse) => {
    try {
      const url = new URL(request.url ?? '/', 'http://x')
      if (url.pathname === '/verify') return verify(request, reply, url.searchParams.get('modo') === 'nginx')
      if (url.pathname === '/ask') return ask(url.searchParams.get('domain') ?? '', reply)
      reply.writeHead(404).end()
    } catch { reply.writeHead(400).end() }
  }

  return {
    /** Opens the door. A port taken by another program is said, never replaced: the web server knows only this one. */
    async listen(port: number): Promise<number> {
      if (server?.listening) return (server.address() as { port: number }).port
      const made = createServer({ keepAliveTimeout: 30_000 }, answer)
      await new Promise<void>((done, fail) => { made.once('error', fail); made.listen(port, '127.0.0.1', () => { made.off('error', fail); done() }) })
      made.unref()
      server = made
      return (made.address() as { port: number }).port
    },
    /** The first port that is free, for a machine that has none yet. */
    async listenAny(): Promise<number> {
      for (let port = GATE.first; port <= GATE.last; port++) try { return await this.listen(port) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error }
      throw new HttpError(409, 'As portas do porteiro dos endereços de dev estão ocupadas nesta máquina.')
    },
    listening: () => Boolean(server?.listening),
    /** One entry, for one person, for one server, once. */
    ticket(row: Row, user: string, host: string) {
      const now = Date.now(), given = randomBytes(24).toString('hex')
      for (const [key, { until }] of tickets) if (until <= now) tickets.delete(key)
      tickets.set(digest(given), { server: row.id, user, until: now + gateTiming.ticketMs })
      return { url: 'https://' + host + '/?' + TICKET + '=' + given, expiresAt: now + gateTiming.ticketMs }
    },
    /** The address with its key, for who does not enter the OTG. Another share, or another access, ends it. */
    link: (row: Row, host: string) => ({ url: 'https://' + host + '/?' + TICKET + '=' + seal({ kind: 'link', server: row.id, user: '', at: Date.now(), until: row.accessUntil! }), expiresAt: row.accessUntil! }),
    /** Ends now every entry of a person, the ones that wait included, and the connections that may be open: the servers where the person was open again. */
    async forget(user: string) {
      const now = Date.now(), old = now - gateTiming.hourMs
      for (const [key, ticket] of tickets) if (ticket.user === user) tickets.delete(key)
      keep(FORGOTTEN, JSON.stringify({ ...Object.fromEntries(Object.entries(object(FORGOTTEN)).filter(([, at]) => at > old)), [user]: now }))
      const been = Object.keys(object(VISITS)).filter(key => key.endsWith(' ' + user))
      await Promise.all(been.map(key => servers.cut(key.split(' ')[0]!)))
      // Only after they ended: if this fails, the panel asks again and finds where they are.
      if (been.length) keepVisits(all => { for (const key of been) delete all[key] })
    },
    /** Waits for the web server to ask about a name. Only these are remembered: whoever comes from outside chooses the names. */
    expect(host: string) { awaited.set(host, false); return { heard: () => awaited.get(host) === true, end: () => { awaited.delete(host) } } },
    async close() { const closing = server; server = undefined; closing?.closeAllConnections(); await new Promise<void>(done => closing ? closing.close(() => done()) : done()) },
  }
}
export type Gate = ReturnType<typeof createGate>
