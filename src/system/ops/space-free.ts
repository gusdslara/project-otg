import { HttpError } from '../../common.ts'
import type { HostContext } from '../../modules.ts'
import { COMMANDS, distro } from '../distro.ts'
import { copyable, effectsOf } from '../effects.ts'
import { follow, run, which, written, type Command } from '../exec.ts'
import { helperOf } from '../helper.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'
import { unknownSystem } from '../root.ts'

const WHAT = ['docker-images', 'docker-cache', 'package-cache'] as const
type What = (typeof WHAT)[number]
const VERB: Record<What, string> = { 'docker-images': 'images', 'docker-cache': 'cache', 'package-cache': 'packages' }
const STEP: Record<What, string> = { 'docker-images': 'Apagar as imagens que nenhum contêiner usa', 'docker-cache': 'Apagar o cache de construção do Docker', 'package-cache': 'Apagar os pacotes já instalados do cache' }

async function pieces(what: What[], context: HostContext): Promise<{ what: What; command: Command; root: boolean; copy?: Command }[]> {
  const docker = what.some(item => item !== 'package-cache') && which('docker') ? (await run('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 5000 })).code === 0 : false
  const { family, own } = distro()
  return what.map(item => {
    const direct: Command | undefined = item === 'package-cache' ? family === 'unknown' ? undefined : COMMANDS[family].clean : { file: 'docker', args: [item === 'docker-images' ? 'image' : 'builder', 'prune', '--all', '--force'] }
    return direct && (item === 'package-cache' ? own : docker) ? { what: item, command: direct, root: false } : { what: item, command: helperOf(context).command('clean', VERB[item]), root: true, copy: direct }
  })
}

export const spaceFree: Operation<'space.free'> = {
  alone: true,
  validate(params) {
    const { what } = fields(params, ['what'])
    if (!Array.isArray(what) || !what.length || what.some(item => !WHAT.includes(item))) throw invalid('o que liberar')
    return { what: WHAT.filter(item => what.includes(item)) }
  },
  async plan({ what }, context, who) {
    if (what.some(item => item !== 'package-cache') && !which('docker') && await helperOf(context).level() === 'none') throw new HttpError(409, 'Não há Docker nesta máquina.')
    const list = await pieces(what, context), root = list.some(item => item.root)
    const blocked = (what.includes('package-cache') ? unknownSystem() : undefined) ?? (root ? await helperOf(context).missing() : undefined)
    return {
      title: text('Liberar espaço no disco'), steps: what.map(item => text(STEP[item])), commands: list.map(item => blocked && item.root ? item.copy ? copyable([item.copy])[0] : '' : written(item.command)).filter(Boolean), blocked,
      effects: effectsOf(context, who, { notes: [...(what.includes('docker-images') ? [text('Uma imagem apagada é baixada ou construída de novo quando fizer falta.')] : []), text('Volumes e dados não são tocados.')] }),
    }
  },
  async run({ what }, _secrets, task, context) {
    for (const [index, { command, root }] of (await pieces(what, context)).entries()) { task.step(index, 'running'); await follow(task, command, { root }) }
  },
}
