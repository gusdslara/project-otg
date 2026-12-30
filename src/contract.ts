import table from '../shared/situations.json' with { type: 'json' }
import type { Data } from './common.ts'

/** The one vocabulary for "what is going on", shared by sessions and cards in every screen. See docs/contrato-v2.md. */
export type Situation = keyof typeof table.situations
export const SITUATIONS = table.situations
export const needsYou = (value: Situation) => table.situations[value].needsYou

/** How a turn ended. "by" says who stopped it, so the engine never restarts what the owner interrupted. */
export type Outcome = { situation: 'done' | 'blocked' | 'interrupted' | 'error'; reason?: string; by?: 'user' | 'restart' | 'agent'
  /** The service of the agent did not answer: the same work goes on when it does. */
  network?: boolean }

/** percent is null when nothing is known yet; never invent a number. */
export type Progress = { percent: number | null; done: number; total: number; label: string }

export type TestReport = {
  state: 'running' | 'passed' | 'failed'; total: number | null; passed: number | null; failed: number | null; skipped: number | null
  /** Up to five names, masked. */
  failures: string[]; summary: string; command: string; startedAt: number | null; at: number; durationMs: number | null
  /** "engine" ran them itself and counts for the merge; "agent" was only seen in the conversation. */
  source: 'engine' | 'agent'
}

/**
 * Whether the work of a conversation really ended, beyond the end of its turn. "complete" is the only one that concludes the card by itself. "items" are short sentences with what is missing or in doubt.
 */
export type Check = { state: 'checking' | 'complete' | 'pending' | 'unsure'; items: string[]; at: number; /** What is missing depends only on the person. */ owner?: true }

/** "auto" is a provisional title, made of the first words of the conversation: it never goes in a notice. */
export type CardRef = { id: string; number: number; title: string; titleBy?: 'auto' | 'ai' | 'user' }

/** What the host tells after each change of a session (automation.onSession). "extern" is a session opened on the machine itself. */
export type SessionChange = {
  session: Data; todos: { text: string; state: 'pending' | 'in_progress' | 'completed' }[]; usage: Data
  /** Last thing the agent said; empty when unknown. */
  lastText: string; tests: TestReport | null; extern: boolean
  /** First request of a conversation opened on the machine, when it is known. Its title may be only a nickname. */
  request?: string
}

/** An image produced by a tool, before it is stored as an attachment. */
export type ToolImage = { mime: string; data: Buffer; name?: string }
