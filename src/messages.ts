import type { Data } from './common.ts'

export type ToolKind = 'read' | 'edit' | 'command' | 'search' | 'web' | 'agent' | 'plan' | 'other'
export type FileDiff = { path: string; added: number; removed: number; patch: string }
export type Todo = { text: string; state: 'pending' | 'in_progress' | 'completed' }
export type Tool = {
  id: string; name: string; kind: ToolKind; title: string; input?: string; output?: string
  state: 'running' | 'done' | 'error'; startedAt: number; endedAt?: number; truncated?: boolean
  diff?: FileDiff[]; todos?: Todo[]; parent?: string
}

const MAX_TEXT = 20_000
const MAX_PATCH = 60_000

export function clip(text: string, max = MAX_TEXT): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false }
  const half = Math.floor(max / 2)
  return { text: text.slice(0, half) + '\n… ' + (text.length - max) + ' caracteres omitidos …\n' + text.slice(-half), truncated: true }
}

export function toolKind(name: string): ToolKind {
  if (/^(todowrite|taskcreate|taskupdate|exitplanmode|plan)$/i.test(name)) return 'plan'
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

const todoState = (value: unknown): Todo['state'] => value === 'completed' ? 'completed' : value === 'in_progress' ? 'in_progress' : 'pending'

export function todosFrom(list: unknown): Todo[] | undefined {
  if (!Array.isArray(list)) return undefined
  return list.slice(0, 100).map(item => ({
    text: String(item?.content ?? item?.subject ?? item?.text ?? '').slice(0, 400), state: todoState(item?.status ?? item?.state),
  })).filter(item => item.text)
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
  return tool
}

export function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(item => item?.type === 'text' ? String(item.text) : item?.type === 'image' ? '[imagem]' : '').filter(Boolean).join('\n')
}

/** Completes a tool with its result. `detail` is the structured result Claude Code sends beside the text. */
export function finishTool(tool: Tool, block: Data, detail?: unknown): Tool {
  const output = clip(resultText(block.content))
  const extra = detail && typeof detail === 'object' ? detail as Data : {}
  const patch = Array.isArray(extra.structuredPatch) && extra.structuredPatch.length
    ? [hunks(String(extra.filePath ?? tool.diff?.[0]?.path ?? ''), extra.structuredPatch)] : undefined
  return {
    ...tool, output: output.text, state: block.is_error ? 'error' : 'done', endedAt: Date.now(),
    ...(output.truncated ? { truncated: true } : {}), ...(patch ? { diff: patch } : {}),
  }
}

const acpKinds: Record<string, ToolKind> = { read: 'read', edit: 'edit', delete: 'edit', move: 'edit', search: 'search', execute: 'command', fetch: 'web', think: 'other' }

/** Builds or updates a tool from an ACP `tool_call` or `tool_call_update`; missing fields keep their previous value. */
export function acpTool(update: Data, previous?: Tool): Tool {
  const raw = update.rawInput
  const input = raw === undefined || raw === null ? undefined : clip(typeof raw.command === 'string' ? raw.command : JSON.stringify(raw, null, 2))
  const blocks: Data[] = Array.isArray(update.content) ? update.content : []
  const text = blocks.filter(item => item?.type === 'content').map(item => resultText([item.content])).filter(Boolean).join('\n')
  const output = text ? clip(text) : typeof update.rawOutput === 'string' ? clip(update.rawOutput) : undefined
  const diff = blocks.filter(item => item?.type === 'diff')
    .map(item => unifiedDiff(String(item.path ?? ''), String(item.oldText ?? ''), String(item.newText ?? ''))).filter(item => item !== undefined)
  const state = update.status === 'failed' ? 'error' : update.status === 'completed' ? 'done' : previous?.state ?? 'running'
  const name = String(update.title ?? previous?.name ?? update.kind ?? 'Ferramenta').slice(0, 220)
  return {
    ...(previous ?? { id: String(update.toolCallId ?? ''), startedAt: Date.now() }),
    name, title: name, kind: acpKinds[String(update.kind)] ?? previous?.kind ?? 'other', state,
    ...(input ? { input: input.text } : {}), ...(output ? { output: output.text } : {}),
    ...(input?.truncated || output?.truncated ? { truncated: true } : {}),
    ...(diff.length ? { diff } : {}), ...(state !== 'running' ? { endedAt: previous?.endedAt ?? Date.now() } : {}),
  } as Tool
}

/** Follows the agent's task list, whichever tool it uses to keep it. */
export class TodoTracker {
  private tasks = new Map<string, Todo>()

  use(name: string, input: Data = {}): Todo[] | undefined {
    if (name === 'TodoWrite') return todosFrom(input.todos)
    if (name === 'TaskCreate' && input.subject) this.tasks.set(String(this.tasks.size + 1), { text: String(input.subject).slice(0, 400), state: 'pending' })
    else if (name === 'TaskUpdate') {
      const key = String(input.taskId ?? ''), task = this.tasks.get(key)
      if (!task) return undefined
      if (input.status === 'deleted') this.tasks.delete(key)
      else this.tasks.set(key, { text: input.subject ? String(input.subject).slice(0, 400) : task.text, state: input.status ? todoState(input.status) : task.state })
    } else return undefined
    return [...this.tasks.values()]
  }
}
