import { COMMANDS, distro } from '../distro.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'
import { byHelper, rootPlan, unknownSystem } from '../root.ts'

export const updatesAuto: Operation<'updates.auto'> = {
  alone: true,
  validate(params) {
    const { enabled } = fields(params, ['enabled'])
    if (typeof enabled !== 'boolean') throw invalid('ligar ou desligar')
    return { enabled }
  },
  async plan({ enabled }, context, who) {
    const system = distro(), table = system.family === 'unknown' ? undefined : COMMANDS[system.family]
    return rootPlan(context, who, ['auto-updates', enabled ? 'on' : 'off'], {
      title: text(enabled ? 'Ligar as atualizações automáticas de segurança' : 'Desligar as atualizações automáticas'), steps: [text('Mudar a configuração do sistema')],
      copy: table?.auto?.[enabled ? 'on' : 'off'] ?? [],
      refused: unknownSystem(system) ?? (table?.auto ? undefined : text('O {{system}} não tem atualização automática que o OTG conheça.', { system: system.name })),
      effects: { notes: enabled ? [text('Só as correções de segurança entram sozinhas. A máquina não reinicia sozinha.')] : [] },
    })
  },
  async run({ enabled }, _secrets, task, context) {
    task.step(0, 'running')
    await byHelper(task, context, ['auto-updates', enabled ? 'on' : 'off'])
  },
}
