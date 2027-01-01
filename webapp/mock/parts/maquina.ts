// Máquina: quem é, medidas, avisos, o que está no ar, logs, histórico, operações e tarefas.
import { driveEffect, drivePlan } from './drive'
import { HISTORY, OPERATIONS, type Consumer, type MachineAlert, type MachineInfo, type Metrics, type OpId, type Task, type Text, type Unit } from '../../../shared/contract.ts'
import { Fail, isOld, Reply, sleep, STEP, world, type Part, type Pc } from '../core'
import type { Row } from '../data'
import { capsOn, mayReach, person } from './contas'
import { toolEffect, toolPlan } from './ferramentas'
import { alwaysEffect, alwaysPlan, prepareStop } from './sempre'

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, GB = 1024 ** 3, MB = 1024 ** 2
const known = <T>(value: T) => ({ value, at: Date.now() })
const text = (value: string, params?: Text['params']): Text => ({ text: value, ...(params ? { params } : {}) })

export function infoOf(pc: Pc): MachineInfo {
  const ready = { ready: true }, own = pc.data.info ?? {}
  const locked = (name: string) => (pc.data.locks ?? []).includes(name) ? { ready: false, reason: 'Travado no host.json desta máquina.' } : ready
  return {
    id: pc.id, name: pc.data.machine.name, role: 'dev', os: { id: 'linux', name: 'Linux', arch: 'x86_64' }, otg: isOld(pc) ? { version: '0.3.1', protocol: 2, latest: '0.4.0' } : { version: '0.4.0', teams: 1, protocol: 3 }, limits: { load: [1, 2], ram: [80, 90], swap: [50, 80], disk: [80, 90] }, ...own,
    features: { metrics: ready, docker: ready, services: ready, caddy: ready, updates: ready, ops: locked('ops'), inspect: ready, admin: own.role === 'deploy' ? ready : { ready: false, reason: 'Falta o ajudante com root nesta máquina.' }, terminal: locked('terminal'), desktop: locked('desktop'), devices: { ready: false, reason: 'Travado no host.json desta máquina.' }, gitlab: own.role === 'deploy' ? { ready: false, reason: 'Esta máquina não tem conta do GitLab. Entre em Ajustes, Contas e Drive.' } : ready, dependencies: ready },
  }
}
/** O sobe e desce de cada medida: uma onda lenta, para a tela ter movimento e o teste ter um valor esperado. */
const sway = (value: number, by: number, seconds: number) => value + Math.sin(Date.now() / 1000 / seconds) * by
export function metricsOf(pc: Pc, last = false): Metrics {
  const own = pc.data.load as { load: number; cpu: number; ram: [number, number]; swap: [number, number]; disks: [string, number, number][]; net: [number, number] }
  const cores = pc.data.info.cores as number
  const net = { down: Math.round(sway(own.net[0], own.net[0] * 0.3, 7)), up: Math.round(sway(own.net[1], own.net[1] * 0.3, 5)) }
  return {
    at: Date.now(), load: known({ one: Number(sway(own.load, own.load * 0.05, 11).toFixed(2)), five: own.load, cores }), cpu: known(Math.round(sway(own.cpu, 3, 6))),
    ram: known({ used: Math.round(sway(own.ram[0], 0.08, 13) * GB), total: own.ram[1] * GB }), swap: known({ used: own.swap[0] * GB, total: own.swap[1] * GB }),
    disks: known(own.disks.map(([mount, used, total]) => ({ mount, used: used * GB, total: total * GB }))),
    net: known({ ...net, ...(last ? { last: Array.from({ length: 60 }, (_, i): [number, number] => [Math.round(own.net[0] * (1 + Math.sin(i / 4) / 3)), Math.round(own.net[1] * (1 + Math.cos(i / 5) / 3))]) } : {}) }),
  }
}
export const alertsOf = (pc: Pc): MachineAlert[] => pc.data.alerts ?? []
export const unitsOf = (pc: Pc): Unit[] => (pc.data.units ?? []) as Unit[]
const unit = (pc: Pc, id: string) => { const found = unitsOf(pc).find(item => item.id === id); if (!found || !mayReach(pc.id, { project: found.project })) throw new Fail(404, 'Isso não está mais nesta máquina.'); return found }
const tasksOf = (pc: Pc): Row[] => pc.data.tasks ??= []
const task = (pc: Pc, id: string) => { const found = tasksOf(pc).find(item => item.id === id); if (!found) throw new Fail(404, 'Tarefa não encontrada.'); return found }
const bare = ({ output: _output, ...rest }: Row): Row => rest
const tell = (pc: Pc, item: Row) => pc.hub.publish('task', { task: bare(item) })

/** Quem usa a memória ou o processador agora. O que é de projeto fora do alcance vira uma entrada só, "Outros". */
function consumers(pc: Pc, of: string): Consumer[] {
  const net = pc.data.load.net[0] + pc.data.load.net[1], list = (pc.data.consumers ?? []) as Consumer[]
  const all = list.map((item, i): Consumer => ({ ...item, net: Math.round(net * (item.kind === 'project' ? 0.5 : 0.1) / (i + 1)) }))
  const key = of === 'cpu' ? 'cpu' as const : of === 'net' ? 'net' as const : 'ram' as const
  return all.sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0))
}
const SPAN: Record<string, number> = { '1h': HOUR, '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '1y': 365 * DAY }
function history(pc: Pc, url: URL): Row {
  const series = url.searchParams.get('series') ?? '', range = url.searchParams.get('range') ?? '', project = url.searchParams.get('project')
  const allowed = HISTORY[project ? 'project' : 'machine']
  if (!(allowed.series as readonly string[]).includes(series) || !(allowed.ranges as readonly string[]).includes(range)) throw new Fail(400, 'Série ou janela desconhecida.')
  const own = pc.data.load, span = SPAN[range]!, stepMs = span / 96, since = Date.now() - span
  const usage = (pc.data.infos ?? []).find((item: Row) => item.id === project)?.usage
  if (project && !usage) throw new Fail(404, 'Projeto não encontrado nesta máquina.')
  const limit = project ? undefined : series === 'ram' ? own.ram[1] * GB : series === 'swap' ? own.swap[1] * GB : series === 'load' ? pc.data.info.cores : series === 'cpu' || series === 'disk' ? 100 : undefined
  const base = usage ? usage.cpu.value === undefined && series === 'cpu' ? 0 : series === 'cpu' ? usage.cpu.value : series === 'ram' ? usage.ram.value?.used ?? 0 : series === 'disk' ? usage.disk.value?.total ?? 0 : series === 'net.down' ? usage.net.value?.down ?? 0 : usage.net.value?.up ?? 0 : series === 'ram' ? own.ram[0] * GB : series === 'swap' ? own.swap[0] * GB : series === 'disk' ? own.disks[0][1] / own.disks[0][2] * 100 : series === 'net.down' ? own.net[0] : series === 'net.up' ? own.net[1] : series === 'load' ? own.load : own.cpu
  // Um buraco no meio (a máquina ficou desligada) e, em 1 ano, só os dois últimos meses: antes disso não havia OTG.
  const measured = (i: number) => range === '1y' ? i >= 80 : range === '1h' || i < 34 || i > 38
  const points = Array.from({ length: 96 }, (_, i): [number, number, number] => { const value = base * (series === 'disk' ? 1 - (95 - i) * 0.0012 : 1 + Math.sin(i / 7) * 0.12 + Math.cos(i / 3) * 0.04); return [Math.round(since + i * stepMs), Number(value.toFixed(2)), Number(Math.min(limit ?? Infinity, value * (series === 'disk' ? 1.001 : 1.1)).toFixed(2))] }).filter((_, i) => measured(i))
  return { series, range, ...(project ? { project } : {}), stepMs, since, ...(limit ? { limit } : {}), points, marks: range === '1h' || project ? [] : [{ at: Math.round(since + span * 0.6), what: text('Reiniciar {{name}}', { name: 'caddy' }) }] }
}

// ---------- operações: prévia, confirmação e tarefa ----------
const plans = new Map<string, Row>()
/** O prazo de quem mexe no firewall ou no ssh; o controle "keep" encurta. */
let keepMs = MIN
/** Como no servidor: a mudança que volta termina em falha, com o motivo. Cancelada é só a tarefa que alguém parou. */
const undone = (item: Row, why: string) => { Object.assign(item, { state: 'failed', endedAt: Date.now(), error: text(why) }); if (item.steps.length) item.steps.at(-1).state = 'failed'; delete item.asks }
const SAFE = [text('Guardar as regras de agora e agendar a volta em 60 s'), text('Confirmar que você ainda alcança a máquina')]
/** O título e os passos do servidor, para as operações que não mostram mais do que isso. */
const plain = (op: OpId, params: Row): { title: Text; steps: Text[] } => {
  switch (op) {
    case 'firewall.disable': return { title: text('Desligar o firewall'), steps: SAFE }
    case 'ssh.harden': return { title: text('Aceitar só chave no ssh'), steps: [text('Guardar a configuração de agora, agendar a volta em 60 s e recarregar o ssh'), SAFE[1]!] }
    case 'updates.install': return { title: text(params.only === 'security' ? 'Instalar as atualizações de segurança' : 'Instalar todas as atualizações'), steps: [text('Baixar e instalar as atualizações')] }
    case 'updates.auto': return { title: text(params.enabled ? 'Ligar as atualizações automáticas de segurança' : 'Desligar as atualizações automáticas'), steps: [text('Mudar a configuração do sistema')] }
    case 'swap.remove': return { title: text('Remover o swap'), steps: [text('Desligar o swap e apagar o arquivo')] }
    case 'space.free': return { title: text('Liberar espaço no disco'), steps: [text(params.what?.includes('docker-cache') ? 'Apagar o cache de construção do Docker' : 'Apagar as imagens que nenhum contêiner usa')] }
    case 'otg.update': return { title: text('Atualizar o OTG para {{version}}', { version: params.version ?? '0.4.0' }), steps: [text('Guardar uma cópia, trocar a versão e conferir')] }
    case 'agent.disconnect': return { title: text('Sair da conta de {{name}}', { name: params.agent }), steps: [text('Sair da conta e apagar a chave guardada')] }
    case 'desktop.remove': return { title: text('Remover a área de trabalho'), steps: [text('Desligar a tela'), text('Remover só o que o OTG instalou')] }
    case 'machine.user': return { title: text('Criar o usuário {{login}} nesta máquina', { login: params.login }), steps: [text('Criar o usuário e instalar um OTG só dele, como {{machine}}', { machine: params.machine ?? params.login })] }
    default: return { title: text('Instalar {{name}}', { name: params.name ?? params.tool ?? op }), steps: [text('Baixar e instalar o pacote')] }
  }
}
/** O que cada operação diz que vai fazer. As que não estão aqui ficam com o título e os passos de "plain". */
function preview(pc: Pc, op: OpId, params: Row): Row {
  const name = String(params.unit ?? params.tool ?? params.name ?? params.login ?? '').replace(/^[a-z]+:/, '')
  const base = { ...plain(op, params), commands: ['otg-admin ' + op + (name ? ' ' + name : '')], effects: { down: [] as string[], sessions: [] as Row[], notes: [] as Text[] } as Row }
  if (op === 'swap.create') return { ...base, title: text('Criar {{size}} MB de swap', { size: params.sizeMb }), steps: [text('Criar o arquivo, ligar o swap e manter depois de reiniciar')], commands: ['fallocate -l ' + params.sizeMb + 'M /swapfile', 'chmod 600 /swapfile', 'mkswap /swapfile', 'swapon /swapfile'], effects: { ...base.effects, diskBytes: params.sizeMb * MB } }
  if (op === 'unit.stop' || op === 'unit.restart' || op === 'unit.start') {
    const target = unit(pc, params.unit), project = pc.data.projects.find((item: Row) => item.id === target.project)?.name
    return { ...base, title: text(op === 'unit.stop' ? 'Parar {{name}}' : op === 'unit.start' ? 'Subir {{name}}' : 'Reiniciar {{name}}', { name: target.name }), steps: [text(op === 'unit.stop' ? 'Parar o serviço' : op === 'unit.start' ? 'Subir o serviço' : 'Parar e subir de novo')], commands: ['docker ' + op.slice(5) + ' ' + target.name], effects: { ...base.effects, down: op === 'unit.start' || !project ? [] : [project], ...(op === 'unit.restart' ? { downtimeSec: 8 } : {}) } }
  }
  if (op === 'machine.reboot') return { ...base, title: text('Reiniciar {{name}}', { name: pc.data.machine.name }), steps: [...(params.when === 'idle' ? [text('Esperar as sessões e as tarefas terminarem, até 6 h')] : []), text('Reiniciar a máquina'), text('Esperar o OTG voltar')], commands: ['systemctl reboot'], effects: { ...base.effects, down: (pc.data.infos ?? []).filter((item: Row) => item.state !== 'stopped').map((item: Row) => item.name), sessions: params.when === 'idle' ? [] : pc.data.sessions.filter((item: Row) => item.situation === 'working').map((item: Row) => ({ id: item.id, title: item.title })), downtimeSec: 90 } }
  if (op === 'firewall.enable') return { ...base, title: text('Ligar o firewall'), steps: SAFE, effects: { ...base.effects, ports: [{ port: '22/tcp', process: 'sshd', allowed: true }, { port: '3389/tcp', process: 'xrdp', allowed: (params.ports ?? []).includes('3389/tcp') }, { port: '8080/tcp', process: 'precos-api', allowed: (params.ports ?? []).includes('8080/tcp') }, { port: '443/tcp', process: 'caddy', docker: true, allowed: true }, { port: '5432/tcp', process: 'postgres', docker: true, allowed: false }], notes: [text('Volta sozinho em 60 s se ninguém confirmar.')] } }
  const { notes = [], ...own } = toolPlan(pc, op, params) ?? {}
  if (op.startsWith('tool.')) return { ...base, ...own, effects: { ...base.effects, notes, ...(op === 'tool.remove' || op === 'tool.default' ? {} : { downloadBytes: 84 * MB }) } }
  if (own.title) return { ...base, ...own }
  const always = alwaysPlan(pc, op, params)
  if (always) return { ...base, ...always }
  const moved = drivePlan(pc, op, params)
  if (moved) return { ...base, ...moved, effects: { ...base.effects, ...moved.effects } }
  if (op === 'agent.connect') return { ...base, title: text('Conectar {{name}}', { name: params.agent }), steps: [text('Pedir o endereço e esperar você entrar'), text('Conferir a conta')] }
  if (op === 'desktop.install') return { ...base, title: text('Instalar a área de trabalho'), steps: [text('Baixar e instalar o TigerVNC e o XFCE')], effects: { ...base.effects, downloadBytes: 540 * MB, diskBytes: 1.6 * GB } }
  return base
}
function ops(pc: Pc, body: Row): Row | Reply {
  if (body.action === 'plan') {
    const rule = OPERATIONS[body.op as OpId]
    if (!rule) throw new Fail(400, 'Operação desconhecida.')
    if (!capsOn(pc.id).includes(rule.can)) throw new Fail(403, 'Seu acesso não permite isto. Peça a um administrador.', { capability: rule.can })
    const found = preview(pc, body.op, body.params ?? {})
    const blocked = (pc.data.locks ?? []).includes('ops') ? text('Travado no host.json desta máquina.') : rule.root && !infoOf(pc).features.admin.ready ? text('Falta o ajudante com root. Rode os comandos no terminal da máquina.') : undefined
    const plan = { id: 'pl-' + crypto.randomUUID().slice(0, 8), op: body.op, params: body.params ?? {}, machine: pc.id, expiresAt: Date.now() + 5 * MIN, ...found, effects: { ...found.effects, total: { projects: found.effects.down.length, sessions: found.effects.sessions.length } }, ...(rule.level === 3 ? { confirm: found.confirm ?? pc.data.machine.name } : {}), ...(blocked ? { blocked } : {}) }
    plans.set(plan.id, plan)
    return plan
  }
  const plan = plans.get(body.plan)
  if (!plan || plan.expiresAt < Date.now()) throw new Fail(409, 'Esta prévia venceu ou já foi usada. Peça outra.')
  if (plan.blocked) throw new Fail(409, plan.blocked.text)
  if (plan.confirm && body.confirm !== plan.confirm) throw new Fail(400, 'O nome digitado não é o do alvo. Nada foi feito.')
  plans.delete(plan.id)
  const item: Row = { id: 't-' + crypto.randomUUID().slice(0, 8), op: plan.op, machine: pc.id, owner: person().id, title: plan.title, state: 'running', startedAt: Date.now(), output: '', steps: plan.steps.map((what: Text) => ({ what, state: 'pending' })) }
  tasksOf(pc).unshift(item)
  void work(pc, item, OPERATIONS[plan.op as OpId].reverts === true, () => effect(pc, plan))
  return new Reply(202, bare(item))
}
/** O que a operação deixa mudado, para a tela mostrar o depois: a unidade para ou volta, o aviso do swap some, o espaço cai. */
function effect(pc: Pc, { op, params }: Row) {
  toolEffect(pc, op, params)
  alwaysEffect(pc, op, params)
  driveEffect(pc, op, params)
  if (['unit.start', 'unit.stop', 'unit.restart'].includes(op)) { const found = unitsOf(pc).find(item => item.id === params.unit); if (found) { const stopped = op === 'unit.stop'; Object.assign(found, { state: stopped ? 'stopped' : 'running', since: Date.now(), ...(stopped ? { cpu: null, ram: null } : {}), actions: stopped ? ['logs', 'start'] : ['logs', 'stop', 'restart'] }); pc.hub.publish('machine.units', { units: unitsOf(pc) }) } }
  if (op === 'swap.create') { pc.data.load.swap = [0, params.sizeMb / 1024]; pc.data.alerts = alertsOf(pc).filter(item => item.id !== 'swap'); pc.hub.publish('machine.alerts', { alerts: pc.data.alerts }) }
  if (op === 'space.free') for (const item of pc.data.space ?? []) if (params.what.includes(item.id)) Object.assign(item, { bytes: item.bytes - item.freeable, freeable: 0 })
}
async function work(pc: Pc, item: Row, reverts: boolean, after = () => {}) {
  const say = (line: string) => { item.output += line + '\n'; pc.hub.publish('task.output', { id: item.id, text: line + '\n' }) }
  const wait = async (asks: Row) => { Object.assign(item, { state: 'waiting', asks }); tell(pc, item); while (item.state === 'waiting' && !(asks.until < Date.now())) await sleep(100); if (item.state === 'waiting') undone(item, 'Ninguém confirmou em 60 s. A máquina voltou como estava.'); delete item.asks; tell(pc, item) }
  for (const [at, step] of item.steps.entries()) {
    if (item.state !== 'running') return
    step.state = 'running'; tell(pc, item)
    say('> ' + step.what.text)
    await sleep(STEP * 12)
    if (item.op === 'agent.connect' && at === 0 && item.steps.length > 1) await wait(['claude', 'antigravity'].includes(item.title.params?.name)
      ? { kind: 'input', label: { text: 'Abra {{url}} em qualquer aparelho, entre na conta e cole aqui o código que aparecer.', params: { url: 'https://exemplo.com/entrar?code=true' } } }
      : item.title.params?.name === 'codex' ? { kind: 'input', label: { text: 'Abra {{url}}, entre na conta e cole aqui o endereço da página que não abriu no fim.', params: { url: 'https://exemplo.com/oauth?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&state=e1' } } }
      : { kind: 'link', url: 'https://exemplo.com/entrar', code: 'ABCD-1234' })
    if (item.state === 'cancelled') return
    step.state = 'done'
  }
  if (reverts) await wait({ kind: 'keep', until: Date.now() + keepMs })
  if (item.state !== 'running') return
  after()
  Object.assign(item, { state: 'done', endedAt: Date.now() }); say('pronto'); tell(pc, item)
}
/** Uma tarefa que não vem de uma operação: clonar um projeto, rodar os testes. */
export function startTask(pc: Pc, op: Task['op'], title: Text, steps: Text[], after?: (item: Row) => void): Row {
  const item: Row = { id: 't-' + crypto.randomUUID().slice(0, 8), op, machine: pc.id, owner: person().id, title, state: 'running', startedAt: Date.now(), output: '', steps: steps.map(what => ({ what, state: 'pending' })) }
  tasksOf(pc).unshift(item)
  void work(pc, item, false, () => after?.(item))
  return bare(item)
}

export const maquina: Part = {
  host: {
    'GET machine': ({ pc }) => ({ machine: infoOf(pc), metrics: metricsOf(pc, true), alerts: alertsOf(pc) }),
    'GET machine/history': ({ pc, url }) => history(pc, url),
    'GET machine/consumers': ({ pc, url }) => ({ items: consumers(pc, url.searchParams.get('of') ?? 'ram') }),
    'GET machine/space': ({ pc }) => ({ measuredAt: pc.data.spaceAt ?? Date.now() - 20 * MIN, items: pc.data.space ?? [] }),
    'GET machine/units': ({ pc }) => ({ items: unitsOf(pc).filter(item => mayReach(pc.id, { project: item.project })) }),
    'GET machine/logs': ({ pc, url }) => {
      const found = unit(pc, url.searchParams.get('unit') ?? ''), total = Math.floor(Date.now() / 3000)
      // Uma linha a cada 3 s; o cursor é o número da última. Sem ele vão as 40 mais novas.
      const from = Number(url.searchParams.get('cursor') ?? total - 40)
      const lines = Array.from({ length: Math.min(500, Math.max(0, total - from)) }, (_, n) => { const i = from + n + 1; return { at: i * 3000, text: i % 7 === 3 ? 'WARN resposta em ' + (400 + i % 40) + ' ms' : 'GET /' + (i % 3 ? 'produtos' : '') + ' 200 ' + (8 + i % 5) + ' ms' } })
      return { unit: found.id, lines, cursor: String(total) }
    },
    'POST machine': ({ pc, body }) => {
      if (body.action === 'prepare-stop' || body.action === 'cancel-stop') return prepareStop(body.action === 'cancel-stop')
      if (body.action === 'dismiss-alert') { pc.data.alerts = alertsOf(pc).filter(item => item.id !== body.id); pc.hub.publish('machine.alerts', { alerts: pc.data.alerts }) }
      if (body.action === 'measure-space') pc.data.spaceAt = Date.now()
      if (body.action === 'configure') { const { name, ...change } = body; delete change.action; if (change.limits) change.limits = { ...infoOf(pc).limits, ...change.limits }; Object.assign(pc.data.info, change); if (name) pc.data.machine.name = name; pc.hub.publish('machine', { machine: infoOf(pc) }) }
      return { machine: infoOf(pc) }
    },
    'POST ops': ({ pc, body }) => ops(pc, body),
    'GET tasks': ({ pc }) => ({ items: tasksOf(pc).map(bare) }),
    'GET tasks/:id': ({ pc, id }) => task(pc, id),
    'POST tasks/:id': ({ pc, id, body }) => {
      const item = task(pc, id)
      if (item.state !== 'running' && item.state !== 'waiting') throw new Fail(409, 'Esta tarefa já terminou.')
      if (body.action === 'undo' || (body.action === 'cancel' && item.asks?.kind === 'keep')) undone(item, 'Desfeito a pedido. A máquina voltou como estava.')
      else if (body.action === 'cancel') Object.assign(item, { state: 'cancelled', endedAt: Date.now() })
      else item.state = 'running'
      tell(pc, item)
      return bare(item)
    },
  },
  control: {
    // {pc, alerts}, {pc, locks: ['ops']}: o que a máquina avisa e o que está travado no host.json dela.
    alerts: (body, pc) => { pc.data.alerts = body.alerts; pc.hub.publish('machine.alerts', { alerts: body.alerts }) },
    locks: (body, pc) => { pc.data.locks = body.locks },
    // {pc, task}: uma tarefa pronta, no estado que o teste quer ver.
    task: (body, pc) => { const item = { machine: pc.id, owner: world.me, startedAt: Date.now(), output: '', steps: [], ...body.task }; tasksOf(pc).unshift(item); tell(pc, item) },
    // {pc, ms}: quanto dura a contagem de quem mexe no firewall.
    keep: body => { keepMs = body.ms },
    online: (body, pc) => { pc.online = body.online; if (!body.online) pc.hub.drop(); for (const seen of watchers) seen(pc) },
  },
  reset() { plans.clear(); keepMs = MIN },
}
/** Quem precisa saber que uma máquina caiu ou voltou: os cards dela mudam de estado. */
const watchers: ((pc: Pc) => void)[] = []
export const onPower = (watch: (pc: Pc) => void) => { watchers.push(watch) }
