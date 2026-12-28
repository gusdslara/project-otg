import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { copyable, effectsOf } from '../effects.ts'
import { run, type Command } from '../exec.ts'
import { detachedTask } from '../detached.ts'
import { places } from '../places.ts'
import { fields, text, VERSION, word, type Operation } from '../operation.ts'

const HERE = resolve(fileURLToPath(new URL('../../../', import.meta.url)))
const updater = () => places.updater || join(HERE, 'scripts/atualizar-pc.sh')
/** The script of the repository goes on running from a copy, because it changes the repository itself. */
const updating = (script: string, version: string): Command => ({ file: 'bash', args: [script, '--version', version] })

export const otgUpdate: Operation<'otg.update'> = {
  alone: true,
  validate: params => ({ version: word(fields(params, ['version']).version, VERSION, 'versão') }),
  async plan({ version }, context, who) {
    const script = updater()
    const changed = existsSync(join(HERE, 'VERSAO')) ? { code: 0, out: '' } : existsSync(join(HERE, '.git')) ? await run('git', ['-C', HERE, 'status', '--porcelain', '--untracked-files=no']) : undefined
    const blocked = !changed || !existsSync(script) ? text('Este OTG não foi instalado de um jeito que ele saiba atualizar. Rode o instalador de novo no terminal da máquina.')
      // An older script takes no version and would go to the newest one, which is not what the plan says.
      : !readFileSync(script, 'utf8').includes('--version') ? text('O atualizador desta máquina ainda não aceita escolher a versão. Atualize no terminal dela.')
      : changed.code !== 0 || changed.out.trim() ? text('Há arquivos do OTG mudados à mão nesta máquina. Resolva no terminal dela antes de atualizar.') : undefined
    return {
      title: text('Atualizar o OTG para {{version}}', { version }), steps: [text('Guardar uma cópia, trocar a versão e conferir')], commands: copyable([updating(script, version)], false), blocked,
      effects: effectsOf(context, who, { sessions: true, notes: [text('O OTG desta máquina fica fora por cerca de um minuto. Se a versão nova não ligar, ele volta para a de agora.')] }),
    }
  },
  async run({ version }, _secrets, task, context) {
    const folder = join(context.stateDir, 'tarefas'), copy = join(folder, 'atualizar.sh'), outside = detachedTask(context.stateDir, task.id)
    task.step(0, 'running')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    copyFileSync(updater(), copy)
    await task.firm(() => outside.launch(updating(copy, version)))
    await outside.watch(task)
  },
}
