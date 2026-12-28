import { spawn } from 'node:child_process'
import { basename } from 'node:path'
import { constants } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { stateDir } from '../dev/cli.ts'
import { askHold, HOLD_LIMIT, holdDoor, holdDuring, type Hold } from '../work/holds.ts'

const USE = `Uso: otg manter-ligada <tempo> [motivo]
     otg manter-ligada -- <comando>
     otg manter-ligada

  <tempo>       De 1 minuto a 24 horas: 45m, 3h, 1h30.
  -- <comando>  Roda o comando e segura a máquina até ele terminar.
  sem nada      Mostra o que segura a máquina ligada pelo terminal.

Só segura: não liga nem para nada. No painel aparece como "pelo terminal", e quem administra a máquina pode cancelar.`

/** "3h", "90m", "1h30", "45 min". Undefined when it is none of these. */
export function durationOf(text: string): number | undefined {
  const [, hours, more] = /^(\d{1,3})\s*h(?:\s*(\d{1,2})\s*(?:m|min)?)?$/i.exec(text) ?? [], minutes = /^(\d{1,4})\s*(?:m|min)$/i.exec(text)?.[1]
  return hours ? (Number(hours) * 60 + Number(more ?? 0)) * 60_000 : minutes ? Number(minutes) * 60_000 : undefined
}
const hour = (at: number) => new Date(at).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })
const line = ({ until, note, command }: Hold) => command ? 'enquanto roda ' + command : 'até ' + hour(until) + (note ? ' (' + note + ')' : '')

/** Runs what was asked, as if it had been typed alone. The machine is held beside it: with the OTG off, or starting again, the command goes on all the same. */
async function during(path: string | undefined, command: string[]) {
  const child = spawn(command[0]!, command.slice(1), { stdio: 'inherit' })
  let over = false, release: (() => void) | undefined, warned = false
  const warn = (text: string) => { if (!warned && !over) { warned = true; console.error(text) } }
  const ended = new Promise<number>(done => {
    child.once('error', error => { console.error((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'Não achei o comando ' + command[0] + '.' : 'O comando não pôde ser iniciado.'); done(127) })
    child.once('close', (code, signal) => done(code ?? 128 + (signal ? constants.signals[signal] : 0)))
  }).finally(() => { over = true; release?.() })
  // The terminal gives Ctrl+C to both. What comes only to this one goes on to the command, and it is the end of the command that ends this.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => { if (signal !== 'SIGINT') child.kill(signal) })
  void (async () => {
    while (!over && path) {
      await new Promise<void>(done => {
        release = holdDuring(path, basename(command[0]!), said => { if (said.error) warn('A máquina não está sendo segurada: ' + said.error); else warned = false }, done)
      })
      if (over) return
      warn('O serviço do OTG não está ligado nesta máquina. O comando segue, e a máquina só é segurada quando ele voltar.')
      await wait(2000, undefined, { ref: false })
    }
  })()
  if (!path) warn('Não achei o OTG desta máquina. O comando segue sem segurar a máquina.')
  process.exitCode = await ended
}

/** "otg manter-ligada": keeps this machine on for a while, also when nothing the OTG sees is running. For a person at the terminal and for the AIs: it only holds. */
export async function runHold(args: string[]) {
  const fail = (text: string) => { console.error(text); process.exitCode = 1 }, dir = stateDir(), path = dir && holdDoor(dir), split = args.indexOf('--')
  if (split === 0) return args.length > 1 ? during(path, args.slice(1)) : fail(USE)
  if (args.includes('--help')) return console.log(USE)
  if (args.some(arg => arg.startsWith('-'))) return fail(USE)
  const ms = args[0] === undefined ? undefined : durationOf(args[0])
  if (args.length && (ms === undefined || ms < 60_000 || ms > HOLD_LIMIT)) return fail(ms === undefined ? USE : 'Diga por quanto tempo, de 1 minuto a 24 horas.')
  if (!path) return fail('Não achei o OTG desta máquina.')
  const said = await askHold(path, ms === undefined ? { action: 'list' } : { action: 'hold', ms, ...(args.length > 1 ? { note: args.slice(1).join(' ') } : {}) })
  if (!said) return fail('O serviço do OTG não está ligado nesta máquina.')
  if (said.error) return fail(said.error)
  if (ms !== undefined) return console.log('A máquina não para sozinha até ' + hour(said.until!) + '.')
  console.log(said.items?.length ? said.items.map(item => 'Mantida ligada pelo terminal ' + line(item) + '.').join('\n') : 'Ninguém pediu pelo terminal para esta máquina ficar ligada.')
}
