import { statSync } from 'node:fs'
import type { Text } from '../../../shared/contract.ts'
import { aptCost, ramOf } from '../../desktop/cost.ts'
import { desktopOf } from '../../desktop/index.ts'
import { look } from '../../desktop/look.ts'
import type { HostContext } from '../../modules.ts'
import { distro, type Family } from '../distro.ts'
import { fields, text, type Operation } from '../operation.ts'
import { at, peek, present } from '../places.ts'
import { lasting, rootPlan, unknownSystem } from '../root.ts'

/** The same commands the helper runs, to copy when it is not here. */
const INSTALL: Partial<Record<Family, string>> = { debian: 'apt-get install --no-install-recommends', fedora: 'dnf install', suse: 'zypper install', arch: 'pacman -S --needed', alpine: 'apk add' }
const REMOVE: Partial<Record<Family, string>> = { debian: 'apt-get remove', fedora: 'dnf remove', suse: 'zypper remove', arch: 'pacman -R', alpine: 'apk del' }
/** What the helper wrote down when it installed. */
const LIST = '/var/lib/otg/desktop-packages'

const megabytes = (bytes: number) => Math.round(bytes / 1024 ** 2)
const without = (): Text | undefined => { const lines = peek('/proc/swaps')?.trim().split('\n'); return lines && lines.length < 2 ? text('Esta máquina não tem swap: se a memória acabar com a tela ligada, programas fecham. Crie o swap antes.') : undefined }
const told = (context: HostContext) => { desktopOf(context)?.changed(); context.publish('machine', { machine: context.machine() }) }

export const desktopInstall: Operation<'desktop.install'> = {
  alone: true,
  validate(params) { fields(params ?? {}, []); return {} },
  async plan(_params, context, who) {
    const system = distro(), { ready, server, desktop, waylandOnly, packages = [] } = look(), ram = ramOf(look()), only = Boolean(desktop)
    const cost = packages.length ? await aptCost(packages) : {}, swap = without()
    const refused = ready.ready ? text('A área de trabalho já está instalada nesta máquina.') : unknownSystem(system) ?? (packages.length ? undefined : text(ready.reason ?? 'Não sei instalar isto neste sistema.'))
    return rootPlan(context, who, ['desktop', 'install', ...(only ? ['vnc'] : [])], {
      title: only ? text('Instalar o acesso à tela, com o {{desktop}} que já existe', { desktop: desktop!.name }) : text('Instalar a área de trabalho'),
      steps: [only ? text('Baixar e instalar o TigerVNC') : server ? text('Baixar e instalar o XFCE') : text('Baixar e instalar o TigerVNC e o XFCE')], refused,
      copy: INSTALL[system.family as Family] && packages.length ? ['sudo ' + INSTALL[system.family as Family] + ' ' + packages.join(' ')] : [],
      effects: { ...cost, notes: [
        text('Ligada, usa cerca de {{size}} MB de memória. Nada sobe com a máquina: ela liga quando alguém abre e desliga depois de 15 min sem uso.', { size: megabytes(ram) }),
        text('O OTG não abre porta nenhuma: a tela só chega pelo painel. Um programa aberto nela ainda pode escutar na rede, e aí a tela avisa.'),
        ...(waylandOnly ? [text('O KDE Plasma desta máquina só tem a sessão Wayland e continua como está. Para usar o Plasma, instale antes a sessão X11 dele pelo sistema.')] : []),
        ...(swap ? [swap] : []),
      ] },
    })
  },
  async run(_params, _secrets, task, context) {
    const { desktop } = look()
    task.step(0, 'running')
    try { await lasting(task, context, ['desktop', 'install', ...(desktop ? ['vnc'] : [])]) } finally { told(context) }
  },
}

/** Only root reads the folder after some operations: then nobody here can say that there is nothing to remove. */
function nothing(): boolean {
  if (present(LIST)) return false
  try { statSync(at(LIST)) } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' }
  return false
}
export const desktopRemove: Operation<'desktop.remove'> = {
  alone: true,
  validate(params) { fields(params ?? {}, []); return {} },
  async plan(_params, context, who) {
    const system = distro(), list = (peek(LIST) ?? '').split('\n').filter(Boolean)
    return rootPlan(context, who, ['desktop', 'remove'], {
      title: text('Remover a área de trabalho'), steps: [text('Desligar a tela'), text('Remover só o que o OTG instalou')], confirm: context.machine().name,
      refused: unknownSystem(system) ?? (system.own || nothing() ? text('O OTG não instalou área de trabalho nesta máquina. O que existir foi posto por fora e se remove no terminal.') : undefined),
      copy: REMOVE[system.family as Family] && list.length ? ['sudo ' + REMOVE[system.family as Family] + ' ' + list.join(' ')] : [],
      effects: { notes: [text('O que estiver aberto na tela fecha sem salvar.'), text('Uma área de trabalho que já existia antes continua, e os arquivos de cada pessoa também.')] },
    })
  },
  async run(_params, _secrets, task, context) {
    task.step(0, 'running')
    await desktopOf(context)?.stop()
    task.step(0, 'done')
    task.step(1, 'running')
    try { await lasting(task, context, ['desktop', 'remove']) } finally { told(context) }
  },
}
