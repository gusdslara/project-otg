import { readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import type { Data } from './common.ts'
import type { ToolImage } from './contract.ts'
import type { Finding, Review } from '../shared/slash.ts'

export type ToolKind = 'read' | 'edit' | 'command' | 'search' | 'web' | 'agent' | 'plan' | 'other'
export type FileDiff = { path: string; added: number; removed: number; patch: string }
export type Todo = { text: string; state: 'pending' | 'in_progress' | 'completed' }
export type Tool = {
  id: string; name: string; kind: ToolKind; title: string; input?: string; output?: string
  state: 'running' | 'done' | 'error'; startedAt: number; endedAt?: number; truncated?: boolean
  diff?: FileDiff[]; todos?: Todo[]; parent?: string
  /** What a review of the code found. */
  review?: Review
  /** Refused by the owner or cut before the end: the command may never have run, so its result says nothing. */
  unfinished?: boolean
}

const MAX_TEXT = 20_000
const MAX_PATCH = 60_000

/** Around what the OTG sends with a request for the AI to sharpen it (see sharpen.ts). */
export const SHARP = { open: '<otg-afiar>', close: '</otg-afiar>' }
const NOTE = /\s*<otg-afiar>[\s\S]*?(?:<\/otg-afiar>|$)/g
/** What the person wrote, without what went with it. A cut text may have lost the end of the note. */
export const unsharpened = (text: string) => text.includes(SHARP.open) ? text.replace(NOTE, '') : text

/** What Claude Code itself writes in the name of the user: notices of tasks, of other agents and of its own commands. */
const AUTOMATIC = /^\s*<(?:task-notification|agent-message|teammate-message|system-reminder|local-command-[a-z]+|bash-std(?:out|err))\b/

/** The words of the owner in a "user" row of Claude Code, or '' when the program wrote it, as the summary of a long conversation. */
export function ownerText(row: Data, text: string): string {
  if (row.isMeta || row.is_meta || row.isCompactSummary || AUTOMATIC.test(text)) return ''
  const command = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(text)
  if (!command || !/^\s*<command-/.test(text)) return unsharpened(text)
  return (command[1] + ' ' + (/<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? '')).trim()
}

export function clip(text: string, max = MAX_TEXT): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false }
  const half = Math.floor(max / 2)
  return { text: text.slice(0, half) + '\n… ' + (text.length - max) + ' caracteres omitidos …\n' + text.slice(-half), truncated: true }
}

export function toolKind(name: string): ToolKind {
  if (/^(todowrite|task(create|update|list|get)|exitplanmode|plan|update_steps)$/i.test(name)) return 'plan'
  if (/^(agent|task|subagent|invoke_subagent)$/i.test(name)) return 'agent'
  if (/^(edit|multiedit|write|notebookedit|delete|move)$/i.test(name)) return 'edit'
  if (/^(bash|bashoutput|killshell|execute|shell)$/i.test(name)) return 'command'
  if (/^(grep|glob|search|toolsearch)$/i.test(name)) return 'search'
  if (/^(webfetch|websearch|fetch)$/i.test(name)) return 'web'
  if (/^(read|ls|notebookread)$/i.test(name)) return 'read'
  return 'other'
}

/** Line diff after removing the common start and end. Large blocks are shown as a full replacement. */
export function unifiedDiff(path: string, before: string, after: string): FileDiff | undefined {
  if (before === after) return undefined
  const a = before === '' ? [] : before.split('\n'), b = after === '' ? [] : after.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length, endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  const oldPart = a.slice(start, endA), newPart = b.slice(start, endB)
  const lines: string[] = []
  if (oldPart.length * newPart.length <= 250_000) {
    const width = newPart.length + 1
    const table = new Uint32Array((oldPart.length + 1) * width)
    for (let i = oldPart.length - 1; i >= 0; i--) for (let j = newPart.length - 1; j >= 0; j--) {
      table[i * width + j] = oldPart[i] === newPart[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
    let i = 0, j = 0
    while (i < oldPart.length || j < newPart.length) {
      if (i < oldPart.length && j < newPart.length && oldPart[i] === newPart[j]) { lines.push(' ' + oldPart[i]); i++; j++ }
      else if (i < oldPart.length && (j >= newPart.length || table[(i + 1) * width + j] >= table[i * width + j + 1])) lines.push('-' + oldPart[i++])
      else lines.push('+' + newPart[j++])
    }
  } else lines.push(...oldPart.map(line => '-' + line), ...newPart.map(line => '+' + line))
  const lead = a.slice(Math.max(0, start - 3), start), tail = a.slice(endA, endA + 3)
  const body = [...lead.map(line => ' ' + line), ...lines, ...tail.map(line => ' ' + line)]
  const from = start - lead.length + 1
  const oldCount = body.filter(line => line[0] !== '+').length, newCount = body.filter(line => line[0] !== '-').length
  const patch = `@@ -${oldCount ? from : 0},${oldCount} +${newCount ? from : 0},${newCount} @@\n` + body.join('\n')
  return { path, added: lines.filter(line => line[0] === '+').length, removed: lines.filter(line => line[0] === '-').length, patch: clip(patch, MAX_PATCH).text }
}

function hunks(path: string, patch: Data[]): FileDiff {
  const lines = patch.flatMap(hunk => [`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`, ...(hunk.lines ?? [])]).map(String)
  const count = (sign: string) => patch.reduce((sum, hunk) => sum + (hunk.lines ?? []).filter((line: string) => line[0] === sign).length, 0)
  return { path, added: count('+'), removed: count('-'), patch: clip(lines.join('\n'), MAX_PATCH).text }
}

const todoState = (value: unknown): Todo['state'] => value === 'completed' || value === 'done' ? 'completed'
  : value === 'in_progress' || value === 'inProgress' ? 'in_progress' : 'pending'

/** Each agent names the fields its own way: `content` and `subject` in Claude and ACP, `title` in Antigravity, `step` in Codex. */
export function todosFrom(list: unknown): Todo[] | undefined {
  if (!Array.isArray(list)) return undefined
  return list.slice(0, 100).map(item => ({
    text: String(item?.content ?? item?.subject ?? item?.title ?? item?.step ?? item?.text ?? '').slice(0, 400), state: todoState(item?.status ?? item?.state),
  })).filter(item => item.text)
}

const words = (value: unknown, max: number) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined
const among = <T extends string>(value: unknown, options: readonly T[]) => options.find(option => option === value)

/** The findings Claude Code hands over at the end of a review. */
export function reviewOf(input: Data): Review {
  const level = words(input.level, 20)
  return { ...(level ? { level } : {}), findings: (Array.isArray(input.findings) ? input.findings as Data[] : []).slice(0, 60).flatMap((row): Finding[] => {
    const summary = words(row?.summary, 1500), short = words(row?.short_summary, 160)
    if (!summary && !short) return []
    const file = words(row.file, 400), scenario = words(row.failure_scenario, 2000), category = words(row.category, 60)
    const severity = among(row.severity, ['important', 'pre_existing', 'nit'] as const), verdict = among(row.verdict, ['CONFIRMED', 'PLAUSIBLE'] as const), outcome = among(row.outcome, ['fixed', 'skipped', 'no_change_needed'] as const)
    return [{ title: short ?? clip(summary!, 160).text, ...(summary && short ? { detail: summary } : {}), ...(file ? { file } : {}), ...(Number.isInteger(row.line) && row.line > 0 ? { line: row.line } : {}),
      ...(scenario ? { scenario } : {}), ...(category ? { category } : {}), ...(severity ? { severity } : {}), ...(verdict ? { verdict } : {}), ...(outcome ? { outcome } : {}) }]
  }) }
}

export function claudeTool(block: Data, title: string, parent?: string): Tool {
  const input = block.input ?? {}
  const shown = clip(typeof input.command === 'string' ? input.command : JSON.stringify(input, null, 2))
  const tool: Tool = {
    id: String(block.id ?? ''), name: String(block.name), kind: toolKind(String(block.name)), title,
    input: shown.text, state: 'running', startedAt: Date.now(), ...(shown.truncated ? { truncated: true } : {}), ...(parent ? { parent } : {}),
  }
  const path = String(input.file_path ?? input.path ?? '')
  const edits: Data[] = Array.isArray(input.edits) ? input.edits : typeof input.new_string === 'string' ? [input] : []
  const diff = edits.map(edit => unifiedDiff(path, String(edit.old_string ?? ''), String(edit.new_string ?? ''))).filter(item => item !== undefined)
  if (tool.name === 'Write' && typeof input.content === 'string') {
    const created = unifiedDiff(path, '', input.content)
    if (created) diff.push(created)
  }
  if (diff.length) tool.diff = diff
  const todos = tool.name === 'TodoWrite' ? todosFrom(input.todos) : undefined
  if (todos) tool.todos = todos
  if (tool.name === 'ReportFindings') tool.review = reviewOf(input)
  return tool
}

export function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(item => item?.type === 'text' ? String(item.text) : item?.type === 'image' ? '[imagem]' : '').filter(Boolean).join('\n')
}

const MAX_IMAGE = 10 * 1024 * 1024

/** Pictures inside a tool result, in the shape of Claude (`source`) or of ACP and MCP (`data` and `mimeType`). */
export function resultImages(content: unknown): ToolImage[] {
  if (!Array.isArray(content)) return []
  return content.flatMap(item => {
    const mime = String(item?.source?.media_type ?? item?.mimeType ?? ''), encoded = item?.source?.data ?? item?.data
    if (item?.type !== 'image' || !/^image\/(png|jpeg|gif|webp)$/.test(mime) || typeof encoded !== 'string' || encoded.length > MAX_IMAGE * 4 / 3) return []
    const data = Buffer.from(encoded, 'base64')
    return data.length ? [{ mime, data }] : []
  }).slice(0, 8)
}

/** The picture an agent opened by path, when its protocol only tells the name of the file. */
export function imageFile(path: string): ToolImage | undefined {
  const type = /\.(png|jpe?g|gif|webp)$/i.exec(path)?.[1].toLowerCase()
  if (!type) return undefined
  try {
    const info = statSync(path)
    if (!info.isFile() || !info.size || info.size > MAX_IMAGE) return undefined
    return { mime: 'image/' + (type === 'jpg' ? 'jpeg' : type), data: readFileSync(path), name: basename(path) }
  } catch { return undefined }
}

/** What Claude Code writes as the result of a call that never ran. A command that ran and failed begins with "Exit code". */
const NOT_RUN = /^\s*(?:The user doesn't want to|Permission (?:for|to|denied)\b|\[Request interrupted|<tool_use_error>|Permissão negada|Pergunta cancelada)/

/** Completes a tool with its result. `detail` is the structured result Claude Code sends beside the text. */
export function finishTool(tool: Tool, block: Data, detail?: unknown): Tool {
  const output = clip(resultText(block.content))
  const extra = detail && typeof detail === 'object' ? detail as Data : {}
  const patch = Array.isArray(extra.structuredPatch) && extra.structuredPatch.length
    ? [hunks(String(extra.filePath ?? tool.diff?.[0]?.path ?? ''), extra.structuredPatch)] : undefined
  return {
    ...tool, output: output.text, state: block.is_error ? 'error' : 'done', endedAt: Date.now(),
    ...(block.is_error && NOT_RUN.test(output.text) ? { unfinished: true } : {}), ...(output.truncated ? { truncated: true } : {}), ...(patch ? { diff: patch } : {}),
  }
}

/** What Claude Code itself answers for a command that goes on without the AI. Only at the start: a file that was read may have the same words. */
const WENT_BACK = /^\s*Command (?:running in (?:the )?background|was (?:moved to the|manually) background|did not complete within [^\n]{0,80}? moved to the background)/i
export const inBackground = (tool: Tool) => tool.kind === 'command' && tool.state === 'done' && WENT_BACK.test(tool.output ?? '')

/** The command that was in background ended: what it wrote takes the place of the notice, as if the AI had waited for it. */
export function endBackground(tool: Tool, status: string, summary: string, wrote: string): Tool {
  const code = status === 'failed' ? 'Exit code ' + (/exit code (\d+)/i.exec(summary)?.[1] ?? 1) : ''
  const output = clip([code, wrote.trim()].filter(Boolean).join('\n'))
  return { ...tool, output: output.text, state: status === 'completed' ? 'done' : 'error', endedAt: Date.now(), ...(status === 'stopped' ? { unfinished: true } : {}), ...(output.truncated ? { truncated: true } : {}) }
}

const acpKinds: Record<string, ToolKind> = { read: 'read', edit: 'edit', delete: 'edit', move: 'edit', search: 'search', execute: 'command', fetch: 'web', think: 'other' }

/** The title of a question of any agent: the name of the tool says nothing to the owner. */
export const ASKED = 'Fez uma pergunta'

/** Tools of Antigravity whose own title is only "Run <name>". */
const acpTitles: Record<string, string> = { update_steps: 'Atualizou a lista de tarefas', ask_question: ASKED }

/** Builds or updates a tool from an ACP `tool_call` or `tool_call_update`; missing fields keep their previous value. */
export function acpTool(update: Data, previous?: Tool): Tool {
  const raw = update.rawInput
  const command = raw?.command ?? raw?.CommandLine
  const input = raw === undefined || raw === null ? undefined : clip(typeof command === 'string' ? command : JSON.stringify(raw, null, 2))
  const blocks: Data[] = Array.isArray(update.content) ? update.content : []
  const text = blocks.filter(item => item?.type === 'content').map(item => resultText([item.content])).filter(Boolean).join('\n')
  const output = text ? clip(text) : typeof update.rawOutput === 'string' ? clip(update.rawOutput) : undefined
  const diff = blocks.filter(item => item?.type === 'diff')
    .map(item => unifiedDiff(String(item.path ?? ''), String(item.oldText ?? ''), String(item.newText ?? ''))).filter(item => item !== undefined)
  const state = update.status === 'failed' ? 'error' : update.status === 'completed' ? 'done' : previous?.state ?? 'running'
  const name = String(update.name ?? previous?.name ?? update.title ?? update.kind ?? 'Ferramenta').slice(0, 220)
  const title = acpTitles[name] ?? String(update.title ?? previous?.title ?? name).slice(0, 220)
  const todos = name === 'update_steps' ? todosFrom(raw?.steps) : undefined
  return {
    ...(previous ?? { id: String(update.toolCallId ?? ''), startedAt: Date.now() }),
    name, title, kind: name === 'update_steps' ? 'plan' : acpKinds[String(update.kind)] ?? previous?.kind ?? 'other', state,
    ...(todos ? { todos } : {}),
    ...(input ? { input: input.text } : {}), ...(output ? { output: output.text } : {}),
    ...(input?.truncated || output?.truncated ? { truncated: true } : {}),
    ...(diff.length ? { diff } : {}), ...(state !== 'running' ? { endedAt: previous?.endedAt ?? Date.now() } : {}),
  } as Tool
}

/** Pictures of an ACP tool: the ones it returned, or the file it opened. */
export function acpImages(update: Data, tool: Tool): ToolImage[] {
  const blocks: Data[] = Array.isArray(update.content) ? update.content : []
  const images = resultImages(blocks.filter(item => item?.type === 'content').map(item => item.content))
  if (images.length || tool.state !== 'done' || tool.kind !== 'read') return images
  return (Array.isArray(update.locations) ? update.locations as Data[] : []).slice(0, 8).flatMap(item => imageFile(String(item?.path ?? '')) ?? [])
}

/** The command the agent wrote, without the shell that Codex puts around it. */
export function plainCommand(command: unknown): string {
  const text = String(command ?? ''), inner = /^(?:\/usr)?(?:\/bin\/)?(?:ba|z|da)?sh -l?c (?:'((?:[^']|'\\''|'"'"')*)'|"((?:[^"\\]|\\.)*)"|([^\s'"]+))$/s.exec(text)
  if (!inner) return text
  return inner[1]?.replace(/'\\''|'"'"'/g, "'") ?? inner[2]?.replace(/\\(["\\$`])/g, '$1') ?? inner[3]!
}

function codexDiff(change: Data): FileDiff | undefined {
  const path = String(change.path ?? ''), text = String(change.diff ?? '').replace(/\n$/, '')
  // A new or removed file comes whole; only a change comes as a patch.
  if (change.kind?.type === 'add') return unifiedDiff(path, '', text)
  if (change.kind?.type === 'delete') return unifiedDiff(path, text, '')
  const lines = text.replace(/^(?:(?:---|\+\+\+) .*\n)+/, '').split('\n'), count = (sign: string) => lines.filter(line => line[0] === sign).length
  return text ? { path, added: count('+'), removed: count('-'), patch: clip(lines.join('\n'), MAX_PATCH).text } : undefined
}

/** Kinds of Codex items shown as tools. */
export const CODEX_TOOLS = ['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch', 'imageView', 'imageGeneration']

/** Builds a tool from a Codex item; the same item comes again, complete, when it ends. */
export function codexTool(item: Data, title: string, ended: boolean, previous?: Tool): Tool {
  const [name, kind, input, output]: [string, ToolKind, string, string] = item.type === 'commandExecution' ? ['Comando', 'command', plainCommand(item.command), String(item.aggregatedOutput ?? '')]
    : item.type === 'fileChange' ? ['Editar', 'edit', (item.changes ?? []).map((change: Data) => change.path).join('\n'), '']
    : item.type === 'webSearch' ? ['Busca na web', 'web', String(item.query ?? ''), '']
    : item.type === 'mcpToolCall' ? [`mcp__${item.server}__${item.tool}`, 'other', JSON.stringify(item.arguments ?? {}, null, 2), item.error?.message ?? resultText(item.result?.content)]
    : [item.type === 'imageView' ? 'Ver imagem' : 'Criar imagem', 'read', String(item.path ?? item.revisedPrompt ?? ''), '']
  const shown = clip(input), told = clip(output), diff = item.type === 'fileChange' ? (item.changes ?? []).map(codexDiff).filter(Boolean) as FileDiff[] : []
  const state = !ended ? 'running' : ['failed', 'declined'].includes(item.status) || item.error || item.exitCode ? 'error' : 'done'
  return {
    id: String(item.id ?? ''), name, kind, title, input: shown.text, state, startedAt: previous?.startedAt ?? Date.now(),
    ...(told.text ? { output: told.text } : item.status === 'declined' ? { output: 'Recusado.' } : {}), ...(item.status === 'declined' ? { unfinished: true } : {}), ...(shown.truncated || told.truncated ? { truncated: true } : {}),
    ...(diff.length ? { diff } : {}), ...(state !== 'running' ? { endedAt: Date.now() } : {}),
  }
}

/** Pictures of a finished Codex item. */
export function codexImages(item: Data): ToolImage[] {
  if (item.type === 'mcpToolCall') return resultImages(item.result?.content)
  const file = item.type === 'imageView' ? item.path : item.type === 'imageGeneration' ? item.savedPath : undefined
  return typeof file === 'string' ? [imageFile(file) ?? []].flat() : []
}

/** What the reader sees when the turn ends with a tool still open: it must not look as if it kept running. */
export function closeTool(tool: Tool): Tool {
  return { ...tool, state: 'error', output: tool.output || 'Interrompida antes de terminar.', endedAt: Date.now(), unfinished: true }
}

export const isTaskTool = (name: string) => /^Task(Create|Update|List|Get)$/.test(name)

/**
 * Follows the task list of Claude Code. Its tasks keep their numbers between turns, so a turn that continues a conversation
 * starts from `replay` of what was already said; the number of a new task is only known when the result arrives.
 */
export class TodoTracker {
  private tasks = new Map<string, Todo>()

  list(): Todo[] { return [...this.tasks.values()] }

  use(name: string, input: Data = {}, toolUseId?: string): Todo[] | undefined {
    if (name === 'TodoWrite') return todosFrom(input.todos)
    if (name === 'TaskCreate' && input.subject) this.tasks.set(toolUseId ?? String(this.tasks.size + 1), { text: String(input.subject).slice(0, 400), state: 'pending' })
    else if (name === 'TaskUpdate') {
      const key = String(input.taskId ?? ''), task = this.tasks.get(key)
      if (!task) return undefined
      if (input.status === 'deleted') this.tasks.delete(key)
      else this.tasks.set(key, { text: input.subject ? String(input.subject).slice(0, 400) : task.text, state: input.status ? todoState(input.status) : task.state })
    } else return undefined
    return this.list()
  }

  /** `detail` is the structured result that Claude Code sends beside the text. Returns the list only when it changed. */
  result(toolUseId: string, name: string, detail: unknown, failed = false): Todo[] | undefined {
    const data = detail && typeof detail === 'object' ? detail as Data : {}
    if (name === 'TaskCreate' && this.tasks.has(toolUseId)) {
      if (!failed && data.task?.id === undefined) return undefined
      // Rebuilt to keep the order in which the tasks were created.
      this.tasks = new Map([...this.tasks].flatMap(([key, task]): [string, Todo][] => key !== toolUseId ? [[key, task]] : failed ? [] : [[String(data.task.id), task]]))
    } else if (name === 'TaskList' && !failed && Array.isArray(data.tasks)) {
      this.tasks = new Map(data.tasks.slice(0, 100).map((task: Data): [string, Todo] => [String(task.id), { text: String(task.subject ?? '').slice(0, 400), state: todoState(task.status) }]))
    } else return undefined
    return this.list()
  }

  /** Reads the task tools of a saved conversation. A list that was finished stays behind, as in Claude Code itself. */
  replay(rows: Data[]) {
    const names = new Map<string, string>()
    for (const row of rows) for (const block of Array.isArray(row.message?.content) ? row.message.content : []) {
      if (row.type === 'assistant' && block?.type === 'tool_use' && isTaskTool(block.name)) {
        names.set(String(block.id), block.name)
        if (block.name === 'TaskCreate' && this.done()) this.tasks.clear()
        this.use(block.name, block.input, String(block.id))
      } else if (block?.type === 'tool_result' && names.has(String(block.tool_use_id))) {
        this.result(String(block.tool_use_id), names.get(String(block.tool_use_id))!, row.tool_use_result ?? resultDetail(block), Boolean(block.is_error))
      }
    }
    if (this.done()) this.tasks.clear()
  }

  private done() { return this.tasks.size > 0 && this.list().every(task => task.state === 'completed') }
}

/** Saved conversations may keep only the sentence: "Task #3 created successfully: Somar". */
function resultDetail(block: Data): Data {
  const id = /^Task #(\w+) created/.exec(resultText(block.content))?.[1]
  return id ? { task: { id } } : {}
}
