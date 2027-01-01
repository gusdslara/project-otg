import type { ModelListing } from '../../../shared/models'
import type table from '../../../shared/situations.json'
import type { CardSource } from '../../../shared/github'
import type { SiteCheck } from '../../../shared/published'
import type { Hold, HoldWhy, Priority, ResourcesBrief } from '../../../shared/resources'
import type { Aside, Review } from '../../../shared/slash'
import type { FrontOrigin, TeamView } from '../../../shared/team'
import type { SessionUsage, UsedModel } from '../../../shared/usage'
import type { CardOrder, HostEventV3, LiveEvent, MachineAlert, MachineInfo, QueueRun } from './contract'

export type Json = Record<string, unknown>
export type AgentId = 'claude' | 'codex' | 'antigravity' | (string & {})
export type Mode = 'default' | 'acceptEdits' | 'plan' | 'auto' | 'bypassPermissions'

// ---------- contrato v2.1: um só vocabulário de estado para sessões e cards ----------
/** Os valores vêm de shared/situations.json; rótulo, cor e ícone ficam em lib/situations. */
export type Situation = keyof typeof table.situations
/** Sessões usam só estes; os outros (fila, review, publicar, máquina desligada, pausada, entregue) são de cards. */
export type SessionSituation = Extract<Situation, 'working' | 'queued' | 'question' | 'permission' | 'blocked' | 'interrupted' | 'error' | 'done' | 'idle'>
/** percent é null enquanto não há lista de tarefas: a tela nunca inventa um número. */
export interface Progress { percent: number | null; done: number; total: number; label: string }
export interface TestReport {
  state: 'running' | 'passed' | 'failed'; total: number | null; passed: number | null; failed: number | null; skipped: number | null
  /** Até cinco nomes de testes que falharam. */
  failures: string[]; summary: string; command: string; startedAt: number | null; at: number; durationMs: number | null
  /** engine: o motor rodou e vale para o merge; agent: só foi visto na conversa. */
  source: 'engine' | 'agent'
  /** O resultado ficou de uma tentativa anterior do card: a tentativa de agora ainda não rodou os testes. */
  previous?: boolean
}
export interface CardRef { id: string; number: number; title: string }
/** Uma opção que a máquina ou o agente oferece; desligada, a tela mostra o motivo. */
export interface Capability { ready: boolean; reason?: string | null }
export interface AgentCapabilities extends Capability {
  /** O modo de uma conversa em que ninguém escolheu outro; uma máquina antiga não diz, e pergunta. */
  usualMode?: Mode
  modes: Mode[]; attachments: AttachmentKind[]; questions: boolean; plan: boolean
  cards: { coder: boolean; reviewer: boolean; reason?: string | null }
}
export interface PcCapabilities { command: Capability; transcription: Capability; terminal: Capability; images: Capability; /** Baixar um projeto que ela não tem e começar nele. Ausente em máquina antiga. */ cloneStart?: Capability }

/** Uma máquina que este navegador alcança. O token fica só na memória (ou no cofre cifrado). */
export interface Device { id: string; name: string; prefix: string; token: string; online?: boolean }

export interface Activity { phase: 'starting' | 'thinking' | 'tool' | 'writing' | (string & {}); label?: string; since: number }
export interface Subagent {
  id?: string; role?: string; name?: string; type?: string; model?: string; status?: string; state?: string
  summary?: string; prompt?: string; task?: string; description?: string; result?: string; startedAt?: number; since?: number
}
/** A conferência do fim de uma conversa. owner: o que falta só a pessoa pode fazer. */
export interface Check { state: 'checking' | 'complete' | 'pending' | 'unsure'; items: string[]; at: number; owner?: true }
export interface Session {
  id: string; project: string; agent: AgentId; title: string; status: string; state?: string
  model?: string | null; effort?: string | null; mode?: Mode | null; approval?: string
  external?: boolean; hook?: boolean; live?: 'busy' | 'waiting' | 'idle'
  updated?: number; started?: number; finished?: number; answered?: number
  activity?: Activity | null; subagentsCount?: number; subagents?: Subagent[]
  /** A pessoa disse que já terminou: não pede mais atenção até a IA trabalhar de novo. */
  dismissed?: boolean
  pinned?: boolean; archived?: boolean; cwd?: string; branch?: string; card?: string | null
  /** v2.1. Faltam em máquinas que ainda não atualizaram: use sessionSituation() de lib/situations. */
  situation?: SessionSituation; situationText?: string; situationAt?: number
  progress?: Progress | null; tests?: TestReport | null; cardRef?: CardRef | null
  /** Quem parou uma conversa interrompida, e o motivo de uma parada com erro ou impedimento. */
  stoppedBy?: 'user' | 'restart' | 'agent' | null; reason?: string | null
  /** v2.2. Se a IA terminou mesmo o que foi pedido, conferido pela máquina quando ela para. O mesmo que o card dela mostra. */
  check?: Check | null
  /** ai: o título foi escrito pela IA a partir do pedido. */
  titleBy?: 'auto' | 'ai' | 'user'; providerId?: string | null; queued?: number
  /** v3. general: conversa sem projeto, que nunca vira card sozinha e só quem abriu vê. owner: a conta que abriu; falta no que veio antes da v3 ou foi aberto sem conta. */
  kind?: 'project' | 'general'; owner?: string | null
  /** O modelo e o esforço da última resposta, lidos do histórico. null: o histórico não diz. Ausente: a máquina ainda não informa. */
  used?: UsedModel | null; usage?: Usage
  /** Espera para continuar sozinha: por quê, quando tenta de novo e se a máquina não alcança o serviço da IA. */
  retry?: { cause: 'restart' | 'network' | 'limit' | 'silent' | 'error' | (string & {}); at: number; offline: boolean } | null
  /** Turno em andamento que não dá sinal desde então; só vem depois de alguns minutos. */
  silentSince?: number | null
  /** Quando a pessoa fez o último pedido: com o fim, diz quanto a IA trabalhou nele. */
  askedAt?: number | null
  /** A vez desta conversa na máquina, a escolhida só para ela (null segue o projeto) e por que ela não trabalha agora. Uma máquina antiga não manda. */
  priority?: Priority; ownPriority?: Priority | null; hold?: Hold | null; /** Vai pausar no fim do passo. */ pausing?: HoldWhy | null
  /** A conversa que abriu esta, para outra frente do mesmo trabalho. */
  parent?: string | null
  /** O trabalho que esta conversa dividiu em frentes, e de qual trabalho ela é uma. A conversa que dividiu pode estar em outra máquina. */
  team?: TeamView | null; front?: { id: string; team: string; title: string; branch: string | null; origin: FrontOrigin } | null
  /** Aberta agora no terminal da máquina, na CLI. tty: qual terminal, quando dá para saber. Ali é que se escreve nela. */
  openAt?: { tty: string | null } | null
}
export interface QuestionOption { label: string; description?: string }
export interface Question { question: string; header?: string; multiSelect?: boolean; options?: QuestionOption[] }
export interface SchemaField { type?: string; title?: string; description?: string; enum?: unknown[] }
export interface Pending {
  /** Aberto antes de o OTG reiniciar: só para ver. A IA faz o pedido de novo quando continua. */
  again?: boolean
  id: string; session: string; kind: 'permission' | 'question' | 'form' | (string & {}); title?: string; summary?: string; detail?: string; expiry?: number
  options?: { id: string; label: string; kind?: string }[]
  questions?: Question[]
  schema?: { properties?: Record<string, SchemaField>; required?: string[] }
}
export interface Choice { id: string; label: string; default?: boolean
  /** De um modelo. resolved: o que um nome curto como "opus" quer dizer hoje. efforts: os níveis que ele aceita; ausente quando ninguém disse. more: um modelo anterior.
   *  cards: o que o padrão é em um card, que não lê a configuração da pessoa, quando é outro. unlisted: guardado aqui, mas fora da lista de agora. */
  resolved?: string; cards?: string; unlisted?: boolean; efforts?: string[]; defaultEffort?: string; contextWindow?: number; more?: boolean }
export interface AgentInfo {
  id: AgentId; name: string; available: boolean; version: string; models: Choice[]; defaultModel: string; efforts: Choice[]; defaultEffort: string; commands: { name: string; description?: string }[]
  /** Ausente em máquina antiga, que não informa: aí valem as regras de reserva de lib/agents. */
  capabilities?: AgentCapabilities
  /** O agente nunca disse quais modelos tem nesta máquina: os da lista são os que o OTG conhece. */
  noModels?: boolean
  /** De onde veio a lista de modelos, e se a máquina ainda pergunta. */
  listing: ModelListing
  /** none: o modelo de uma conversa que já existe não muda; só o de uma nova. */
  switching?: 'next' | 'none'
}
/** available false: a pasta sumiu ou não pode ser lida; o projeto aparece desligado, com o motivo. */
export interface Project { id: string; name: string; repos?: string[]; available?: boolean; reason?: string | null; /** A pasta guarda outros projetos: serve para trabalhar em vários ou criar um novo. */ root?: boolean; /** Agentes em que o próprio repositório escolhe o modelo: neles o padrão da máquina não vale. */ ownDefault?: string[] }
export interface Inventory {
  /** Só id e nome em uma máquina 0.3.1; id, nome e papel para quem não tem machines.view. */
  machine: { id: string; name: string } & Partial<MachineInfo>
  /** 3 a partir da v3; ausente em máquina antiga. */
  protocol?: number
  now?: number; seq?: number; discovering?: boolean; sessionsTotal?: number
  settings?: { codexPolicy?: string; permissions?: 'skip' | 'ask'; transcription?: string; autoResume?: string; autoCards?: 'all' | 'otg' | 'off'; /** Quando o pedido vai com a instrução de afiar. */ sharpen?: 'all' | 'voice' | 'off'; /** Ao terminar, a IA leva o trabalho até a branch principal e o ar. */ delivery?: 'on' | 'off'; /** Os avisos da máquina são corrigidos sozinhos. */ mend?: 'on' | 'off'; voiceKind?: string; voiceModel?: string; configured?: string[]
    /** As escolhas de voz como valem de verdade, depois do que falta na máquina; null é ninguém. Uma máquina antiga não manda. */
    effective?: { /** O motor de voz da própria máquina está instalado. */ local?: boolean; transcription?: string | null; dictation?: string | null; command?: string | null; /** Quem fala em voz alta. Ausente: a máquina ainda não tem a conversa por voz. */ speech?: 'local' | null } }
  capabilities?: PcCapabilities
  /** A folga da máquina e quantas conversas esperam a vez. */
  resources?: ResourcesBrief
  /** Os avisos da máquina. Aqui a tela os lê de GET machine; quem usa este campo é o aplicativo Android. Uma máquina antiga não manda. */
  alerts?: MachineAlert[]
  agents?: unknown; projects: Project[]; sessions: Session[]; pending: Pending[]
}

export type ToolKind = 'read' | 'edit' | 'command' | 'search' | 'web' | 'agent' | 'plan' | 'other'
export interface FileDiff { path: string; added: number; removed: number; patch: string }
export interface Todo { text: string; state: 'pending' | 'in_progress' | 'completed' }
export interface ToolCall {
  id: string; name: string; kind: ToolKind; title: string; input?: unknown; output?: unknown
  state: 'running' | 'done' | 'error'; startedAt?: number; endedAt?: number; truncated?: boolean
  diff?: FileDiff[]; todos?: Todo[]; parent?: string
  /** O que uma revisão do código achou. */
  review?: Review
}
export type AttachmentKind = 'image' | 'audio' | 'video' | 'pdf' | 'file'
export interface Attachment { id: string; name: string; mime: string; size: number; kind: AttachmentKind }
export interface Message { sequence: number; role: 'user' | 'assistant' | 'tool' | 'system'; text: string; at?: number; tool?: ToolCall; attachments?: Attachment[]; part?: boolean
  /** voice: foi falado, e o texto é uma transcrição. plain: outra IA escreveu. */
  how?: 'voice' | 'plain'
  /** Da pessoa: interrompeu a IA no meio de um pedido, que começou nesta mensagem. A IA volta a ele depois. */
  over?: number
  /** Do sistema: a conversa continuou depois de uma queda. É um registro, não uma falha. */
  resumed?: boolean
  /** Do sistema: o contexto foi compactado aqui. */
  compacted?: boolean
  /** Do sistema: uma conversa que saiu desta terminou ou parou. */
  child?: { id: string; title: string; done: boolean }
  /** Do sistema: os cards que saíram daqui. */
  cards?: CardRef[] }
/** run: uma máquina 0.3.1 não manda. */
export interface QueueItem { id: string; text: string; created?: number; attachments?: Attachment[]; run?: QueueRun }
/** O uso de uma conversa. O que falta, ou é null, o agente não informa: nunca é mostrado como zero. */
export type Usage = SessionUsage
export interface SessionDetail {
  session: Session; messages: Message[]; before: number | null; running: boolean; draft: string | null; now?: number; seq?: number
  activity: Activity | null; pending: Pending[]; queue: QueueItem[]; usage?: Usage; todos?: Todo[]
  mode?: Mode | null; cwd?: string; branch?: string; card?: string | null
  /** A pasta da conversa não existe mais: o que dizer. */
  folderProblem?: string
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
    | { type: 'aside'; session: string; aside: Aside }
    | { type: 'upload'; id: string; received: number[] | number; size: number; state: string }
    | { type: 'terminal'; id: string; offset: number; data: string }
    | { type: 'terminal.closed'; id: string }
    | { type: 'card'; card: Card }
    | { type: 'card.event'; card: string; event: CardEvent }
    | { type: 'project'; project: KanbanProject }
    | { type: 'controls'; controls: Partial<Board['controls']> }
    | Exclude<HostEventV3, LiveEvent>
  ))
  // Também chega sem id, como card.live.
  | LiveEvent
  // Chega sem id: não move o cursor nem fica gravado. O GET /board já traz o valor atual.
  | { type: 'card.live'; card: string; percent: number | null; progress?: Progress; now: string | null; situation: Situation; situationText: string; tests: TestReport | null; costUsd?: number | null; at?: number }

export type Column = 'ideas' | 'todo' | 'coding' | 'ready' | 'review' | 'delivered'
export type Stage = 'idle' | 'queued' | 'preparing' | 'coding' | 'testing' | 'opening_pr' | 'waiting_review' | 'reviewing' | 'merging' | 'waiting_publish' | 'publishing' | 'checking' | 'done'
export interface AgentPick { agent: AgentId; model?: string | null; effort?: string | null }
export interface CardProject { id: string; name: string; repo?: string; host?: string; path?: string }
/** after e release: a fila de cards. Um relay antigo não manda. */
export interface Card extends Partial<CardOrder> {
  id: string; number: number; version: number; title: string; spec?: string; excerpt?: string; acceptance?: { text: string; done: boolean }[]
  priority: 'low' | 'normal' | 'high'; column: Column; stage: Stage; flag: null | 'needs_you' | 'paused' | 'failed'; flagReason?: string | null; hold?: string | null; position: number
  inherits?: { coder: boolean; reviewer: boolean; review: boolean; publish: boolean }; worktree?: string | null; edited?: boolean; archivedAt?: number
  project: CardProject; coder?: AgentPick; reviewer?: AgentPick; automation?: { review: boolean; publish: boolean }
  attempt?: number; maxAttempts?: number; session?: { host: string; id: string } | null; reviewSession?: { host: string; id: string } | null
  branch?: string | null; pr?: { number: number; url: string; state: string } | null
  /** TestReport no v2.1; um relay antigo manda só {state, summary}. */
  /** previous: ficou da tentativa anterior do card, não é o resultado da tentativa de agora. */
  tests?: TestReport | { state: string; summary?: string; previous?: boolean } | null; review?: { state: string; summary?: string; previous?: boolean } | null
  deployment?: { state: string; url?: string | null; sha?: string; healthy?: boolean | null; checkedAt?: number | null } | null
  /** null: nenhuma IA informou o custo (agy e Codex não informam). Não é zero. */
  url?: string | null; costUsd?: number | null; createdAt: number; updatedAt: number
  /** v2.1. Use cardSituation() de lib/situations, que também entende um relay antigo. */
  situation?: Situation; situationText?: string; situationAt?: number; progress?: Progress | null
  /** O que a IA faz agora, em poucas palavras. */
  now?: string | null
  /** session: card criado sozinho a partir de uma conversa; o motor nunca assume esses. */
  origin?: 'board' | 'session' | (string & {}); environment?: 'main' | 'dev'
  /** A documentação da mudança, conferida pelo motor no diff. Falta num relay antigo, e é null enquanto ninguém conferiu. */
  docs?: { state: 'updated'; files: string[] } | { state: 'waived'; reason: string } | { state: 'missing' } | null
  /** Só no card de conversa cuja IA parou: se o que ela fez foi conferido e o que ficou em aberto. null: ninguém conferiu (máquina antiga). */
  check?: Check | null
  /** Quem parou um card interrompido; e quando o motor tenta de novo sozinho (limite de uso). */
  stoppedBy?: 'user' | 'other' | null; retryAt?: number | null; titleBy?: 'auto' | 'ai' | 'user'
  /** De onde o card veio, quando veio do GitHub. Falta num relay antigo. */
  source?: CardSource | null
}
export interface EvidenceImage { id: string; width: number; height: number; caption?: string | null; mime: string }
export interface CardEvent {
  seq: number; card: string; author: 'user' | 'coder' | 'reviewer' | 'system'
  /** Os tipos do contrato v2.1. Um relay mais novo pode mandar outro: a linha do tempo tem um ícone de reserva para ele. */
  kind: 'comment' | 'plan' | 'decision' | 'blocker' | 'state' | 'pr' | 'tests' | 'review' | 'merge' | 'publish' | 'evidence'
  text: string; url?: string; at: number; important: boolean
  /** Prints do evento (kind 'evidence'); cada um abre por GET /v1/kanban/evidence/:id. */
  images?: EvidenceImage[]
}
export type CardAction = 'start' | 'pause' | 'resume' | 'take_over' | 'retry' | 'cancel' | 'publish' | 'archive' | 'conclude' | 'reopen'
/** Resposta de um comentário enviado à IA: entregue agora, na próxima rodada ou reabrindo o card. */
export interface CommentReply { card?: Card; delivered?: 'now' | 'next_round' | 'reopened' }
/** GET .../content?size=thumb e GET /v1/kanban/evidence/:id. */
export interface ImageData { data: string; mime: string; width: number; height: number }
export interface DevEnvironment { enabled: boolean; branch: string; deployCommand?: string | null; url?: string | null }
export interface KanbanProject extends CardProject {
  enabled?: boolean; targetBranch?: string; testCommand?: string | null; deployCommand?: string | null; url?: string | null; urlDetected?: boolean; detectedTestCommand?: string | null; available?: boolean; pausedReason?: string | null
  autoStart?: boolean; autoReview?: boolean; autoPublish?: boolean; coder?: AgentPick; reviewer?: AgentPick
  maxAttempts?: number; maxMinutes?: number; budgetUsd?: number | null; failures?: number
  /** Se o endereço de produção respondeu na última conferência do painel. Um relay antigo não manda o campo. */
  check?: SiteCheck
  /** 'card': cada card traz a documentação do que mudou. Um relay antigo não manda o campo. */
  docs?: 'card' | 'off'
  /** Ambiente de dev: desligado por padrão; ligado, o card nasce e faz merge na branch de dev. */
  dev?: DevEnvironment | null
}
export interface Board { cards: Card[]; projects: KanbanProject[]; controls: { paused: boolean; reason?: string | null; running?: number; perHost?: number }; seq?: number }

export interface GitFile { path: string; index: string; worktree: string; added?: number; removed?: number }
export interface GitStatus { branch: string; upstream?: string | null; ahead: number; behind: number; files: GitFile[] }
