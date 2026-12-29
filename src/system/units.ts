import { OTHERS, reaches, type OpId, type Principal, type Text, type Unit } from '../../shared/contract.ts'
import { HttpError } from '../common.ts'
import { runitOf } from '../always/policy.ts'
import type { HostContext } from '../modules.ts'
import { effectsOf } from './effects.ts'
import { follow, OpError, run, written, type Command } from './exec.ts'
import { helperOf } from './helper.ts'
import { fields, invalid, text, type Operation } from './operation.ts'
import { timing } from './places.ts'

type Action = 'start' | 'stop' | 'restart'
const CONTAINER = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/, SERVICE = /^[A-Za-z0-9][A-Za-z0-9@:._-]{0,191}\.service$/
const SYSTEM = /^(systemd-.*|user@.*|user-runtime-dir@.*|rescue|emergency|debug-shell|kexec.*|halt|poweroff|reboot|shutdown)\.service$/, WALL = /^(ufw|firewalld|nftables|ip6?tables|netfilter-persistent)\.service$/
const WAY_IN = /^(sshd?(@.*)?|NetworkManager.*|networking|network|netplan.*|wpa_supplicant.*|dhcpcd.*|connman.*|iwd|ifup@.*|wg-quick@.*|tailscaled|zerotier-one)\.service$/, TUNNEL = /^(cloudflared|ngrok|frpc|openvpn|autossh|nebula|netbird).*\.service$/, BUS = /^dbus.*\.service$/, OWN = /^(otg-|project-otg).*\.service$/
/** What is never asked of a service from here, whoever asks. The helper has the same list and refuses it again. */
export function refusal(action: Action, service: string): Text | undefined {
  if (SYSTEM.test(service)) return text('Este serviço é do próprio sistema: mexer nele derruba ou abre a máquina.')
  if (WALL.test(service)) return text('O firewall tem operação própria, que volta sozinha em 60 s.')
  if (action === 'start') return undefined
  if (OWN.test(service)) return text('Este serviço é o próprio OTG. Use o terminal da máquina.')
  return BUS.test(service) || (action === 'stop' && (WAY_IN.test(service) || TUNNEL.test(service))) ? text('Parar este serviço cortaria o acesso à máquina.') : undefined
}
const TITLE: Record<Action, string> = { start: 'Subir {{name}}', stop: 'Parar {{name}}', restart: 'Reiniciar {{name}}' }
const STEP: Record<Action, string> = { start: 'Subir o serviço', stop: 'Parar o serviço', restart: 'Parar e subir de novo' }

export const reachesDocker = async () => (await run('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 5000 })).code === 0

/** The command for a unit: Docker and the services of this same user need no root. */
export async function commandFor(unit: Unit, action: Action, context: HostContext): Promise<{ command: Command; root: boolean; copy?: string }> {
  const [kind, name] = [unit.id.slice(0, unit.id.indexOf(':')), unit.id.slice(unit.id.indexOf(':') + 1)]
  if (kind === 'docker' && CONTAINER.test(name)) {
    return await reachesDocker() ? { command: { file: 'docker', args: [action, name] }, root: false } : { command: helperOf(context).command('container', action, name), root: true, copy: 'sudo docker ' + action + ' ' + name }
  }
  const runit = runitOf(unit.id)
  if (runit) return { command: { file: 'sv', args: [{ start: 'up', stop: 'down', restart: 'restart' }[action], runit] }, root: false }
  if (kind === 'user' && SERVICE.test(name)) return { command: { file: 'systemctl', args: ['--user', action, '--', name] }, root: false }
  if (kind === 'system' && SERVICE.test(name)) return { command: helperOf(context).command('service', action, name), root: true, copy: 'sudo systemctl ' + action + ' ' + name }
  throw new HttpError(400, 'O OTG não controla este item daqui.')
}

const alive = ({ state }: Unit) => state === 'running' || state === 'starting'
const isDocker = ({ id }: Unit) => /^system:(docker|containerd|podman)\.service$/.test(id)
/** The Caddy in front: the sites of this machine come in through it. */
const isDoor = ({ kind, name, brand, image = '', ports }: Unit) => (kind === 'container' || kind === 'service') && (brand === 'caddy' || /(^|[/_-])caddy/.test(image || name)) && (!ports.length || ports.some(({ port }) => /^(80|443)\//.test(port)))

/** What keeps the panel up on this machine: the relay, by its command, its image or its address, and what came with it in the same Compose. */
async function panelHere(units: Unit[], { config, projects }: HostContext): Promise<Set<string>> {
  const containers = units.filter(({ id, kind }) => kind === 'container' && CONTAINER.test(id.slice(7))), byId = new Map(projects().map(project => [project.id, project]))
  // The command of a container is only compared here; it does not go out.
  const { out } = containers.length ? await run('docker', ['inspect', '--type', 'container', '--format', '{{json .Name}} {{json .Config.Cmd}}', ...containers.map(({ id }) => id.slice(7))], { timeout: 5000 }) : { out: '' }
  const told = new Set(out.split('\n').flatMap(line => line.includes('"src/main.ts","relay"') ? [/^"\/?([^"]+)"/.exec(line)?.[1]] : []))
  const named = ({ name, image = '', group = '', project }: Unit) => /(^|[/_-])relay([:_-]|$)/.test(name + ' ' + image) && /otg/i.test([name, image, group, byId.get(project ?? '')?.name, byId.get(project ?? '')?.path].join(' '))
  const address = typeof config.relay?.url === 'string' ? config.relay.url.replace(/\/*$/, '/') : '', fits = (url: string) => address.startsWith(url.replace(/\/*$/, '/')) ? url.length : 0
  const nearest = Math.max(0, ...units.flatMap(unit => unit.urls.map(fits)))
  const found = units.filter(unit => told.has(unit.id.slice(7)) && unit.kind === 'container' || (unit.kind === 'container' && named(unit)) || (nearest > 0 && unit.urls.some(url => fits(url) === nearest)))
  const groups = new Set(found.flatMap(unit => unit.kind === 'container' && unit.group ? [unit.group] : []))
  return new Set([...found, ...containers.filter(unit => unit.group && groups.has(unit.group))].map(unit => unit.id))
}

/** What falls together with a unit, and why it may not fall from here. Taking it out of the start of the machine is the same fall, only later. */
export async function reach(unit: Unit, action: Action, context: HostContext, who: Principal): Promise<{ projects: string[]; notes: Text[]; blocked?: Text }> {
  const own = unit.project ? [unit.project] : []
  if (action === 'start') return { projects: [], notes: [] }
  const units = await context.services.units!.list(), panel = await panelHere(units, context), paths = new Map(context.projects().map(project => [project.id, project.path]))
  if (panel.has(unit.id)) return { projects: own, notes: [], blocked: text('Isto faz parte do painel do OTG: sem ele, não há como subir de novo por aqui. Use o terminal da máquina.') }
  const docker = isDocker(unit), door = isDoor(unit), behind = units.filter(other => other.id !== unit.id && alive(other) && (docker ? other.kind === 'container' : door && other.urls.length > 0))
  const names = (one: Unit) => reaches(who, { project: one.project ?? null, path: one.project ? paths.get(one.project) : null }) ? docker ? [one.name] : one.urls.map(url => new URL(url).host) : [OTHERS.name]
  const list = [...new Set(behind.flatMap(names))].sort((a, b) => Number(a === OTHERS.name) - Number(b === OTHERS.name)), shown = list.slice(0, 20).join(', ') + (list.length > 20 ? '…' : '')
  const holds = (docker || door) && [...panel].some(id => behind.some(other => other.id === id))
  return {
    projects: [...own, ...behind.flatMap(other => other.project ? [other.project] : [])],
    notes: [...(list.length ? [text(docker ? 'Caem junto os contêineres: {{names}}.' : 'Saem do ar os sites que passam por ele: {{names}}.', { names: shown })] : []), ...(holds && action === 'restart' ? [text('O painel do OTG passa por ele: cai junto e volta em alguns segundos.')] : [])],
    ...(holds && action === 'stop' ? { blocked: text('O painel do OTG passa por ele: parado, não há como subir de novo por aqui. Use o terminal da máquina.') } : {}),
  }
}

/** The last thing the service itself said, and not the summary of systemd, which never has the reason. */
async function lastWords(id: string, since: number): Promise<string | undefined> {
  const [kind, name] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
  if (kind !== 'user' && kind !== 'system') return
  const { code, out } = await run('journalctl', [...kind === 'user' ? ['--user', '_SYSTEMD_USER_UNIT=' + name] : ['_SYSTEMD_UNIT=' + name], '--since', '@' + Math.floor(since / 1000), '-n', '1', '-o', 'cat', '-q', '--no-pager'], { timeout: 4000 })
  return code === 0 ? out.trim().split('\n').at(-1)?.slice(0, 300) || undefined : undefined
}

/** systemd and Docker answer as soon as the program is called, and one that dies right after was never on. Looks twice before saying that it worked. */
async function stands({ id, name }: Unit, since: number, context: HostContext, clean: (text: string) => string) {
  for (let look = 0; look < 2; look++) {
    await new Promise(done => setTimeout(done, timing.standMs))
    if ((await context.services.units!.get(id))?.state !== 'failed') continue
    const line = await lastWords(id, since)
    throw line ? new OpError('{{name}} subiu e caiu em seguida: {{line}}', { name, line: clean(line) }) : new OpError('{{name}} subiu e caiu em seguida. Os registros dele dizem o motivo.', { name })
  }
}

export function unitOperation<Id extends Extract<OpId, `unit.${string}`>>(action: Action): Operation<Id> {
  return {
    validate(params) {
      const { unit } = fields(params, ['unit'])
      if (typeof unit !== 'string' || !/^(docker|system|user):[A-Za-z0-9][A-Za-z0-9@:._-]{0,199}$/.test(unit)) throw invalid('serviço')
      return { unit } as ReturnType<Operation<Id>['validate']>
    },
    async plan(params, context, who) {
      const { unit: id } = params as { unit: string }
      if (!context.services.units) throw new HttpError(503, 'Esta máquina ainda não listou os serviços dela.')
      // Only what the machine itself listed can be named here, and only by whoever reaches it.
      const unit = await context.services.units.get(id), paths = new Map(context.projects().map(project => [project.id, project.path]))
      if (!unit || !reaches(who, { project: unit.project ?? null, path: unit.project ? paths.get(unit.project) : null })) throw new HttpError(404, 'Este serviço não está mais nesta máquina.')
      const { command, root, copy } = await commandFor(unit, action, context), service = unit.id.slice(unit.id.indexOf(':') + 1)
      const { projects, notes, blocked: held } = await reach(unit, action, context, who)
      // The lack of the helper comes before what the list says, because it brings the command to copy.
      const blocked = refusal(action, unit.kind === 'container' ? '' : service) ?? held ?? (root ? await helperOf(context).missing() : undefined)
        ?? (unit.actions.includes(action) ? undefined : text(unit.locked || (action === 'start' ? 'Já está rodando.' : alive(unit) ? 'O OTG não controla este serviço daqui.' : 'Já está parado.')))
      return {
        title: text(TITLE[action], { name: unit.name }), steps: [text(STEP[action])], commands: [blocked && copy ? copy : written(command)], blocked,
        effects: effectsOf(context, who, { projects, notes }),
      }
    },
    async run(params, _secrets, task, context, who) {
      const unit = await context.services.units?.get((params as { unit: string }).unit)
      if (!unit) throw new HttpError(404, 'Este serviço não está mais nesta máquina.')
      const { command, root } = await commandFor(unit, action, context)
      task.step(0, 'running')
      const since = Date.now()
      try {
        await follow(task, command, { root })
        if (action !== 'stop') await stands(unit, since, context, task.clean)
      } finally { context.publish('machine.units', {}) }
      context.services.always?.touched(unit.id, action, who.name)
    },
  }
}
