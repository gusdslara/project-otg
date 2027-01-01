// O que só a v3 conta das máquinas de exemplo: quem são, medidas, avisos, projetos e o que está no ar.
// casa: uma máquina de desenvolvimento folgada. vps: a de produção, apertada, com avisos. Do notebook (um 0.3.1) e do termux (sem conexão) só se sabe o papel, que vem do cadastro.
import type { Consumer, MachineAlert, Port, ProjectInfo, ProjectUsage, SpaceItem, Tech, Unit } from '../../shared/contract.ts'
import type { Row } from './data'

const GB = 1024 ** 3, MB = 1024 ** 2, DAY = 24 * 3_600_000
const known = <T>(value: T, at: number) => ({ value, at })
const tech = (id: string, name: string, version?: string): Tech => ({ id, name, ...(version ? { version } : {}) })
const port = (at: Port, open = false) => ({ port: at, address: open ? '0.0.0.0' : '127.0.0.1', public: open })
const container = (name: string, brand: string, image: string, project: string | null, more: Partial<Unit> = {}): Unit => ({
  id: 'docker:' + name, kind: 'container', name, brand, image, project, ports: [], urls: [], state: 'running', ram: 120 * MB, cpu: 1, net: { down: 4000, up: 9000 }, volumeBytes: null, actions: ['logs', 'stop', 'restart'], ...more,
})
const usage = (at: number, cpu: number, ram: number, disk: number, down: number, up: number): ProjectUsage => ({
  cpu: known(cpu, at), ram: known({ used: ram * MB }, at), disk: known({ total: disk * GB, redo: disk * 0.4 * GB }, at), net: known({ down, up, source: 'container' as const }, at),
})
const project = (machine: string, at: number, id: string, name: string, more: Partial<ProjectInfo>): ProjectInfo => ({
  id, name, machine, state: 'stopped', urls: [], stack: [], usage: usage(at, 0, 0, 1, 0, 0), deps: known({ vulnerable: 0, outdated: 0 }, at), units: [], canTest: true, links: [], ...more,
})
const linux = { id: 'ubuntu', name: 'Ubuntu', version: '26.04', arch: 'x86_64' }

export function machineFacts(id: string, now = Date.now()): Row | undefined {
  if (id === 'casa') return {
    protocol: 3, info: { role: 'dev', user: 'devops', address: '203.0.113.20', addresses: ['203.0.113.20'], sshPort: 22, os: linux, cores: 12, bootedAt: now - 9 * DAY },
    load: { load: 3.4, cpu: 27, ram: [18.6, 32], swap: [0.4, 8], disks: [['/', 212, 476], ['/dados', 610, 931]], net: [420_000, 96_000] },
    alerts: [] as MachineAlert[],
    units: [
      { id: 'user:otg-dev', kind: 'service', name: 'otg-dev', brand: 'bun', project: 'p-otg', ports: [port('5173/tcp')], urls: [], state: 'running', since: now - 2 * 3_600_000, ram: 210 * MB, cpu: 3, net: null, actions: ['logs', 'stop', 'restart'] },
      container('lojamodelo-db', 'postgresql', 'postgres:18', 'p-loja', { ports: [port('5432/tcp')], since: now - 3 * DAY }),
      { id: 'pid:4242', kind: 'process', name: 'bun run dev', brand: 'bun', project: 'p-otg', ports: [port('5174/tcp')], urls: [], state: 'running', ram: 160 * MB, cpu: 2, net: null, actions: [], locked: 'O OTG só pode ver nesta máquina.' },
    ] as Unit[],
    infos: [
      project('casa', now, 'p-otg', 'project-otg', { path: '/home/demo/dev/project-otg', repo: 'exemplo/project-otg', state: 'running', stack: [tech('react', 'React', '19.2'), tech('bun', 'Bun', '1.4'), tech('tailwindcss', 'Tailwind CSS', '4.1')], usage: usage(now, 5, 370, 3.2, 1200, 800), deps: known({ vulnerable: 0, outdated: 6 }, now) }),
      project('casa', now, 'p-loja', 'lojamodelo', { path: '/home/demo/dev/lojamodelo', repo: 'exemplo/lojamodelo', state: 'running', stack: [tech('nextdotjs', 'Next.js', '16'), tech('postgresql', 'PostgreSQL', '18'), tech('docker', 'Docker')], usage: usage(now, 2, 640, 5.8, 900, 400), deps: known({ vulnerable: 2, worst: 'high' as const, outdated: 11 }, now), links: [{ machine: 'vps', project: 'p-loja' }] }),
      project('casa', now, 'p-api', 'API de preços', { path: '/home/demo/dev/precos', repo: 'gitlab.com/exemplo/loja/precos', stack: [tech('go', 'Go', '1.26'), tech('redis', 'Redis', '8')], deps: { unknown: 'pending' } }),
    ],
    consumers: [
      { id: 'agent:claude', kind: 'agent', name: 'Claude Code', brand: 'claude', ram: 2.6 * GB, cpu: 9, sessions: 2 }, { id: 'project:p-loja', kind: 'project', name: 'lojamodelo', brand: 'nextdotjs', ram: 640 * MB, cpu: 2 },
      { id: 'agent:codex', kind: 'agent', name: 'Codex', brand: 'codex', ram: 540 * MB, cpu: 1, sessions: 1 }, { id: 'project:p-otg', kind: 'project', name: 'project-otg', brand: 'react', ram: 370 * MB, cpu: 5 }, { id: '~', kind: 'others', name: 'Outros', ram: 14.2 * GB, cpu: 10 },
    ] as Consumer[],
    space: [{ id: 'docker-cache', what: { text: 'Cache de construção do Docker' }, bytes: 18 * GB, freeable: 18 * GB, fix: { op: 'space.free', params: { what: ['docker-cache'] } } }, { id: 'store:.cache', what: { text: 'Cache de programas' }, bytes: 41 * GB, freeable: 0 }] as SpaceItem[],
  }
  if (id === 'vps') return {
    protocol: 3, info: { role: 'deploy', user: 'deploy', address: '203.0.113.10', addresses: ['203.0.113.10'], sshPort: 2222, os: linux, cores: 4, bootedAt: now - 63 * DAY },
    load: { load: 5.1, cpu: 71, ram: [6.9, 7.8], swap: [0, 0], disks: [['/', 131, 154]], net: [1_900_000, 5_400_000] },
    alerts: [
      { id: 'ram', level: 'warn', what: { text: 'RAM em {{value}}.', params: { value: '88%' } }, value: '88%' },
      { id: 'swap', level: 'warn', what: { text: 'Sem swap: se a RAM acabar, programas fecham.' }, fix: { op: 'swap.create', params: { sizeMb: 4096 } } },
      { id: 'ssh-password', level: 'danger', what: { text: 'O ssh aceita senha.' }, fix: { open: 'security' } },
    ] as MachineAlert[],
    units: [
      container('caddy', 'caddy', 'caddy:2', null, { ports: [port('80/tcp', true), port('443/tcp', true)], since: now - 60 * DAY, ram: 48 * MB }),
      container('lojamodelo-web', 'nextdotjs', 'lojamodelo-web:42', 'p-loja', { ports: [port('3000/tcp')], urls: ['https://loja.exemplo.com'], since: now - 4 * DAY, ram: 410 * MB, cpu: 22 }),
      container('lojamodelo-db', 'postgresql', 'postgres:18', 'p-loja', { ports: [port('5432/tcp', true)], since: now - 60 * DAY, ram: 380 * MB, cpu: 6, volumeBytes: 9.4 * GB }),
      { id: 'user:precos-api', kind: 'service', name: 'precos-api', brand: 'go', project: 'p-api', ports: [port('8080/tcp')], urls: ['https://precos.exemplo.com'], state: 'running', since: now - 12 * DAY, ram: 74 * MB, cpu: 3, net: null, actions: ['logs', 'stop', 'restart'] },
      { id: 'user:precos-robos', kind: 'service', name: 'precos-robos', brand: 'go', project: 'p-api', ports: [], urls: [], state: 'failed', since: now - 40 * 60_000, ram: null, cpu: null, net: null, actions: ['logs', 'start'] },
      { id: 'system:ssh', kind: 'service', name: 'ssh', project: null, ports: [port('22/tcp', true)], urls: [], state: 'running', ram: 6 * MB, cpu: 0, net: null, actions: ['logs'], locked: 'Só root controla este serviço. Falta o ajudante com root nesta máquina.' },
      { id: 'static:/srv/pagina', kind: 'static', name: 'pagina', project: 'p-pagina', ports: [], urls: ['https://exemplo.com'], state: 'running', ram: null, cpu: null, net: null, actions: [] },
    ] as Unit[],
    infos: [
      project('vps', now, 'p-loja', 'lojamodelo', { path: '/srv/lojamodelo', repo: 'exemplo/lojamodelo', state: 'live', urls: ['https://loja.exemplo.com'], stack: [tech('nextdotjs', 'Next.js', '16'), tech('postgresql', 'PostgreSQL', '18'), tech('docker', 'Docker')], usage: usage(now, 28, 790, 14, 1_200_000, 4_100_000), deps: known({ vulnerable: 2, worst: 'high' as const, outdated: 11 }, now), links: [{ machine: 'casa', project: 'p-loja' }] }),
      project('vps', now, 'p-api', 'API de preços', { path: '/srv/precos', repo: 'gitlab.com/exemplo/loja/precos', state: 'live', urls: ['https://precos.exemplo.com'], stack: [tech('go', 'Go', '1.26')], usage: usage(now, 3, 74, 0.6, 80_000, 210_000), deps: known({ vulnerable: 0, outdated: 1 }, now) }),
      project('vps', now, 'p-pagina', 'Página inicial', { path: '/srv/pagina', state: 'live', urls: ['https://exemplo.com'], stack: [tech('astro', 'Astro', '6')], usage: { cpu: { unknown: 'unsupported' }, ram: { unknown: 'unsupported' }, disk: known({ total: 90 * MB, redo: 0 }, now), net: known({ down: 9000, up: 60_000, source: 'caddy' as const }, now) }, deps: { unknown: 'unsupported' }, canTest: false }),
    ],
    consumers: [
      { id: 'project:p-loja', kind: 'project', name: 'lojamodelo', brand: 'nextdotjs', ram: 790 * MB, cpu: 28 }, { id: 'agent:claude', kind: 'agent', name: 'Claude Code', brand: 'claude', ram: 1.1 * GB, cpu: 4, sessions: 1 },
      { id: 'project:p-api', kind: 'project', name: 'API de preços', brand: 'go', ram: 74 * MB, cpu: 3 }, { id: '~', kind: 'others', name: 'Outros', ram: 4.9 * GB, cpu: 36 },
    ] as Consumer[],
    space: [{ id: 'docker-images', what: { text: 'Imagens do Docker' }, bytes: 22 * GB, freeable: 19 * GB, fix: { op: 'space.free', params: { what: ['docker-images'] } } }, { id: 'volumes', what: { text: 'Volumes do Docker' }, bytes: 9.4 * GB, freeable: 0 }] as SpaceItem[],
  }
  if (id === 'notebook') return { info: { role: 'other' } }
  if (id === 'termux') return { info: { role: 'phone' } }
  // Uma máquina que acabou de conectar: mede, mas ainda não tem projeto nem nada no ar.
  if (id === 'vazia') return {
    protocol: 3, info: { role: 'dev', user: 'devops', address: '203.0.113.30', os: linux, cores: 8, bootedAt: now - 3_600_000 },
    load: { load: 0.4, cpu: 4, ram: [2.1, 16], swap: [0, 4], disks: [['/', 18, 240]], net: [4000, 1200] }, alerts: [], units: [], infos: [], consumers: [], space: [],
  }
}
