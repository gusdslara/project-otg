import { lstatSync } from 'node:fs'
import type { Helper, Text } from '../../shared/contract.ts'
import type { HelperService, HostContext } from '../modules.ts'
import { OpError, run, type Command } from './exec.ts'
import { text } from './operation.ts'
import { places, timing } from './places.ts'

export interface HelperControl extends HelperService {
  /** What is known without waiting; it is asked again in the background. */
  seen(): Helper
  /** The command that changes the machine. The helper checks every argument again. */
  command(...args: string[]): Command
  /** Why root operations cannot run from here, or undefined when they can. */
  missing(): Promise<Text | undefined>
}

/** The only way to root: a small script, owned by root, that the owner of the machine installed. */
export function createHelper(): HelperControl {
  let known: { at: number; level: Helper } | undefined, asking: Promise<Helper> | undefined
  const command = (...args: string[]): Command => ({ file: 'sudo', args: ['-n', places.helper, ...args] })

  async function ask(): Promise<Helper> {
    try {
      const file = lstatSync(places.helper)
      // Anybody could have written it, so it is not the one that was accepted.
      if (!file.isFile() || (!places.root && file.uid !== 0) || file.mode & 0o022) return 'none'
    } catch { return 'none' }
    const allowed = async (...args: string[]) => { const { file, args: all } = command(...args); return (await run(file, all, { timeout: 15_000 })).code === 0 }
    // "ready" does nothing; it only passes with the rule that lets the machine be changed.
    return await allowed('ready') ? 'full' : await allowed('read', 'check') ? 'read' : 'none'
  }
  /** Every refusal of sudo is written in the log of the system, so the screens live with an answer of ten minutes; an operation asks again. */
  function level(age = timing.cacheMs * 10): Promise<Helper> {
    if (known && Date.now() - known.at < age) return Promise.resolve(known.level)
    return asking ??= ask().then(found => { known = { at: Date.now(), level: found }; return found }).finally(() => { asking = undefined })
  }
  return {
    level: () => level(), command,
    seen() { void level(); return known?.level ?? 'none' },
    async read(verb, args = []) {
      if (await level() === 'none') throw new OpError('A leitura com root não foi liberada nesta máquina.')
      const { file, args: all } = command('read', verb, ...args), { code, out, err } = await run(file, all, { timeout: verb === 'space' ? timing.spaceMs : 20_000 })
      if (code !== 0) throw new OpError('{{line}}', { line: err.trim().split('\n').at(-1)?.slice(0, 300) || 'O ajudante com root não respondeu.' })
      return out
    },
    async missing() {
      const found = await level(timing.cacheMs)
      if (found === 'full') return undefined
      return text(found === 'read' ? 'O ajudante com root desta máquina só pode ler. Rode os comandos no terminal dela.' : 'Falta o ajudante com root. Rode os comandos no terminal da máquina.')
    },
  }
}
/** The helper with everything it can do. Only the operations change the machine through it. */
export const helperOf = (context: HostContext) => context.services.helper as HelperControl

/** The sections of "read check". */
export function sections(output: string): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  let name = ''
  for (const line of output.split('\n')) {
    const title = /^\[(\w+)\]$/.exec(line)
    if (title) found[name = title[1]] = []
    else if (name && line.trim()) found[name].push(line)
  }
  return found
}
