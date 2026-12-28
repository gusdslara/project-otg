// Sempre ligado e o que segura a máquina: o que volta sozinho, a prova da última partida, os serviços marcados e o que está rodando agora.
// casa: máquina atualizada da 0.3.1, com a unidade antiga e nada comprovado. vps: tudo certo, comprovado no último reinício.
import type { AlwaysCheck, AlwaysFix, AlwaysReport } from '../../../shared/always.ts'
import type { Text } from '../../../shared/contract.ts'
import type { Busy, StopReply, WorkReport } from '../../../shared/work.ts'
import type { Part, Pc } from '../core'
import type { Row } from '../data'
import { mayReach, person } from './contas'
import { infoOf, unitsOf } from './maquina'

const text = (value: string, params?: Text['params']): Text => ({ text: value, ...(params ? { params } : {}) })
const fix = (id: AlwaysFix) => ({ op: 'always.fix' as const, params: { items: [id] } })
const fine: AlwaysCheck[] = [
  { id: 'linger', state: 'ok', what: text('O OTG começa com a máquina, sem ninguém entrar nela.') }, { id: 'unit', state: 'ok', what: text('O serviço do OTG está na partida da máquina.') },
  { id: 'memory', state: 'ok', what: text('Um programa encerrado por falta de memória não derruba o OTG.') }, { id: 'systemd', state: 'ok', what: text('Se o OTG cair, o systemd {{version}} o liga de novo.', { version: '257' }) },
  { id: 'node', state: 'ok', what: text('O caminho do Node.js continua valendo.'), details: [text('/home/demo/.local/share/project-otg/otg-node')] }, { id: 'docker', state: 'ok', what: text('O Docker começa com a máquina.') },
  { id: 'agents', state: 'ok', what: text('As IAs abrem sem ninguém entrar na máquina.'), details: [text('Claude Code, Codex')] },
]
const old: AlwaysCheck[] = [
  { id: 'linger', state: 'danger', what: text('O OTG só liga quando alguém entra na máquina.'), details: [text('Depois de um reinício ele fica desligado até alguém entrar, e para quando a última pessoa sai.')], fix: fix('linger') },
  { id: 'unit', state: 'warn', what: text('O serviço do OTG é de uma versão antiga.'), details: [text('Falta ou sobra nele: {{lines}}.', { lines: 'EnvironmentFile · OOMPolicy' })], fix: fix('unit') },
  { id: 'memory', state: 'warn', what: text('Se faltar memória e um programa de uma IA for encerrado, o OTG cai junto.'), fix: fix('memory') },
  { id: 'suspend', state: 'warn', what: text('Esta máquina suspende quando a tampa fecha ou quando fica parada.'), details: [text('Suspensa, ela sai do ar: as conversas param e ninguém entra por aqui.')], fix: fix('suspend') },
  { id: 'power-back', state: 'ask', what: text('Se a luz cair, a máquina precisa ligar sozinha quando ela voltar.'), details: [text('Confira na BIOS da máquina a opção de ligar quando a energia volta (Restore on AC Power Loss, ou After Power Failure).')] },
  ...fine.filter(({ id }) => ['systemd', 'node', 'docker', 'agents'].includes(id)),
]
/** O que a máquina diz agora. O controle "always" troca uma parte. */
function reportOf(pc: Pc): AlwaysReport {
  const since = Number(infoOf(pc).bootedAt ?? Date.now())
  return pc.data.always ??= pc.id === 'vps'
    ? { at: Date.now(), checks: fine, boot: { machineAt: since, otgAt: since + 40_000, checkedAt: since + 100_000, units: { total: 3, back: 3, missing: [] }, alone: true },
      units: unitsOf(pc).filter(({ kind }) => kind === 'container').map(({ id, name, project }) => ({ unit: id, name, project: project ?? null, on: { by: 'Ana Souza', at: since } })) }
    : { at: Date.now(), checks: pc.id === 'casa' ? old : fine, boot: null, units: [] }
}
const mine = (pc: Pc, project: string | null | undefined) => mayReach(pc.id, { project: project ?? null })
const tell = (pc: Pc) => pc.hub.publish('always', {})

/** A prévia de consertar e de marcar, com as frases do servidor. */
export function alwaysPlan(pc: Pc, op: string, params: Row): Row | undefined {
  const effects = (...notes: Text[]) => ({ down: [], sessions: [], notes })
  if (op === 'always.fix') {
    const items = params.items as AlwaysFix[], root = items.includes('suspend') && !infoOf(pc).features.admin.ready
    const steps: Partial<Record<AlwaysFix, string>> = { linger: 'Deixar o OTG começar com a máquina, sem ninguém entrar', unit: 'Pôr em ordem o serviço do OTG', memory: 'Separar o OTG de um programa encerrado por falta de memória', suspend: 'Desligar a suspensão desta máquina' }
    return { title: text('Corrigir o que impede o OTG de voltar sozinho'), steps: items.map(item => text(steps[item] ?? item)), effects: effects(...(items.includes('unit') ? [text('Nada para agora: vale na próxima vez que o OTG ligar. O que foi escrito à mão no serviço fica.')] : [])),
      commands: [...(items.includes('linger') ? ['loginctl enable-linger demo'] : []), ...(items.some(item => item === 'unit' || item === 'memory') ? ['otg setup --only-service', 'systemctl --user enable otg-host.service'] : []), ...(items.includes('suspend') ? ['sudo systemctl mask sleep.target suspend.target hibernate.target'] : [])],
      ...(root ? { blocked: text('Falta o ajudante com root. Rode os comandos no terminal da máquina.') } : {}) }
  }
  if (op !== 'unit.always') return
  const unit = unitsOf(pc).find(({ id }) => id === params.unit), name = unit?.name ?? reportOf(pc).units.find(item => item.unit === params.unit)?.name ?? ''
  const service = String(params.unit).replace(/^[a-z]+:/, '')
  const never = unit?.kind === 'process' ? 'Este processo foi aberto à mão, e nada o liga de novo. Para ele voltar sozinho, transforme-o em um serviço ou em um servidor do projeto.' : unit?.kind === 'static' ? 'São arquivos servidos pelo servidor web: ficam no ar enquanto ele estiver.' : ''
  return { title: text(params.on ? 'Deixar {{name}} sempre no ar' : 'Tirar {{name}} do sempre no ar', { name }), steps: [text(params.on ? 'Marcar para voltar com a máquina' : 'Não ligar mais com a máquina')],
    ...(never ? { blocked: text(never) } : {}), commands: never ? [] : [unit?.kind === 'container' ? 'docker update --restart ' + (params.on ? 'unless-stopped ' : 'no ') + service : 'systemctl --user ' + (params.on ? 'enable -- ' : 'disable -- ') + service],
    effects: effects(text(params.on ? 'Depois de cada reinício da máquina, o OTG confere se ele voltou, tenta ligá-lo uma vez e avisa se não conseguir.' : 'Ele continua no ar agora. No próximo reinício da máquina, fica desligado.')) }
}
/** O depois: o item consertado fica certo, a marca entra ou sai, e quem parou fica anotado. */
export function alwaysEffect(pc: Pc, op: string, params: Row): void {
  const report = reportOf(pc), by = person().name, at = Date.now(), marked = report.units.find(({ unit }) => unit === params.unit)
  if (op === 'always.fix') report.checks = report.checks.map(check => params.items.includes(check.id) ? fine.find(({ id }) => id === check.id) ?? { id: check.id, state: 'ok', what: text('Esta máquina não suspende sozinha.') } : check)
  else if (op === 'unit.always') {
    const unit = unitsOf(pc).find(({ id }) => id === params.unit)
    report.units = [...report.units.filter(item => item !== marked), ...(params.on && unit ? [{ unit: unit.id, name: unit.name, project: unit.project ?? null, on: { by, at } }] : [])]
  } else if (op.startsWith('unit.') && marked) { delete marked.stopped; if (op === 'unit.stop') marked.stopped = { by, at } } else return
  tell(pc)
}

/** O que roda agora. Um site no ar cai junto com a máquina, mas não a segura ligada. */
function busyOf(pc: Pc): Busy[] {
  return [
    ...pc.data.sessions.filter((row: Row) => row.situation === 'working' || row.situation === 'question' || row.situation === 'permission').map((row: Row): Busy => row.situation === 'working'
      ? { kind: 'session', what: text('Conversa “{{title}}”', { title: row.title }), project: row.project, owner: row.owner ?? null } : { kind: 'question', what: text('Conversa “{{title}}”, esperando uma resposta', { title: row.title }), project: row.project, owner: row.owner ?? null }),
    ...unitsOf(pc).filter(({ state, urls }) => state === 'running' && urls.length).map(({ name, urls, project }): Busy => ({ kind: 'site', what: text('{{name}}, em {{address}}', { name, address: urls[0]!.replace(/^https?:\/\//, '') }), project: project ?? null, holds: false })),
  ]
}
/** Só o relay pede, antes de chamar o provedor. */
export const prepareStop = (cancel: boolean): StopReply => cancel ? { ready: false, busy: [], released: true } : { ready: true, until: Date.now() + 30_000, busy: [] }

export const sempre: Part = {
  host: {
    'GET machine/work': ({ pc }): WorkReport => {
      const all = busyOf(pc), seen = all.filter(({ project, owner }) => mayReach(pc.id, { project: project ?? null, owner }))
      return { at: Date.now(), busy: seen, others: all.length - seen.length, idleSince: all.some(({ holds }) => holds !== false) ? null : Date.now() - 20 * 60_000 }
    },
    'GET machine/always': ({ pc }): AlwaysReport => {
      const { units, boot, ...rest } = reportOf(pc)
      return { ...rest, at: Date.now(), boot, units: units.filter(({ project }) => mine(pc, project)) }
    },
  },
  control: {
    // {pc, bootedAt, change: {boot, units, checks}}: o que mudou nesta máquina, como depois de um reinício.
    always: (body, pc) => { if (body.bootedAt) { pc.data.info.bootedAt = body.bootedAt; pc.hub.publish('machine', { machine: infoOf(pc) }) } Object.assign(reportOf(pc), body.change ?? {}); tell(pc) },
  },
}
