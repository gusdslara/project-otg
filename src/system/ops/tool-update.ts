import { clearAgentCache } from '../../agents.ts'
import type { HostContext } from '../../modules.ts'
import { specOf } from '../../tools/catalog.ts'
import { toolsOf } from '../../tools/state.ts'
import { perform, updateSteps, type Step } from '../../tools/steps.ts'
import { effectsOf } from '../effects.ts'
import { written } from '../exec.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'

async function stepsOf(ids: string[], context: HostContext) {
  const tools = toolsOf(context), steps: Step[] = [], locked: string[] = []
  for (const id of ids) {
    const found = await tools.find(id)
    if (tools.abilities(found).actions.includes('tool.update')) steps.push(...await updateSteps(found, tools)); else locked.push(found.spec.name)
  }
  return { steps, locked }
}

export const toolUpdate: Operation<'tool.update'> = {
  alone: true,
  validate(params) {
    const { tools } = fields(params, ['tools'])
    if (!Array.isArray(tools) || !tools.length || tools.length > 40 || tools.some(tool => !specOf(tool))) throw invalid('ferramentas')
    return { tools: [...new Set(tools as string[])] }
  },
  async plan({ tools: ids }, context, who) {
    const { steps, locked } = await stepsOf(ids, context)
    return {
      title: ids.length === 1 ? text('Atualizar {{name}}', { name: specOf(ids[0])!.name }) : text('Atualizar {{count}} ferramentas', { count: ids.length }), steps: steps.map(step => step.what), commands: steps.map(step => written(step.command)),
      effects: effectsOf(context, who, { notes: [
        ...(ids.some(id => specOf(id)!.runtime) ? [text('A versão de agora continua instalada, para o projeto que pede por ela.')] : []),
        ...(locked.length ? [text('Ficam de fora, porque não foram instaladas nesta conta: {{names}}.', { names: locked.join(', ') })] : []),
      ] }),
      ...(steps.length ? {} : { blocked: locked.length ? text('Nada para atualizar daqui: o que veio com o sistema atualiza com ele.') : text('Já está na versão mais nova.') }),
    }
  },
  async run({ tools: ids }, _secrets, task, context) {
    try { await perform(task, (await stepsOf(ids, context)).steps) } finally { clearAgentCache(); toolsOf(context).changed() }
  },
}
