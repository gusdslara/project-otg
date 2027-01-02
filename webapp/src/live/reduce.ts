import type { Board, Card, CardEvent, HostEvent, Inventory, Message, Session, SessionDetail, Todo } from '@/lib/types'

export const RUNNING = new Set(['em execução', 'aguardando'])
/** A que espera para continuar aparece em andamento nos campos antigos, mas ninguém trabalha nela agora. */
export const isRunning = (session: Session) => !session.retry && (RUNNING.has(session.status) || Boolean(session.activity))

/** Preenche os campos opcionais de sessions/:id?full=1 (fila, uso e tarefas podem faltar). */
export function normalizeDetail(raw: Partial<SessionDetail> & { session: Session }): SessionDetail {
  const messages = (raw.messages ?? []).map((row, index) => ({ ...row, sequence: row.sequence ?? index }))
  return {
    ...raw, messages, before: raw.before ?? null, running: Boolean(raw.running), draft: raw.draft || null, activity: raw.activity ?? null,
    pending: raw.pending ?? [], queue: raw.queue ?? [], todos: raw.todos ?? lastTodos(messages), mode: raw.mode ?? raw.session.mode ?? null,
  }
}

export function lastTodos(messages: Message[]): Todo[] | undefined {
  for (let i = messages.length - 1; i >= 0; i--) { const todos = messages[i]?.tool?.todos; if (todos?.length) return todos }
}

/** Uma leitura nova substitui o fim da conversa, mas mantém as páginas antigas que já foram abertas. */
export function mergeSnapshot(previous: SessionDetail | undefined, next: SessionDetail): SessionDetail {
  const first = next.messages[0]?.sequence
  const last = previous?.messages.at(-1)?.sequence
  if (!previous || first === undefined || last === undefined || last < first - 1) return next
  const older = previous.messages.filter(message => message.sequence < first)
  return older.length ? { ...next, messages: [...older, ...next.messages], before: previous.before } : next
}

export function prependOlder(detail: SessionDetail, page: SessionDetail): SessionDetail {
  const first = detail.messages[0]?.sequence ?? Infinity
  return { ...detail, before: page.before, messages: [...page.messages.filter(message => message.sequence < first), ...detail.messages] }
}

function upsertMessage(messages: Message[], message: Message): Message[] {
  const index = messages.findLastIndex(row => row.sequence <= message.sequence)
  if (index >= 0 && messages[index]!.sequence === message.sequence) return messages.with(index, { ...messages[index]!, ...message })
  return [...messages.slice(0, index + 1), message, ...messages.slice(index + 1)]
}

/** Aplica um evento à conversa aberta. 'gap' quer dizer que faltou um pedaço do rascunho: buscar de novo. */
export function reduceSession(detail: SessionDetail, event: HostEvent): SessionDetail | 'gap' {
  const id = detail.session.id
  switch (event.type) {
    case 'session': {
      if (event.session.id !== id) return detail
      // A linha só traz activity enquanto o agente trabalha; sem isto a conversa ficaria presa em "Iniciando".
      const session = { ...detail.session, ...event.session, activity: event.session.activity ?? null }
      const running = isRunning(session)
      return { ...detail, session, running, mode: event.session.mode ?? detail.mode, activity: running ? detail.activity : null, draft: running ? detail.draft : null }
    }
    case 'pending':
      if (event.pending.session !== id) return detail
      return { ...detail, pending: [...detail.pending.filter(p => p.id !== event.pending.id), event.pending] }
    case 'pending.done':
      return detail.pending.some(p => p.id === event.id) ? { ...detail, pending: detail.pending.filter(p => p.id !== event.id) } : detail
    case 'message':
    case 'message.update': {
      if (event.session !== id) return detail
      // Uma atualização de página ainda não aberta não pode criar um buraco no começo da conversa.
      if (detail.before !== null && event.message.sequence < (detail.messages[0]?.sequence ?? 0)) return detail
      const messages = upsertMessage(detail.messages, event.message)
      const todos = event.message.tool?.todos?.length ? event.message.tool.todos : detail.todos
      return { ...detail, messages, todos, draft: event.type === 'message' && event.message.role === 'assistant' ? null : detail.draft }
    }
    case 'draft': {
      if (event.session !== id) return detail
      const current = detail.draft ?? ''
      if (event.offset > current.length) return 'gap'
      return { ...detail, draft: current.slice(0, event.offset) + event.text || null }
    }
    case 'activity':
      if (event.session !== id) return detail
      return { ...detail, activity: event.activity, running: event.activity ? true : detail.running }
    case 'queue': return event.session === id ? { ...detail, queue: event.queue } : detail
    // Vem sempre inteiro: o que falta deixou de ser conhecido, como a janela de um modelo novo.
    case 'usage': return event.session === id ? { ...detail, usage: event.usage } : detail
    default: return detail
  }
}

export function reduceInventory(inventory: Inventory, event: HostEvent): Inventory {
  switch (event.type) {
    case 'session': {
      const index = inventory.sessions.findIndex(s => s.id === event.session.id)
      if (index < 0) return { ...inventory, sessions: [event.session, ...inventory.sessions], ...(inventory.sessionsTotal ? { sessionsTotal: inventory.sessionsTotal + 1 } : {}) }
      const merged = { ...inventory.sessions[index]!, ...event.session }
      if (!RUNNING.has(merged.status) && !event.session.activity) merged.activity = null
      return { ...inventory, sessions: inventory.sessions.with(index, merged) }
    }
    case 'session.removed': return { ...inventory, sessions: inventory.sessions.filter(s => s.id !== event.id), pending: inventory.pending.filter(p => p.session !== event.id) }
    case 'pending': return { ...inventory, pending: [...inventory.pending.filter(p => p.id !== event.pending.id), event.pending] }
    case 'pending.done': return inventory.pending.some(p => p.id === event.id) ? { ...inventory, pending: inventory.pending.filter(p => p.id !== event.id) } : inventory
    case 'activity': {
      const index = inventory.sessions.findIndex(s => s.id === event.session)
      const row = inventory.sessions[index]
      if (!row || (row.activity?.phase === event.activity?.phase && row.activity?.label === event.activity?.label && row.activity?.since === event.activity?.since)) return inventory
      return { ...inventory, sessions: inventory.sessions.with(index, { ...row, activity: event.activity }) }
    }
    case 'resources': return { ...inventory, resources: event.resources }
    case 'usage': {
      const index = inventory.sessions.findIndex(s => s.id === event.session), row = inventory.sessions[index]
      return row ? { ...inventory, sessions: inventory.sessions.with(index, { ...row, usage: event.usage }) } : inventory
    }
    default: return inventory
  }
}

/** card.live: o que muda a cada instante (percentual, tarefa atual, estado e testes), sem mexer na versão do card. */
export function liveCard(card: Card, event: Extract<HostEvent, { type: 'card.live' }>): Card {
  return {
    ...card, situation: event.situation, situationText: event.situationText, now: event.now, tests: event.tests, ...(event.costUsd === undefined ? {} : { costUsd: event.costUsd }),
    // O relay manda o progresso inteiro; o percentual solto fica para um relay que ainda não manda.
    progress: event.progress ?? { done: card.progress?.done ?? 0, total: card.progress?.total ?? 0, label: event.now || card.progress?.label || '', percent: event.percent },
    ...(event.situation !== card.situation ? { situationAt: event.at ?? Date.now() } : {}),
  }
}

export const newerCard = (current: Card | undefined, next: Card) => !current || next.version > current.version || (next.version === current.version && next.updatedAt >= current.updatedAt)

export function reduceBoard(board: Board, event: HostEvent): Board {
  if (event.type === 'controls') return { ...board, controls: { ...board.controls, ...event.controls } }
  if (event.type === 'project') {
    const known = board.projects.some(p => p.id === event.project.id)
    return { ...board, projects: known ? board.projects.map(p => p.id === event.project.id ? { ...p, ...('url' in event.project && event.project.url !== p.url ? { check: undefined } : {}), ...event.project } : p) : [...board.projects, event.project] }
  }
  if (event.type === 'card.live') {
    const index = board.cards.findIndex(card => card.id === event.card)
    return index < 0 ? board : { ...board, cards: board.cards.with(index, liveCard(board.cards[index]!, event)) }
  }
  if (event.type !== 'card') return board
  if (event.card.archivedAt) return { ...board, cards: board.cards.filter(card => card.id !== event.card.id) }
  const index = board.cards.findIndex(card => card.id === event.card.id)
  if (index < 0) return { ...board, cards: [...board.cards, event.card] }
  const current = board.cards[index]!
  return newerCard(current, event.card) ? { ...board, cards: board.cards.with(index, { ...current, ...event.card }) } : board
}

export const addCardEvent = (events: CardEvent[], event: CardEvent) =>
  events.some(row => row.seq === event.seq) ? events : [...events, event].sort((a, b) => a.seq - b.seq)
