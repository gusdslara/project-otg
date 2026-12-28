import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { detectEnvironment, launcherIn, nodeIn, repairUnit, runnerIn, unitFileIn } from '../setup.ts'
import { run, which } from '../system/exec.ts'

const fileIn = (path: string) => { try { return readFileSync(path, 'utf8') } catch { return undefined } }
/** Who starts the OTG again on this machine, as the machine itself tells it. */
export type Keeper =
  /** restart and dropIns: what stands after every file that changes the unit. path: where a program without a folder is looked for. */
  | { kind: 'systemd'; version?: number; enabled: boolean; survives: boolean; program?: string; path?: string; restart?: string; dropIns: string[]; lacking: string[] }
  | { kind: 'runner' | 'termux'; file: string; text: string; program?: string }
  | { kind: 'none'; system: 'systemd' | 'termux' | 'other' }

export async function keeperOf(home = homedir(), env: NodeJS.ProcessEnv = process.env): Promise<Keeper> {
  const phone = detectEnvironment(env) === 'termux'
  if (!phone && which('systemctl')) {
    const { code, out } = await run('systemctl', ['--user', 'show', 'otg-host.service', '-p', 'LoadState,UnitFileState,OOMPolicy,Restart,ExecStart,Environment,DropInPaths'])
    const said = Object.fromEntries(out.split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])), text = fileIn(unitFileIn(home))
    if (code === 0 && said.LoadState === 'loaded' && text !== undefined) {
      const version = Number(/^systemd (\d+)/m.exec((await run('systemctl', ['--version'])).out)?.[1]) || undefined, before = text.split('\n')
      const line = /argv\[\]=(.*?) ; ignore_errors=/.exec(said.ExecStart ?? '')?.[1] ?? /^ExecStart=(.+)$/m.exec(text)?.[1] ?? '', found = nodeIn(line), program = found?.words[found.at]
      const pathIn = (value = '') => /(?:^|\s)"?PATH=([^\s"]+)/m.exec(value)?.[1]
      return {
        kind: 'systemd', version, enabled: said.UnitFileState === 'enabled', survives: said.OOMPolicy === 'continue' || (version ?? Infinity) < 243, program,
        ...(program && !program.includes('/') ? { path: pathIn(said.Environment) ?? pathIn((await run('systemctl', ['--user', 'show-environment'])).out) ?? '/usr/local/bin:/usr/bin:/bin' } : {}),
        ...(said.Restart ? { restart: said.Restart } : {}), dropIns: (said.DropInPaths ?? '').split(' ').filter(Boolean),
        // The program and the policy of memory have their own lines on the screen.
        lacking: repairUnit(text, { systemd: version, launcher: launcherIn(home) }).split('\n').filter(line => line && !before.includes(line) && !/^(ExecStart|OOMPolicy)=/.test(line))
          .concat(before.filter(line => /^After=.*network-online/.test(line))),
      }
    }
  }
  const file = runnerIn(home, env), text = fileIn(file)
  if (text === undefined) return { kind: 'none', system: phone ? 'termux' : which('systemctl') ? 'systemd' : 'other' }
  return { kind: phone ? 'termux' : 'runner', file, text, program: /^NODE_BIN="(.*)"$/m.exec(text)?.[1] }
}

/** The Node.js that would open the OTG at the next start, or undefined when there is none. */
export async function nodeOf(program: string | undefined, path = '', home = homedir()): Promise<{ path: string; tied: boolean } | undefined> {
  if (!program) return
  // Written without its folder, as in "/usr/bin/env node": the first one of that path is who opens it.
  if (!program.includes('/')) { const name = program; program = path.split(delimiter).filter(Boolean).map(folder => join(folder, name)).find(file => existsSync(file)); if (!program) return }
  if (program === launcherIn(home)) { const { code, out } = await run('sh', [program, '--qual']); return code === 0 && out.trim() ? { path: out.trim(), tied: false } : undefined }
  // The folder of a version goes away when a manager of versions changes it.
  return existsSync(program) ? { path: program, tied: /\/(\.nvm|\.volta|\.fnm|fnm|mise|\.asdf|\.nodenv)\//.test(program) } : undefined
}
