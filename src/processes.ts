import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { bootId } from './always/boot.ts'

/** One process, and not another that got the same number later: when it started, and in which start of the machine. */
export type Identity = { pid: number; start: string; boot: string | null }

/** When a process started, in the words of the system. Undefined when it does not exist any more, or already ended and only waits to be collected. */
function startOf(pid: number): string | undefined {
  try {
    // The name of the program goes in parentheses and may have spaces and parentheses of its own.
    const fields = readFileSync('/proc/' + pid + '/stat', 'utf8').split(') ').at(-1)!.split(' ')
    return fields[0] === 'Z' || fields[0] === 'X' ? undefined : fields[19]
  } catch { if (seesProcesses()) return }
  try { return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined } catch { return }
}
let shown: boolean | undefined
/** Only Linux and Termux show the processes as files. */
const seesProcesses = () => shown ??= (() => { try { return readFileSync('/proc/' + process.pid + '/stat', 'utf8').length > 0 } catch { return false } })()

export function identify(pid: number): Identity | undefined {
  const start = Number.isInteger(pid) && pid > 1 ? startOf(pid) : undefined
  return start === undefined ? undefined : { pid, start, boot: bootId() ?? null }
}
export function sameBoot({ boot }: Pick<Identity, 'boot'>): boolean {
  const now = bootId()
  return !boot || !now || boot === now
}
export const living = (who: Identity) => sameBoot(who) && startOf(who.pid) === who.start

/** Looks once more right before each signal: the number may belong to somebody else by now. True when it was sent. */
export function signalTo(who: Identity, signal: NodeJS.Signals, group = false): boolean {
  if (!living(who)) return false
  try { process.kill(group ? -who.pid : who.pid, signal); return true } catch { return false }
}

/** The processes of this user with a variable in their environment, which they got from the one that started them. */
export function carrying(name: string, value: string, command?: RegExp): Identity[] {
  let pids: string[]
  try { pids = readdirSync('/proc') } catch { return [] }
  return pids.filter(pid => /^\d+$/.test(pid) && Number(pid) !== process.pid).flatMap(pid => {
    try {
      if (command && !command.test(readFileSync('/proc/' + pid + '/cmdline', 'utf8'))) return []
      if (!readFileSync('/proc/' + pid + '/environ', 'utf8').split('\0').includes(name + '=' + value)) return []
      const who = identify(Number(pid))
      return who ? [who] : []
    } catch { return [] }
  })
}
