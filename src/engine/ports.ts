import type { Data, Reply } from '../common.ts'
import type { Todo } from '../messages.ts'

/** Relay operations of a PC. Throws only when the relay could not be reached. */
export type Api = {
  call: (action: 'register' | 'claim' | 'lease' | 'commands' | 'report' | 'resume' | 'history' | 'evidence' | 'image' | 'session' | 'messages', body: Data, key?: string, signal?: AbortSignal) => Promise<Reply>
}

export type Turn = {
  /** "idle" means the last message was fully answered, with nothing left in the queue. */
  state: 'running' | 'waiting' | 'idle' | 'interrupted' | 'blocked' | 'error' | 'missing'
  /** Who cut the turn, when state is "interrupted". Only "user" stops the card. */
  stoppedBy?: 'user' | 'restart' | 'agent'
  /** Why the turn ended badly, in one sentence. */
  reason?: string
  /** What the agent is waiting for, when state is "waiting". */
  pending?: string
  pendingKind?: 'question' | 'permission'
  /** Task list of the agent and what it is doing now. */
  todos?: Todo[]
  now?: string
  /** Total cost of the session so far, when the agent reports it. */
  costUsd?: number
  /** Last complete assistant message. */
  text?: string
}

export type SessionInput = {
  /** Same key, same session: repeating after a crash must not start a second agent. */
  key: string
  card: string
  role: 'coder' | 'reviewer'
  title: string
  cwd: string
  agent: string
  model: string | null
  effort: string | null
  /** "auto" edits and runs commands in the folder; "plan" may only read. */
  mode: 'auto' | 'plan'
  text: string
  /** Complete environment of the agent. Do not merge it with the environment of the host. */
  env: Record<string, string>
  mcp?: { name: string; url: string; token: string }
}

/** Agent sessions of this PC. "send" resolves after the message was accepted, so "status" already shows the new turn. */
export type Sessions = {
  start: (input: SessionInput) => Promise<{ id: string }>
  send: (session: string, input: Pick<SessionInput, 'key' | 'text' | 'mode' | 'env' | 'mcp'>) => Promise<void>
  interrupt: (session: string) => Promise<void>
  status: (session: string) => Promise<Turn>
  /** The owner took the card over: from here on the conversation is an ordinary one, without the limits of the automation. */
  release?: (session: string) => void | Promise<void>
}

export type PullRequest = {
  number: number; url: string; state: 'open' | 'merged' | 'closed'; headSha: string
  mergeable: 'yes' | 'no' | 'unknown'; mergeSha: string | null
  checks: { state: 'none' | 'pending' | 'passed' | 'failed'; failed: string[] }
}
export type GitHub = {
  find: (repo: string, branch: string) => Promise<PullRequest | null>
  create: (repo: string, input: { branch: string; base: string; title: string; body: string }) => Promise<PullRequest>
  get: (repo: string, number: number) => Promise<PullRequest>
  /** Must refuse when the head is no longer this commit. */
  merge: (repo: string, number: number, sha: string) => Promise<void>
  /** Does nothing when a comment with the same marker already exists. */
  comment: (repo: string, number: number, marker: string, body: string) => Promise<void>
  homepage: (repo: string) => Promise<string | null>
}

export type Deployer = {
  publish: (input: { cwd: string; command: string; sha: string; signal: AbortSignal }) => Promise<{ ok: boolean; output: string }>
  healthy: (url: string, signal: AbortSignal) => Promise<boolean>
}

export type Clock = { now: () => number; sleep: (ms: number, signal?: AbortSignal) => Promise<void> }

/** What each agent can do in cards on this PC. */
export type AgentAbility = { coder: boolean; reviewer: boolean; reason: string | null }

export type LocalProject = { path: string; name: string; repo?: string | null }
