import { fields, text, type Operation } from '../operation.ts'
import { byHelper, rootPlan } from '../root.ts'
import { swapFile } from './swap-create.ts'

export const swapRemove: Operation<'swap.remove'> = {
  alone: true,
  validate(params) { fields(params ?? {}, []); return {} },
  async plan(_params, context, who) {
    return rootPlan(context, who, ['swap-off'], {
      title: text('Remover o swap'), steps: [text('Desligar o swap e apagar o arquivo')], confirm: context.machine().name,
      copy: ['sudo swapoff /swapfile-otg', "sudo sed -i '\\#^/swapfile-otg #d' /etc/fstab", 'sudo rm /swapfile-otg'],
      refused: swapFile() ? undefined : text('O OTG não criou swap nesta máquina. O que existir foi feito por fora e se remove no terminal.'),
      effects: { notes: [text('Sem swap, se a memória acabar, programas fecham.')] },
    })
  },
  async run(_params, _secrets, task, context) {
    task.step(0, 'running')
    await byHelper(task, context, ['swap-off'])
  },
}
