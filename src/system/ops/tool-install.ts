import { clearAgentCache } from '../../agents.ts'
import { HttpError } from '../../common.ts'
import { requireCapability } from '../../routes.ts'
import { specOf } from '../../tools/catalog.ts'
import { toolsOf } from '../../tools/state.ts'
import { installSteps, perform } from '../../tools/steps.ts'
import { COMMANDS, distro } from '../distro.ts'
import { copyable, effectsOf } from '../effects.ts'
import { follow, written } from '../exec.ts'
import { fields, invalid, text, VERSION, word, type Operation } from '../operation.ts'
import { lasting, rootPlan, unknownSystem } from '../root.ts'

export const toolInstall: Operation<'tool.install'> = {
  alone: true,
  validate(params) {
    const { tool, version } = fields(params, ['tool', 'version']), spec = specOf(tool)
    if (!spec) throw invalid('ferramenta')
    if (version === undefined) return { tool: spec.id }
    if (!spec.runtime) throw new HttpError(400, 'Esta ferramenta não tem versões para escolher.')
    return { tool: spec.id, version: word(version, VERSION, 'versão') }
  },
  async plan({ tool, version }, context, who) {
    const tools = toolsOf(context), found = await tools.find(tool), { spec } = found, system = distro()
    const already = text('{{name}} já está instalado.', { name: spec.name })
    if (!spec.agent && !spec.runtime) {
      const name = system.family === 'unknown' ? undefined : spec.packages?.[system.family], draft = { title: text('Instalar {{name}}', { name: spec.name }), steps: [text('Baixar e instalar o pacote')] }
      const copy = name && system.family !== 'unknown' ? [COMMANDS[system.family].install(name)] : [], refused = found.path ? already : unknownSystem(system) ?? (name ? undefined : text('Não sei instalar isto neste sistema.'))
      // As root it is the same as package.install, and asks for the same.
      if (!system.own) requireCapability(who, 'system.manage')
      return system.own ? { ...draft, commands: copyable(copy, false), effects: effectsOf(context, who), ...(refused ? { blocked: refused } : {}) } : rootPlan(context, who, ['package', name ?? ''], { ...draft, copy, refused })
    }
    if (spec.agent && found.path) return { title: text('Instalar {{name}}', { name: spec.name }), steps: [], commands: [], effects: effectsOf(context, who), blocked: already }
    const made = await installSteps(found, version, tools), same = found.versions.some(item => item.from !== 'system' && (item.raw === made.version || item.version === made.version))
    return {
      title: made.version ? text('Instalar {{name}} {{version}}', { name: spec.name, version: made.version }) : text('Instalar {{name}}', { name: spec.name }), steps: made.steps.map(step => step.what), commands: made.steps.map(step => written(step.command)),
      effects: effectsOf(context, who, { notes: [text('Fica só na conta deste usuário, sem root.'), ...(made.version && found.versions.length ? [text('As versões que já existem continuam.')] : [])] }),
      ...(same ? { blocked: text('Esta versão já está instalada.') } : {}),
    }
  },
  async run({ tool, version }, _secrets, task, context) {
    const tools = toolsOf(context), found = await tools.find(tool), { spec } = found, { family, own } = distro()
    try {
      if (spec.agent || spec.runtime) return await perform(task, (await installSteps(found, version, tools)).steps)
      const name = family === 'unknown' ? undefined : spec.packages?.[family]
      if (!name || family === 'unknown') throw new HttpError(409, 'Não sei instalar isto neste sistema.')
      task.step(0, 'running')
      if (own) await follow(task, COMMANDS[family].install(name)); else await lasting(task, context, ['package', name])
    } finally { clearAgentCache(); tools.changed() }
  },
}
