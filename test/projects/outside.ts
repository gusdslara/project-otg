import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer as plain, type RequestListener } from 'node:http'
import { createServer as secure } from 'node:https'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { answering } from '../../src/projects/answers.ts'
import { temporaryFolder } from '../temporary.ts'

export type Answer = number | { status?: number; headers?: Record<string, string>; json?: unknown } | 'silent' | 'cut'
/** The internet of a test: each address and what it answers. Nothing leaves this machine, and the code under test still sees public IPs. */
export async function internet(t: TestContext, sites: Record<string, Answer>, ips: Record<string, string> = {}) {
  const before = { ...answering }, path = temporaryFolder('otg-net-'), asked: string[] = []
  // The certificate is good for every name of the test, except for the one that has to be wrong.
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=teste', '-addext', 'subjectAltName=DNS:*.exemplo.com,DNS:exemplo.com,DNS:exemplo.github.io', '-keyout', join(path, 'key.pem'), '-out', join(path, 'cert.pem')], { stdio: 'ignore' })
  const ca = readFileSync(join(path, 'cert.pem'), 'utf8')
  const serve: RequestListener = (request, response) => {
    const host = request.headers.host ?? '', answer = sites[host + request.url] ?? sites[host] ?? 404
    asked.push(host + request.url)
    if (answer === 'silent') return
    if (answer === 'cut') return void request.socket.destroy()
    const { status = 200, headers = {}, json } = typeof answer === 'number' ? { status: answer } : answer
    response.writeHead(status, headers).end(json === undefined ? 'ok' : JSON.stringify(json))
  }
  const servers = [plain(serve), secure({ key: readFileSync(join(path, 'key.pem')), cert: ca }, serve)]
  const [http, https] = await Promise.all(servers.map(server => new Promise<number>(done => server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)))))
  Object.assign(answering, {
    ms: 1500, againMs: 5, ca, dial: (port: number) => ({ address: '127.0.0.1', port: port === 443 ? https : http }),
    resolve: async (host: string) => {
      if (ips[host]) return [{ address: ips[host], family: 4 }]
      if (Object.keys(sites).some(site => site.split('/')[0] === host)) return [{ address: '203.0.113.10', family: 4 }]
      throw Object.assign(new Error('não existe'), { code: 'ENOTFOUND' })
    },
  } satisfies Partial<typeof answering>)
  t.after(() => { Object.assign(answering, before); for (const server of servers) { server.closeAllConnections(); server.close() } })
  return { sites, asked }
}
