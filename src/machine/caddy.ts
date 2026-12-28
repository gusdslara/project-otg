import type { Docker, Container } from './docker.ts'
import type { Door, System } from './system.ts'

type Data = Record<string, any>
/** One address that the web server answers, and what is behind it. */
export type Site = { url: string; host?: string; port?: number; root?: string }

/** Doors of the web server that a person types without the number. */
const schemeOf = (listen: string[], server: Data) => {
  const ports = listen.map(item => Number(/:(\d+)(?:-\d+)?$/.exec(item)?.[1]))
  if (ports.includes(443)) return { scheme: 'https', suffix: '' }
  if (ports.includes(80)) return { scheme: 'http', suffix: '' }
  return ports[0] ? { scheme: server.tls_connection_policies ? 'https' : 'http', suffix: ':' + ports[0] } : undefined
}

/** Walks the routes and keeps only address, destination and folder: the rest of the configuration may have keys. */
export function parseSites(config: Data): Site[] {
  const found = new Map<string, Site>()
  function walk(routes: unknown, at: { hosts: string[]; path: string; root?: string }, base: NonNullable<ReturnType<typeof schemeOf>>) {
    let root = at.root
    for (const route of Array.isArray(routes) ? routes as Data[] : []) {
      const matches: Data[] = Array.isArray(route.match) ? route.match : [{}]
      // What also depends on a header or on a cookie has no address of its own.
      const plain = matches.filter(match => Object.keys(match).every(name => name === 'host' || name === 'path'))
      if (!plain.length) continue
      const hosts = plain.flatMap(match => Array.isArray(match.host) ? match.host.map(String) : []), path = plain.map(match => match.path?.[0]).find(Boolean)
      const here = { hosts: hosts.length ? hosts : at.hosts, path: typeof path === 'string' && path.startsWith('/') ? path.replace(/\*.*$/, '') : at.path, root }
      for (const handler of Array.isArray(route.handle) ? route.handle as Data[] : []) {
        if (handler.handler === 'vars' && typeof handler.root === 'string') { here.root = handler.root; if (!route.match) root = handler.root }
        if (handler.handler === 'subroute') walk(handler.routes, here, base)
        const targets: Omit<Site, 'url'>[] = handler.handler === 'file_server' ? [{ root: String(handler.root ?? here.root ?? '') }].filter(item => item.root.startsWith('/'))
          : handler.handler === 'reverse_proxy' ? (Array.isArray(handler.upstreams) ? handler.upstreams as Data[] : []).flatMap(({ dial }) => { const [, host, port] = /^(?:tcp\/)?(.*):(\d+)$/.exec(String(dial ?? '')) ?? []; return port ? [{ host: host.replace(/^\[|\]$/g, ''), port: Number(port) }] : [] }) : []
        for (const target of targets) for (const host of here.hosts) {
          if (!/^[a-z0-9.-]+$/i.test(host)) continue
          const site = { url: base.scheme + '://' + host + base.suffix + (here.path === '/' ? '' : here.path), ...target }
          found.set([site.url, site.host, site.port, site.root].join(' '), site)
        }
      }
    }
  }
  for (const server of Object.values(config.apps?.http?.servers ?? config.servers ?? {}) as Data[]) {
    const base = schemeOf((Array.isArray(server.listen) ? server.listen : []).map(String), server)
    if (base) walk(server.routes, { hosts: [], path: '' }, base)
  }
  // The same address with and without encryption is one, the encrypted.
  const secure = new Set([...found.values()].map(site => site.url).filter(url => url.startsWith('https:')).map(url => url.slice(6)))
  return [...found.values()].filter(site => site.url.startsWith('https:') || !secure.has(site.url.slice(5)))
}

const ADMIN = '127.0.0.1:2019'
/** The Caddy of the machine or, when it runs in a container, the one inside it. */
export async function readSites(sys: System, docker: Docker, containers: Container[], admin = ADMIN): Promise<{ sites: Site[]; container?: Container } | undefined> {
  const [, socketPath] = /^unix\/+(\/.*)$/.exec(admin) ?? [], [, host, port] = /^(.+):(\d+)$/.exec(admin) ?? []
  const door: Door | undefined = socketPath ? { socketPath } : port ? { host, port: Number(port) } : undefined
  if (door) try {
    const answer = await sys.ask(door, '/config/', { ms: 3000 })
    if (answer.status === 200) return { sites: parseSites(JSON.parse(answer.body.toString()) ?? {}) }
  } catch { /* It is not outside. */ }
  for (const container of docker.reached() ? containers.filter(item => item.state === 'running' && /(^|\/)caddy(:|$)|caddy/i.test(item.image + ' ' + (item.service ?? ''))) : []) {
    try { return { sites: rooted(parseSites(JSON.parse(await docker.inside(container.id, ['wget', '-qO-', 'http://' + ADMIN + '/config/']))), container), container } } catch { /* Another one, or none. */ }
  }
}
/** A folder inside the container, by its path on the machine. */
function rooted(sites: Site[], { mounts }: Container): Site[] {
  const inOrder = [...mounts].sort((a, b) => b.to.length - a.to.length)
  return sites.map(site => {
    const mount = site.root && inOrder.find(({ to }) => site.root === to || site.root!.startsWith(to.replace(/\/$/, '') + '/'))
    return mount ? { ...site, root: mount.from + site.root!.slice(mount.to.replace(/\/$/, '').length) } : site
  })
}
