import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import type { Data } from './common.ts'
import { HOST_MARK } from './orphans.ts'
import { GO_ON } from './retries.ts'
import { antigravitySeen, codexSeen, transcriptOf } from './terminal-agents.ts'

// A conversation of the OTG is the same one the program of the AI keeps, so it may go on in a terminal. What was said there comes back
// from what that program saved, and while the terminal holds it nothing is written from here.

/** Where a program of an AI is open: its process and the terminal it is in, when it is in one. */
export type Open = { pid: number; tty: string | null }

const stat = (pid: number) => { try { const text = readFileSync('/proc/' + pid + '/stat', 'utf8'); return text.slice(text.lastIndexOf(')') + 2).split(' ') } catch { return undefined } }
/** The terminal of a process, as "who" and "ps" write it. */
export function ttyOf(pid: number): string | null {
  for (const fd of [0, 1, 2]) try { const [, name] = /^\/dev\/(pts\/\d+|tty\w+)$/.exec(readlinkSync('/proc/' + pid + '/fd/' + fd)) ?? []; if (name) return name } catch { /* Closed, or of another user. */ }
  return null
}
/** Opened by this same service, which knows by itself what it runs. */
function ours(pid: number): boolean {
  for (let at = pid, steps = 0; at > 1 && steps < 6; at = Number(stat(at)?.[1] ?? 0), steps++) if (at === process.pid) return true
  try { return readFileSync('/proc/' + pid + '/environ', 'utf8').split('\0').some(item => item.startsWith(HOST_MARK + '=')) } catch { return false }
}

/**
 * Alive, and not opened by this service, whose own programs are also in the list of Claude Code while they work and a moment after. One that
 * does not say its process, or a system that does not show them, counts as of somebody else.
 */
export const isForeign = (pid: number) => !(pid > 0) || stat(process.pid) === undefined || (stat(pid) !== undefined && !ours(pid))

/** Whether the processes of this system can be looked at. Without that nobody knows if a conversation is open in another program. */
export const seesPrograms = () => stat(process.pid) !== undefined
/**
 * Closes the program of an AI that holds a conversation, as closing its window does: it saves what it has and ends. Only a program of an AI is
 * closed, and one that does not end stays as it is.
 */
export async function closeProgram(pid: number, within = 8000): Promise<boolean> {
  const gone = () => { const [state] = stat(pid) ?? []; return state === undefined || state === 'Z' }
  if (!(pid > 1) || !seesPrograms() || ours(pid)) return false
  if (gone()) return true
  try {
    const args = readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0').slice(0, 2)
    if (!args.some(item => /^(claude|codex|agy)\b/.test(basename(item)) || /[/\\]claude-code[/\\]/.test(item))) return false
    process.kill(pid, 'SIGTERM')
  } catch { return gone() }
  for (const until = Date.now() + within; Date.now() < until;) { if (gone()) return true; await new Promise(resolve => setTimeout(resolve, 50)) }
  return gone()
}

const ID = /[0-9a-f]{8}-[0-9a-f-]{27,}/i
/**
 * The conversations of Antigravity and Codex that a program of this user has open now, also the ones that only wait for a new message. Each
 * of them says it in one of two ways: the id in the command, or the file of the conversation, which it keeps open. Claude Code tells it by itself.
 */
export function openPrograms(): Map<string, Open> {
  const found = new Map<string, Open>()
  let pids: string[]
  try { pids = readdirSync('/proc').filter(name => /^\d+$/.test(name)) } catch { return found }
  for (const name of pids) {
    const pid = Number(name)
    let args: string[]
    try { args = readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0').filter(Boolean) } catch { continue }
    // A script is seen as its interpreter first.
    const program = args.slice(0, 2).map(item => basename(item).replace(/\.(js|mjs|cjs)$/, '')).find(item => item === 'agy' || item === 'codex')
    if (!program || ours(pid)) continue
    const agent = program === 'agy' ? 'antigravity' : 'codex', ids = new Set<string>()
    for (const [index, arg] of args.entries()) {
      const [, inside] = /^(?:--?(?:conversation|resume|r))=(.+)$/.exec(arg) ?? []
      const value = inside ?? (/^(?:--conversation|--resume|-r|resume)$/.test(args[index - 1] ?? '') ? arg : undefined)
      if (value && !value.startsWith('-')) ids.add(value)
    }
    try {
      for (const fd of readdirSync('/proc/' + pid + '/fd')) {
        let file: string
        try { file = readlinkSync('/proc/' + pid + '/fd/' + fd) } catch { continue }
        if (agent === 'antigravity' ? /\/presence\/[^/]+\.lock$/.test(file) : /\/rollout-[^/]+\.jsonl$/.test(file)) { const [id] = ID.exec(basename(file)) ?? []; if (id) ids.add(id) }
      }
    } catch { /* Of another user. */ }
    for (const id of ids) found.set(agent + ':' + id, { pid, tty: ttyOf(pid) })
  }
  return found
}

/** Changes whenever the program of the AI writes in a conversation. Undefined when it cannot be told. */
export function stampOf(agent: string, providerId: string, cwd: string): string | undefined {
  try {
    if (agent === 'claude') { const file = transcriptOf(cwd, providerId); if (!file) return undefined; const { size, mtimeMs } = statSync(file); return size + ':' + mtimeMs }
    const row = (agent === 'codex' ? codexSeen() : antigravitySeen()).find(item => item.id === providerId)
    return row && row.updatedAt ? String(row.updatedAt) : undefined
  } catch { return undefined }
}

/**
 * What this OTG knows of the saved conversation: how much of it was already read, and what it said there since then. "unread" is a turn of the
 * OTG that ended and was not read yet: somebody may have written in the middle of it. "old" is how many of the messages in "sent" are from
 * before there was a note of them: what is around those was never followed, and stays as it is.
 */
export type Known = { base: number; sent: string[]; stamp?: string; unread?: true; old?: number }
/** One more message of the OTG. The oldest ones are let go, and then the place of the first one kept is where it is followed from. */
export function alsoSent(known: Known, text: string, files: boolean): Known {
  const all = [...known.sent, sentAs(text, files)], cut = Math.max(0, all.length - 400), old = cut ? Math.max((known.old ?? 0) - cut, 1) : known.old
  return { ...known, sent: all.slice(cut), ...(old ? { old } : {}) }
}

const plain = (text: unknown) => String(text ?? '').replace(/\s+/g, ' ').trim()
/** How a message of the OTG is remembered: "+" before one with files, which goes with something around it, and "=" before the others. */
export const sentAs = (text: string, files: boolean) => (files ? '+' : '=') + plain(text).slice(0, 400)
/** The OTG may also send a long message with what was missed before it. */
const same = (saved: string, sent: string) => { const text = sent.slice(1); return saved === text || ((sent[0] === '+' || text.length >= 12) && saved.includes(text)) }
const OWN = Object.values(GO_ON).map(plain)

/**
 * The part of the saved conversation that was said somewhere else, also in the middle of what was said here. "sent" are the messages of the OTG in
 * the order they went, so each one is looked for after the one before it: the same word said again in the terminal is another message. One that is
 * not there was saved with other words, so the first unknown message in its place is taken as it. When that happens, an entry from before
 * "finished", the end of the last turn here, is taken as of the OTG too: a message is better late than twice. "answers" are what the AI answered
 * to those of the OTG: with two programs writing at once, the end of one of them may be after what was said in the terminal, and it is not of there.
 */
export function saidElsewhere(entries: Data[], known: Pick<Known, 'base' | 'sent' | 'old'>, finished = 0, answers: string[] = []): Data[] {
  const spoke = (row: Data) => row.role === 'user' && !/^\s*\[Request interrupted/.test(String(row.text))
  // One that got shorter was summed up by its program: what was read before is not in the same place any more.
  const whole = entries.length >= known.base, mine = new Set<number>(), lost: { from: number; to: number }[] = []
  let at = whole ? known.base : 0, from = at, waiting = 0
  for (const [index, text] of known.sent.entries()) {
    if (text.length >= 2) {
      const found = entries.findIndex((row, index) => index >= at && spoke(row) && same(plain(row.text), text))
      if (found < 0) { lost.push({ from: at, to: entries.length }); waiting++ } else {
        for (; waiting; waiting--) lost[lost.length - waiting]!.to = found
        mine.add(found)
        at = found + 1
      }
    }
    if (!whole || index < (known.old ?? 0)) from = at
  }
  const missing = !whole || lost.length > 0, before = (row: Data) => row.at ? Number(row.at) <= finished : !whole
  for (const [index, row] of entries.entries()) if (spoke(row) && OWN.some(text => plain(row.text).startsWith(text))) mine.add(index)
  for (const place of lost) {
    const taken = entries.findIndex((row, index) => index >= place.from && index < place.to && spoke(row) && !mine.has(index) && (!row.at || before(row)))
    if (taken >= 0) mine.add(taken)
  }
  const answered = new Map<string, number>(), first = whole ? known.base : 0
  for (const text of answers) answered.set(plain(text), (answered.get(plain(text)) ?? 0) + 1)
  // "owed": something said there had no answer yet when a message of the OTG came in after it. "heard": the answer of the OTG was already told apart.
  let theirs = false, owed = false
  const heard = answers.length > 0 && entries.some((row, index) => index >= first && row.role === 'assistant' && answered.has(plain(row.text)))
  return entries.filter((row, index) => {
    const left = row.role === 'assistant' && index >= first ? answered.get(plain(row.text)) ?? 0 : 0
    if (left) { answered.set(plain(row.text), left - 1); return false }
    if (row.role !== 'user') {
      if (index < from) return false
      const late = !theirs && owed && heard && row.role === 'assistant'
      if (row.role === 'assistant') owed = false
      return theirs || late
    }
    if (!spoke(row)) return false
    theirs = index >= from && !mine.has(index) && !(missing && before(row))
    if (theirs) owed = true
    return theirs
  })
}
