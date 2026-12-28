import { reaches, type Principal, type Text } from '../../shared/contract.ts'
import type { DevAccess, DevPolicy, DevReply, DevReport, DevServer } from '../../shared/dev.ts'
import { HttpError, id, object, publicUrl, reply, string, type Data } from '../common.ts'
import type { Call, DevService, HostContext, HostModule, ModuleFactory } from '../modules.ts'
import { bridgeOf } from './bridge.ts'
import { createCliDoor } from './door.ts'
import { createGate, GATE } from './gate.ts'
import { createServers, type Row, type Servers } from './servers.ts'
import { createSite, type Site } from './site.ts'

const NAME = /^[a-z0-9][a-z0-9-]{0,23}$/, PREFIX = /^(\/[a-z0-9][a-z0-9._~-]{0,40}){1,4}$/i, HOUR = 3_600_000
/** A link lasts a day at most. */
const LINK_HOURS = 24
export const NO_ADDRESS = 'Esta máquina ainda não tem endereço de dev. Prepare-o na aba Rede da máquina.'

/** What the other parts of the host use: the engine of the cards and the operation that prepares the address. */
export type DevControl = DevService & { servers: Servers; site: Site; /** For an AI: only the servers of its own project, in the folder of its card. */ forCard(wanted: { card: string; project: string; cwd: string; action: string; name?: string }): Promise<string>; release(card: string): Promise<void>
  /** The domain below which this machine answers, once it is prepared. */
  ready(): string | undefined
  /** The server of the card takes this address. Returns why not, when it cannot. */
  named(wanted: { card: string; project: string; cwd: string; url: string }): Promise<string | undefined> }
export const devOf = ({ dev }: Pick<HostContext['services'], 'dev'>) => dev as DevControl | undefined

/** Says in one line how a server is, for the terminal and for an AI. */
export function told({ name, state, url, port, error }: DevServer, translate: (text: Text) => string): string {
  const where = url ?? 'http://localhost:' + port
  if (state === 'running') return name + ': ligado em ' + where
  if (state === 'starting') return name + ': abrindo em ' + where + (error ? '. Antes: ' + translate(error) : '')
  return name + ': ' + (state === 'failed' ? 'não abriu' : 'desligado') + (error ? '. ' + translate(error) : '')
}

export function commandOf(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > 40 || value.some(word => typeof word !== 'string' || word.length > 500 || /[\x00-\x1f\x7f]/.test(word)) || !value[0].trim() || value[0].startsWith('-')) throw new HttpError(400, 'Comando inválido: informe o programa e cada argumento.')
  return value as string[]
}
const nameOf = (value: unknown) => { const name = value === undefined ? 'web' : string(value, 'Nome do servidor', 24); if (!NAME.test(name)) throw new HttpError(400, 'O nome do servidor usa letras minúsculas, números e hífen.'); return name }

/** The dev servers of the projects, each with an address of its own. */
export const devModule: ModuleFactory = (context): HostModule => {
  const servers = createServers(context), bridge = bridgeOf(context.config)
  const panel = (row: Row) => { try { return context.config.relay?.url ? publicUrl(context.config.relay.url) + '/#/projetos?lado=' + encodeURIComponent('projeto:' + context.machine().id + '/' + row.project) + '&abrir=' + encodeURIComponent(row.id) : undefined } catch { return undefined } }
  const gate = createGate({ db: context.db, servers, panel }), site = createSite(context, servers, gate), door = createCliDoor(context, servers)
  const translate = ({ text, params }: Text) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params?.[name] ?? ''))

  const pathOf = (project: string) => context.projects().find(item => item.id === project)?.path ?? null
  const sees = (who: Principal, project: string) => reaches(who, { project, path: pathOf(project) })
  /** Out of reach and not there are the same answer. */
  function rowFor(value: unknown, who: Principal): Row {
    const row = servers.get(id(value, 'Servidor'))
    if (!row || !sees(who, row.project)) throw new HttpError(404, 'Este servidor não existe mais.')
    return row
  }
  function projectFor(value: unknown, who: Principal) {
    const found = context.projects().find(item => item.id === id(value, 'Projeto'))
    if (!found || !sees(who, found.id)) throw new HttpError(404, 'Projeto não encontrado.')
    return found
  }
  /** Who only follows what is published gets the name, the state and the address. */
  function shown(server: DevServer, who: Principal): DevServer {
    if (who.can.includes('machines.view')) return server
    const { id, project, name, policy, wanted, state, url, access, accessUntil, usedAt } = server
    return { id, project, name, policy, wanted, state, ...(url ? { url } : {}), access, ...(accessUntil ? { accessUntil } : {}), ...(usedAt ? { usedAt } : {}) }
  }
  function report(who: Principal): DevReport {
    const rows = servers.rows().filter(row => sees(who, row.project)), zone = servers.zone()
    const found = !who.can.includes('runtime.run') || !who.can.includes('machines.view') ? [] : context.projects().filter(({ id }) => sees(who, id) && !rows.some(row => row.project === id && !row.card)).flatMap(project => { const one = servers.foundIn(project); return one ? [{ project: project.id, name: one.name, command: one.command }] : [] })
    return { items: rows.map(row => shown(servers.view(row), who)), ...(found.length ? { found } : {}), ...(zone ? { zone: { name: zone.name, ready: zone.ready && gate.listening(), ...(gate.listening() ? zone.reason ? { reason: zone.reason } : {} : { reason: { text: 'O porteiro dos endereços não abriu: a porta {{port}} está ocupada.', params: { port: String(zone.gate) } } }) } } : {}) }
  }

  async function act({ body, principal: who }: Call): Promise<DevReply> {
    const data = object(body), server = (row: Row) => ({ server: shown(servers.view(row), who) })
    switch (data.action) {
      case 'up': {
        const row = data.id !== undefined ? rowFor(data.id, who) : await servers.ensure({ project: projectFor(data.project, who), name: nameOf(data.name) })
        servers.up(row.id)
        return server(servers.get(row.id)!)
      }
      case 'down': { const row = rowFor(data.id, who); await servers.down(row.id); return server(servers.get(row.id)!) }
      case 'restart': { const row = rowFor(data.id, who); await servers.restart(row.id); return server(servers.get(row.id)!) }
      case 'logs': {
        const most = data.lines === undefined ? 200 : Number(data.lines)
        if (!Number.isInteger(most) || most < 1 || most > 1000) throw new HttpError(400, 'Quantidade de linhas inválida.')
        return { lines: servers.lines(rowFor(data.id, who).id, most) }
      }
      case 'configure': return server(await configure(data, who))
      case 'share': {
        const row = rowFor(data.id, who), access = data.access as DevAccess, host = servers.hostOf(row)
        if (!['team', 'link', 'public'].includes(access)) throw new HttpError(400, 'Acesso inválido.')
        if (access === 'team') return server(servers.share(row.id, 'team', null))
        if (!host) throw new HttpError(409, NO_ADDRESS)
        if (access === 'public') return server(servers.share(row.id, 'public', null))
        const hours = data.hours === undefined ? LINK_HOURS : Number(data.hours)
        if (!Number.isInteger(hours) || hours < 1 || hours > LINK_HOURS) throw new HttpError(400, 'O link vale de 1 a 24 horas.')
        return gate.link(servers.share(row.id, 'link', Date.now() + hours * HOUR), host)
      }
      case 'ticket': {
        const row = rowFor(data.id, who), host = servers.hostOf(row)
        if (!host) throw new HttpError(409, NO_ADDRESS)
        return gate.ticket(row, who.id, host)
      }
      case 'forget': await gate.forget(string(data.user, 'Pessoa', 128)); return { ok: true }
    }
    throw new HttpError(404, 'Ação desconhecida.')
  }

  async function configure(data: Data, who: Principal): Promise<Row> {
    const project = projectFor(data.project, who), command = data.command === undefined ? undefined : commandOf(data.command), policy = data.policy as DevPolicy | undefined
    if (policy !== undefined && !['manual', 'session', 'always'].includes(policy)) throw new HttpError(400, 'Política inválida.')
    if (data.local !== undefined && typeof data.local !== 'boolean') throw new HttpError(400, 'Valor inválido.')
    const prefix = data.prefix === undefined ? undefined : data.prefix === null || data.prefix === '' ? null : string(data.prefix, 'Prefixo', 120)
    if (prefix && !PREFIX.test(prefix)) throw new HttpError(400, 'O prefixo é um caminho, como /api.')
    const row = data.id !== undefined ? rowFor(data.id, who) : await servers.ensure({ project, name: nameOf(data.name), command })
    if (row.project !== project.id) throw new HttpError(400, 'Este servidor é de outro projeto.')
    if (prefix && servers.rows().some(item => item.id !== row.id && item.project === row.project && item.card === row.card && item.prefix === prefix)) throw new HttpError(409, 'Outro servidor deste projeto já usa este caminho.')
    if (row.card && policy !== undefined && policy !== 'manual') throw new HttpError(409, 'O servidor de um card vive com o card.')
    return servers.configure(row, { ...(command ? { command } : {}), ...(policy ? { policy } : {}), ...(prefix !== undefined ? { prefix } : {}), ...(data.local !== undefined ? { local: data.local } : {}) })
  }

  const control: DevControl = {
    list: servers.list, servers, site,
    async forCard({ card, project: projectId, cwd, action, name }) {
      const project = context.projects().find(item => item.id === projectId)
      if (!project) return 'Este projeto não está nesta máquina.'
      const wanted = nameOf(name), own = servers.rows().filter(row => row.card === card), row = own.find(item => item.name === wanted)
      if (action === 'up') {
        const { id } = await servers.forCard({ project, card, cwd, name: wanted })
        const server = servers.up(id)
        return told(server, translate) + (server.state === 'running' ? '' : '. Use status para saber quando ficar pronto.')
      }
      if (action === 'status') return own.length ? own.map(item => told(servers.view(item), translate)).join('\n') : 'Nenhum servidor deste card.'
      if (!row) return 'Este card não ligou o servidor ' + wanted + '.'
      if (action === 'logs') return servers.lines(row.id, 100).join('\n') || 'O programa ainda não escreveu nada.'
      if (action === 'down') return told(await servers.down(row.id), translate)
      if (action === 'restart') return told(await servers.restart(row.id), translate)
      return 'Use up, status, logs, restart ou down.'
    },
    release: servers.removeCard,
    ready() { const zone = servers.zone(); return zone?.ready && gate.listening() ? zone.name : undefined },
    async named({ card, project: projectId, cwd, url }) {
      const host = new URL(url).hostname, zone = servers.zone(), slug = zone && host.endsWith('.' + zone.name) ? host.slice(0, -zone.name.length - 1) : '', project = context.projects().find(item => item.id === projectId)
      if (!project || !slug || slug.includes('.')) return 'Esta máquina ainda não atende por este nome. Um administrador precisa prepará-la na aba Rede.'
      const rows = servers.rows(), other = rows.find(row => row.slug === slug && row.card !== card)
      if (other) return other.project === project.id && !other.card ? 'Este nome abre o servidor principal do projeto, e não o do card. Se precisar do card, peça outro rótulo.' : 'Este nome já é de outro servidor desta máquina. Peça outro rótulo.'
      if (rows.some(row => row.slug === slug)) return
      const { id } = rows.find(row => row.card === card && row.name === 'web') ?? rows.find(row => row.card === card) ?? await servers.forCard({ project, card, cwd, name: 'web' })
      await servers.rename(id, slug)
    },
  }
  context.services.dev = control
  Object.assign(bridge, { servers, db: context.db })

  return {
    routes: {
      'GET dev': ({ principal }) => reply(report(principal) as unknown as Data),
      'POST dev': async call => reply(await act(call) as unknown as Data),
    },
    start() {
      servers.start()
      bridge.reopen?.()
      door.open()
      const zone = servers.zone()
      if (zone && zone.gate >= GATE.first) void gate.listen(zone.gate).catch(() => {}).finally(() => context.publish('dev', {}))
    },
    async close() { servers.close(); door.close(); await gate.close() },
  }
}
