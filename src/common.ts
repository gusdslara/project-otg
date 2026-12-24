import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'

const compress = promisify(gzip)

export type Data = Record<string, any>
export type Request = { method: string; path: string; token: string; body?: Data; requestId?: string; webLogin?: boolean; ip?: string; signal?: AbortSignal; query?: Record<string, string>; elevated?: boolean }
export type Reply = {
  status: number
  body: Data
  /** Keeps the response open as server-sent events until the promise ends. `write` returns false when the client is too slow. */
  stream?: (write: (chunk: string) => boolean, signal: AbortSignal) => Promise<void>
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

// Behind a local proxy the client is the last forwarded hop; a public peer cannot choose its own address.
function clientIp(req: IncomingMessage): string {
  const peer = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '')
  const forwarded = req.headers['x-forwarded-for']
  const local = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/i.test(peer)
  if (!local || !forwarded) return peer
  return String(forwarded).split(',').at(-1)!.trim() || peer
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
    return object(JSON.parse(Buffer.concat(chunks).toString()))
  } catch {
    throw new HttpError(400, 'JSON inválido.')
  }
}

const MEDIA: Record<string, string> = {
  html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', ico: 'image/x-icon', png: 'image/png', webp: 'image/webp',
  woff2: 'font/woff2', wasm: 'application/wasm', json: 'application/json', webmanifest: 'application/manifest+json',
}
const installer: [string, string] = ['../scripts/install-host.sh', 'text/x-shellscript']

/** The built console. Only files present at start are served, so a request can never name another path. */
function builtAssets(): Map<string, string[]> | undefined {
  const root = new URL('../webapp/dist/', import.meta.url)
  if (!existsSync(new URL('index.html', root))) return
  const found = new Map<string, string[]>([['/', ['../webapp/dist/index.html', 'text/html']], ['/install.sh', installer]])
  for (const entry of readdirSync(root, { withFileTypes: true, recursive: true })) {
    const media = MEDIA[entry.name.split('.').at(-1)!]
    if (!entry.isFile() || !media || entry.name === 'index.html') continue
    const path = decodeURIComponent(new URL('file://' + entry.parentPath).pathname).slice(decodeURIComponent(root.pathname).length - 1).replace(/\/$/, '') + '/' + entry.name
    found.set(path.startsWith('/') ? path : '/' + path, ['../webapp/dist' + (path.startsWith('/') ? path : '/' + path), media])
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
  ['/install.sh', installer],
])

const isTextAsset = (media: string) =>
  media.startsWith('text/') || media === 'application/manifest+json' || media === 'image/svg+xml'

export function serve(
  address: { bind: string; port: number; tls?: { key: string; cert: string }; web?: boolean },
  handler: (request: Request) => Promise<Reply> | Reply,
  bodyLimit?: (method: string, path: string, token: string) => number | undefined,
) {
  const webAssets = builtAssets() ?? oldAssets
  const respond = async (req: IncomingMessage, res: ServerResponse) => {
    let result: Reply
    try {
      const url = new URL(req.url ?? '/', 'http://otg.invalid')
      const path = url.pathname
      const asset = address.web && req.method === 'GET' ? webAssets.get(path) : undefined
      if (asset) {
        const [file, media] = asset
        const content = readFileSync(new URL(file, import.meta.url))
        res.writeHead(200, {
          'Content-Type': isTextAsset(media) ? media + '; charset=utf-8' : media,
          // Hashed files never change; the page itself is always asked again.
          'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : webAssets === oldAssets ? 'no-store' : 'no-cache',
          'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; worker-src 'self'; manifest-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
          'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
        })
        res.end(content)
        return
      }
      const authorization = req.headers.authorization ?? ''
      const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
      const gone = new AbortController()
      res.once('close', () => gone.abort())
      result = await handler({
        method: req.method ?? 'GET',
        path,
        token,
        ip: clientIp(req),
        query: Object.fromEntries(url.searchParams),
        signal: gone.signal,
        requestId: typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined,
        body: await parseBody(req, bodyLimit?.(req.method ?? 'GET', path, token)),
      })
    } catch (error) {
      result = errorReply(error)
    }
    if (res.destroyed) return
    if (result.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
      const closed = new AbortController()
      res.once('close', () => closed.abort())
      await result.stream(chunk => { if (!res.destroyed) res.write(chunk); return res.writableLength < 2 * 1024 * 1024 }, closed.signal)
      res.end()
      return
    }
    let content: string | Buffer = JSON.stringify(result.body)
    const zipped = content.length > 1400 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))
    if (zipped) content = await compress(content)
    if (res.destroyed) return
    res.writeHead(result.status, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding',
      ...(zipped ? { 'Content-Encoding': 'gzip' } : {}),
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
