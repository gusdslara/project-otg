// Nuvem: as contas dos provedores, o vínculo e ligar, parar e reiniciar por eles. Começa sem conta nenhuma, como numa instalação nova.
// POST /__mock/nuvem monta cada situação; com hold, a ação só anda quando /__mock/nuvemPasso manda, e o teste não depende de relógio.
import type { CloudAccount, CloudAccountInput, CloudAbility, CloudEvent, CloudFound, CloudInstance, CloudLinkInput, CloudLog, CloudProvider, CloudReport, CloudSnapshot } from '../../../shared/cloud.ts'
import type { Machine, Text } from '../../../shared/contract.ts'
import type { PowerAction, PowerEntry, PowerPlan, PowerView } from '../../../shared/power.ts'
import type { WorkReport } from '../../../shared/work.ts'
import { Fail, Reply, world, type Ask, type Part, type Pc } from '../core'
import type { Row } from '../data'
import { capsOn, person } from './contas'
import { infoOf } from './maquina'
import { painel } from './painel'
import { sempre } from './sempre'

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
const text = (value: string, params?: Record<string, string | number>): Text => ({ text: value, ...(params ? { params } : {}) })
const facts: Partial<Record<CloudProvider, { name: string; field: string; region: string; size: string; ref(at: number): string; billing: PowerView['billing']; ipFixed?: boolean; snapshots: 'none' | 'single' | 'many'; console: 'none' | 'live-only' | 'kept'; note: string }>> = {
  hostinger: { name: 'Hostinger', field: 'token', region: 'Campinas', size: 'KVM 4', ref: at => String(1_000_100 + at), billing: 'continues', snapshots: 'single', console: 'none', note: 'Parar não reduz a conta: a Hostinger cobra o plano inteiro.' },
  magalu: { name: 'Magalu Cloud', field: 'key', region: 'br-se1', size: 'BV4-8-100', ref: at => 'br-se1/11111111-1111-4111-8111-11111111110' + at, billing: 'partly', snapshots: 'many', console: 'live-only', note: 'Hoje a Magalu não cobra a máquina desligada. Volumes extras continuam sendo cobrados. A regra pode mudar.' },
  'aws-ec2': { name: 'Amazon EC2', field: 'accessKeyId', region: 'sa-east-1', size: 't3.small', ref: at => 'sa-east-1/i-0000000000000000' + at, billing: 'partly', ipFixed: false, snapshots: 'none', console: 'kept', note: 'A máquina deixa de ser cobrada. Discos e IP fixo continuam.' },
  'aws-lightsail': { name: 'Amazon Lightsail', field: 'accessKeyId', region: 'us-east-1', size: 'small_3_0', ref: at => 'us-east-1/exemplo-' + at, billing: 'continues', snapshots: 'none', console: 'none', note: 'Parar não reduz a conta: a Amazon cobra o plano inteiro até a máquina ser apagada.' },
  azure: { name: 'Microsoft Azure', field: 'secret', region: 'brazilsouth', size: 'Standard_B2s', ref: at => 'rg-otg/exemplo-' + at, billing: 'partly', ipFixed: true, snapshots: 'none', console: 'live-only', note: 'Vamos parar e liberar a máquina: a computação deixa de ser cobrada. Discos e IP fixo continuam.' },
  google: { name: 'Google Cloud', field: 'file', region: 'southamerica-east1', size: 'e2-small', ref: at => 'exemplo-projeto/southamerica-east1-b/exemplo-' + at, billing: 'partly', snapshots: 'none', console: 'live-only', note: 'A máquina deixa de ser cobrada. Discos e IP fixo continuam.' },
}
type Flow = NonNullable<PowerView['flow']>
interface Linked { account: string; instance: CloudInstance; startedAt: number | null }
const empty = () => ({
  accounts: [] as CloudAccount[], instances: new Map<string, CloudInstance[]>(), links: new Map<string, Linked>(), flows: new Map<string, Flow>(), stoppedBy: new Map<string, PowerView['stoppedBy']>(),
  actions: new Map<string, PowerEntry[]>(), plans: new Map<string, PowerPlan>(), copies: new Map<string, CloudSnapshot[]>(), production: new Set<string>(), problem: new Map<string, Text>(),
  panel: { asked: true, moved: false, where: [] as string[], needs: [] as string[] }, hold: false,
})
let cloud = empty()

const NO_LINK = 'Conecte o provedor desta máquina para ligar e parar por aqui.', NOT_THE_NAME = 'O nome digitado não é o do alvo. Nada foi feito.', BUSY = 'Outra ação desta máquina ainda está em curso.'
const HERE = 'O painel roda nesta máquina. Parada, ninguém a liga de volta por aqui.', NEEDED = 'O painel depende desta máquina. Sem ela, ele sai do ar.', ASK = 'Antes, diga em que máquina o painel roda. A pergunta está em Ajustes da máquina, na parte Provedor.'
const nameOf = (id: string) => (world.pcs.get(id)?.data.machine.name ?? world.waiting.find(item => item.id === id)?.name ?? id) as string
const accountOf = (id: string) => { const found = cloud.accounts.find(item => item.id === id); if (!found) throw new Fail(404, 'Esta conta não está mais conectada.'); return found }
const pcOf = (id: string) => { const pc = world.pcs.get(id); if (!pc || !capsOn(id).length) throw new Fail(404, 'Máquina indisponível.'); return pc }
const isProduction = (id: string) => cloud.production.has(id) || world.pcs.get(id)?.data.info?.role === 'deploy'
const moving = (id: string) => { const flow = cloud.flows.get(id); return flow && flow.step !== 'refused' && flow.step !== 'late' ? flow : undefined }

function machinesOf(provider: CloudProvider): CloudInstance[] {
  const { region, size, ref, ipFixed } = facts[provider]!
  const one = (at: number, name: string, ip: string, more: Partial<CloudInstance> = {}): CloudInstance => ({ provider, ref: ref(at), uid: 'uid-' + provider + '-' + at, name, region, size, state: 'running', busy: false, publicIps: [ip], privateIps: ['192.0.2.1' + at], ...(ipFixed === undefined ? {} : { ipFixed }), guards: [], ...more })
  return [one(1, 'vps-deploy', '203.0.113.10'), one(2, 'vps-dev', '203.0.113.20'), one(3, 'vps-antiga', '203.0.113.30', { state: 'stopped' })]
}
function addAccount(input: Pick<CloudAccountInput, 'provider' | 'name' | 'expiresAt'>, tail: string): CloudAccount {
  const fact = facts[input.provider]
  if (!fact) throw new Fail(400, 'O OTG ainda não se conecta a este provedor.')
  const all = (value: boolean | 'unknown') => Object.fromEntries((['view', 'start', 'stop', 'restart', 'console', 'cost'] as CloudAbility[]).map(key => [key, key === 'view' ? true : key === 'cost' ? false : value])) as CloudAccount['can']
  const account: CloudAccount = { id: 'nuvem-' + (cloud.accounts.length + 1), provider: input.provider, name: input.name || fact.name, tail, savedAt: Date.now(), expiresAt: input.expiresAt ?? null, state: 'ok', can: all(input.provider === 'aws-ec2' ? 'unknown' : true), machines: [] }
  cloud.accounts.push(account)
  cloud.instances.set(account.id, machinesOf(input.provider))
  return account
}
/** A chave que tem "recusada" no meio é a que o provedor não aceita. */
function tailOf(provider: CloudProvider, secret: Row): string {
  const value = String(secret?.[facts[provider]!.field] ?? '')
  if (provider === 'google') { try { const { private_key_id: id, type } = JSON.parse(value) as Row; if (type === 'service_account' && id) return String(id).slice(-4) } catch { /* Não é o arquivo. */ } throw new Fail(400, 'Confira a chave: ela não tem o formato que este provedor usa.', { field: 'file' }) }
  if (value.length < 16) throw new Fail(400, 'Confira a chave: ela não tem o formato que este provedor usa.')
  if (/recusada/i.test(value)) throw new Fail(409, 'O provedor recusou a chave desta conta. Troque a chave em Provedor.')
  return value.slice(-4)
}
const told = (account: CloudAccount): CloudAccount => ({ ...account, machines: [...cloud.links].filter(([, link]) => link.account === account.id).map(([machine]) => machine) })

// ---------- o que a máquina mostra ----------

const shut = { ready: false, reason: null }, ready = (why?: string) => why ? { ready: false, reason: why } : { ready: true }
const CLOSED: PowerView['can'] = { start: shut, stop: shut, restart: shut, log: shut }
function fixed(id: string): string | undefined { return cloud.panel.where.includes(id) ? HERE : cloud.panel.needs.includes(id) ? NEEDED : cloud.panel.asked ? ASK : undefined }
function powerOf(id: string): PowerView {
  const pc = world.pcs.get(id), caps = capsOn(id), link = cloud.links.get(id), flow = cloud.flows.get(id), online = pc?.online === true
  const state = link ? online && !flow ? 'running' : link.instance.state : online ? 'running' : 'unknown', base: PowerView = { state, at: Date.now(), can: CLOSED, billing: 'unknown', ip: 'unknown', ...(flow ? { flow } : {}) }
  if (!caps.includes('machines.view')) return flow ? { ...base, flow: { action: flow.action, step: flow.step, since: flow.since } } : base
  if (!link) return base
  const account = accountOf(link.account), { billing } = facts[link.instance.provider]!, off = state !== 'running' && state !== 'starting' && state !== 'stopping', busy = moving(id) ? BUSY : undefined
  const dead = account.state === 'expired' ? 'A chave desta conta venceu. Sem ela a máquina não liga de volta por aqui.' : account.state === 'refused' ? 'O provedor recusou a chave desta conta. Troque-a em Provedor.' : undefined
  const log = caps.includes('machines.manage') ? { ready: true } : shut, already = off ? 'A máquina já está parada.' : undefined, billed = state === 'stopped-billed'
  return {
    ...base, provider: link.instance.provider, billing, ip: link.instance.ipFixed === undefined ? 'unknown' : link.instance.ipFixed ? 'keeps' : 'changes',
    can: caps.includes('machines.power') ? { start: ready(dead ?? (moving(id)?.action === 'start' ? BUSY : !moving(id) && state === 'running' ? 'A máquina já está ligada.' : undefined)), stop: ready(fixed(id) ?? dead ?? busy ?? (billed ? undefined : already)), restart: ready((online && infoOf(pc!).features.admin.ready ? undefined : fixed(id) ?? dead) ?? busy ?? already), log } : { ...CLOSED, log },
    ...(off && !moving(id) ? { stoppedBy: cloud.stoppedBy.get(id) ?? { kind: 'outside', at: Date.now() - 10 * MIN } } : {}),
  }
}
function reportOf(id: string): CloudReport {
  const pc = pcOf(id), link = cloud.links.get(id), manages = capsOn(id).includes('machines.manage'), { asked, moved, where, needs } = cloud.panel, problem = cloud.problem.get(id)
  const base: CloudReport = { power: powerOf(id), rule: null, busy: [], actions: cloud.actions.get(id) ?? [], production: isProduction(id), panel: { here: where.includes(id), needed: needs.includes(id), asked, moved, where: manages ? where : [], needs: manages ? needs : [] } }
  if (!link) return base
  const { instance } = link, account = accountOf(link.account), { snapshots, console } = facts[instance.provider]!, silent = !pc.online && instance.state === 'running' && !moving(id), at = Date.now() - 2 * MIN
  // Como o intermediador: quem só vê a máquina recebe o provedor e o estado, e nada da conta.
  if (!capsOn(id).includes('machines.power')) return { ...base, ...(silent ? { measured: { at, cpu: { value: 96, at } } } : {}), link: { provider: instance.provider } }
  return {
    ...base, ...(problem ? { problem } : {}), ...(silent ? { measured: { at, cpu: { value: 96, at }, ram: { value: { used: 7.6 * 1024 ** 3, total: 8 * 1024 ** 3 }, at } } } : {}),
    link: { provider: instance.provider, name: instance.name, region: instance.region, ip: instance.publicIps[0] ?? null, size: instance.size, ref: instance.ref, uid: instance.uid, account: manages ? account.id : null, accountName: account.name, accountState: account.state, expiresAt: account.expiresAt, confirmed: true, startedAt: link.startedAt, snapshots, console },
  }
}

// ---------- ligar, parar e reiniciar ----------

const STEPS: Record<PowerAction, Flow['step'][]> = { start: ['asked', 'machine', 'otg'], stop: ['preparing', 'asked', 'machine'], restart: ['preparing', 'asked', 'machine', 'otg'] }
const setOnline = (pc: Pc, online: boolean) => { if (pc.online === online) return; pc.online = online; if (!online) pc.hub.drop() }
/** Um passo adiante; depois do último, a ação termina e a máquina fica como foi pedido. */
function advance(id: string): void {
  const flow = cloud.flows.get(id), link = cloud.links.get(id), pc = world.pcs.get(id)
  if (!flow || !link || !pc) return
  const steps = STEPS[flow.action], next = steps[steps.indexOf(flow.step) + 1]
  if (next) {
    delete flow.why
    Object.assign(flow, { step: next })
    if (next === 'machine') { link.instance.state = flow.action === 'start' ? 'starting' : flow.action === 'stop' ? 'stopping' : 'running'; if (flow.action !== 'start') setOnline(pc, false) }
    if (next === 'otg') link.instance.state = 'running'
    return
  }
  const running = cloud.actions.get(id)?.find(item => item.state === 'running')
  if (running) Object.assign(running, { state: 'done', endedAt: Date.now() })
  link.instance.state = flow.action === 'stop' ? 'stopped' : 'running'
  if (flow.action === 'stop') cloud.stoppedBy.set(id, { kind: 'person', name: person().name, at: Date.now() }); else { cloud.stoppedBy.delete(id); link.startedAt = Date.now() }
  cloud.flows.delete(id)
  setOnline(pc, flow.action !== 'stop')
}
function begin(id: string, action: PowerAction, why?: Text): void {
  cloud.flows.set(id, { action, step: STEPS[action][0]!, since: Date.now(), ...(why ? { why } : {}) })
  cloud.actions.set(id, [{ id: crypto.randomUUID(), action, at: Date.now(), by: { kind: 'person', name: person().name }, state: 'running' }, ...cloud.actions.get(id) ?? []])
  const mine = cloud.flows.get(id), go = () => { if (cloud.hold || cloud.flows.get(id) !== mine) return; advance(id); if (cloud.flows.get(id) === mine) setTimeout(go, 1500) }
  if (!why) setTimeout(go, 1500)
}
async function planOf(id: string, action: 'stop' | 'restart'): Promise<PowerPlan> {
  const pc = pcOf(id), link = cloud.links.get(id), { can, state } = powerOf(id), why = can[action].reason ?? undefined
  const work = pc.online ? await sempre.host!['GET machine/work']!({ pc } as Ask) as WorkReport : undefined, busy = work?.busy.filter(item => item.kind !== 'site') ?? [], sites = work?.busy.filter(item => item.kind === 'site').map(item => String(item.what.params?.address ?? item.what.text)) ?? []
  const system = action === 'restart' && pc.online && infoOf(pc).features.admin.ready, fact = link && facts[link.instance.provider]!
  const plan: PowerPlan = {
    id: 'prévia-' + crypto.randomUUID(), action, machine: id, expiresAt: Date.now() + 5 * MIN, via: system ? 'system' : 'provider', target: link ? { name: link.instance.name, ip: link.instance.publicIps[0] ?? null, region: link.instance.region, account: accountOf(link.account).name } : null,
    busy, others: work?.others ?? 0, people: world.users.filter(user => user.id === 'u-caio').map(user => ({ id: user.id as string, name: user.name as string })), sites, names: ['app.exemplo.com'],
    notes: [...(work ? [] : [text(state === 'stopped-billed' ? 'O sistema dela já está desligado. Liberar só acaba com a cobrança.' : 'Não deu para saber o que está rodando nesta máquina.')]), ...(action === 'restart' ? [text(system ? 'Reinício pelo sistema da própria máquina.' : 'Reinício pelo provedor.'), ...(!system && link?.instance.provider === 'google' ? [text('Este provedor desliga na força, como tirar da tomada.')] : [])] : fact ? [text(fact.note), ...(link!.instance.provider === 'azure' ? [text('O disco temporário, se ela tiver um, é apagado ao liberar.')] : []), ...(fact.ipFixed === false ? [text('O IP {{ip}} vai mudar.', { ip: link!.instance.publicIps[0]! })] : fact.ipFixed ? [] : [text('O IP pode mudar. Depois de ligar, o OTG confere e avisa.')]), text('Ao ligar de novo, pode faltar vaga na região.')] : [])],
    ...(isProduction(id) || busy.length || !work ? { confirm: nameOf(id) } : {}), ...(why || !link ? { blocked: text(why ?? NO_LINK) } : {}),
  }
  cloud.plans.set(plan.id, plan)
  return plan
}

const events = (id: string, provider: CloudProvider): CloudEvent[] => [
  ...(cloud.actions.get(id) ?? []).map((item): CloudEvent => ({ at: item.at, action: item.action, result: item.state === 'done' ? 'ok' : item.state === 'failed' ? 'failed' : item.state === 'late' ? 'unknown' : 'running', ...(item.why ? { what: item.why } : {}), ...(item.by.name ? { by: item.by.name } : {}) })),
  ...(provider === 'hostinger' ? [{ at: Date.now() - 6 * DAY, action: 'ct_restart', result: 'ok' as const }, { at: Date.now() - 20 * DAY, action: 'ct_firewall_sync', result: 'failed' as const }] : []),
]
const CONSOLE = ['[    0.000000] Linux version 6.8.0 (build@exemplo)', '[    1.204113] EXT4-fs (sda1): mounted filesystem', '[  OK  ] Started ssh.service - OpenBSD Secure Shell server.', '[  OK  ] Started otg-host.service - Project OTG.', 'vps-dev login:'].join('\n')

// ---------- as situações dos testes e das capturas ----------

function scene(body: Row, pc: Pc): void {
  const id = pc.id, provider = (body.provider ?? 'hostinger') as CloudProvider, name = String(body.scene ?? 'ligada'), now = Date.now(), first = 'Ana Souza'
  cloud.hold = body.hold !== false
  const account = cloud.accounts.find(item => item.provider === provider) ?? addAccount({ provider, name: facts[provider]!.name, expiresAt: now + 60 * DAY }, '4F2A')
  account.state = name.endsWith('vencida') ? 'expired' : 'ok'
  if (account.state === 'expired') account.expiresAt = now - DAY
  const instance = cloud.instances.get(account.id)!.find(item => item.publicIps.includes(pc.data.info?.address)) ?? cloud.instances.get(account.id)![1]!
  cloud.links.set(id, { account: account.id, instance, startedAt: now - 3 * DAY })
  cloud.flows.delete(id); cloud.stoppedBy.delete(id); cloud.problem.delete(id)
  cloud.panel = name === 'pergunta' ? { asked: true, moved: false, where: [], needs: [] } : { asked: false, moved: false, where: name === 'painel' ? [id] : [], needs: [] }
  const flow = (action: PowerAction, step: Flow['step'], ago: number, why?: Text) => cloud.flows.set(id, { action, step, since: now - ago, ...(why ? { why } : {}) })
  const off = (by: PowerView['stoppedBy']) => { instance.state = 'stopped'; cloud.stoppedBy.set(id, by); setOnline(pc, false) }
  instance.state = 'running'
  setOnline(pc, true)
  if (name.startsWith('parada')) off({ kind: 'person', name: first, at: now - 2 * HOUR })
  else if (name === 'ociosa') off({ kind: 'idle', at: now - 40 * MIN })
  else if (name === 'fora') off({ kind: 'outside', at: now - 10 * MIN })
  else if (name === 'cobrada') { off({ kind: 'outside', at: now - 10 * MIN }); instance.state = 'stopped-billed' }
  else if (name === 'recusada') { off({ kind: 'person', name: first, at: now - 2 * HOUR }); flow('start', 'refused', MIN, text('O provedor está sem vaga para ligar esta máquina agora. Tente de novo em alguns minutos.')) }
  else if (name === 'ligando') { instance.state = 'starting'; setOnline(pc, false); flow('start', 'machine', 42_000) }
  else if (name === 'esperando') flow('stop', 'preparing', 12 * MIN, text('Esperando terminar o que está rodando, por até 4 h.'))
  else if (name === 'parando') { instance.state = 'stopping'; setOnline(pc, false); flow('stop', 'machine', 42_000) }
  else if (name === 'sem-confirmacao') { instance.state = 'unknown'; setOnline(pc, false); flow('stop', 'late', 14 * MIN, text('O provedor ainda não confirmou.')) }
  else if (name === 'calada') setOnline(pc, false)
}

export const nuvem: Part = {
  relay: {
    // O intermediador de verdade completa a lista por describe(): cada máquina ganha power, cortado para quem pergunta.
    'GET machines': async ask => { const { items } = await painel.relay!['GET machines']!(ask) as { items: Machine[] }; return { items: items.map(item => item.state === 'waiting' ? item : { ...item, power: powerOf(item.id) }) } },
    'GET cloud/accounts': () => ({ items: cloud.accounts.map(told) }),
    'POST cloud/accounts': ({ body }) => { if (!facts[body.provider as CloudProvider]) throw new Fail(400, 'O OTG ainda não se conecta a este provedor.'); return new Reply(201, { account: told(addAccount(body as CloudAccountInput, tailOf(body.provider, body.secret))) }) },
    'PATCH cloud/accounts/:id': ({ id, body }) => { const account = accountOf(id); if (body.secret) Object.assign(account, { tail: tailOf(account.provider, body.secret), state: 'ok', savedAt: Date.now() }); if (body.name) account.name = body.name; if (body.expiresAt !== undefined) account.expiresAt = body.expiresAt; return { account: told(account) } },
    'DELETE cloud/accounts/:id': ({ id }) => { accountOf(id); cloud.accounts = cloud.accounts.filter(item => item.id !== id); for (const [machine, link] of cloud.links) if (link.account === id) cloud.links.delete(machine); return { ok: true } },
    'GET cloud/accounts/:id/instances': ({ id }) => {
      accountOf(id)
      const known = [...world.pcs.values()]
      return { failed: accountOf(id).provider.startsWith('aws') ? [{ where: 'eu-west-1', reason: text('O provedor não respondeu. Tente de novo em alguns minutos.') }] : [], items: cloud.instances.get(id)!.map((instance): CloudFound => {
        const linked = [...cloud.links].find(([, link]) => link.instance.uid === instance.uid)?.[0], suggests = known.filter(pc => instance.publicIps.includes(pc.data.info?.address)).map(pc => ({ machine: pc.id, by: 'ip' as const }))
        return { ...instance, ...(linked ? { machine: linked } : {}), ...(suggests.length ? { suggests } : {}) }
      }) }
    },
    'POST machines/:id/cloud': ({ id, body: input }) => {
      const body = input as CloudLinkInput, named = () => { if (body.confirm?.trim() !== nameOf(id)) throw new Fail(400, NOT_THE_NAME) }
      pcOf(id)
      if (body.action === 'relay') { named(); cloud.panel = { asked: false, moved: false, where: body.here ? [id] : [], needs: body.needs ?? [] } }
      else if (body.action === 'unlink') { if (isProduction(id)) named(); cloud.links.delete(id); cloud.flows.delete(id) }
      else {
        const instance = cloud.instances.get(accountOf(body.account).id)!.find(item => item.ref === body.ref && item.uid === body.uid)
        if (!instance) throw new Fail(409, 'No provedor, este nome agora é de outra máquina. Escolha de novo.')
        if ([...cloud.links].some(([machine, link]) => machine !== id && link.instance.uid === instance.uid)) throw new Fail(409, 'Esta máquina do provedor já é de outra máquina do painel. Desvincule a outra antes.')
        if (body.role !== undefined) { if (body.role !== 'deploy' && isProduction(id)) named(); if (body.role === 'deploy') cloud.production.add(id); else cloud.production.delete(id); const info = world.pcs.get(id)!.data.info; if (info) info.role = body.role }
        cloud.links.set(id, { account: body.account, instance, startedAt: null })
      }
      return { ...reportOf(id) }
    },
    'GET machines/:id/power': ({ id }) => ({ ...reportOf(id) }),
    'POST machines/:id/power/start': ({ id }) => {
      const { can: { start } } = powerOf(id), flow = moving(id)
      if (!start.ready) throw new Fail(409, start.reason ?? NO_LINK)
      // Ligar com a parada ainda esperando é desistir dela.
      if (flow?.action === 'stop' && flow.step === 'preparing') { cloud.flows.delete(id); Object.assign(cloud.actions.get(id)?.[0] ?? {}, { state: 'failed', endedAt: Date.now(), why: text('Cancelada por {{name}}.', { name: person().name }) }) } else begin(id, 'start')
      return new Reply(202, { ...reportOf(id) })
    },
    'POST machines/:id/power/plan': async ({ id, body }) => ({ ...await planOf(id, body.action) }),
    'POST machines/:id/power/run': async ({ id, body }) => {
      const plan = cloud.plans.get(body.plan)
      cloud.plans.delete(body.plan)
      if (!plan || plan.machine !== id || plan.expiresAt < Date.now()) throw new Fail(409, 'A prévia venceu ou já foi usada. Peça outra.', { expired: true })
      if (plan.blocked) throw new Fail(409, plan.blocked.text)
      if (plan.confirm && body.confirm !== plan.confirm) { cloud.plans.set(plan.id, plan); throw new Fail(400, NOT_THE_NAME) }
      const now = await planOf(id, plan.action)
      if (now.busy.some(item => !plan.busy.some(one => JSON.stringify(one.what) === JSON.stringify(item.what)))) throw new Fail(409, 'A máquina começou outro trabalho desde a prévia. Confira de novo.', { plan: now })
      begin(id, plan.action, body.when === 'idle' ? text('Esperando terminar o que está rodando, por até 4 h.') : undefined)
      return new Reply(202, { ...reportOf(id) })
    },
    'GET machines/:id/power/log': ({ id }) => {
      const link = cloud.links.get(id)
      if (!link) throw new Fail(409, NO_LINK)
      const { provider, state } = link.instance, kind = facts[provider]!.console, list = events(id, provider)
      const log: CloudLog = { events: list, console: kind === 'none' ? { missing: text(provider === 'hostinger' ? 'A Hostinger não entrega o console da máquina pela API. Ele fica no painel dela.' : 'O Lightsail não entrega o console da máquina pela API. Ele fica no painel da Amazon.') } : { text: CONSOLE, at: Date.now() - 3 * MIN, ...(kind === 'live-only' && state !== 'running' ? { kept: true as const } : {}) } }
      return { ...log }
    },
    'GET machines/:id/snapshots': ({ id }) => { const link = cloud.links.get(id); if (!link) throw new Fail(409, NO_LINK); return { items: cloud.copies.get(id) ?? [], keeps: facts[link.instance.provider]!.snapshots } },
    'POST machines/:id/snapshots': ({ id, body }) => {
      const link = cloud.links.get(id), keeps = link && facts[link.instance.provider]!.snapshots
      if (!keeps || keeps === 'none') throw new Fail(422, 'O OTG não faz cópia das máquinas deste provedor.')
      const made: CloudSnapshot = { id: crypto.randomUUID(), name: body.name, at: Date.now(), state: 'creating', ...(keeps === 'single' ? { expiresAt: Date.now() + DAY } : {}) }
      cloud.copies.set(id, keeps === 'single' ? [made] : [made, ...cloud.copies.get(id) ?? []])
      return new Reply(202, { items: cloud.copies.get(id)!, keeps })
    },
  },
  control: {
    nuvem: scene, nuvemPasso: (_body, pc) => advance(pc.id),
  },
  reset() { cloud = empty() },
}
