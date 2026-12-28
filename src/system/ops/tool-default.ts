import { HttpError } from '../../common.ts'
import type { HostContext } from '../../modules.ts'
import { specOf } from '../../tools/catalog.ts'
import { MANAGERS } from '../../tools/managers.ts'
import { toolsOf } from '../../tools/state.ts'
import { effectsOf, projectNames } from '../effects.ts'
import { follow, written } from '../exec.ts'
import { fields, invalid, text, VERSION, word, type Operation } from '../operation.ts'

async function target(tool: string, version: string, context: HostContext) {
  const tools = toolsOf(context), found = await tools.find(tool), one = found.versions.find(item => item.from !== 'system' && (item.version === version || item.raw === version))
  if (!one) throw new HttpError(404, 'Esta versão não está instalada.')
  return { tools, found, one, command: MANAGERS[one.from as keyof typeof MANAGERS].use(found.spec, one.raw) }
}

export const toolDefault: Operation<'tool.default'> = {
  alone: true,
  validate(params) {
    const { tool, version } = fields(params, ['tool', 'version']), spec = specOf(tool)
    if (!spec?.runtime) throw invalid('ferramenta')
    return { tool: spec.id, version: word(version, VERSION, 'versão') }
  },
  async plan({ tool, version }, context, who) {
    const { found, one, command } = await target(tool, version, context), { spec } = found
    // Whoever says a version goes on with it; the change reaches the others.
    const reached = [...found.wants].filter(([, wanted]) => !/^[~^=v]*\s*\d/.test(wanted.trim())).map(([id]) => id)
    return {
      title: text('Usar {{name}} {{version}} como padrão', { name: spec.name, version: one.version }), steps: [text('Mudar a versão padrão')], commands: [written(command)],
      effects: effectsOf(context, who, { notes: [text('Vale para os terminais e as sessões que abrirem depois.'), ...(reached.length ? [text('Projetos que não dizem a versão e passam a usar esta: {{names}}.', { names: projectNames(context, who, reached).join(', ') })] : [])] }),
      ...(one.active ? { blocked: text('Esta versão já é a padrão.') } : {}),
    }
  },
  async run({ tool, version }, _secrets, task, context) {
    const { tools, command } = await target(tool, version, context)
    task.step(0, 'running')
    try { await follow(task, command) } finally { tools.changed() }
  },
}
