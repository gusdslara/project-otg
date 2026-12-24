import table from '../shared/situations.json' with { type: 'json' }

/** The one vocabulary for "what is going on", shared by sessions and cards in every screen. See docs/contrato-v2.md. */
export type Situation = keyof typeof table.situations
export const SITUATIONS = table.situations
export const needsYou = (value: Situation) => table.situations[value].needsYou

/** How a turn ended. "by" says who stopped it, so the engine never restarts what the owner interrupted. */
export type Outcome = { situation: 'done' | 'blocked' | 'interrupted' | 'error'; reason?: string; by?: 'user' | 'restart' | 'agent' }

/** percent is null when nothing is known yet; never invent a number. */
export type Progress = { percent: number | null; done: number; total: number; label: string }

export type TestReport = {
  state: 'running' | 'passed' | 'failed'; total: number | null; passed: number | null; failed: number | null; skipped: number | null
  /** Up to five names, masked. */
  failures: string[]; summary: string; command: string; startedAt: number | null; at: number; durationMs: number | null
  /** "engine" ran them itself and counts for the merge; "agent" was only seen in the conversation. */
  source: 'engine' | 'agent'
}

export type CardRef = { id: string; number: number; title: string }

/** An image produced by a tool, before it is stored as an attachment. */
export type ToolImage = { mime: string; data: Buffer; name?: string }
