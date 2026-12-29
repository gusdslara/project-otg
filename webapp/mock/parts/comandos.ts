// Comandos dos agentes, perguntas à parte e cards que saem de uma conversa.
import { isPaid } from '../../../shared/slash'
import { Fail, type Pc, Reply, sleep } from '../core'
import type { Row } from '../data'
import { append, history } from './conversa'
import { cardFrom, save } from './kanban'

const builtin: Record<string, [name: string, description: string, more?: Row][]> = {
  claude: [['compact', 'Free up context by summarizing the conversation so far'], ['code-review', 'Review the current diff', { hint: '[low|medium|high|xhigh|max|ultra] [--fix]', aliases: ['review'] }], ['ultrareview', 'Deep cloud review (~5-15 min, $5-$25 USD)'],
    ['big-bets', 'Find the highest-impact changes'], ['security-review', 'Review the pending changes for security'], ['simplify', 'Simplify the changed code'], ['goal', 'Work until the goal is met'], ['loop', 'Run a prompt on an interval', { hint: '[interval] <prompt>' }],
    ['schedule', 'Create scheduled agents'], ['deep-research', 'Research a topic'], ['recap', 'Summarize the session'], ['clear', 'Start fresh', { aliases: ['new', 'reset'] }], ['model', 'Change the model'], ['context', 'Show context'], ['rename', 'Rename'], ['theme', 'Change the theme'], ['publicar', 'Publica o site com a verificação do projeto', { own: true }]],
  antigravity: [['goal', 'Run until the goal is met'], ['grill-me', 'Stress-test the plan'], ['teamwork', 'Several agents'], ['swarm', 'Many agents'], ['compact', 'Compact the conversation'], ['schedule', 'Schedule work']],
  codex: [['review', 'Review changes'], ['compact', 'Compact the conversation']],
}
export const commands = (agent: string): Row => ({ agent, known: true, items: (builtin[agent] ?? []).map(([name, description, more]) => ({ name, description, ...more })) })
export function priced(agent: string, body: Row) {
  if (agent === 'claude' && isPaid(String(body.text ?? '')) && body.paid !== true) throw new Fail(409, 'Esta revisão roda na nuvem e é cobrada fora do plano, de US$ 5 a 25. Confirme o custo na tela da conversa antes de enviar.')
}

export const FINDINGS: Row[] = [
  { title: 'O total soma o frete duas vezes', detail: 'O cálculo do pedido já inclui o frete, e o resumo soma de novo.', file: 'src/pedido/total.ts', line: 42, scenario: 'Um pedido de R$ 100 com frete de R$ 20 mostra R$ 140 no resumo.', severity: 'important', verdict: 'CONFIRMED' },
  { title: 'Cupom vencido ainda é aceito', detail: 'A validade é comparada em horário local, e o servidor grava em UTC.', file: 'src/pedido/cupom.ts', line: 17, scenario: 'Entre 21h e meia-noite um cupom que venceu no dia continua valendo.', severity: 'important', verdict: 'PLAUSIBLE' },
  { title: 'Nome de variável não diz o que guarda', file: 'src/pedido/lista.ts', line: 8, severity: 'nit' },
]
/** O que a IA de mentira deixa na conversa quando pedem uma revisão. */
export const reviewTool = (): Row => ({ id: crypto.randomUUID(), name: 'ReportFindings', kind: 'other', title: 'ReportFindings', state: 'done', startedAt: Date.now(), endedAt: Date.now(), review: { level: 'high', findings: structuredClone(FINDINGS) } })

export const asides = (pc: Pc, id: string): Row[] => (pc.data.asides ??= {})[id] ??= []
export function beside(pc: Pc, row: Row, body: Row): Row | Reply {
  if (body.action === 'ask') {
    const list = asides(pc, row.id), before = body.after && list.find(item => item.id === body.after), id = crypto.randomUUID()
    if (body.after && !before) throw new Fail(404, 'Pergunta não encontrada.')
    const aside: Row = { id, session: row.id, thread: before?.thread ?? id, question: body.question, answer: null, state: 'asking', at: Date.now() }
    list.push(aside)
    const tell = () => pc.hub.publish('aside', { session: row.id, aside: { ...aside } })
    tell()
    void sleep(400).then(() => { Object.assign(aside, /falha/i.test(body.question) ? { state: 'error', reason: 'A IA não respondeu.' } : { state: 'done', answer: before ? 'Porque **os testes** cobrem esse caso.' : 'Estou em `src/pedido/total.ts`, conferindo a soma do frete.' }, { endedAt: Date.now() }); tell() })
    return new Reply(202, { aside: { ...aside } })
  }
  if (body.action === 'forget-asides') { pc.data.asides[row.id] = asides(pc, row.id).filter(item => item.thread !== body.thread); return { ok: true } }
  if (body.action === 'suggest-cards') return { cards: [{ title: 'Cobrir o frete grátis com um teste', spec: 'O texto diz que falta testar pedidos acima de R$ 200.', acceptance: ['Há um teste para R$ 200 exatos'], priority: 'normal' }, { title: 'Avisar quando o cupom vence', spec: 'Mostrar a data no carrinho.', priority: 'low' }] }
  const message = body.message === undefined ? undefined : history(pc, row.id).find(item => item.sequence === body.message), found: Row[] | undefined = message?.tool?.review?.findings
  const cards = body.cards.filter((draft: Row) => draft.finding === undefined || !found?.[draft.finding]?.card).map((draft: Row) => {
    const card = cardFrom(pc, row, body.project ?? row.project, draft.finding === undefined ? 'Card criado a partir da resposta de uma conversa.' : 'Card criado a partir de um achado de revisão.')
    save(card, { title: draft.title, spec: draft.spec, priority: draft.priority ?? 'normal', acceptance: (draft.acceptance ?? []).map((text: string) => ({ text, done: false })) })
    if (draft.finding !== undefined && found?.[draft.finding]) found[draft.finding]!.card = { id: card.id, number: card.number }
    return { id: card.id, number: card.number, title: draft.title }
  })
  if (cards.length) append(pc, row.id, { role: 'system', text: cards.length === 1 ? 'Card criado em Ideias.' : cards.length + ' cards criados em Ideias.', cards })
  if (message) pc.hub.publish('message.update', { session: row.id, message })
  return new Reply(cards.length ? 201 : 200, { cards })
}
