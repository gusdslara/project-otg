import type { Data } from './common.ts'
import type { Outcome, Progress, Situation } from './contract.ts'
import { clip, mask } from './kanban/text.ts'
import { ASKED, toolKind, type Todo } from './messages.ts'

/** One short line, without credentials, that fits a watch. */
export const brief = (text: unknown, max = 140) => clip(mask(String(text ?? '')).replace(/\s+/g, ' ').trim(), max)

/** From the agent's own task list. A task in progress counts half; without a list the percentage is unknown. */
export function progressOf(todos: Todo[]): Progress {
  const done = todos.filter(item => item.state === 'completed').length, current = todos.find(item => item.state === 'in_progress')
  if (!todos.length) return { percent: null, done: 0, total: 0, label: '' }
  const half = todos.filter(item => item.state === 'in_progress').length / 2
  return { percent: Math.round((done + half) / todos.length * 100), done, total: todos.length,
    label: brief(current?.text ?? todos.find(item => item.state === 'pending')?.text ?? '') }
}

/** The state asked for by an open request. */
export function askState(data: Data): { situation: Situation; text: string } {
  if (data.kind === 'permission') return { situation: 'permission', text: brief('Permissão: ' + (data.summary || data.title || 'ação da IA')) }
  return { situation: 'question', text: brief('Pergunta: ' + (data.questions?.[0]?.question || data.title || 'a IA espera sua resposta')) }
}

const VERBS: Partial<Record<ReturnType<typeof toolKind>, string>> = {
  command: 'Executando', read: 'Lendo', edit: 'Editando', search: 'Procurando', web: 'Consultando', agent: 'Delegando', plan: 'Planejando',
}

/** What the agent is doing now, from the activity shown in the conversation. */
export function workingText(activity: Data | undefined): string {
  if (activity?.phase === 'writing') return 'Escrevendo a resposta'
  if (activity?.phase === 'starting') return 'Começando'
  if (activity?.phase === 'compacting') return 'Compactando o contexto'
  if (activity?.phase === 'waiting') return brief('Respondeu e espera o que roda em segundo plano' + (activity.label ? ': ' + activity.label : ''))
  if (activity?.phase !== 'tool' || !activity.label || activity.label === ASKED) return 'Pensando'
  const [, name, detail] = /^([^:]{1,80})(?:: ?(.*))?$/s.exec(String(activity.label)) ?? [, '', String(activity.label)]
  const verb = /^comando$/i.test(name!) ? 'Executando' : /^editar$/i.test(name!) ? 'Editando' : VERBS[toolKind(name!)]
  if (verb) return brief(detail ? verb + ' ' + detail : verb)
  return brief('Usando ' + name!.replace(/^mcp__(.+?)__/, '$1 ') + (detail ? ': ' + detail : ''))
}

const LIMIT = /\b(usage|rate|session|weekly|token|context|spending) limit|limit (reached|exceeded)|hit your limit|quota|too many requests|limite de (uso|tokens)|\bcota\b/i
const LOGIN = /not logged in|\/login\b|log ?in again|invalid api key|authentication_error|token (has )?expired|login (vencido|expirado)|\b401\b|unauthorized/i

const NETWORK = /\b(ECONN(REFUSED|RESET|ABORTED)|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|ENETDOWN|EHOSTUNREACH|EPIPE)\b|network (issue|error|failure|is unreachable)|connection (error|refused|reset|closed|lost|failed|timed out)|(unable|failed) to connect|(issue|error|problem|trouble) connecting|error sending request|stream disconnected|fetch failed|socket hang up|sem (rede|internet|conexão)\b/i
/** The words of a program that did not reach its service. */
export const offline = (text: string) => NETWORK.test(text)

/** From the reason kept of a turn that ended: its service did not answer, or answered that it cannot now. */
export const away = (reason: string) => offline(reason) || /fora do ar|sobrecarregado|overloaded|service unavailable|bad gateway|gateway time-?out|\b(status|error|http)( code)?[: ]+5\d\d\b/i.test(reason)

/** A failure the owner can solve (a limit, a login) is "blocked"; the rest is an error. Used when the adapter did not say it. */
export function failure(message: string): Outcome {
  const blocked = LIMIT.test(message) || LOGIN.test(message)
  return { situation: blocked ? 'blocked' : 'error', reason: brief(message) || 'A IA parou com erro.', ...(!blocked && offline(message) ? { network: true } : {}) }
}

/** What a CLI says by itself: one line that starts with the sign. When it is the whole answer, speaking of the network is enough. */
const NOTICE = /^\s*⚠[^\n]{1,600}\s*$/
const ABOUT_NETWORK = /\b(network|connect(ion|ing|ed)?|internet|offline|unreachable|rede|conexão|servidor|server)\b/i
export const networkNotice = (text: string, alone: boolean) => NOTICE.test(text) && (alone ? ABOUT_NETWORK.test(text) : offline(text))

/** How an ACP turn ended. */
export function stopOutcome(reason: unknown): Outcome {
  if (reason === undefined || reason === null || reason === 'end_turn') return { situation: 'done' }
  if (reason === 'refusal') return { situation: 'blocked', reason: 'A IA recusou o pedido.' }
  if (reason === 'max_tokens') return { situation: 'blocked', reason: 'A IA parou no limite de tokens.' }
  if (reason === 'max_turn_requests') return { situation: 'blocked', reason: 'A IA parou no limite de passos do turno.' }
  if (reason === 'cancelled') return { situation: 'interrupted', reason: 'O agente encerrou o turno antes do fim.', by: 'agent' }
  return { situation: 'error', reason: brief('A IA parou por um motivo desconhecido: ' + reason) }
}

/** Text for people: a link becomes its label, a local address only the name of the file, and the marks go away. */
const unmarked = (line: string) => line.replace(/!?\[([^\]]*)\]\((?:<[^>]*>|[^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"[^"]*")?\)/g, '$1')
  .replace(/file:\/\/\S*?([^/\s)]+)\/?(?=[\s)]|$)/g, '$1').replace(/^[\s#>*\-]+|[*`]+/g, '')
  // An underscore inside a word belongs to a name, such as soma_total.
  .replace(/(?<![\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu, '').trim()

/** First line of the last answer, without the Markdown marks. Masked first: without a mark a credential may not look like one. */
export function doneText(answer: string): string {
  const line = mask(answer.slice(0, 20_000)).split('\n').map(line => unmarked(line.slice(0, 2000))).find(Boolean)
  return brief(line ?? 'Terminou.')
}
