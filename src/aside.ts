import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Acp, agentEnv, claudeSdk } from './agents.ts'
import { codexAside } from './codex.ts'
import { HttpError, type Data } from './common.ts'
import { passing } from './passing.ts'

const exec = promisify(execFile)
export type Said = { question: string; response: string }
export type AsideAnswer = { text: string; /** Cut before the end. */ unfinished?: boolean }
type Asked = { cwd: string; session: string; question: string; history: Said[]; model?: string; apiKey?: string; env?: NodeJS.ProcessEnv }

export const TIMEOUT = 90_000
const SLOW = 'A IA demorou demais para responder.'
const NOTHING = 'A IA não respondeu.'
const TOOLS = 'Para responder isto a IA precisaria usar ferramentas. Pergunte na conversa.'

/** What the agents without a question of their own hear. The earlier ones go along, because each copy only knows the conversation. */
export const asideText = ({ question, history }: Pick<Asked, 'question' | 'history'>) =>
  'Pergunta à parte, feita enquanto o trabalho segue. Responda só com o que você já sabe desta conversa, em poucas frases, no idioma da pergunta. Não use nenhuma ferramenta, não leia nem mude arquivos e não continue o trabalho.\n\n'
  + history.map(item => 'Pergunta anterior: ' + item.question + '\nSua resposta: ' + item.response + '\n\n').join('') + 'Pergunta: ' + question

export function answerOf(raw: Data | null | undefined): AsideAnswer {
  const text = String(raw?.response ?? '').trim()
  if (!text || raw?.synthetic) throw new HttpError(502, text || NOTHING)
  return { text, ...(raw?.unfinished ? { unfinished: true } : {}) }
}

/** A conversation that rests is opened as a copy that is not kept, as when its context is read. */
async function ofClaude({ cwd, session, question, history, model, apiKey, env }: Asked): Promise<AsideAnswer> {
  const sdk = await claudeSdk()
  let end = () => {}
  const waiting = new Promise<void>(done => { end = done })
  async function* nothing() { await waiting }
  const query = sdk.query({ prompt: nothing(), options: {
    cwd, resume: session, forkSession: true, persistSession: false, ...(model ? { model } : {}), settings: { disableAllHooks: true }, settingSources: ['user', 'project', 'local'],
    env: { ...(env ?? agentEnv()), ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}), OTG_PROVIDER_MANAGED: '1' },
  } })
  let timer: NodeJS.Timeout | undefined
  try { return answerOf(await Promise.race([query.askSideQuestion(question, { history }), new Promise<never>((_, no) => { timer = setTimeout(() => no(new HttpError(504, SLOW)), TIMEOUT) })])) }
  finally { clearTimeout(timer); end(); query.close() }
}

async function ofAntigravity({ cwd, session, env, ...asked }: Asked): Promise<AsideAnswer> {
  let text = '', copy = '', tool = false
  const cut = new AbortController(), signal = AbortSignal.any([cut.signal, AbortSignal.timeout(TIMEOUT)])
  const acp = new Acp(cwd, async () => ({ cancelled: true }), update => {
    if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') text += update.content.text
    // Its own settings may let it run commands without asking, so the program is ended at the first one.
    else if (update.sessionUpdate === 'tool_call') { tool = true; acp.close(); cut.abort(new HttpError(409, TOOLS)) }
  }, undefined, env)
  try {
    await acp.initialize(signal)
    if (!acp.capabilities.sessionCapabilities?.fork) throw new HttpError(409, 'Esta versão do Antigravity não responde perguntas à parte.')
    const made = await acp.call('session/fork', { sessionId: session, cwd, mcpServers: [] }, signal)
    if (typeof made.sessionId !== 'string' || made.sessionId === session) throw new HttpError(502, NOTHING)
    copy = made.sessionId
    passing.add(copy)
    // In this mode it does not change files.
    await acp.call('session/set_mode', { sessionId: copy, modeId: 'plan' }, signal)
    text = ''
    await acp.call('session/prompt', { sessionId: copy, prompt: [{ type: 'text', text: asideText(asked) }] }, signal)
    if (!text.trim()) throw new HttpError(502, NOTHING)
    return { text: text.trim() }
  } catch (error) {
    if (tool) throw new HttpError(409, TOOLS)
    throw error instanceof Error && error.name === 'TimeoutError' ? new HttpError(504, SLOW) : error
  } finally {
    acp.close()
    // By its id, and only the copy made here. If it cannot be erased it stays hidden while the OTG is open.
    if (copy) void exec('agy', ['conversations', 'clean', '--yes', copy], { env: env ?? agentEnv(), timeout: 20_000 }).catch(() => {})
  }
}

export const askAside = (agent: string, asked: Asked): Promise<AsideAnswer> => agent === 'claude' ? ofClaude(asked) : agent === 'antigravity' ? ofAntigravity(asked)
  : codexAside(asked.cwd, asked.session, asideText(asked), asked.env ?? agentEnv(), TIMEOUT)
