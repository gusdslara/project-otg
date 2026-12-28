import { readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs'
import { isMainThread, Worker, workerData } from 'node:worker_threads'

/**
 * A main loop that is stuck answers nobody and nothing restarts it, because the process is still there. This thread counts the beats of the
 * loop and ends the process, so that whoever keeps it running starts it again. It counts beats and not time: a machine that slept, or a
 * process that was held, misses nothing.
 */
export const watchdogRules = { looks: 60, everyMs: 1000, endings: 3, windowMs: 30 * 60_000 }
type Rules = typeof watchdogRules
type Setup = { watchdog: true; beats: SharedArrayBuffer; file?: string; name: string; rules: Rules }

/** When this service was ended here, within the time that counts. */
export function endingsIn(file: string | undefined, windowMs = watchdogRules.windowMs, now = Date.now()): number[] {
  if (!file) return []
  try {
    const { endings } = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(endings) ? endings.filter(at => typeof at === 'number' && at <= now && now - at < windowMs) : []
  } catch { return [] }
}

/** Called only after the start: the copy of the database and the migrations hold the loop for as long as they need. */
export function startWatchdog({ file, name, rules = watchdogRules }: { file?: string; name: string; rules?: Rules }): { stop(): void } {
  // From inside a container the first process does not receive this end: there somebody else has to be the first (init: true).
  if (process.pid === 1) { console.error('O vigia de travamento está desligado: o OTG é o primeiro processo deste contêiner. Use init: true.'); return { stop() {} } }
  const looks = Number(process.env.OTG_WATCHDOG_LOOKS) || rules.looks, beats = new SharedArrayBuffer(4), counter = new Int32Array(beats)
  const recent = endingsIn(file, rules.windowMs)
  if (recent.length) console.error(recent.length >= rules.endings ? `${name} travou ${recent.length} vezes em pouco tempo. Se travar de novo agora, não será encerrado: veja o registro.` : `${name} tinha travado e foi encerrado pelo vigia.`)
  const setup: Setup = { watchdog: true, beats, file, name, rules: { ...rules, looks } }
  let thread: Worker
  try { thread = new Worker(new URL(import.meta.url), { workerData: setup, execArgv: [], env: {}, resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8 } }) } catch (error) {
    console.error('O vigia de travamento não ligou:', error instanceof Error ? error.message : 'falha desconhecida')
    return { stop() {} }
  }
  thread.on('error', error => console.error('O vigia de travamento parou:', error instanceof Error ? error.message : 'falha desconhecida'))
  thread.unref()
  const timer = setInterval(() => { Atomics.add(counter, 0, 1) }, rules.everyMs)
  timer.unref()
  return { stop() { clearInterval(timer); void thread.terminate() } }
}

function watch({ beats, file, name, rules }: Setup) {
  const counter = new Int32Array(beats), say = (text: string) => { try { writeSync(2, text + '\n') } catch { /* Nobody reads it. */ } }
  const noted = (endings: number[]) => {
    if (!file) return false
    try { writeFileSync(file + '.tmp', JSON.stringify({ endings }), { mode: 0o600 }); renameSync(file + '.tmp', file); return true } catch { return false }
  }
  let last = 0, still = 0, told = false
  setInterval(() => {
    const now = Atomics.load(counter, 0)
    if (now !== last) { last = now; still = 0; told = false; return }
    if (++still < rules.looks) return
    still = 0
    const recent = endingsIn(file, rules.windowMs)
    if (recent.length >= rules.endings) {
      if (!told) say(`${name} travou de novo. O vigia já o encerrou ${recent.length} vezes em pouco tempo e agora só avisa.`)
      told = true
      return
    }
    // The count is what keeps a service that always gets stuck from being ended forever. Without it, as with a full disk, it only warns.
    if (!noted([...recent, Date.now()])) {
      if (!told) say(`${name} parou de responder, e o vigia não conseguiu anotar isso. Sem a conta de quantas vezes, ele só avisa.`)
      told = true
      return
    }
    say(`${name} parou de responder por ${Math.round(rules.looks * rules.everyMs / 1000)} s. O vigia encerra o processo para ele começar de novo.`)
    // Nothing gentler reaches a loop that is stuck. The database is written so as to survive it.
    process.kill(process.pid, 'SIGKILL')
  }, rules.everyMs)
}

if (!isMainThread && (workerData as Setup | null)?.watchdog === true) watch(workerData as Setup)
