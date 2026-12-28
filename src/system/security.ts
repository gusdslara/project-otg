import { statfsSync } from 'node:fs'
import { homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import type { Port, Principal, PublicPort, SecurityCheck, Unit } from '../../shared/contract.ts'
import { sensitive } from '../../shared/databases.ts'
import type { HostContext } from '../modules.ts'
import { wholeMachine } from '../scope.ts'
import { autoUpdates, distro, needsReboot, pendingUpdates } from './distro.ts'
import { run, which } from './exec.ts'
import { text } from './operation.ts'
import { at, peek, timing } from './places.ts'
import { portsFor, readNetwork, sshPorts, UNREAD, type Network } from './network.ts'
import { swapFile } from './ops/swap-create.ts'
import { publicPorts } from './ports.ts'

type Check = SecurityCheck
const DAY = 86_400_000

/** The keys that may enter by ssh as this same user: the type and the comment, never the key. */
export function authorizedKeys(home = homedir()): { kind: string; name: string }[] | undefined {
  const content = peek(join(home, '.ssh/authorized_keys'))
  return content?.split('\n').flatMap(line => {
    const found = /(?:^|\s)(ssh-ed25519|ssh-rsa|ecdsa-sha2-[\w-]+|sk-[\w@.-]+)\s+[A-Za-z0-9+/=]+(?:\s+(.*))?$/.exec(line.trim())
    return found && !line.trim().startsWith('#') ? [{ kind: found[1], name: (found[2] ?? '').slice(0, 80) }] : []
  })
}

/** A size of swap that fits: as much as the memory up to 4 GB, never more than a tenth of what is free on the disk. */
export function swapSize(): number {
  let free = Infinity
  try { const disk = statfsSync(at('/')); free = disk.bavail * disk.bsize / 2 ** 20 } catch { /* The helper checks the space again. */ }
  const wanted = Math.min(4096, Math.max(1024, Math.ceil(totalmem() / 2 ** 30) * 1024))
  return Math.max(512, Math.min(wanted, Math.floor(free / 10 / 512) * 512))
}

async function updates(): Promise<Check[]> {
  const system = distro(), [found, reboot, auto] = await Promise.all([pendingUpdates(system), needsReboot(system), autoUpdates(system)])
  const list: Check[] = []
  if (!found) list.push({ id: 'updates', state: 'unknown', what: text(system.family === 'unknown' ? 'Ainda não sei conferir as atualizações do {{system}}.' : 'Não deu para conferir as atualizações do {{system}}.', { system: system.name }) })
  else if (found.security) list.push({ id: 'updates', state: 'warn', what: text('{{security}} de segurança e {{others}} comuns esperam.', { security: found.security, others: found.total - found.security }), fix: { op: 'updates.install', params: { only: 'security' } } })
  else if (found.security === null && found.total) list.push({ id: 'updates', state: 'warn', what: text('{{count}} atualizações esperam. O {{system}} não separa as de segurança.', { count: found.total, system: system.name }), fix: { op: 'updates.install', params: { only: 'all' } } })
  else list.push({ id: 'updates', state: 'ok', what: found.total ? text('Segurança em dia. {{count}} atualizações comuns esperam.', { count: found.total }) : text('Tudo atualizado.'), ...(found.total ? { fix: { op: 'updates.install', params: { only: 'all' } } as const } : {}) })
  list.push(reboot === undefined ? { id: 'reboot', state: 'unknown', what: text('Este sistema não diz se falta reiniciar.') }
    : reboot ? { id: 'reboot', state: 'warn', what: text('Falta reiniciar para usar o que foi atualizado.'), fix: { op: 'machine.reboot', params: { when: 'idle' } } } : { id: 'reboot', state: 'ok', what: text('Não precisa reiniciar.') })
  list.push(auto === undefined ? { id: 'auto-updates', state: 'unknown', what: text('Este sistema não tem atualização automática que o OTG conheça.') }
    : auto ? { id: 'auto-updates', state: 'ok', what: text('As atualizações de segurança entram sozinhas.') } : { id: 'auto-updates', state: 'warn', what: text('As atualizações de segurança não entram sozinhas.'), fix: { op: 'updates.auto', params: { enabled: true } } })
  return list
}

function access({ ssh }: Network, whole: boolean): Check[] {
  const keys = authorizedKeys(), harden = keys?.length ? { fix: { op: 'ssh.harden', params: { passwords: false, root: false } } as const } : {}
  const list: Check[] = []
  if (ssh && !ssh.ports.length) list.push({ id: 'ssh-password', state: 'ok', what: text('Não há servidor de ssh nesta máquina.') }, { id: 'ssh-root', state: 'ok', what: text('Não há servidor de ssh nesta máquina.') })
  else {
    const hidden = text('A configuração do ssh só abre com a leitura com root liberada.')
    list.push(ssh?.passwords === undefined ? { id: 'ssh-password', state: 'unknown', what: hidden } : ssh.passwords ? { id: 'ssh-password', state: 'danger', what: text('O ssh aceita senha.'), ...harden } : { id: 'ssh-password', state: 'ok', what: text('O ssh só aceita chave.') })
    list.push(ssh?.root === undefined ? { id: 'ssh-root', state: 'unknown', what: hidden } : ssh.root === 'no' ? { id: 'ssh-root', state: 'ok', what: text('O root não entra por ssh.') }
      : { id: 'ssh-root', state: ssh.root === 'yes' && ssh.passwords ? 'danger' : 'warn', what: text(ssh.root === 'yes' ? 'O root entra por ssh.' : 'O root entra por ssh com chave.'), ...harden })
  }
  list.push(!keys ? { id: 'ssh-keys', state: 'unknown', what: text('Esta conta não tem o arquivo de chaves autorizadas.') }
    : { id: 'ssh-keys', state: 'ok', what: text(keys.length === 1 ? '1 chave autorizada nesta conta.' : '{{count}} chaves autorizadas nesta conta.', { count: keys.length }), ...(whole && keys.length ? { details: keys.map(key => text('{{name}} ({{kind}})', { name: key.name || '-', kind: key.kind })) } : {}) })
  return list
}

/** found: what must not answer from outside, by port. It comes from the whole reading, before the names are cut for this person. */
function walls({ firewall, dockerHidden, unread }: Network, ports: PublicPort[], ssh: Port[], found: Map<Port, string>): Check[] {
  const list: Check[] = [], around = ports.filter(item => item.docker && !item.allowed)
  const keep = [...new Set([...ssh, ...ports.filter(item => !found.has(item.port)).map(item => item.port)])]
  // Without the list, turning it on from here would close doors nobody saw.
  if (firewall.tool === 'none' || !firewall.active) list.push({ id: 'firewall', state: 'warn', what: text(firewall.tool === 'none' ? 'Esta máquina não tem firewall instalado.' : 'O firewall está desligado.'), ...(unread ? {} : { fix: { op: 'firewall.enable', params: { ports: keep } } as const }) })
  else if (!firewall.allows) list.push({ id: 'firewall', state: 'unknown', what: text('O firewall está ligado, mas as regras só aparecem com a leitura com root liberada.') })
  else if (dockerHidden) list.push({ id: 'firewall', state: 'unknown', what: text('O firewall está ligado, mas não deu para conferir o que o Docker publica por fora dele.') })
  else if (around.length) list.push({ id: 'firewall', state: 'warn', what: text('O firewall está ligado, mas o Docker abre {{count}} portas por fora dele.', { count: around.length }), details: around.map(item => text('{{port}}: {{process}}', { port: item.port, process: item.process || '?' })) })
  else list.push({ id: 'firewall', state: 'ok', what: text('Firewall ligado.') })

  const open = ports.filter(item => item.allowed || item.docker), exposed = open.filter(item => found.has(item.port))
  const details = open.map(item => text(item.docker ? '{{port}}: {{process}}, aberta pelo Docker' : '{{port}}: {{process}}', { port: item.port, process: item.process || '?' }))
  if (unread && !exposed.length) list.push({ id: 'ports', state: 'unknown', what: text(UNREAD), ...(details.length ? { details } : {}) })
  // Without the rules nobody knows what passes, only what listens: "0 answer from outside" would be a promise, and a false one.
  else if (firewall.active && !firewall.allows && ports.length && !exposed.length) list.push({ id: 'ports', state: 'unknown',
    what: text(ports.length === 1 ? '1 porta escuta fora da máquina. Sem ler as regras do firewall, não dá para dizer se ela responde.' : '{{count}} portas escutam fora da máquina. Sem ler as regras do firewall, não dá para dizer quais respondem.', { count: ports.length }) })
  else list.push(exposed.length ? { id: 'ports', state: 'danger', what: text('{{names}} responde para a internet.', { names: [...new Set(exposed.map(item => found.get(item.port)!))].join(', ') }), details }
    : { id: 'ports', state: 'ok', what: text(open.length === 1 ? '1 porta responde de fora.' : '{{count}} portas respondem de fora.', { count: open.length }), ...(details.length ? { details } : {}) })
  return list
}

/** Only the swap the OTG made can be removed from here: that is what the fix of a check that is fine says. */
function swap(): Check {
  const lines = peek('/proc/swaps')?.trim().split('\n')
  if (!lines) return { id: 'swap', state: 'unknown', what: text('Este sistema não diz se há swap.') }
  return lines.length > 1 ? { id: 'swap', state: 'ok', what: text('A máquina tem swap.'), ...(swapFile() ? { fix: { op: 'swap.remove', params: {} } as const } : {}) } : { id: 'swap', state: 'warn', what: text('Sem swap: se a memória acabar, programas fecham.'), fix: { op: 'swap.create', params: { sizeMb: swapSize() } } }
}

/** A timer of the system whose name says it is a copy. Without one the OTG does not know, and says so. */
async function backup(): Promise<Check> {
  const unknown: Check = { id: 'backup', state: 'unknown', what: text('Não achei cópia de segurança agendada. Confira por fora.') }
  if (!which('systemctl')) return unknown
  try {
    const found = (await Promise.all([[], ['--user']].map(scope => run('systemctl', [...scope, 'list-timers', '--all', '--output=json'])))).flatMap(({ code, out }) => code === 0 ? JSON.parse(out || '[]') as { unit?: string; last?: number }[] : [])
      // The one Debian and Ubuntu bring copies only the list of installed packages.
      .filter(item => /backup|restic|borg|pg_?dump|snapshot|copia/i.test(item.unit ?? '') && !/^dpkg-/.test(item.unit!)).sort((a, b) => (b.last ?? 0) - (a.last ?? 0))[0]
    if (!found) return unknown
    const age = Date.now() - (found.last ?? 0) / 1000, params = { name: String(found.unit).replace(/\.timer$/, '') }
    if (!found.last) return { id: 'backup', state: 'warn', what: text('A cópia {{name}} está agendada e ainda não rodou.', params) }
    return { id: 'backup', state: age < 2 * DAY ? 'ok' : 'warn', what: text(age < DAY ? 'A cópia {{name}} rodou no último dia.' : 'A cópia {{name}} rodou há {{days}} dias.', { ...params, days: Math.floor(age / DAY) }) }
  } catch { return unknown }
}

type Reading = { at: number; first: Check[]; network: Network; units: Unit[]; ports: PublicPort[]; backup: Check }
export function createSecurity(context: HostContext) {
  let last: Reading | undefined, reading: Promise<Reading> | undefined
  async function read(): Promise<Reading> {
    const [first, network, units, copies] = await Promise.all([updates(), readNetwork(context), context.services.units?.list().catch(() => []) ?? [], backup()])
    const ports = publicPorts({ ...network, units, allowed: port => network.firewall.allows?.(port) ?? !network.firewall.active })
    return last = { at: Date.now(), first, network, units, ports, backup: copies }
  }
  return {
    /** What was measured is the same for everybody; the names in it are cut for each person. */
    async check(who: Principal) {
      const now = last && Date.now() - last.at < timing.cacheMs ? last : await (reading ??= read().finally(() => { reading = undefined }))
      const ports = portsFor(who, now.ports, now.units, context)
      const found = new Map(now.ports.flatMap(item => { const name = sensitive({ ...item, image: now.units.find(unit => unit.id === item.unit)?.image }); return name ? [[item.port, name] as const] : [] }))
      return { checkedAt: now.at, checks: [...now.first, ...access(now.network, wholeMachine(who)), ...walls(now.network, ports, sshPorts(now.network), found), swap(), now.backup], ports, ...(now.network.unread ? { unread: true as const } : {}) }
    },
    forget() { last = undefined },
  }
}
