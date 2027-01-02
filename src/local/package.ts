import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isNewer } from '../../shared/version.ts'

const own = (): string => String(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version)
/** What a package of the system (.deb, .rpm, .pkg, the box of Windows and Android) left in this machine: its version and the command that changes to it. */
export function carried(roots = ['/usr', '/usr/local']): { version: string; command: string } | undefined {
  for (const root of roots) try { return { version: readFileSync(join(root, 'lib/project-otg/VERSAO'), 'utf8').trim(), command: join(root, 'bin/otg') } } catch { /* Not installed from there. */ }
}

/**
 * otg atualizar, when who answers is the command of the account, which comes first in the PATH, and not the one of the package. Only the
 * package knows how to open what it brought; it calls this one back when it has nothing newer, and so there is no going around.
 */
export function runUpdate(args: string[], { version = own(), roots, run = (file: string, rest: string[]) => spawnSync(file, rest, { stdio: 'inherit' }).status ?? 1 }: { version?: string; roots?: string[]; run?: (file: string, args: string[]) => number } = {}): number {
  const brought = carried(roots)
  if (brought && isNewer(brought.version, version)) return run(brought.command, ['atualizar', ...args])
  console.log(`Este OTG está na versão ${version}, e nenhum pacote desta máquina traz uma mais nova.\nPara procurar uma: bash ~/.local/share/otg/atual/scripts/atualizar-pc.sh`)
  return 0
}
