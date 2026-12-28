import { statfsSync } from 'node:fs'
import { fields, invalid, text, type Operation } from '../operation.ts'
import { at, peek } from '../places.ts'
import { lasting, rootPlan } from '../root.ts'

const FILE = '/swapfile-otg', MB = 2 ** 20
export const swapFile = () => (peek('/proc/swaps') ?? '').split('\n').some(line => line.startsWith(FILE + ' ') || line.startsWith(FILE + '\t'))

export const swapCreate: Operation<'swap.create'> = {
  alone: true,
  validate(params) {
    const { sizeMb } = fields(params, ['sizeMb'])
    if (!Number.isSafeInteger(sizeMb) || (sizeMb as number) < 256 || (sizeMb as number) > 65_536) throw invalid('tamanho do swap, de 256 a 65536 MB')
    return { sizeMb: sizeMb as number }
  },
  async plan({ sizeMb }, context, who) {
    const disk = (() => { try { return statfsSync(at('/')) } catch { return undefined } })(), bytes = sizeMb * MB
    const refused = peek('/proc/swaps') === undefined ? text('Esta máquina não tem swap que o OTG possa criar.') : swapFile() ? text('O swap do OTG já existe. Remova antes de criar outro.')
      : disk && disk.bavail * disk.bsize < bytes + 1024 * MB ? text('Não há espaço: precisa sobrar 1 GB no disco depois do swap.') : undefined
    return rootPlan(context, who, ['swap', String(sizeMb)], {
      title: text('Criar {{size}} MB de swap', { size: sizeMb }), steps: [text('Criar o arquivo, ligar o swap e manter depois de reiniciar')], refused, effects: { diskBytes: bytes },
      copy: [`sudo dd if=/dev/zero of=${FILE} bs=1M count=${sizeMb}`, 'sudo chmod 600 ' + FILE, 'sudo mkswap ' + FILE, 'sudo swapon ' + FILE, `echo '${FILE} none swap sw 0 0' | sudo tee -a /etc/fstab`],
    })
  },
  async run({ sizeMb }, _secrets, task, context) {
    task.step(0, 'running')
    await lasting(task, context, ['swap', String(sizeMb)])
  },
}
