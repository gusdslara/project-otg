import { randomUUID } from 'node:crypto'
import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { isAbsolute, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { object, type Data } from './common.ts'
import type { Outcome, Situation } from './contract.ts'
import { claudeFailure, claudeOptions, claudeUpdates, toolSummary } from './agents.ts'
import { askState, doneText } from './situation.ts'
import { Store } from './store.ts'
import { mainFolder } from './repos.ts'
import { ignored } from './workspace.ts'

const shellQuote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
const HOUR = 3_600_000
const MAX_HOURS = 168

/** How long a request of the terminal can be answered from afar: `pendingHours` of the configuration, as in the other requests. */
function deadline(config: Data): number {
  const hours = Number(config.pendingHours ?? 12)
  return (hours > 0 && hours <= MAX_HOURS ? hours : 12) * HOUR
}

/**
 * Claude Code shows its own dialog while the PermissionRequest hook runs, and the first answer wins, so a long wait does not
 * hold the terminal. The other events only take note of what happened: they run in background, except the ones that cannot.
 */
export function hookSettings(configPath: string) {
  const main = fileURLToPath(new URL('./main.ts', import.meta.url))
  const command = [process.execPath, main, 'claude-hook', realpathSync(configPath)].map(shellQuote).join(' ')
  // The limit written here is the largest one, so changing the hours does not ask for a new installation.
  const waiting = { type: 'command', command, timeout: MAX_HOURS * 3600 + 60 }
  const note = { type: 'command', command, timeout: 30, async: true }
  const last = { type: 'command', command, timeout: 5 }
  return { hooks: {
    PermissionRequest: [{ matcher: '*', hooks: [waiting] }],
    ...Object.fromEntries(['SessionStart', 'UserPromptSubmit', 'Notification', 'Stop', 'StopFailure'].map(name => [name, [{ hooks: [note] }]])),
    ...Object.fromEntries(['Interrupt', 'SessionEnd'].map(name => [name, [{ hooks: [last] }]])),
  } }
}

export async function readHookInput() {
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    // A long answer or a big edit still has to be told, but not without a limit.
    if (size > 4 * 1024 * 1024) return {}
    chunks.push(chunk)
  }
  return object(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

/** What Claude Code itself said about a conversation open in a terminal. */
export type TerminalEvent = {
  session: string; cwd: string; situation: Situation; text: string; at: number; by?: Outcome['by']; ended?: boolean
  /** Last answer, to show where the work stopped. */
  said?: string
}

const EVENTS = 'terminalEvents', KEPT = 200
const eventIds = (store: Store): string[] => { try { return JSON.parse(store.setting(EVENTS) ?? '[]') } catch { return [] } }

export function terminalEvents(store: Store): TerminalEvent[] {
  return eventIds(store).flatMap(id => { try { return [JSON.parse(store.setting(EVENTS + ':' + id)!)] } catch { return [] } })
}

function noteEvent(store: Store, event: TerminalEvent) {
  const key = EVENTS + ':' + event.session
  let old: TerminalEvent | undefined
  try { old = JSON.parse(store.setting(key) ?? 'null') ?? undefined } catch { /* Replaced below. */ }
  // Events run in background and may arrive out of order.
  if (old && old.at > event.at) return
  store.configure(key, JSON.stringify(event))
  const ids = [...eventIds(store).filter(id => id !== event.session), event.session]
  for (const id of ids.splice(0, Math.max(0, ids.length - KEPT))) store.configure(EVENTS + ':' + id, '')
  store.configure(EVENTS, JSON.stringify(ids))
}

/** The state an event leaves the conversation in; undefined when it changes nothing. */
function stateOf(input: Data): Pick<TerminalEvent, 'situation' | 'text' | 'by' | 'said' | 'ended'> | undefined {
  switch (input.hook_event_name) {
    // Compacting starts the session again in the middle of the work.
    case 'SessionStart': return input.source === 'compact' ? undefined : { situation: 'idle', text: 'Aberta no terminal da máquina.' }
    case 'UserPromptSubmit': return { situation: 'working', text: 'Em andamento na máquina.' }
    // The notice about a permission comes late and says less than the request itself, which is noted by its own hook.
    case 'Notification': return input.notification_type === 'elicitation_dialog' ? { situation: 'question', text: 'Espera sua resposta na máquina.' }
      : /^elicitation_(complete|response)$/.test(String(input.notification_type)) ? { situation: 'working', text: 'Em andamento na máquina.' } : undefined
    case 'Stop':
      if (Array.isArray(input.background_tasks) && input.background_tasks.length) return { situation: 'working', text: 'Espera uma tarefa em segundo plano.' }
      return { situation: 'done', text: doneText(String(input.last_assistant_message ?? '')), said: String(input.last_assistant_message ?? '').slice(0, 4000) }
    case 'StopFailure': { const { situation, reason } = claudeFailure(String(input.error ?? '')); return { situation, text: reason! } }
    case 'Interrupt': return { situation: 'interrupted', text: 'Interrompida na máquina.', by: 'user' }
    default: return undefined
  }
}

/** Reads what was added to the saved conversation, to know when the owner answered in the terminal itself. */
function follow(path: unknown, name: string, args: Data): () => boolean {
  const file = typeof path === 'string' ? path : ''
  const calls = new Set<string>(), results = new Set<string>()
  let offset = -1, rest = Buffer.alloc(0)
  function read() {
    const handle = openSync(file, 'r')
    try {
      const { size } = fstatSync(handle)
      // The call was written just before the request, so the end of the file is enough.
      if (offset < 0) offset = Math.max(0, size - 1024 * 1024)
      if (size <= offset) return
      const buffer = Buffer.alloc(Math.min(size - offset, 8 * 1024 * 1024))
      offset += readSync(handle, buffer, 0, buffer.length, offset)
      const all = Buffer.concat([rest, buffer]), end = all.lastIndexOf(10) + 1
      rest = all.subarray(end)
      for (const line of all.subarray(0, end).toString('utf8').split('\n')) {
        let content: unknown
        try { content = JSON.parse(line).message?.content } catch { continue }
        for (const block of Array.isArray(content) ? content : []) {
          if (block?.type === 'tool_use' && block.name === name && isDeepStrictEqual(block.input, args)) calls.add(String(block.id))
          else if (block?.type === 'tool_result') results.add(String(block.tool_use_id))
        }
      }
    } finally { closeSync(handle) }
  }
  const answered = () => { try { read() } catch { /* Not written yet. */ } return [...calls].filter(id => results.has(id)) }
  // The same call, already answered before, says nothing about this one.
  const before = new Set(answered())
  return () => answered().some(id => !before.has(id))
}

function projectOf(config: Data, cwd: string): Data | undefined {
  const real = (path: string) => { try { return realpathSync(path) } catch { return undefined } }
  const folder = real(cwd)
  // What an .otgignore leaves out asks only in its own terminal.
  if (!folder || ignored(mainFolder(folder))) return undefined
  const contains = (directory: unknown) => {
    // A project whose folder is gone, or a drive that is not mounted, must not turn the others off.
    const base = typeof directory === 'string' ? real(directory) : undefined
    if (!base) return false
    const path = relative(base, folder)
    return !isAbsolute(path) && path !== '..' && !/^\.\.[/\\]/.test(path)
  }
  return (Array.isArray(config.projects) ? config.projects as Data[] : []).filter(project => contains(project?.cwd)).sort((a, b) => b.cwd.length - a.cwd.length)[0]
}

export async function claudeHook(config: Data, store: Store, input: Data, every = 500): Promise<Data> {
  if (process.env.OTG_PROVIDER_MANAGED === '1' || !config.claudeHooks || typeof input.cwd !== 'string' || typeof input.session_id !== 'string') return {}
  const project = projectOf(config, input.cwd)
  if (!project) return {}
  if (input.hook_event_name !== 'PermissionRequest') {
    const at = Date.now(), session = input.session_id
    const last = input.hook_event_name === 'SessionEnd'
    // After these events no dialog is open, so a request still waiting was answered in the terminal. A helper in background may still ask.
    const helpers = Array.isArray(input.background_tasks) && input.background_tasks.length > 0
    if (last || ['Interrupt', 'StopFailure'].includes(input.hook_event_name) || (input.hook_event_name === 'Stop' && !helpers)) {
      for (const row of store.hooks()) if (row.providerId === session) store.closeHook(row.id)
    }
    const known = terminalEvents(store).find(event => event.session === session)
    // Closing the terminal in the middle of the work cuts it.
    const state = !last ? stateOf(input) : known?.situation === 'working' || !known
      ? { situation: known ? 'interrupted' as const : 'idle' as const, text: 'Terminal fechado na máquina.', by: 'user' as const } : { ...known }
    if (state) noteEvent(store, { ...state, session, cwd: input.cwd, at, ...(last ? { ended: true } : {}) })
    return {}
  }
  if (typeof input.tool_name !== 'string') return {}

  const args = object(input.tool_input)
  const question = input.tool_name === 'AskUserQuestion'
  const persistent = input.tool_name !== 'ExitPlanMode'
  const data = question ? { kind: 'question', title: 'Pergunta do Claude', questions: args.questions ?? [] } : {
    kind: 'permission', title: 'Claude quer usar ' + input.tool_name, tool: input.tool_name,
    summary: toolSummary(input.tool_name, args, typeof input.cwd === 'string' ? input.cwd : undefined), detail: JSON.stringify(args, null, 2), options: claudeOptions(persistent),
  }
  const id = randomUUID()
  const expiry = Date.now() + deadline(config)
  const answeredHere = follow(input.transcript_path, input.tool_name, args)
  const note = (situation: Situation, text: string) => noteEvent(store, { session: input.session_id, cwd: input.cwd, situation, text, at: Date.now() })
  const asked = askState(data)
  note(asked.situation, asked.text)
  store.openHook({ id, project: project.id, providerId: input.session_id, expiry, data: { ...data, cwd: input.cwd } })
  const abort = new AbortController()
  const cancel = () => abort.abort()
  const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const
  for (const name of signals) process.once(name, cancel)
  // Without its parent nobody would read the answer.
  const parent = process.ppid
  try {
    while (!abort.signal.aborted && Date.now() < expiry && process.ppid === parent) {
      // Looked at in this order, an answer that arrives in between is never taken for a closed request.
      const open = store.hooks().some(row => row.id === id)
      const result = store.hookResult(id)
      if (result) {
        const decision = result.cancelled && question ? null
          : question && result.answers ? { behavior: 'allow', updatedInput: { ...args, answers: result.answers } }
          : !question && String(result.option ?? '').startsWith('allow') ? (updates => ({
              behavior: 'allow', updatedInput: args, ...(updates.length ? { updatedPermissions: updates } : {}),
            }))(persistent ? claudeUpdates(input.tool_name, args, input.permission_suggestions, result.option) : [])
            : { behavior: 'deny', message: 'Permissão negada pelo usuário no OTG.' }
        return decision ? { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } } : {}
      }
      // Closed by an event of the same conversation, or already answered in the terminal.
      if (!open || answeredHere()) return {}
      await wait(every, undefined, { signal: abort.signal }).catch(() => {})
    }
    return {}
  } finally {
    store.closeHook(id)
    // One that nobody answered in time is still open in the terminal. One closed by the end of the turn already has another state.
    const latest = terminalEvents(store).find(event => event.session === input.session_id)
    if (Date.now() < expiry && latest?.situation === asked.situation && latest.text === asked.text) note('working', 'Em andamento na máquina.')
    for (const name of signals) process.removeListener(name, cancel)
  }
}
