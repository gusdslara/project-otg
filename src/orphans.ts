import { readdirSync, readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'

/** Every agent process started by a host carries the mark of that host in its environment. */
export const HOST_MARK = 'OTG_HOST_OF'

/** The agents themselves, not what they started: a server left in background by a command keeps the same environment. */
const AGENT = /(?:^|\0)(?:acp|app-server|stream-json)(?:\0|$)/

function agentsOf(mark: string): number[] {
  let entries: string[]
  // Only where the system shows processes as files (Linux and Termux); elsewhere there is no safe way to tell whose they are.
  try { entries = readdirSync('/proc') } catch { return [] }
  return entries.filter(name => /^\d+$/.test(name) && Number(name) !== process.pid).map(Number).filter(pid => {
    try {
      return AGENT.test(readFileSync(`/proc/${pid}/cmdline`, 'utf8')) && readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(HOST_MARK + '=' + mark)
    } catch { return false }
  })
}

/** Ends the agents of a host that died without closing them: nobody reads what they write, and they would go on changing the files. */
export async function endOrphans(mark: string, patience = 3000): Promise<number> {
  const found = agentsOf(mark)
  const send = (pids: number[], signal: NodeJS.Signals) => { for (const pid of pids) try { process.kill(pid, signal) } catch { /* Already gone. */ } }
  send(found, 'SIGTERM')
  for (const end = Date.now() + patience; Date.now() < end; await wait(50)) if (!found.length || !agentsOf(mark).length) return found.length
  send(agentsOf(mark), 'SIGKILL')
  await wait(50)
  return found.length
}
