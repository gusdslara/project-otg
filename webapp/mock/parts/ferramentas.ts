// Ferramentas, segurança e rede de uma máquina.
import { Fail, type Part, type Pc } from '../core'
import { type Row } from '../data'

export function runtime(pc: Pc, data: Row): Row {
  const state = pc.runtime
  if (data.action === 'start-dev') { const project = pc.data.projects.find((p: Row) => p.id === data.project); state.managed.push({ id: 'm' + state.managed.length, project: project.id, projectName: project.name, running: true, pid: 5000 + state.managed.length, command: 'bun run dev' }) }
  else if (data.action === 'tunnel-open') {
    const url = 'https://p' + data.localPort + '.dev.exemplo.com.br/'
    if (data.mode === 'dev-proxy') return { url }
    // O destino é o do host.json da máquina ('vps' aqui); o pedido só pode repeti-lo.
    if (!state.tunnelConfigured) throw new Fail(409, 'Esta máquina não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.')
    if (data.target !== undefined && data.target !== 'vps') throw new Fail(403, 'O túnel só abre para o destino definido no host.json desta máquina.')
    state.tunnels.push({ id: 't' + state.tunnels.length, status: 'active', localPort: data.localPort, remotePort: data.remotePort ?? 42000, target: 'vps', url }); return { url }
  }
  else if (data.action === 'tunnel-close') state.tunnels = state.tunnels.filter((t: Row) => t.id !== data.id)
  else if (data.action === 'stop-process') state.managed = state.managed.map((m: Row) => m.id === data.id ? { ...m, running: false, exitCode: 0 } : m)
  else if (data.action === 'container') state.containers = state.containers.map((c: Row) => c.id === data.id ? { ...c, state: data.op === 'stop' ? 'exited' : 'running' } : c)
  else if (data.action === 'logs') return { logs: 'pronto na porta 5173\nGET / 200 12 ms\n' }
  return { ok: true }
}
export function dns(pc: Pc, data: Row): Row {
  const state = pc.dns
  if (data.action === 'local-expose') { const url = 'http://' + data.slug + '.dev.exemplo.com.br/'; state.localRoutes.push({ slug: data.slug, port: data.port, url }); return { url } }
  if (data.action === 'local-unexpose') { state.localRoutes = state.localRoutes.filter((r: Row) => r.slug !== data.slug); return { ok: true } }
  if (data.action === 'configure') { for (const key of ['hostingerToken', 'cloudflareToken', 'webhookUrl', 'webhookSecret']) if (data[key] !== undefined) { const set = new Set(state.configured); if (data[key]) set.add(key); else set.delete(key); state.configured = [...set] } if (data.defaultTargetIp !== undefined) state.defaultTargetIp = data.defaultTargetIp; return state }
  if (data.action === 'list-domains') return { domains: [{ domain: 'exemplo.com.br', status: 'active' }] }
  const fqdn = data.name === '@' ? data.domain : data.name + '.' + data.domain
  // O que a zona tem: o nome curto, como a Hostinger devolve.
  if (data.action === 'list-records') return { records: (pc.data.dnsRecords ??= [{ name: 'loja', type: 'A', ttl: 300, values: ['198.51.100.7'] }]).filter((r: Row) => data.name === undefined || r.name === data.name) }
  if (data.action === 'verify') return { matched: true, fqdn, type: data.type, expected: data.value, actual: [data.value] }
  return data.provider === 'manual' ? { fqdn, type: data.type, value: data.value, manual: true, instructions: fqdn + ' ' + data.ttl + ' IN ' + data.type + ' ' + data.value } : { fqdn, type: data.type, value: data.value, provider: data.provider, ttl: data.ttl }
}

const text = (value: string, params?: Row) => ({ text: value, ...(params ? { params } : {}) })
/** O que está certo e o que pede atenção nesta máquina, a partir do que ela tem. {pc, change} no controle "security" muda o que ela responde. */
function security(pc: Pc): Row {
  const deploy = pc.data.info.role === 'deploy', swap = pc.data.load.swap[1] > 0, now = Date.now()
  const { updated = !deploy, auto = true, sshKeys = !deploy, firewall = !deploy, reboot = false, blind = false } = pc.data.secure ?? {}
  const ports = [
    { port: '22/tcp', process: 'sshd', unit: 'system:ssh', allowed: true },
    ...(deploy ? [{ port: '443/tcp', process: 'caddy', unit: 'docker:caddy', docker: true, allowed: true }, { port: '5432/tcp', process: 'postgres', unit: 'docker:lojamodelo-db', docker: true, allowed: !firewall }, { port: '8080/tcp', process: 'precos-api', unit: 'user:precos-api', allowed: !firewall }] : []),
  ]
  return {
    checkedAt: pc.data.secureAt ??= now - 4 * 60_000,
    checks: [
      { id: 'updates', state: updated ? 'ok' : 'warn', what: text(updated ? 'Tudo atualizado.' : '{{security}} de segurança e {{others}} comuns esperam.', updated ? undefined : { security: 7, others: 12 }), ...(updated ? {} : { fix: { op: 'updates.install', params: { only: 'security' } } }) },
      reboot ? { id: 'reboot', state: 'warn', what: text('Falta reiniciar para usar o que foi atualizado.'), fix: { op: 'machine.reboot', params: { when: 'now' } } } : { id: 'reboot', state: 'ok', what: text('Não precisa reiniciar.') },
      { id: 'auto-updates', state: auto ? 'ok' : 'warn', what: text(auto ? 'As atualizações de segurança entram sozinhas.' : 'As atualizações de segurança não entram sozinhas.'), ...(auto ? {} : { fix: { op: 'updates.auto', params: { enabled: true } } }) },
      { id: 'ssh-password', state: sshKeys ? 'ok' : 'danger', what: text(sshKeys ? 'O ssh só aceita chave.' : 'O ssh aceita senha.'), ...(sshKeys ? {} : { fix: { op: 'ssh.harden', params: { passwords: false, root: false } } }) },
      { id: 'ssh-root', state: 'ok', what: text('O root não entra por ssh.') },
      { id: 'ssh-keys', state: 'unknown', what: text('Esta conta não tem o arquivo de chaves autorizadas.') },
      blind ? { id: 'firewall', state: 'unknown', what: text('O firewall está ligado, mas as regras só aparecem com a leitura com root liberada.') }
        : { id: 'firewall', state: firewall ? 'ok' : 'warn', what: text(firewall ? 'Firewall ligado.' : 'O firewall está desligado.'), ...(firewall ? {} : { fix: { op: 'firewall.enable', params: { ports: ['22/tcp', '80/tcp', '443/tcp'] } } }) },
      blind ? { id: 'ports', state: 'unknown', what: text('{{count}} portas escutam fora da máquina. Sem ler as regras do firewall, não dá para dizer quais respondem.', { count: ports.length }) }
        : { id: 'ports', state: deploy ? 'danger' : 'ok', what: deploy ? text('{{names}} responde para a internet.', { names: 'PostgreSQL' }) : text('1 porta responde de fora.'), ...(deploy ? { details: [text('{{port}}: {{process}}, aberta pelo Docker', { port: '5432/tcp', process: 'lojamodelo-db' })] } : {}) },
      { id: 'swap', state: swap ? 'ok' : 'warn', what: text(swap ? 'A máquina tem swap.' : 'Sem swap: se a memória acabar, programas fecham.'), ...(swap ? pc.data.swapOurs ? { fix: { op: 'swap.remove', params: {} } } : {} : { fix: { op: 'swap.create', params: { sizeMb: 4096 } } }) },
      { id: 'backup', state: deploy ? 'unknown' : 'ok', what: deploy ? text('Não achei cópia de segurança agendada. Confira por fora.') : text('A cópia {{name}} rodou no último dia.', { name: 'restic' }) },
    ],
    ports: blind ? ports.map(item => ({ ...item, allowed: false })) : ports,
  }
}
const updates = (installed: boolean, more: string[] = []) => installed ? ['tool.update', 'tool.remove', ...more] : ['tool.install']
const SYSTEM = 'Veio com o sistema: atualiza com ele e se remove no terminal.'
/** O que está instalado. As contas dos agentes são de exemplo. */
function tools(pc: Pc): Row[] {
  const deploy = pc.data.info.role === 'deploy'
  const agent = (id: string, name: string, version: string, account?: string) => ({ id, name, group: 'agents', installed: true, version, latest: id === 'claude' ? '2.4.0' : version, from: 'npm', login: { state: account ? 'ok' : 'missing', ...(account ? { account } : {}), methods: id === 'antigravity' ? ['account'] : ['account', 'key'] }, usedBy: [], actions: updates(true, [account ? 'agent.disconnect' : 'agent.connect']) })
  const tool = (id: string, name: string, group: string, version: string | null, more: Row = {}) => ({ id, name, group, installed: version !== null, ...(version ? { version, from: 'apt', locked: SYSTEM, actions: [] } : { actions: ['tool.install'] }), usedBy: [], ...more })
  const runtime = (id: string, name: string, from: string, latest: string, versions: [version: string, usedBy: string[], from?: string][]) => ({
    id, name, group: 'languages', installed: true, version: versions[0]![0], latest, from, versions: versions.map(([version, usedBy, own = from], i) => ({ version, active: i === 0, from: own, usedBy })),
    usedBy: [...new Set(versions.flatMap(([, usedBy]) => usedBy))], actions: ['tool.install', 'tool.update', 'tool.remove', 'tool.default'], locked: undefined,
  })
  return [
    agent('claude', 'Claude Code', '2.3.1', 'ana@exemplo.com'), agent('codex', 'Codex', '0.9.2', deploy ? undefined : 'ana@exemplo.com'), agent('antigravity', 'Antigravity', '1.4.0', deploy ? undefined : 'ana@exemplo.com'),
    tool('github', 'GitHub CLI', 'code', '2.80.0', { from: 'instalador oficial', locked: undefined, actions: updates(true, [deploy ? 'agent.connect' : 'agent.disconnect']), login: { state: deploy ? 'expired' : 'ok', ...(deploy ? {} : { account: 'exemplo', keySavedAt: Date.now() - 9 * 24 * 3_600_000 }), methods: ['account', 'key'] } }),
    tool('gitlab', 'GitLab CLI', 'code', deploy ? null : '1.141.0', deploy ? {} : { from: 'instalador oficial', locked: undefined, actions: updates(true, ['agent.connect', 'agent.disconnect']), login: { state: 'ok', account: 'ana.exemplo', methods: ['account', 'key'], servers: [{ host: 'gitlab.com', state: 'ok', account: 'ana.exemplo' }, { host: 'git.exemplo.com', state: 'expired', keySavedAt: Date.now() - 40 * 24 * 3_600_000 }] } }),
    tool('git', 'Git', 'code', '2.51.0'), tool('docker', 'Docker', 'code', '29.1.0', { usedBy: ['lojamodelo'] }), tool('caddy', 'Caddy', 'code', null), tool('ffmpeg', 'FFmpeg', 'code', null),
    runtime('nodejs', 'Node.js', 'nvm', '24.12.0', [['24.4.0', ['lojamodelo']], ['22.18.0', deploy ? [] : ['Site da loja']]]),
    tool('bun', 'Bun', 'languages', '1.4.0', { from: 'instalador oficial', latest: '1.4.2', usedBy: ['project-otg'], locked: undefined, actions: ['tool.install', 'tool.update'], versions: [{ version: '1.4.0', active: true, from: 'instalador oficial', usedBy: ['project-otg'] }] }),
    deploy ? tool('java', 'Java', 'languages', null) : runtime('java', 'Java', 'SDKMAN', '21.0.13-tem', [['21.0.9-tem', ['Emissor de notas']], ['17.0.15-tem', ['Cadastro antigo', 'Relatórios']], ['25.0.5-tem', []], ['11.0.27', [], 'apt']]),
    tool('go', 'Go', 'languages', deploy ? null : '1.26.0', { usedBy: ['API de preços'], ...(deploy ? {} : { versions: [{ version: '1.26.0', active: true, from: 'apt', usedBy: ['API de preços'] }], actions: ['tool.install'], locked: 'A versão de agora veio com o sistema. Uma nova fica ao lado dela, sem root.' }) }),
    tool('python', 'Python', 'languages', '3.14.0', { versions: [{ version: '3.14.0', active: true, from: 'apt', usedBy: [] }], actions: ['tool.install'], locked: 'A versão de agora veio com o sistema. Uma nova fica ao lado dela, sem root.' }), tool('rust', 'Rust', 'languages', null), tool('ruby', 'Ruby', 'languages', null),
    tool('postgresql', 'PostgreSQL', 'databases', deploy ? '18.1' : null, { usedBy: deploy ? ['lojamodelo'] : [] }), tool('redis', 'Redis', 'databases', null),
  ]
}
const toolsOf = (pc: Pc): Row[] => pc.data.tools ??= tools(pc)
/** A prévia de uma ferramenta, como o servidor a escreve: o nome com a versão, e quem usa. */
export function toolPlan(pc: Pc, op: string, params: Row): Row | undefined {
  if (op === 'agent.connect' && params.method === 'key') return { title: text('Conectar {{name}}', { name: toolsOf(pc).find(item => item.id === params.agent)?.name }), steps: [text('Guardar a chave e conferir')], commands: [] }
  const found = toolsOf(pc).find(item => item.id === (params.tool ?? params.tools?.[0]))
  if (!found) return
  const name = [found.name, params.version].filter(Boolean).join(' '), users = (params.version ? found.versions?.find((item: Row) => item.version === params.version)?.usedBy : found.usedBy) ?? []
  if (op === 'tool.remove') return { title: text('Remover {{name}}', { name }), confirm: name, steps: [text('Remover')], notes: users.length ? [text('Projetos que usam: {{names}}.', { names: users.join(', ') })] : [] }
  if (op === 'tool.default') return { title: text('Usar {{name}} {{version}} como padrão', { name, version: params.version }), steps: [text('Mudar a versão padrão')], notes: [text('Vale para os terminais e as sessões que abrirem depois.')] }
  if (op === 'tool.update') return params.tools.length === 1 ? { title: text('Atualizar {{name}}', { name }) } : { title: text('Atualizar {{count}} ferramentas', { count: params.tools.length }) }
  return { title: text('Instalar {{name}}', { name }) }
}
/** O que muda na máquina depois de uma operação destas abas. */
export function toolEffect(pc: Pc, op: string, params: Row): void {
  const secure = pc.data.secure ??= {}
  if (op === 'updates.install') secure.updated = true
  if (op === 'updates.auto') secure.auto = params.enabled
  if (op === 'ssh.harden') secure.sshKeys = true
  if (op === 'firewall.enable' || op === 'firewall.disable') secure.firewall = op === 'firewall.enable'
  if (op === 'swap.remove') pc.data.load.swap = [0, 0]
  if (op === 'swap.create') pc.data.swapOurs = true
  if (op === 'otg.update') delete pc.data.info.otg
  pc.data.secureAt = Date.now()
  if (!op.startsWith('tool.') && !op.startsWith('agent.')) return
  for (const id of params.tools ?? [params.tool ?? params.agent]) {
    const found = toolsOf(pc).find(item => item.id === id)
    if (!found) continue
    const has = (action: string) => found.actions.includes(action)
    if (found.id === 'gitlab' && op.startsWith('agent.')) {
      const host = params.host ?? 'gitlab.com', others = (found.login?.servers ?? []).filter((item: Row) => item.host !== host)
      const servers = op === 'agent.connect' ? [...others, { host, state: 'ok', account: 'ana.exemplo', ...(params.method === 'key' ? { keySavedAt: Date.now() } : {}) }] : others
      found.login = { ...(servers.find((item: Row) => item.state === 'ok') ?? servers[0] ?? { state: 'missing' }), host: undefined, methods: ['account', 'key'], ...(servers.length ? { servers } : {}) }
      found.actions = updates(true, servers.length ? ['agent.connect', 'agent.disconnect'] : ['agent.connect'])
    } else if (op === 'agent.connect') { found.login = { ...found.login, state: 'ok', account: params.method === 'key' ? undefined : 'ana@exemplo.com', keySavedAt: params.method === 'key' ? Date.now() : undefined }; found.actions = found.actions.map((action: string) => action === 'agent.connect' ? 'agent.disconnect' : action) }
    else if (op === 'agent.disconnect') { found.login = { state: 'missing', methods: found.login.methods }; found.actions = found.actions.map((action: string) => action === 'agent.disconnect' ? 'agent.connect' : action) }
    else if (op === 'tool.update') { const next = found.latest ?? found.version; for (const item of found.versions ?? []) if (item.active) item.version = next; found.version = next }
    else if (op === 'tool.default') { for (const item of found.versions) item.active = item.version === params.version; found.version = params.version }
    else if (op === 'tool.remove' && params.version) { found.versions = found.versions.filter((item: Row) => item.version !== params.version); if (found.version === params.version) { found.version = found.versions[0]?.version; if (found.versions[0]) found.versions[0].active = true } }
    else if (op === 'tool.remove') Object.assign(found, { installed: false, version: undefined, versions: undefined, login: undefined, actions: ['tool.install'] })
    else if (op === 'tool.install') {
      const version = params.version ?? found.latest ?? '1.0.0'
      if (found.group === 'languages') { found.versions = [...found.versions ?? [], { version, active: !found.installed, from: 'mise', usedBy: found.installed ? [] : found.usedBy }]; if (!has('tool.default')) found.actions = ['tool.install', 'tool.update', 'tool.remove', 'tool.default'] } else found.actions = updates(true)
      if (!found.installed) Object.assign(found, { installed: true, version, from: 'mise', locked: undefined })
    }
  }
  pc.hub.publish('tools', {})
}
export const ferramentas: Part = {
  host: {
    'GET tools': ({ pc }) => ({ items: toolsOf(pc) }),
    'GET machine/security': ({ pc }) => security(pc),
    'GET runtime': ({ pc }) => pc.runtime,
    'POST runtime': ({ pc, body }) => runtime(pc, body),
    'GET dns': ({ pc }) => pc.dns,
    'POST dns': ({ pc, body }) => dns(pc, body),
  },
  control: {
    // {pc, change}: muda o que a máquina informa em runtime, como tunnelConfigured; e o que ela confere em segurança: updated, auto, sshKeys, firewall, reboot, blind.
    runtime: (body, pc) => { Object.assign(pc.runtime, body.change) },
    security: (body, pc) => { pc.data.secure = { ...pc.data.secure, ...body.change } },
    // {pc, change}: quem ela diz ser: {otg: {version, protocol, latest}} faz aparecer uma versão nova do OTG.
    info: (body, pc) => { Object.assign(pc.data.info, body.change) },
    // {pc}: a pessoa entrou no endereço que a tarefa mostrou, e ela segue.
    entered: (_, pc) => { for (const task of pc.data.tasks ?? []) if (task.asks?.kind === 'link') task.state = 'running' },
    // {pc, items}: o que a máquina diz ter instalado.
    tools: (body, pc) => { pc.data.tools = body.items; pc.hub.publish('tools', {}) },
  },
}
