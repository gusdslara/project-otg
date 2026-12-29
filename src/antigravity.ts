import { Acp, acpUsage, configureAcpMode, configureAcpSession, isCompact, toolSummary, usableTitle, type Ask, type Event, type Extra } from './agents.ts'
import { string, type Data } from './common.ts'
import { acpImages, acpTool, todosFrom, unsharpened, type Tool } from './messages.ts'
import { networkNotice, stopOutcome } from './situation.ts'
import { acpContent, type Heard, type LocalAttachment } from './uploads.ts'

export type AntigravityExtra = Extra & {
  heard?: Heard
  mcp?: { name: string; url: string; token: string }
  /** Ask for the saved conversation to be loaded, and whether this OTG already has its messages. */
  load?: boolean
  known?: boolean
  approval?: (mode: string) => void
  /** Usage of the conversation before this turn; the agent only tells what the turn itself used. */
  spent?: Data
}

/** One turn of the Antigravity CLI over ACP. Without a text it only opens the conversation. */
export async function antigravityTurn(cwd: string, input: string, attachments: LocalAttachment[], saved: string | null, signal: AbortSignal,
  ask: Ask, event: Event, provider: (id: string) => void, extra: AntigravityExtra) {
  let buffer = ''
  let role = 'assistant'
  /** Where a piece that starts with the warning sign begins: it may be the CLI speaking, not the model. */
  let notice = -1
  // Loading a saved session replays it; those updates are already in this conversation.
  let replaying = false
  const tools = new Map<string, { sequence: number; tool: Tool }>()
  const flush = () => { extra.draft?.(null); event(role, role === 'user' ? unsharpened(buffer) : buffer); buffer = ''; notice = -1 }
  const say = (nextRole: string, text: string) => {
    if (nextRole !== role) flush()
    role = nextRole
    if (/^\s*⚠/.test(text)) notice = buffer.length
    buffer += text
    if (role === 'assistant') { extra.draft?.(buffer); extra.activity?.('writing') }
    if (buffer.length >= 8000) flush()
  }
  const show = (update: Data, tool: Tool) => {
    const images = acpImages(update, tool)
    if (images.length) extra.onImages?.(tool.id, images)
  }
  const open = (update: Data) => {
    const rawTitle = typeof update.title === 'string' ? update.title : typeof update.kind === 'string' ? update.kind : ''
    const rawInput = update.rawInput && typeof update.rawInput === 'object' ? update.rawInput as Data : undefined
    const tool = acpTool(update)
    const text = rawInput && /^(invoke_subagent|subagent|agent|task)$/i.test(rawTitle.trim()) ? toolSummary(rawTitle.trim(), rawInput) : tool.title || rawTitle
    if (!text) return
    flush()
    const sequence = event('tool', text.slice(0, 220), { tool })
    if (sequence && tool.id && tool.state === 'running') tools.set(tool.id, { sequence, tool })
    if (sequence && tool.id) extra.onToolUse?.(tool.id, sequence)
    show(update, tool)
    if (tool.todos) extra.todos?.(tool.todos)
    extra.activity?.('tool', tool.kind === 'command' && tool.input ? 'Comando: ' + tool.input : text)
  }
  const change = (update: Data) => {
    const id = String(update.toolCallId), known = tools.get(id)
    if (known) {
      known.tool = acpTool(update, known.tool)
      if (acp.refused.has(id) && known.tool.state !== 'running') known.tool.unfinished = true
      show(update, known.tool)
      if (known.tool.todos) extra.todos?.(known.tool.todos)
      if (known.tool.state === 'running') return
      tools.delete(id)
      extra.onToolUpdate?.(known.sequence, known.tool)
    } else if (!['completed', 'failed'].includes(update.status)) return
    extra.onToolDone?.(id)
    extra.activity?.('thinking')
  }

  // What still arrives after the end of the turn would stay open for ever in a conversation that is over.
  let over = false
  /** How much was in the context at the last count. */
  let held = 0
  const acp = new Acp(cwd, data => { flush(); return ask(data) }, update => {
    if (over || (replaying && update.sessionUpdate !== 'available_commands_update')) return
    extra.alive?.()
    const kind = update.sessionUpdate
    if (kind === 'plan') { const list = todosFrom(update.entries); if (list) extra.todos?.(list) }
    else if ((kind === 'agent_message_chunk' || kind === 'user_message_chunk') && update.content?.type === 'text') say(kind === 'user_message_chunk' ? 'user' : 'assistant', update.content.text)
    else if (kind === 'tool_call') open(update)
    else if (kind === 'tool_call_update') change(update)
    else if (kind === 'agent_thought_chunk') extra.activity?.('thinking')
    else if (kind === 'session_info_update' && typeof update.title === 'string') { const title = usableTitle(update.title, input); if (title) extra.onTitle?.(title) }
    else if (kind === 'available_commands_update') extra.onCommands?.(update.availableCommands ?? [])
    else if (kind === 'usage_update') { extra.usage?.(acpUsage(update, extra.spent)); if (update.used > 0) held = Number(update.used) }
  }, extra.grants, extra.env)

  let session = saved
  const cancel = () => { if (session) acp.notify('session/cancel', { sessionId: session }) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const setup = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
    await acp.initialize(setup, true)
    const params = { cwd, mcpServers: extra.mcp ? [{ type: 'http', name: extra.mcp.name, url: extra.mcp.url, headers: [{ name: 'Authorization', value: 'Bearer ' + extra.mcp.token }] }] : [] }
    let info: Data
    if (session) {
      const method = extra.load && acp.capabilities.loadSession ? 'session/load' : 'session/resume'
      replaying = method === 'session/load' && Boolean(extra.known)
      info = await acp.call(method, { ...params, sessionId: session }, setup).finally(() => { replaying = false })
    } else {
      info = await acp.call('session/new', params, setup)
      session = string(info.sessionId, 'ID de sessão ACP', 512)
      provider(session)
    }
    if (info?.modes?.currentModeId) extra.approval?.(info.modes.currentModeId)
    await configureAcpSession(acp, session, info, extra.model, extra.effort, setup)
    await configureAcpMode(acp, session, info, extra.mode, setup)
    extra.activity?.('thinking')
    if (input) {
      const result = await acp.call('session/prompt', { sessionId: session, prompt: acpContent(input, attachments, acp.capabilities.promptCapabilities, extra.heard) }, signal)
      const outcome = stopOutcome(result.stopReason)
      if (outcome.situation === 'done' && isCompact(input)) { flush(); extra.onCompact?.({ auto: false, before: Number(extra.spent?.contextTokens) || 0, ...(held ? { after: held } : {}) }) }
      // Without network the CLI gives up with a notice in the place of the answer, and ends the turn as if it had gone well.
      if (outcome.situation === 'done' && role === 'assistant' && notice >= 0 && networkNotice(buffer.slice(notice), !buffer.slice(0, notice).trim())) {
        buffer = buffer.slice(0, notice)
        extra.outcome?.({ situation: 'error', reason: 'O Antigravity ficou sem rede e parou antes de terminar.', network: true })
      } else extra.outcome?.(outcome)
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    flush()
    over = true
    acp.close()
  }
}
