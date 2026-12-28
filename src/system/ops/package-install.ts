import { HttpError } from '../../common.ts'
import { COMMANDS, distro, packageInfo } from '../distro.ts'
import { copyable, effectsOf } from '../effects.ts'
import { follow } from '../exec.ts'
import { fields, PACKAGE, text, word, type Operation } from '../operation.ts'
import { lasting, rootPlan, unknownSystem } from '../root.ts'

export const packageInstall: Operation<'package.install'> = {
  alone: true,
  validate: params => ({ name: word(fields(params, ['name']).name, PACKAGE, 'nome do pacote') }),
  async plan({ name }, context, who) {
    const system = distro(), draft = { title: text('Instalar {{name}}', { name }), steps: [text('Baixar e instalar o pacote')] }
    if (system.family === 'unknown') return rootPlan(context, who, ['package', name], { ...draft, copy: [], refused: unknownSystem(system) })
    const { known, downloadBytes } = await packageInfo(name, system)
    if (!known) throw new HttpError(404, 'Este pacote não existe nos repositórios desta máquina.')
    const copy = [COMMANDS[system.family].install(name)], effects = { downloadBytes }
    return system.own ? { ...draft, commands: copyable(copy, false), effects: effectsOf(context, who, effects) } : rootPlan(context, who, ['package', name], { ...draft, copy, effects })
  },
  async run({ name }, _secrets, task, context) {
    const { family, own } = distro()
    task.step(0, 'running')
    if (own && family !== 'unknown') await follow(task, COMMANDS[family].install(name))
    else await lasting(task, context, ['package', name])
    context.publish('tools', {})
  },
}
