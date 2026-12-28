import { connect } from 'node:tls'
import type { HostContext } from '../modules.ts'
import { which } from '../system/exec.ts'
import { present } from '../system/places.ts'
import type { Gate } from './gate.ts'
import type { Servers } from './servers.ts'

const HEADERS = ['X-Otg-Upstream', 'X-Otg-Host', 'X-Otg-Origin']
/** What the web server does with each request: asks the door, and goes only where it says. The "route" keeps this order; without it the header is taken out after the answer and nothing works. */
export const routeFor = (gate: number) => `	route {
${HEADERS.map(name => '\t\trequest_header -' + name).join('\n')}
		forward_auth 127.0.0.1:${gate} {
			uri /verify
			copy_headers ${HEADERS.join(' ')}
		}
		reverse_proxy 127.0.0.1:{http.request.header.X-Otg-Upstream} {
			header_up Host {http.request.header.X-Otg-Host}
			header_up Origin ^.*$ {http.request.header.X-Otg-Origin}
			header_up Cookie "(^|; )__Host-otg-dev=[^;]*()" "$2"
${HEADERS.map(name => '\t\t\theader_up -' + name).join('\n')}
		}
	}`
export const globalFor = (gate: number) => `{
	on_demand_tls {
		ask http://127.0.0.1:${gate}/ask
	}
}`
/** Written once by machine, for every server there will ever be. scripts/otg-admin writes the same, and a test compares the two. */
export const siteFor = (zone: string, gate: number) => `*.${zone} {
	tls {
		on_demand
	}
${routeFor(gate)}
}`

/** Nginx only passes on a 401 or a 403 of the door, so it asks in the way that says the rest in headers. It needs a certificate of its own for the whole zone. */
export const nginxFor = (zone: string, gate: number) => `server {
	listen 443 ssl;
	server_name *.${zone};
	ssl_certificate /caminho/do/certificado.pem;
	ssl_certificate_key /caminho/da/chave.pem;
	location = /.otg/entrada {
		internal;
		proxy_pass http://127.0.0.1:${gate}/verify?modo=nginx;
		proxy_pass_request_body off;
		proxy_set_header Content-Length "";
		proxy_set_header X-Forwarded-Host $host;
		proxy_set_header X-Forwarded-Uri $request_uri;
		proxy_set_header X-Forwarded-Method $request_method;
	}
	location / {
		auth_request /.otg/entrada;
		auth_request_set $otg_porta $upstream_http_x_otg_upstream;
		auth_request_set $otg_nome $upstream_http_x_otg_host;
		auth_request_set $otg_volta $upstream_http_x_otg_location;
		auth_request_set $otg_cookie $upstream_http_set_cookie;
		error_page 401 = @otg;
		proxy_pass http://127.0.0.1:$otg_porta;
		proxy_http_version 1.1;
		proxy_buffering off;
		proxy_set_header Host $otg_nome;
		proxy_set_header Upgrade $http_upgrade;
		proxy_set_header Connection "upgrade";
	}
	location @otg {
		add_header Set-Cookie $otg_cookie always;
		if ($otg_volta = "") { return 401 "Abra este endereco pelo painel do OTG."; }
		return 302 $otg_volta;
	}
}`

/** What answers at the ports of the web on this machine. */
export type Web = 'caddy' | 'caddy-container' | 'nginx' | 'traefik' | 'other' | 'none'

export function createSite(context: HostContext, servers: Servers, gate: Gate) {
  return {
    async web(): Promise<Web> {
      const units = (await context.services.units?.list().catch(() => []) ?? []).filter(unit => unit.state === 'running'), all = units.map(({ id, name, ports }) => ({ id, name: (id + ' ' + name).toLowerCase(), front: ports.some(({ port }) => port === '443/tcp' || port === '80/tcp') }))
      const front = all.filter(unit => unit.front), is = (word: string) => front.find(({ name }) => name.includes(word)) ?? (front.length ? undefined : all.find(({ name }) => name.includes(word))), caddy = is('caddy')
      if (caddy?.id.startsWith('docker:')) return 'caddy-container'
      if (is('traefik')) return 'traefik'
      if (is('nginx')) return 'nginx'
      if (caddy || (which('caddy') && present('/etc/caddy/Caddyfile'))) return 'caddy'
      return front.length ? 'other' : 'none'
    },
    /** Opens the door and says which one it is. The zone is only written when the web server is about to be told. */
    async open(): Promise<number> { const zone = servers.zone(); return zone && !gate.listening() ? await gate.listen(zone.gate).catch(() => gate.listenAny()) : await gate.listenAny() },
    port: () => servers.zone()?.gate,
    keep(name: string, port: number, ready: boolean) { servers.setZone({ name, gate: port, ready, ...(ready ? {} : { reason: { text: 'O servidor web ainda não chega ao OTG. Cole o trecho mostrado e confira de novo.' } }) }) },
    async off() { servers.setZone(undefined); await gate.close() },
    /**
     * Whether the web server of this machine comes here for this zone. It asks for a name that does not exist, so no certificate is spent: it is
     * enough that the question arrives.
     */
    async check(zone: string): Promise<boolean> {
      const host = 'conferencia-' + Date.now().toString(36) + '.' + zone, wait = gate.expect(host)
      try {
        for (let turn = 0; turn < 5; turn++) {
          await new Promise<void>(done => {
            const socket = connect({ host: '127.0.0.1', port: siteTiming.port, servername: host, rejectUnauthorized: false, timeout: 4000 }, () => { socket.write('GET / HTTP/1.1\r\nHost: ' + host + '\r\nConnection: close\r\n\r\n') })
            socket.once('error', () => done()).once('timeout', () => { socket.destroy(); done() }).once('close', () => done()).on('data', () => {})
          })
          if (wait.heard()) return true
          await new Promise<void>(done => setTimeout(done, siteTiming.againMs))
        }
        return false
      } finally { wait.end() }
    },
  }
}
/** Where the web server answers. The tests have one of their own. */
export const siteTiming = { againMs: 1000, port: 443 }
export type Site = ReturnType<typeof createSite>
