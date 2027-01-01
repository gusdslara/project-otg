import type { Data, Reply } from '../common.ts'
import type { Todo } from '../messages.ts'
import type { Publication } from './publication.ts'

/** Relay operations of a machine. Throws only when the relay could not be reached. */
export type Api = {
  call: (action: 'register' | 'claim' | 'lease' | 'commands' | 'report' | 'resume' | 'history' | 'evidence' | 'image' | 'session' | 'messages' | 'card' | 'address' | 'domains', body: Data, key?: string, signal?: AbortSignal) => Promise<Reply>
}

export type Turn = {
  /** "idle" means the last message was fully answered, with nothing left in the queue. */
  state: 'running' | 'waiting' | 'idle' | 'interrupted' | 'blocked' | 'error' | 'missing'
  /** Who cut the turn, when state is "interrupted". Only "user" stops the card. */
  stoppedBy?: 'user' | 'restart' | 'agent'
  /** Why the turn ended badly, in one sentence. */
  reason?: string
  /** It ended because the service of the AI did not answer. */
  network?: boolean
  /** False when the turn was cut before the agent said or did anything about the last message; "begun", about any message at all. */
  heard?: boolean
  begun?: boolean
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

/** Agent sessions of this machine. "send" resolves after the message was accepted, so "status" already shows the new turn. */
export type Sessions = {
  start: (input: SessionInput) => Promise<{ id: string }>
  send: (session: string, input: Pick<SessionInput, 'key' | 'text' | 'mode' | 'env' | 'mcp'>) => Promise<void>
  interrupt: (session: string) => Promise<void>
  status: (session: string) => Promise<Turn>
  /** Whether the service of the agent answers from this machine. Undefined when it cannot be told. */
  online?: (session: string) => Promise<boolean | undefined>
  /** The owner took the card over: from here on the conversation is an ordinary one, without the limits of the automation. */
  release?: (session: string) => void | Promise<void>
}

/** The dev servers of the cards of this machine, by the folder of the project and the one of the card. The answers are for the agent. */
export type DevServers = {
  act: (input: { card: string; project: string; cwd: string; action: string; name?: string }) => Promise<string>
  /** The domain below which this machine answers, if it is ready. */
  zone: () => string | undefined
  /** The server of the card takes the name of this address. Returns why not, when it cannot. */
  named: (input: { card: string; project: string; cwd: string; url: string }) => Promise<string | undefined>
  /** The card ended: its servers go away. */
  release: (card: string) => Promise<void>
}

export type PullRequest = {
  number: number; url: string; state: 'open' | 'merged' | 'closed'; headSha: string
  mergeable: 'yes' | 'no' | 'unknown'; mergeSha: string | null
  /** Waiting does not solve it: what a person has to do there, in one sentence. */
  blocked?: string
  /** manual: everything ran, and the rest waits for somebody to press a button there. */
  checks: { state: 'none' | 'pending' | 'passed' | 'failed' | 'manual'; failed: string[] }
}
/** Who keeps the repository: GitHub or GitLab. A PullRequest is also the merge request of GitLab. */
export type Forge = {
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
  /**
   * Publishes and tells how it ended. The publication does not end with this process: giving up through "signal" only stops the waiting.
   * "started" is called right before the first step runs, with what is needed to find the publication again; what it saves is what a fall leaves.
   */
  publish: (input: { cwd: string; command: string; sha: string; signal: AbortSignal; started: (run?: Publication) => void }) => Promise<Published>
  /** Waits for a publication started before, maybe by an earlier run of the OTG. */
  rejoin?: (run: Publication, signal: AbortSignal) => Promise<Published>
  /** The result was noted and nobody needs the files any more. */
  forget?: (run: Publication) => void
  /** Ends it halfway. Only for a person who was warned. */
  stop?: (run: Publication) => Promise<void>
  healthy: (url: string, signal: AbortSignal) => Promise<boolean>
}

/** "lost" when it is neither running nor has a result; "never" when it did not get to do anything. */
export type Published = { ok: boolean; output: string } | 'lost' | 'never'

export type Clock = { now: () => number; sleep: (ms: number, signal?: AbortSignal) => Promise<void> }

/** What each agent can do in cards on this machine. */
export type AgentAbility = { coder: boolean; reviewer: boolean; reason: string | null }

export type LocalProject = { path: string; name: string; repo?: string | null }
