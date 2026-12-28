import { sep } from 'node:path'
import { clearAgentCache } from '../../agents.ts'
import { HttpError } from '../../common.ts'
import type { HostContext } from '../../modules.ts'
import { specOf } from '../../tools/catalog.ts'
import { toolsOf } from '../../tools/state.ts'
import { perform, removeSteps } from '../../tools/steps.ts'
import { effectsOf, projectNames } from '../effects.ts'
import { written } from '../exec.ts'
import { fields, invalid, text, VERSION, word, type Operation } from '../operation.ts'

async function target(tool: string, version: string | undefined, context: HostContext) {
  const tools = toolsOf(context), found = await tools.find(tool), { spec } = found
  if (!found.path && !found.versions.length) throw new HttpError(404, 'Esta ferramenta não está instalada.')
  if (!spec.runtime) return { tools, found, one: undefined, own: tools.abilities(found).actions.includes('tool.remove') }
  const mine = found.versions.filter(item => item.from !== 'system'), one = version === undefined ? mine.length === 1 ? mine[0] : undefined : found.versions.find(item => item.version === version || item.raw === version)
  if (!one && version === undefined && mine.length > 1) throw new HttpError(400, 'Escolha qual versão remover.')
  if (!one && version !== undefined) throw new HttpError(404, 'Esta versão não está instalada.')
  return { tools, found, one, own: Boolean(one && one.from !== 'system') }
}

export const toolRemove: Operation<'tool.remove'> = {
  alone: true,
  validate(params) {
    const { tool, version } = fields(params, ['tool', 'version']), spec = specOf(tool)
    if (!spec) throw invalid('ferramenta')
    if (version === undefined) return { tool: spec.id }
    if (!spec.runtime) throw new HttpError(400, 'Esta ferramenta não tem versões para escolher.')
    return { tool: spec.id, version: word(version, VERSION, 'versão') }
  },
  async plan({ tool, version }, context, who) {
    const { tools, found, one, own } = await target(tool, version, context), { spec } = found, name = one ? spec.name + ' ' + one.version : spec.name
    const users = one ? tools.users(found, one) : [...found.wants.keys()], alive = one ? [...found.running.get(one.raw) ?? []] : []
    const steps = own ? removeSteps(found, one) : []
    const blocked = !own ? text('Veio com o sistema: atualiza com ele e se remove no terminal.') : one?.path && process.execPath.startsWith(one.path + sep) ? text('O próprio OTG roda com esta versão.') : undefined
    return {
      title: text('Remover {{name}}', { name }), confirm: name, steps: steps.map(step => step.what), commands: steps.map(step => written(step.command)), ...(blocked ? { blocked } : {}),
      effects: effectsOf(context, who, { projects: alive, notes: [
        ...(users.length ? [text('Projetos que usam: {{names}}.', { names: projectNames(context, who, users).join(', ') })] : []),
        ...(spec.agent ? [text('A conta e as configurações dela ficam nesta máquina.')] : []),
      ] }),
    }
  },
  async run({ tool, version }, _secrets, task, context) {
    const { tools, found, one } = await target(tool, version, context)
    try { await perform(task, removeSteps(found, one)) } finally { clearAgentCache(); tools.changed() }
  },
}
