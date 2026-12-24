export type Json = Record<string, unknown>
export type AgentId = 'claude' | 'codex' | 'antigravity' | (string & {})
export type Mode = 'default' | 'acceptEdits' | 'plan' | 'auto'

/** Um PC que este navegador alcança. O token fica só na memória (ou no cofre cifrado). */
export interface Device { id: string; name: string; prefix: string; token: string; online?: boolean }

export interface Activity { phase: 'starting' | 'thinking' | 'tool' | 'writing' | (string & {}); label?: string; since: number }
export interface Subagent {
  id?: string; role?: string; name?: string; type?: string; model?: string; status?: string; state?: string
  summary?: string; prompt?: string; task?: string; description?: string; result?: string; startedAt?: number; since?: number
}
export interface Session {
  id: string; project: string; agent: AgentId; title: string; status: string; state?: string
  model?: string | null; effort?: string | null; mode?: Mode | null; approval?: string
  external?: boolean; hook?: boolean; live?: 'busy' | 'waiting' | 'idle'
  updated?: number; started?: number; finished?: number; answered?: number
  activity?: Activity | null; subagentsCount?: number; subagents?: Subagent[]
  pinned?: boolean; archived?: boolean; cwd?: string; branch?: string; card?: string | null
}
export interface QuestionOption { label: string; description?: string }
export interface Question { question: string; header?: string; multiSelect?: boolean; options?: QuestionOption[] }
export interface SchemaField { type?: string; title?: string; description?: string; enum?: unknown[] }
export interface Pending {
  id: string; session: string; kind: 'permission' | 'question' | 'form' | (string & {}); title?: string; summary?: string; detail?: string; expiry?: number
  options?: { id: string; label: string; kind?: string }[]
  questions?: Question[]
  schema?: { properties?: Record<string, SchemaField>; required?: string[] }
}
export interface Choice { id: string; label: string; default?: boolean }
export interface AgentInfo { id: AgentId; name: string; available: boolean; version: string; models: Choice[]; defaultModel: string; efforts: Choice[]; defaultEffort: string; commands: { name: string; description?: string }[] }
export interface Project { id: string; name: string; repos?: string[] }
export interface Inventory {
  machine: { id: string; name: string }
  now?: number; seq?: number; discovering?: boolean; sessionsTotal?: number
  settings?: { codexPolicy?: string; transcription?: string; autoResume?: string; voiceKind?: string; voiceModel?: string; configured?: string[] }
  agents?: unknown; projects: Project[]; sessions: Session[]; pending: Pending[]
}

export type ToolKind = 'read' | 'edit' | 'command' | 'search' | 'web' | 'agent' | 'plan' | 'other'
export interface FileDiff { path: string; added: number; removed: number; patch: string }
export interface Todo { text: string; state: 'pending' | 'in_progress' | 'completed' }
export interface ToolCall {
  id: string; name: string; kind: ToolKind; title: string; input?: unknown; output?: unknown
  state: 'running' | 'done' | 'error'; startedAt?: number; endedAt?: number; truncated?: boolean
  diff?: FileDiff[]; todos?: Todo[]; parent?: string
}
export type AttachmentKind = 'image' | 'audio' | 'video' | 'pdf' | 'file'
export interface Attachment { id: string; name: string; mime: string; size: number; kind: AttachmentKind }
export interface Message { sequence: number; role: 'user' | 'assistant' | 'tool' | 'system'; text: string; at?: number; tool?: ToolCall; attachments?: Attachment[]; part?: boolean }
export interface QueueItem { id: string; text: string; created?: number; attachments?: Attachment[] }
export interface Usage { contextTokens?: number; contextWindow?: number; inputTokens?: number; outputTokens?: number; costUsd?: number }
export interface SessionDetail {
  session: Session; messages: Message[]; before: number | null; running: boolean; draft: string | null; now?: number; seq?: number
  activity: Activity | null; pending: Pending[]; queue: QueueItem[]; usage?: Usage; todos?: Todo[]
  mode?: Mode | null; cwd?: string; branch?: string; card?: string | null
}

export type HostEvent =
  | { type: 'hello'; epoch: string; seq: number }
  | { type: 'reset'; seq?: number }
  | ({ seq: number; at?: number } & (
    | { type: 'session'; session: Session }
    | { type: 'session.removed'; id: string }
    | { type: 'pending'; pending: Pending }
    | { type: 'pending.done'; id: string; session: string }
    | { type: 'message'; session: string; message: Message }
    | { type: 'message.update'; session: string; message: Message }
    | { type: 'draft'; session: string; offset: number; text: string }
    | { type: 'activity'; session: string; activity: Activity | null }
    | { type: 'queue'; session: string; queue: QueueItem[] }
    | { type: 'usage'; session: string; usage: Usage }
    | { type: 'upload'; id: string; received: number[] | number; size: number; state: string }
    | { type: 'terminal'; id: string; offset: number; data: string }
    | { type: 'terminal.closed'; id: string }
    | { type: 'card'; card: Card }
    | { type: 'card.event'; card: string; event: CardEvent }
    | { type: 'project'; project: KanbanProject }
    | { type: 'controls'; controls: Partial<Board['controls']> }
  ))

export type Column = 'ideas' | 'todo' | 'coding' | 'ready' | 'review' | 'delivered'
export type Stage = 'idle' | 'queued' | 'preparing' | 'coding' | 'testing' | 'opening_pr' | 'waiting_review' | 'reviewing' | 'merging' | 'waiting_publish' | 'publishing' | 'checking' | 'done'
export interface AgentPick { agent: AgentId; model?: string | null; effort?: string | null }
export interface CardProject { id: string; name: string; repo?: string; host?: string; path?: string }
export interface Card {
  id: string; number: number; version: number; title: string; spec?: string; excerpt?: string; acceptance?: { text: string; done: boolean }[]
  priority: 'low' | 'normal' | 'high'; column: Column; stage: Stage; flag: null | 'needs_you' | 'paused' | 'failed'; flagReason?: string | null; hold?: string | null; position: number
  inherits?: { coder: boolean; reviewer: boolean; review: boolean; publish: boolean }; worktree?: string | null; edited?: boolean; archivedAt?: number
  project: CardProject; coder?: AgentPick; reviewer?: AgentPick; automation?: { review: boolean; publish: boolean }
  attempt?: number; maxAttempts?: number; session?: { host: string; id: string } | null; reviewSession?: { host: string; id: string } | null
  branch?: string | null; pr?: { number: number; url: string; state: string } | null
  tests?: { state: string; summary?: string } | null; review?: { state: string; summary?: string } | null
  deployment?: { state: string; url?: string | null; sha?: string; healthy?: boolean | null; checkedAt?: number | null } | null
  url?: string | null; costUsd?: number; createdAt: number; updatedAt: number
}
export interface CardEvent {
  seq: number; card: string; author: 'user' | 'coder' | 'reviewer' | 'system'
  kind: 'comment' | 'plan' | 'decision' | 'blocker' | 'state' | 'pr' | 'tests' | 'review' | 'merge' | 'publish'
  text: string; url?: string; at: number; important: boolean
}
export interface KanbanProject extends CardProject {
  enabled?: boolean; targetBranch?: string; testCommand?: string | null; deployCommand?: string | null; url?: string | null; urlDetected?: boolean; detectedTestCommand?: string | null; available?: boolean; pausedReason?: string | null
  autoStart?: boolean; autoReview?: boolean; autoPublish?: boolean; coder?: AgentPick; reviewer?: AgentPick
  maxAttempts?: number; maxMinutes?: number; budgetUsd?: number | null
}
export interface Board { cards: Card[]; projects: KanbanProject[]; controls: { paused: boolean; reason?: string | null; running?: number; perHost?: number }; seq?: number }

export interface GitFile { path: string; index: string; worktree: string; added?: number; removed?: number }
export interface GitStatus { branch: string; upstream?: string | null; ahead: number; behind: number; files: GitFile[] }
