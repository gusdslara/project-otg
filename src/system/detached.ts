import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { uptime } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { cleanEnv, OpError, run, which, type Command } from './exec.ts'
import type { OpHandle } from './operation.ts'
import { peek, timing } from './places.ts'

/** Tells one start of the machine from another: the number the system draws at each one or, without it, the minute it started. */
export const bootMark = () => peek('/proc/sys/kernel/random/boot_id')?.trim() || String(Math.round((Date.now() - uptime() * 1000) / 60_000))
export const sameBoot = (a: string, b: string) => a === b || (/^\d+$/.test(a) && /^\d+$/.test(b) && Math.abs(Number(a) - Number(b)) <= 1)

/** What survives the end of this service: a folder for each task, with a mark, what the command says and how it ended. */
export function detachedTask(stateDir: string, id: string) {
  const folder = join(stateDir, 'tarefas', id), log = join(folder, 'saida'), end = join(folder, 'fim'), mark = join(folder, 'inicio')
  const read = (file: string) => { try { return readFileSync(file, 'utf8') } catch { return undefined } }
  const begin = (value: string) => { mkdirSync(folder, { recursive: true, mode: 0o700 }); writeFileSync(mark, value, { mode: 0o600 }) }
  const remove = () => rmSync(folder, { recursive: true, force: true })
  return {
    begin, end: remove, exists: () => existsSync(mark), startedOn: () => read(mark) ?? '',
    /** Runs a command that will stop this same service. systemd ends everything of a service together, so it goes to a unit of its own. */
    async launch(command: Command) {
      begin(bootMark())
      const args = ['-c', '"$@" >"$0/saida" 2>&1; echo $? >"$0/fim.novo"; mv "$0/fim.novo" "$0/fim"', folder, command.file, ...command.args], env = cleanEnv(command.env)
      if (which('systemd-run')) {
        const { code } = await run('systemd-run', ['--user', '--quiet', '--collect', '--unit=otg-tarefa-' + id, ...Object.entries(env).flatMap(([name, value]) => value === undefined ? [] : ['--setenv=' + name + '=' + value]), '--', '/bin/sh', ...args])
        if (code === 0) return
      }
      const out = openSync(log, 'a', 0o600)
      try { spawn('sh', args, { env, detached: true, stdio: ['ignore', out, out] }).unref() } finally { closeSync(out) }
    },
    /** Follows it from this service or from the one that came after. */
    async watch(task: OpHandle, limitMs = timing.detachedMs) {
      let last = ''
      const ended = await task.firm(async () => {
        let told = 0
        for (const until = Date.now() + limitMs; Date.now() < until && !task.signal.aborted; await wait(timing.watchMs, undefined, { ref: false })) {
          const code = read(end), output = read(log) ?? ''
          if (output.length > told) { task.output(output.slice(told)); told = output.length; last = output.trim().split(/[\r\n]+/).at(-1)!.trim().slice(0, 300) }
          if (code !== undefined) return Number(code)
          if (!sameBoot(read(mark) ?? '', bootMark())) return 'boot'
        }
      })
      // The service is closing: the next one finds the folder and goes on from there.
      if (task.signal.aborted) return
      remove()
      if (ended === undefined) throw new OpError('Passou do tempo e não terminou. Confira no terminal da máquina.')
      if (ended === 'boot') throw new OpError('A máquina reiniciou no meio. Confira no terminal dela.')
      if (ended !== 0) throw last ? new OpError('{{line}}', { line: task.clean(last) }) : new OpError('Terminou com erro, sem dizer o motivo.')
    },
  }
}
