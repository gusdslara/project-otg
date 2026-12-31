// Uso dos modelos: o total de cada máquina e o detalhe de uma conversa.
import { Fail, type Pc, isOld } from '../core'
import type { Row } from '../data'
import { mayReach } from './contas'

const MIN = 60_000, DAY = 86_400_000
const tokens = (scale: number) => ({ input: Math.round(1200 * scale), cacheRead: Math.round(1_900_000 * scale), cacheWrite: Math.round(96_000 * scale), output: Math.round(14_000 * scale), calls: Math.round(21 * scale) })
const NONE = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, calls: 0 }
const line = (agent: string, model: string, label: string, project: string, today: number, week: number, month: number) => ({ agent, model, label, project, today: today ? tokens(today) : NONE, week: tokens(week), month: tokens(month) })

/** O mesmo que o host responde em GET sessions/usage. */
export function report(pc: Pc): Row {
  if (isOld(pc)) throw new Fail(404, 'Sessão não encontrada.')
  const now = Date.now(), vps = pc.id === 'vps', whole = mayReach(pc.id, { project: null })
  const rows = (vps ? [line('claude', 'claude-opus-5-6', 'Opus 5.6', 'p-loja', 1.2, 5, 14)] : pc.id === 'casa' ? [
    line('claude', 'claude-opus-5-6', 'Opus 5.6', 'p-otg', 9.4, 46, 180), line('claude', 'claude-sonnet-5-6', 'Sonnet 5.6', 'p-loja', 2.1, 8, 31), line('antigravity', 'neon', 'Neon (Pro)', 'p-otg', 1.4, 6, 12), line('codex', 'gpt-5.4', 'GPT-5.4', 'p-loja', 0, 1.1, 3),
  ] : []).filter(row => mayReach(pc.id, { project: row.project }))
  const limits = (list: Row[]) => whole ? { limits: list, limitsAt: now - 2 * MIN } : { limits: null, limitsWhy: { text: 'Os limites são da conta inteira. Só quem vê a máquina toda vê.' } }
  const five = now + 130 * MIN, week = now + 3 * DAY
  return {
    at: now, reading: null, whole, rows, projects: pc.data.projects.map((item: Row) => ({ id: item.id, name: item.name })).filter((item: Row) => rows.some(row => row.project === item.id)),
    agents: [
      { agent: 'claude', ...limits([{ id: '5h', window: '5h', used: 38, resetsAt: five }, { id: 'week', window: 'week', used: 81.4, resetsAt: week }, { id: 'week-fable', window: 'week', scope: 'Fable', used: 26, resetsAt: week }]) },
      ...(vps ? [
        // Outra conta: as janelas dela renovam em outra hora.
        { agent: 'antigravity', ...limits([{ id: 'g5', window: '5h', scope: 'Gemini Models', used: 4, resetsAt: five + 55 * MIN }, { id: 'gw', window: 'week', scope: 'Gemini Models', used: 47, resetsAt: week + DAY }, { id: '3p-5h', window: '5h', scope: 'Claude and GPT models', used: 78, resetsAt: five + 55 * MIN }, { id: '3p-weekly', window: 'week', scope: 'Claude and GPT models', used: 33, resetsAt: week + DAY }]) },
      ] : [
        { agent: 'antigravity', ...limits([{ id: 'g5', window: '5h', scope: 'Gemini Models', used: 12, resetsAt: five }, { id: 'gw', window: 'week', scope: 'Gemini Models', used: 24, resetsAt: week }, { id: '3p-5h', window: '5h', scope: 'Claude and GPT models', used: 61 }, { id: '3p-weekly', window: 'week', scope: 'Claude and GPT models', used: 8 }]) },
        { agent: 'codex', limits: null, limitsWhy: { text: 'O Codex não informou os limites desta conta.' }, limitsAt: now },
      ]),
    ],
  }
}
/** Os pontos que o Claude Code aceita. */
const COMPACT = { min: 67_000, reserve: 33_000 }
/** GET sessions/:id?context=1 */
export function sessionContext(pc: Pc, row: Row): Row {
  const usage = pc.data.usage?.[row.id] ?? {}, total = usage.contextTokens ?? 0, window = usage.contextWindow ?? 0, chosen = row.compactAt ?? null
  const base = { known: false, total, window, parts: [], auto: chosen, chosen, ...(usage.compactedAt ? { compactedAt: usage.compactedAt } : {}), can: { now: false, keep: false, off: false } }
  if (row.agent === 'antigravity') return { ...base, can: { ...base.can, now: true, why: { text: 'O Antigravity não deixa escolher quando a conversa se compacta sozinha.' } }, why: { text: 'O Antigravity não conta do que o contexto é feito.' } }
  const claude = row.agent === 'claude', max = (window || 200_000) - COMPACT.reserve
  const can = { now: total > 0, keep: claude, off: claude, at: { min: COMPACT.min, max } }
  if (!claude) return { ...base, can, why: { text: 'O Codex não conta do que o contexto é feito.' } }
  if (!total) return { ...base, can, why: { text: 'A conversa ainda não começou.' } }
  const fixed = [{ id: 'system', tokens: 11_400 }, { id: 'mcp', tokens: 6200, items: [{ name: 'navegador', tokens: 4100 }, { name: 'banco', tokens: 2100 }] }, { id: 'memory', tokens: 8300, items: [{ name: '/home/demo/dev/CLAUDE.md', tokens: 6100 }, { name: '/home/demo/dev/otg/AGENTS.md', tokens: 2200 }] }, { id: 'skills', tokens: 3400, items: [{ name: 'revisar', tokens: 1900 }, { name: 'publicar', tokens: 1500 }] }]
  const talk = Math.max(0, total - fixed.reduce((sum, item) => sum + item.tokens, 0)), of = (part: number) => Math.round(talk * part)
  return { ...base, can, known: true, auto: chosen ?? max, later: 14_200, parts: [{ id: 'messages', tokens: talk, items: [{ name: 'results', tokens: of(0.61) }, { name: 'calls', tokens: of(0.17) }, { name: 'assistant', tokens: of(0.13) }, { name: 'user', tokens: of(0.04) }] }, ...fixed] }
}
/** GET sessions/:id?usage=1 */
export function sessionUsage(pc: Pc, row: Row): Row {
  const usage = pc.data.usage?.[row.id]
  if (!usage) return { usage: {}, used: row.used ?? null, turns: [], turnsTotal: 0, models: [], why: { text: 'O histórico do agente não traz o uso desta conversa.' } }
  const model = { model: row.used?.model ?? row.model, label: null }, at = row.finished ?? row.updated
  return { usage, used: row.used ?? null, turnsTotal: 2, models: [{ ...model, tokens: tokens(1.6) }, { model: 'claude-haiku-5-5', label: 'Haiku 5.5', tokens: tokens(0.2) }],
    turns: [{ at: at - 5 * MIN, models: [{ ...model, effort: row.effort }], tokens: tokens(1), helpers: tokens(0.2) }, { at: at - 60 * MIN, models: [{ ...model, effort: row.effort }], tokens: tokens(0.6), helpers: NONE }] }
}
