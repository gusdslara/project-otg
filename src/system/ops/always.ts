import { spawn } from 'node:child_process'
import { homedir, userInfo } from 'node:os'
import { ALWAYS_FIXES, type AlwaysFix } from '../../../shared/always.ts'
import { reaches, type Principal, type Text, type Unit } from '../../../shared/contract.ts'
import { keepingNow } from '../../always/checks.ts'
import { createMarks } from '../../always/marks.ts'
import { keeperOf } from '../../always/keeper.ts'
import { fateOf, policiesOf, runitOf } from '../../always/policy.ts'
import { HttpError } from '../../common.ts'
import type { HostContext } from '../../modules.ts'
import { detectEnvironment, launcherIn, refreshService } from '../../setup.ts'
import { copyable, effectsOf } from '../effects.ts'
import { follow, OpError, run, written, type Command } from '../exec.ts'
import { helperOf } from '../helper.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'
import { present } from '../places.ts'
import { byHelper } from '../root.ts'
import { reach, reachesDocker, refusal } from '../units.ts'

const STEPS: Record<AlwaysFix, string> = {
  linger: 'Deixar o OTG começar com a máquina, sem ninguém entrar', unit: 'Pôr em ordem o serviço do OTG', node: 'Fazer o OTG achar o Node.js sozinho a cada partida', memory: 'Separar o OTG de um programa encerrado por falta de memória',
  docker: 'Pôr o Docker na partida da máquina', restarter: 'Deixar o otg-host ligar o OTG na partida e quando ele cair', 'boot-script': 'Escrever o script que o Termux:Boot roda na partida', 'wake-lock': 'Pedir ao Android para não parar o OTG com a tela apagada',
  suspend: 'Desligar a suspensão desta máquina',
}
/** Only with root, and what a person would type for the same. */
const ROOT: Partial<Record<AlwaysFix, { verb: string[]; copy: Command }>> = {
  docker: { verb: ['autostart', 'docker.service', 'on'], copy: { file: 'systemctl', args: ['enable', 'docker.service'] } },
  suspend: { verb: ['suspend', 'off'], copy: { file: 'systemctl', args: ['mask', 'sleep.target', 'suspend.target', 'hibernate.target', 'hybrid-sleep.target', 'suspend-then-hibernate.target'] } },
}
const NOTES: Partial<Record<AlwaysFix, string>> = {
  restarter: 'O OTG que está no ar não para: o otg-host passa a cuidar dele.',
  unit: 'Nada para agora: vale na próxima vez que o OTG ligar. O que foi escrito à mão no serviço fica.', suspend: 'Fechar a tampa ou deixar parada não suspende mais, e a bateria continua gastando. Para voltar atrás, no terminal: sudo /usr/local/lib/otg/otg-admin suspend on',
}
const lingerFor = (): Command => ({ file: 'loginctl', args: ['enable-linger', userInfo().username, '--no-ask-password'], shown: 'loginctl enable-linger ' + userInfo().username })
const OLD = /verbo desconhecido/
/** The helper of an older version is still useful for the rest. */
async function asRoot(work: () => Promise<unknown>) {
  try { await work() } catch (error) { if (error instanceof OpError && OLD.test(error.message)) throw new OpError('O ajudante com root desta máquina é de uma versão anterior do OTG. Rode o instalador de novo nela.'); throw error }
}

export const alwaysFix: Operation<'always.fix'> = {
  validate(params) {
    const { items } = fields(params, ['items'])
    if (!Array.isArray(items) || !items.length || new Set(items).size !== items.length || !items.every(item => ALWAYS_FIXES.includes(item))) throw invalid('o que corrigir')
    return { items: ALWAYS_FIXES.filter(item => items.includes(item)) }
  },
  async plan({ items }, context, who) {
    const service = items.filter(item => !ROOT[item] && item !== 'linger'), root = items.filter(item => ROOT[item]), keeper = service.length ? await keeperOf() : undefined
    const blocked = root.length ? await helperOf(context).missing() : keeper?.kind === 'none' ? text('Este OTG não está instalado como serviço. Rode otg setup no terminal desta máquina.') : undefined
    return {
      title: text('Corrigir o que impede o OTG de voltar sozinho'), steps: items.map(item => text(STEPS[item])),
      commands: [...(items.includes('linger') ? [written(lingerFor())] : []), ...(service.length ? ['otg setup --only-service', ...(keeper?.kind === 'systemd' ? ['systemctl --user enable otg-host.service'] : [])] : []),
        ...root.map(item => blocked ? copyable([ROOT[item]!.copy])[0] : written(helperOf(context).command(...ROOT[item]!.verb)))],
      effects: effectsOf(context, who, { notes: items.flatMap(item => NOTES[item] ? [text(NOTES[item])] : []) }), ...(blocked ? { blocked } : {}),
    }
  },
  async run({ items }, _secrets, task, context) {
    let refreshed: Promise<void> | undefined
    const failures: { item: AlwaysFix; error: unknown }[] = []
    try {
      for (const [index, item] of items.entries()) {
        task.step(index, 'running')
        try {
          if (item === 'linger') await linger(context, task)
          else if (ROOT[item]) await asRoot(() => byHelper(task, context, ROOT[item]!.verb))
          else { await (refreshed ??= refresh(context, task)); await solved(item) }
          task.step(index, 'done')
        } catch (error) {
          if (task.signal.aborted) throw error
          // What is refused in one says nothing of the others.
          failures.push({ item, error })
          task.step(index, 'failed')
        }
      }
    } finally { context.services.always?.changed() }
    if (failures.length === 1) throw failures[0]!.error
    if (!failures.length) return
    for (const { item, error } of failures) task.output(STEPS[item] + ': ' + (error instanceof Error ? error.message : '') + '\n')
    throw new OpError('{{n}} dos {{total}} consertos não deram certo. O motivo de cada um está na saída.', { n: failures.length, total: items.length })
  },
}

/** The service as the installer of this version writes it, without stopping the one that runs. */
async function refresh(context: HostContext, task: Parameters<Operation['run']>[2]) {
  const place = { envKind: detectEnvironment(), hostId: context.machine().id, repoDir: '', nodeBin: process.execPath, configPath: '', pathEnv: process.env.PATH ?? '', home: homedir(), env: process.env }
  for (const note of refreshService(place).notes) task.output(note + '\n')
  const keeper = await keeperOf()
  if (keeper.kind === 'systemd') await follow(task, { file: 'systemctl', args: ['--user', 'enable', 'otg-host.service'] })
  // What it starts later begins with this environment, so it is the one of the service and not the short one of the other commands.
  else if (keeper.kind !== 'none') await new Promise<void>(done => spawn('bash', [keeper.file, 'cuidar'], { env: { ...process.env, OTG_PARTIDA: undefined }, stdio: 'ignore' }).once('close', () => done()).once('error', () => done()))
}

/** A repair that ran and changed nothing is not done. */
async function solved(item: AlwaysFix) {
  const left = (await keepingNow()).find(({ id, state }) => id === item && (state === 'danger' || (state === 'warn' && item !== 'restarter')))
  if (!left) return
  const keeper = await keeperOf()
  if (keeper.kind === 'systemd' && keeper.dropIns.length) throw new OpError('Outro arquivo manda mais do que o serviço do OTG: {{path}}. Tire dele o que muda o serviço e rode: systemctl --user daemon-reload', { path: keeper.dropIns.join(' · ') })
  if (item === 'node') throw new OpError('O serviço foi escrito à mão, e o OTG não sabe trocar o Node.js dele. Na linha ExecStart, ponha este programa no lugar do Node.js: {{path}}', { path: launcherIn(homedir()) })
  throw new OpError('O conserto rodou, mas o problema continua. Rode no terminal desta máquina: otg doctor')
}

/** The system usually lets each person decide this about themselves. When it does not, the helper does it, or the person with the command. */
async function linger(context: HostContext, task: Parameters<Operation['run']>[2]) {
  const { username } = userInfo(), { file, args } = lingerFor(), on = () => present('/var/lib/systemd/linger/' + username)
  await run(file, args)
  if (on()) return
  if (!await helperOf(context).missing()) await asRoot(() => byHelper(task, context, ['linger']))
  if (!on()) throw new OpError('O sistema não deixou. Rode no terminal desta máquina: {{command}}', { command: 'sudo loginctl enable-linger ' + username })
}

type Change = { command?: Command; root: boolean; copy?: string }
/** The command that puts a unit in the start of the machine, or takes it out. None when it is already as asked; when nobody could tell how it is, it is asked anyway. */
async function changeFor(unit: Unit, on: boolean, already: boolean | undefined, context: HostContext): Promise<Change> {
  const name = unit.id.slice(unit.id.indexOf(':') + 1), word = on ? 'on' : 'off'
  if (on === already) return { root: false }
  if (unit.kind === 'container') {
    const args = ['update', '--restart', on ? 'unless-stopped' : 'no', name]
    return await reachesDocker() ? { command: { file: 'docker', args }, root: false } : { command: helperOf(context).command('container-always', name, word), root: true, copy: copyable([{ file: 'docker', args }])[0] }
  }
  const verb = on ? 'enable' : 'disable', runit = runitOf(unit.id)
  if (runit) return { command: { file: 'sv-' + verb, args: [runit.slice(runit.lastIndexOf('/') + 1)] }, root: false }
  if (unit.id.startsWith('user:')) return { command: { file: 'systemctl', args: ['--user', verb, '--', name] }, root: false }
  return { command: helperOf(context).command('autostart', name, word), root: true, copy: 'sudo systemctl ' + verb + ' ' + name }
}

/** While nobody can tell that it is gone, taking only the mark out would leave the system bringing it back. */
async function outOfSight(id: string, context: HostContext): Promise<Text | undefined> {
  const fate = await fateOf(id, context)
  return fate === 'gone' || (fate === 'hidden' && !id.startsWith('docker:')) ? undefined : text(id.startsWith('docker:') ? 'O Docker desta máquina não respondeu, e não dá para saber como este contêiner está. Tente de novo quando ele voltar.' : 'O sistema não disse como este serviço está. Tente de novo.')
}

/** Why this one is not changed from here. What keeps the panel up would not come back after the next restart, and then there is no panel to turn it on again. */
async function heldBack(unit: Unit, on: boolean, context: HostContext, who: Principal): Promise<Text | undefined> {
  if (/^(user|system):(otg-|project-otg)/.test(unit.id)) return text('Este serviço é o próprio OTG: a partida dele está em Ajustes, Sempre ligado.')
  const refused = unit.kind === 'container' ? undefined : refusal(on ? 'start' : 'stop', unit.id.slice(unit.id.indexOf(':') + 1))
  return refused ?? (on ? undefined : (await reach(unit, 'stop', context, who)).blocked)
}

export const unitAlways: Operation<'unit.always'> = {
  validate(params) {
    const { unit, on } = fields(params, ['unit', 'on'])
    // A process and a folder are also accepted here, because the plan says why they cannot be.
    if (typeof unit !== 'string' || !/^((docker|system|user):[A-Za-z0-9][A-Za-z0-9@:._-]{0,199}|pid:\d{1,10}|static:\/[^\0\r\n]{0,4095})$/.test(unit)) throw invalid('serviço')
    if (typeof on !== 'boolean') throw invalid('sempre ligado')
    return { unit, on }
  },
  async plan({ unit: id, on }, context, who) {
    if (!context.services.units) throw new HttpError(503, 'Esta máquina ainda não listou os serviços dela.')
    const unit = await context.services.units.get(id), paths = new Map(context.projects().map(project => [project.id, project.path])), mark = unit ? undefined : createMarks(context.db).list().find(item => item.unit === id), of = unit ?? mark
    if (!of || (!unit && on) || !reaches(who, { project: of.project ?? null, path: of.project ? paths.get(of.project) : null })) throw new HttpError(404, 'Este serviço não está mais nesta máquina.')
    // A container that was deleted leaves its mark behind, and only here can it be taken out.
    if (!unit) {
      const lost = await outOfSight(id, context)
      return { title: text('Tirar {{name}} do sempre no ar', { name: of.name }), steps: [text('Apagar a marca')], commands: [], ...(lost ? { blocked: lost } : {}), effects: effectsOf(context, who, { notes: lost ? [] : [text('Ele não está mais entre os serviços desta máquina. O OTG deixa de procurá-lo depois dos reinícios.')] }) }
    }
    const policy = (await policiesOf([unit], context)).get(id)
    const { command, root, copy } = policy?.never ? { command: undefined, root: false, copy: undefined } : await changeFor(unit, on, policy?.on, context)
    const blocked: Text | undefined = policy?.never ?? await heldBack(unit, on, context, who) ?? (root ? await helperOf(context).missing() : undefined)
    const alive = unit.state === 'running' || unit.state === 'starting'
    return {
      title: text(on ? 'Deixar {{name}} sempre no ar' : 'Tirar {{name}} do sempre no ar', { name: unit.name }), steps: [text(on ? 'Marcar para voltar com a máquina' : 'Não ligar mais com a máquina')], commands: command ? [blocked && copy ? copy : written(command)] : [],
      effects: effectsOf(context, who, { notes: [
        text(on ? 'Depois de cada reinício da máquina, o OTG confere se ele voltou, tenta ligá-lo uma vez e avisa se não conseguir.' : 'Ele continua no ar agora. No próximo reinício da máquina, fica desligado.'),
        ...(on && !alive ? [text('Ele está parado agora, e continua assim até alguém ligá-lo.')] : []), ...(on && unit.group ? [text('Se o Compose recriar este contêiner sem "restart: unless-stopped", a marca se perde e o OTG avisa.')] : []),
      ] }), ...(blocked ? { blocked } : {}),
    }
  },
  async run({ unit: id, on }, _secrets, task, context, who) {
    const unit = await context.services.units?.get(id), marks = createMarks(context.db)
    task.step(0, 'running')
    if (!unit) {
      if (on) throw new HttpError(404, 'Este serviço não está mais nesta máquina.')
      const lost = await outOfSight(id, context)
      if (lost) throw new OpError(lost.text)
      marks.off(id)
      return context.services.always?.changed()
    }
    const policy = (await policiesOf([unit], context)).get(id)
    if (policy?.never) throw new OpError(policy.never.text)
    // The task may have waited its turn, and the panel may have come to this machine meanwhile.
    const held = await heldBack(unit, on, context, who)
    if (held) throw new OpError(held.text, held.params)
    const { command, root } = await changeFor(unit, on, policy?.on, context)
    if (command) await (root ? asRoot(() => follow(task, command, { root })) : follow(task, command))
    if (on) marks.on(unit, who.name, unit.state === 'running' || unit.state === 'starting'); else marks.off(id)
    context.services.always?.changed()
  },
}
