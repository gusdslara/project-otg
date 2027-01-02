import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import type { JobExtras, Principal } from '../shared/contract.ts'

const compress = promisify(gzip)

export type Data = Record<string, any>
export type Request = { method: string; path: string; token: string; body?: Data; requestId?: string; webLogin?: boolean; ip?: string; signal?: AbortSignal; range?: string; query?: Record<string, string>; elevated?: boolean
  /** Who asks, already resolved by the relay for this machine. It is never read from the network by whoever listens on a port. */
  principal?: Principal
  channel?: JobExtras['channel']
  /** The address the client used, to write a command that works from outside. */
  origin?: string
  /** The page of this address asked, by a connection that may keep a cookie. An app and another site never say it. */
  page?: true
  /** The login this browser keeps. Only the routes that resume or end one ever see it. */
  kept?: string
  /** The time on the clock of the relay when it handed the request, since the clocks of the two machines may differ. */
  at?: number }
export type Reply = {
  status: number
  body: Data
  /** Keeps the response open as server-sent events until the promise ends. `write` returns false when the client is too slow. */
  stream?: (write: (chunk: string) => boolean, signal: AbortSignal) => Promise<void>
  /** The bytes of a file instead of the body, as they come. */
  file?: { headers: Record<string, string>; content: ReadableStream<Uint8Array> | null }
  /** The login the browser keeps from now on. Empty: it forgets the one it has. */
  keep?: string
}

export class HttpError extends Error {
  status: number
  /** Facts the screen can use besides the text, such as {offline: true}. */
  data: Data
  constructor(status: number, message: string, data: Data = {}) {
    super(message)
    this.status = status
    this.data = data
  }
}

export const secret = () => randomBytes(32).toString('base64url')
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const reply = (body: Data, status = 200): Reply => ({ status, body })

export function tokenMatches(candidate: unknown, saved: unknown): boolean {
  if (typeof candidate !== 'string' || !candidate || typeof saved !== 'string' || !/^[a-f0-9]{64}$/.test(saved)) return false
  return timingSafeEqual(Buffer.from(digest(candidate), 'hex'), Buffer.from(saved, 'hex'))
}

export function object(value: unknown): Data {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Objeto JSON esperado.')
  return value as Data
}

export function string(value: unknown, label: string, max = 240): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new HttpError(400, `${label} inválido.`)
  }
  return value
}

export function id(value: unknown, label = 'ID'): string {
  const text = string(value, label, 128)
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(text)) throw new HttpError(400, `${label} inválido.`)
  return text
}

export function errorReply(error: unknown): Reply {
  if (error instanceof HttpError) return reply({ ...error.data, error: error.message }, error.status)
  console.error('Falha interna:', error instanceof Error ? (error as Data).code ?? error.name : 'erro desconhecido')
  return reply({ error: 'Falha interna.' }, 500)
}

const BODY_LIMIT = 512 * 1024
/** Up to half a minute of 16 kHz sound as base64, in one request (POST /v1/voice). */
export const SPOKEN_LIMIT = 1.5 * 1024 * 1024
/** Somebody without a credential only needs to send a password or a code. */
export const STRANGER_LIMIT = 16 * 1024

// Behind a local proxy the client is the last forwarded hop; a public peer cannot choose its own address.
function clientIp(req: IncomingMessage): string {
  const peer = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '')
  const forwarded = req.headers['x-forwarded-for']
  const local = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/i.test(peer)
  if (!local || !forwarded) return peer
  return String(forwarded).split(',').at(-1)!.trim() || peer
}

/** The client came by HTTPS: here, or up to the proxy in front. */
const isSecure = (req: IncomingMessage, tls: boolean) => tls || String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https'

/** Only a plain host name goes in the commands the console shows. */
function originOf(req: IncomingMessage, secure: boolean): { origin?: string } {
  const host = String(req.headers.host ?? '')
  if (!/^[a-z0-9.-]{1,253}(:\d{1,5})?$/i.test(host)) return {}
  return { origin: (secure ? 'https://' : 'http://') + host }
}

/** With this prefix the browser itself refuses it without HTTPS, from another path or from a neighbour domain. */
const COOKIE = '__Host-otg'
/** Where it is read. Everywhere else a credential comes in Authorization, so a request another site makes the browser send opens nothing. */
const RESUMES = ['/v1/session', '/v1/logout']
/** Safari takes no secure cookie from http://localhost, where a panel that serves only its own machine answers. Every other browser does. */
const PLAIN = 'otg-local'
const keptIn = (cookie = '', name = COOKIE) => cookie.split(';').map(part => part.trim()).find(part => part.startsWith(name + '='))?.slice(name.length + 1)
const plainHere = (req: IncomingMessage, secure: boolean) => !secure && /^(localhost|127\.0\.0\.1)(:|$)/.test(String(req.headers.host)) && /^(?!.*(chrome|chromium|crios|android)).*safari/i.test(String(req.headers['user-agent']))
/** Scripts do not read it, and it ends with the browser or with the login, whichever comes first. */
const cookieOf = (value: string, plain = false) => `${plain ? PLAIN : COOKIE}=${value}; Path=/; ${plain ? '' : 'Secure; '}HttpOnly; SameSite=Strict${value ? '' : '; Max-Age=0'}`

/** The browser says where a request came from, and a page cannot change it. An old browser only sends the origin. */
function fromPage(req: IncomingMessage, origin: string | undefined, secure: boolean): boolean {
  const { origin: said, 'sec-fetch-site': site } = req.headers
  if (!origin || !(secure || /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin))) return false
  return site === undefined ? said === origin : site === 'same-origin'
}

async function parseBody(req: IncomingMessage, limit = BODY_LIMIT): Promise<Data | undefined> {
  if (req.method === 'GET' || req.method === 'DELETE') return
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new HttpError(413, 'Requisição muito grande.')
    chunks.push(chunk)
  }
  if (!size) return {}
  try {
    const text = Buffer.concat(chunks).toString()
    // Only programs that speak OAuth send a form.
    if (req.url === '/drive/token' && String(req.headers['content-type']).startsWith('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text))
    return object(JSON.parse(text))
  } catch {
    throw new HttpError(400, 'JSON inválido.')
  }
}

const MEDIA: Record<string, string> = {
  html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', ico: 'image/x-icon', png: 'image/png', webp: 'image/webp',
  txt: 'text/plain', woff2: 'font/woff2', wasm: 'application/wasm', json: 'application/json', webmanifest: 'application/manifest+json',
}
/** The scripts anybody may download to install, with the ones present at start. */
const installers = (): [string, string[]][] => [['/install.sh', '../scripts/install-host.sh'], ['/instalar.sh', '../scripts/instalar.sh']]
  .filter(([, file]) => existsSync(new URL(file, import.meta.url))).map(([path, file]) => [path, [file, 'text/x-shellscript']])

/** The built console. Only files found in its folder are served, so a request can never name another path. */
function builtAssets(root: URL): Map<string, string[]> | undefined {
  if (!existsSync(new URL('index.html', root))) return
  const found = new Map<string, string[]>([['/', [new URL('index.html', root).href, 'text/html']], ...installers()])
  for (const entry of readdirSync(root, { withFileTypes: true, recursive: true })) {
    const media = MEDIA[entry.name.split('.').at(-1)!]
    if (!entry.isFile() || !media || entry.name === 'index.html') continue
    const path = decodeURIComponent(new URL('file://' + entry.parentPath).pathname).slice(decodeURIComponent(root.pathname).length - 1).replace(/\/$/, '') + '/' + entry.name
    found.set(path.startsWith('/') ? path : '/' + path, [new URL('.' + (path.startsWith('/') ? path : '/' + path).split('/').map(encodeURIComponent).join('/'), root).href, media])
  }
  return found
}

const oldAssets = new Map<string, string[]>([
  ['/', ['../web/index.html', 'text/html']],
  ['/otg.css', ['../web/otg.css', 'text/css']],
  ['/otg.js', ['../web/otg.js', 'text/javascript']],
  ['/favicon.svg', ['../web/favicon.svg', 'image/svg+xml']],
  ['/favicon.ico', ['../web/favicon.ico', 'image/x-icon']],
  ['/apple-touch-icon.png', ['../web/apple-touch-icon.png', 'image/png']],
  ['/icon-192.png', ['../web/icon-192.png', 'image/png']],
  ['/icon-512.png', ['../web/icon-512.png', 'image/png']],
  ['/manifest.webmanifest', ['../web/manifest.webmanifest', 'application/manifest+json']],
  ...installers(),
])

const isTextAsset = (media: string) =>
  media.startsWith('text/') || media === 'application/manifest+json' || media === 'image/svg+xml'

export function serve(
  /** built: the folder of the built console, which is the one of this copy of the OTG unless said otherwise. */
  address: { bind: string; port: number; tls?: { key: string; cert: string }; web?: boolean; built?: URL },
  handler: (request: Request) => Promise<Reply> | Reply,
  bodyLimit?: (method: string, path: string, token: string) => number | undefined,
) {
  const built = address.built ?? new URL('../webapp/dist/', import.meta.url)
  let webAssets = builtAssets(built) ?? oldAssets, looked = Date.now()
  // The page is read again at each visit. After a new build with the service running it asks for files with other names: they are looked for once in a while.
  const assetOf = (path: string) => {
    if (!webAssets.has(path) && path.startsWith('/assets/') && Date.now() - looked > 1000) { webAssets = builtAssets(built) ?? webAssets; looked = Date.now() }
    return webAssets.get(path)
  }
  const respond = async (req: IncomingMessage, res: ServerResponse) => {
    const secure = isSecure(req, Boolean(address.tls))
    let result: Reply
    // In every answer: an error, a page and a stream too.
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
    try {
      const url = new URL(req.url ?? '/', 'http://otg.invalid')
      const path = url.pathname
      const asset = address.web && req.method === 'GET' ? assetOf(path) : undefined
      if (asset) {
        const [file, media] = asset
        const content = readFileSync(new URL(file, import.meta.url))
        res.writeHead(200, {
          'Content-Type': isTextAsset(media) ? media + '; charset=utf-8' : media,
          // Hashed files never change; the page itself is always asked again.
          'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : webAssets === oldAssets ? 'no-store' : 'no-cache',
          'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; worker-src 'self'; manifest-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
          'Referrer-Policy': 'no-referrer',
        })
        res.end(content)
        return
      }
      const authorization = req.headers.authorization ?? ''
      const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
      const gone = new AbortController()
      res.once('close', () => gone.abort())
      const from = originOf(req, secure), page = fromPage(req, from.origin, secure), kept = page && RESUMES.includes(path) ? keptIn(req.headers.cookie, plainHere(req, secure) ? PLAIN : COOKIE) : undefined
      result = await handler({
        method: req.method ?? 'GET',
        path,
        token,
        ip: clientIp(req),
        ...from,
        ...(page ? { page } : {}),
        ...(kept ? { kept } : {}),
        query: Object.fromEntries(url.searchParams),
        signal: gone.signal,
        range: req.headers.range,
        requestId: typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined,
        body: await parseBody(req, bodyLimit?.(req.method ?? 'GET', path, token)),
      })
    } catch (error) {
      result = errorReply(error)
    }
    if (res.destroyed) return
    if (result.keep !== undefined) res.setHeader('Set-Cookie', cookieOf(result.keep, plainHere(req, secure)))
    if (result.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
      const closed = new AbortController()
      res.once('close', () => closed.abort())
      await result.stream(chunk => { if (!res.destroyed) res.write(chunk); return res.writableLength < 2 * 1024 * 1024 }, closed.signal)
      res.end()
      return
    }
    if (result.file) {
      res.writeHead(result.status, result.file.headers)
      // Whoever downloads and goes away ends it there too.
      if (result.file.content) await pipeline(Readable.fromWeb(result.file.content as never), res).catch(() => res.destroy())
      else res.end()
      return
    }
    let content: string | Buffer = JSON.stringify(result.body)
    const zipped = content.length > 1400 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))
    if (zipped) content = await compress(content)
    if (res.destroyed) return
    res.writeHead(result.status, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding',
      ...(zipped ? { 'Content-Encoding': 'gzip' } : {}),
      ...(result.status === 429 ? { 'Retry-After': String(result.body.retryAfter ?? 60) } : {}),
    })
    res.end(content)
  }
  const server = address.tls
    ? createHttpsServer({ key: readFileSync(address.tls.key), cert: readFileSync(address.tls.cert), minVersion: 'TLSv1.2' }, respond)
    : createHttpServer(respond)
  server.requestTimeout = 30_000
  server.listen(address.port, address.bind)
  return server
}

export function publicUrl(value: unknown): string {
  let url: URL
  try {
    url = new URL(string(value, 'Endereço', 2048))
  } catch {
    throw new HttpError(400, 'Endereço inválido.')
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))) {
    throw new HttpError(400, 'Use HTTPS, ou HTTP em loopback durante o desenvolvimento.')
  }
  return url.href.replace(/\/$/, '')
}
