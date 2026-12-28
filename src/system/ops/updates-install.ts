import { COMMANDS, distro, pendingUpdates } from '../distro.ts'
import { effectsOf, copyable } from '../effects.ts'
import { follow } from '../exec.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'
import { lasting, rootPlan, unknownSystem } from '../root.ts'

export const updatesInstall: Operation<'updates.install'> = {
  alone: true,
  validate(params) {
    const { only } = fields(params, ['only'])
    if (only !== 'security' && only !== 'all') throw invalid('quais atualizações')
    return { only }
  },
  async plan({ only }, context, who) {
    const system = distro(), table = system.family === 'unknown' ? undefined : COMMANDS[system.family], pending = await pendingUpdates(system)
    // Where there is no channel of security, everything is updated, and the plan says so.
    const whole = only === 'all' || !table?.security, count = pending && (whole ? pending.total : pending.security ?? pending.total)
    const notes = [
      ...(only === 'security' && whole ? [text('O {{system}} não separa as correções de segurança: atualiza tudo.', { system: system.name })] : []),
      ...(count === undefined ? [] : [text('{{count}} pacotes esperam agora.', { count })]), text('Serviços atualizados podem reiniciar por alguns segundos.'),
    ]
    const draft = { title: text(whole ? 'Instalar todas as atualizações' : 'Instalar as atualizações de segurança'), steps: [text('Baixar e instalar as atualizações')] }
    const copy = (whole ? table?.all : table?.security) ?? []
    if (system.own) return { ...draft, commands: copyable(copy, false), effects: effectsOf(context, who, { notes }) }
    return rootPlan(context, who, ['updates', only], { ...draft, copy, refused: unknownSystem(system), effects: { notes } })
  },
  async run({ only }, _secrets, task, context) {
    task.step(0, 'running')
    const { family, own } = distro()
    if (own && family !== 'unknown') { for (const command of COMMANDS[family].all) await follow(task, command) } else await lasting(task, context, ['updates', only])
  },
}
