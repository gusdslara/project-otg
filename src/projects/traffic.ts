import { request } from 'node:http'

/** What each site sent and got so far, by its name. Only a Caddy whose measures are on and separated by host tells it. */
export function parseTraffic(text: string): Map<string, { down: number; up: number }> {
  const found = new Map<string, { down: number; up: number }>()
  for (const [, field, labels, value] of text.matchAll(/^caddy_http_(request|response)_size_bytes_sum\{([^}]*)\}\s+([\d.e+]+)$/gim)) {
    const host = /(?:^|,)host="([^"]+)"/.exec(labels)?.[1].toLowerCase()
    if (!host) continue
    const one = found.get(host) ?? { down: 0, up: 0 }
    one[field === 'request' ? 'down' : 'up'] += Number(value) || 0
    found.set(host, one)
  }
  return found
}

function ask(admin: string): Promise<string> {
  return new Promise((done, fail) => {
    const [, socketPath] = /^unix\/+(\/.*)$/.exec(admin) ?? [], [, host, port] = /^(.+):(\d+)$/.exec(admin) ?? [], parts: Buffer[] = []
    const sent = request({ ...(socketPath ? { socketPath } : { host, port: Number(port) }), path: '/metrics', timeout: 3000, agent: false, headers: { Host: socketPath ? 'localhost' : admin } }, answer => {
      let size = 0
      answer.on('data', (part: Buffer) => { size += part.length; if (size > 16 * 1024 * 1024) answer.destroy(new Error('Resposta grande demais.')); else parts.push(part) })
      answer.on('error', fail)
      answer.on('end', () => answer.statusCode === 200 ? done(Buffer.concat(parts).toString('utf8')) : fail(new Error('Sem medidas: ' + answer.statusCode)))
    })
    sent.on('timeout', () => sent.destroy(new Error('Tempo esgotado.')))
    sent.on('error', fail)
    sent.end()
  })
}

const APART_MS = 4000, OLD_MS = 5 * 60_000, SILENT_MS = 10 * 60_000
/** The speed of each site, from two readings of the counters. Nobody waits for it: who asks gets the last one. */
export function createTraffic(admin = '127.0.0.1:2019') {
  let last: { at: number; hosts: ReturnType<typeof parseTraffic> } | undefined, rates = new Map<string, { down: number; up: number }>(), at = 0, silent = 0, asking = false
  async function read() {
    const now = Date.now()
    if (asking || now < silent || (last && now - last.at < APART_MS)) return
    asking = true
    try {
      const hosts = parseTraffic(await ask(admin)), before = last
      if (!hosts.size) { silent = now + SILENT_MS; return }
      last = { at: now, hosts }
      if (!before || now - before.at > OLD_MS) return
      const seconds = (now - before.at) / 1000
      rates = new Map([...hosts].flatMap(([host, { down, up }]) => { const old = before.hosts.get(host); return old && down >= old.down && up >= old.up ? [[host, { down: Math.round((down - old.down) / seconds), up: Math.round((up - old.up) / seconds) }]] : [] }))
      at = now
    } catch { silent = now + SILENT_MS } finally { asking = false }
  }
  return {
    read,
    of(urls: string[]): { value: { down: number; up: number; source: 'caddy' }; at: number } | undefined {
      if (Date.now() - at > OLD_MS) return
      const mine = [...new Set(urls.flatMap(url => { try { return [new URL(url).hostname] } catch { return [] } }))].flatMap(host => rates.get(host) ?? [])
      return mine.length ? { value: { down: mine.reduce((sum, item) => sum + item.down, 0), up: mine.reduce((sum, item) => sum + item.up, 0), source: 'caddy' }, at } : undefined
    },
  }
}
