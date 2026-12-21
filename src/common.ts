import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { readFileSync } from 'node:fs'

export type Data = Record<string, any>
export type Request = { method: string; path: string; token: string; body?: Data; requestId?: string; webLogin?: boolean }
export type Reply = { status: number; body: Data }

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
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
  if (error instanceof HttpError) return reply({ error: error.message }, error.status)
  console.error('Falha interna:', error instanceof Error ? error.name : 'erro desconhecido')
  return reply({ error: 'Falha interna.' }, 500)
}

async function parseBody(req: IncomingMessage): Promise<Data | undefined> {
  if (req.method === 'GET' || req.method === 'DELETE') return
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 512 * 1024) throw new HttpError(413, 'Requisição muito grande.')
    chunks.push(chunk)
  }
  if (!size) return {}
  try {
    return object(JSON.parse(Buffer.concat(chunks).toString()))
  } catch {
    throw new HttpError(400, 'JSON inválido.')
  }
}

const webAssets = new Map([
  ['/', ['../web/index.html', 'text/html']],
  ['/otg.css', ['../web/otg.css', 'text/css']],
  ['/otg.js', ['../web/otg.js', 'text/javascript']],
  ['/favicon.svg', ['../web/favicon.svg', 'image/svg+xml']],
  ['/favicon.ico', ['../web/favicon.ico', 'image/x-icon']],
  ['/apple-touch-icon.png', ['../web/apple-touch-icon.png', 'image/png']],
  ['/icon-192.png', ['../web/icon-192.png', 'image/png']],
  ['/icon-512.png', ['../web/icon-512.png', 'image/png']],
  ['/manifest.webmanifest', ['../web/manifest.webmanifest', 'application/manifest+json']],
  ['/install.sh', ['../scripts/install-host.sh', 'text/x-shellscript']],
])

const isTextAsset = (media: string) =>
  media.startsWith('text/') || media === 'application/manifest+json' || media === 'image/svg+xml'

export function serve(
  address: { bind: string; port: number; tls?: { key: string; cert: string }; web?: boolean },
  handler: (request: Request) => Promise<Reply> | Reply,
) {
  const respond = async (req: IncomingMessage, res: ServerResponse) => {
    let result: Reply
    try {
      const path = new URL(req.url ?? '/', 'http://otg.invalid').pathname
      const asset = address.web && req.method === 'GET' ? webAssets.get(path) : undefined
      if (asset) {
        const [file, media] = asset
        const content = readFileSync(new URL(file, import.meta.url))
        res.writeHead(200, {
          'Content-Type': isTextAsset(media) ? media + '; charset=utf-8' : media,
          'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; manifest-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
          'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
        })
        res.end(content)
        return
      }
      const authorization = req.headers.authorization ?? ''
      result = await handler({
        method: req.method ?? 'GET',
        path,
        token: authorization.startsWith('Bearer ') ? authorization.slice(7) : '',
        requestId: typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined,
        body: await parseBody(req),
      })
    } catch (error) {
      result = errorReply(error)
    }
    if (res.destroyed) return
    res.writeHead(result.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(result.body))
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
