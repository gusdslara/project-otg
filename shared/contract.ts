/**
 * Contrato da v3: o mesmo arquivo vale no relay e no host (Node, sem build) e no console (Vite).
 * Só tem tipos, tabelas fechadas e a regra de alcance, e dos arquivos vizinhos só usa tipos: nada é carregado junto com ele. O porquê de cada parte está em docs/v3/arquitetura.md.
 * O que já existia (sessões, mensagens, cards) continua em src/contract.ts e webapp/src/lib/types.ts.
 * Muda aqui, nos dois lados ao mesmo tempo, e só somando campos opcionais: uma máquina ou um aplicativo de antes continua conversando.
 */

import type { AlwaysFix, AlwaysReport } from './always.ts'
import type { CloudAccount, CloudAccountInput, CloudAccountPatch, CloudFound, CloudIdentity, CloudLinkInput, CloudLog, CloudSnapshot } from './cloud.ts'
import type { DevInput, DevReply, DevReport, NamesPlan, NamesPlanInput, NamesReport } from './dev.ts'
import type { ModelsAsked } from './models.ts'
import type { LastSeen, PowerHoldInput, PowerPlan, PowerPlanInput, PowerReport, PowerRuleInput, PowerRunInput, PowerView, WakeInput, WakeJob } from './power.ts'
import type { Published } from './published.ts'
import type { ResourcesBrief, ResourcesInput, ResourcesReport } from './resources.ts'
import type { CardBefore, CardRelease } from './sequence.ts'
import type { CardDraft } from './slash.ts'
import type { TeamInput, TeamView } from './team.ts'
import type { CancelStop, PrepareStop, StopReply, WorkInfo, WorkReport } from './work.ts'

/** Um host sem "protocol" é 0.3.1 ou mais antigo. */
export const PROTOCOL = 3

// ---------- valores comuns ----------

/** Texto de tela: o português é a chave da tradução, e os valores entram em {{nome}}. */
export interface Text { text: string; params?: Record<string, string | number> }
export type Language = 'pt-BR' | 'es' | 'en' | 'fr'
/** Uma medida que falta diz por quê. Nunca é zero. */
export type Known<T> = { value: T; at: number } | { unknown: 'unsupported' | 'denied' | 'error' | 'pending'; why?: Text }
export interface Ready { ready: boolean; reason?: string | null }
/** "error" vem sempre pronto para mostrar; template e params servem para traduzir. */
export interface ErrorBody {
  error: string; template?: string; params?: Text['params']
  /** Falta confirmar a senha; fresh: confirmação de até 5 min. */
  elevate?: boolean; fresh?: boolean
  /** No login: a senha confere e falta o código do segundo fator. Conta como tentativa no limite. */
  needsCode?: boolean
  /** O papel não alcança: a tela oferece "Pedir acesso". */
  capability?: Capability
  /** Travado no host.json da máquina: não passa nem para administrador, e só se destrava no terminal dela. */
  lock?: Lock
  offline?: boolean; since?: number | null
  /** Com 403: o aparelho foi pareado por código e espera um administrador. Ele tenta de novo sozinho, em vez de esquecer a máquina. */
  pending?: true
  /** A máquina roda um OTG que ainda não tem isto. */
  outdated?: boolean
}

// ---------- quem pode o quê ----------

export const CAPABILITIES = [
  'published.view', 'machines.view', 'machines.manage',
  /** Ligar, parar e reiniciar pelo provedor. Contas, vínculos e regras pedem machines.manage. */
  'machines.power',
  'sessions.view', 'sessions.write', 'sessions.general', 'files.read', 'files.write',
  'cards.view', 'cards.comment', 'cards.create', 'cards.manage',
  'projects.manage', 'tests.run', 'runtime.run', 'services.control',
  'tools.manage', 'system.manage', 'terminal.open', 'desktop.open',
  /** Ligar um aparelho Android a uma máquina, por adb. */
  'devices.connect',
  'settings.manage', 'users.manage', 'audit.view',
] as const
export type Capability = (typeof CAPABILITIES)[number]
export type Role = 'admin' | 'dev' | 'qa' | 'support' | 'sales'
export interface RoleRule {
  label: string
  /** O que o papel já traz, dentro do alcance dado à pessoa. */
  can: readonly Capability[]
  /** O que um administrador pode somar, por concessão. O resto nem é oferecido. */
  grantable: readonly Capability[]
}
const READER: readonly Capability[] = ['published.view', 'cards.view', 'cards.comment', 'cards.create']
export const ROLES: Record<Role, RoleRule> = {
  admin: { label: 'Administrador', can: CAPABILITIES, grantable: [] },
  dev: {
    label: 'Desenvolvedor',
    can: [...READER, 'machines.view', 'sessions.view', 'sessions.write', 'files.read', 'files.write', 'cards.manage', 'projects.manage', 'tests.run', 'runtime.run'],
    grantable: ['sessions.general', 'services.control', 'tools.manage', 'system.manage', 'terminal.open', 'desktop.open', 'devices.connect', 'settings.manage', 'machines.power'],
  },
  qa: { label: 'Qualidade', can: [...READER, 'sessions.view', 'tests.run'], grantable: [] },
  support: { label: 'Suporte', can: [...READER, 'sessions.view'], grantable: [] },
  sales: { label: 'Vendas', can: READER, grantable: [] },
}

/** Quem faz o pedido, já resolvido pelo relay para uma máquina. O host confere de novo com os mesmos dados. */
export interface Principal {
  id: string; name: string; role: Role; can: Capability[]
  /** Ids de projeto do host; '*' é a máquina inteira. */
  projects: '*' | string[]
  /** Pastas absolutas: vale para todo projeto e sessão dentro delas. */
  folders: string[]
  language: Language
  /** Hash da credencial (aparelho ou login) e endereço de onde veio, para a auditoria. A máquina recebe no lugar dele um nome que só vale para ela. */
  credential: string; ip?: string
  /** Hora da última senha desta credencial. */
  confirmedAt?: number
  /** Aparelho com o token feito pela máquina (pareado por código, ou criado na 0.3.1): age como administrador só nesta máquina, e não abre as rotas marcadas com account. */
  paired?: true
}
/** Id do dono onde não há conta: acesso direto pela rede local, relay sem Postgres ou relay 0.3.1. O que ele abre fica sem dono (owner nulo). */
export const LOCAL_OWNER = 'local'
/** De quem e de onde é um item. Sem dono: aberto sem conta, antes da v3 ou por um terminal da máquina. */
export interface Place { project?: string | null; path?: string | null; owner?: string | null; general?: boolean }

/** A única regra de alcance, usada por relay, host e console. O papel (can) é conferido à parte. */
export function reaches(who: Pick<Principal, 'id' | 'role' | 'projects' | 'folders'>, place: Place): boolean {
  if (who.id === LOCAL_OWNER) return true
  // A conversa geral é só de quem abriu: nem administrador a vê. Sem dono, fica com os administradores.
  if (place.general) return place.owner ? place.owner === who.id : who.role === 'admin'
  // '*' alcança também o que não é de projeto nenhum, como o Caddy e o Postgres da máquina.
  if (who.role === 'admin' || who.projects === '*') return true
  // Ter aberto uma sessão não a mantém ao alcance depois que o projeto sai da concessão.
  if (place.project && who.projects.includes(place.project)) return true
  return Boolean(place.path) && who.folders.some(folder => place.path === folder || place.path!.startsWith(folder.replace(/\/$/, '') + '/'))
}
/**
 * O que está fora do alcance não aparece em lista de sessões, projetos, unidades e tarefas. Onde a conta precisa fechar (consumidores, espaço,
 * avisos, marcas do histórico, efeitos de uma prévia, "quem usa"), tudo o que está fora vira uma entrada só, com este id e este nome.
 */
export const OTHERS = { id: '~', name: 'Outros' } as const

// ---------- contas ----------

export interface User {
  id: string; name: string; email: string | null; role: Role; language: Language
  groups: string[]; grants: Grant[]
  state: 'active' | 'invited' | 'disabled'; inviteExpiresAt?: number
  secondFactor: boolean; lastSeenAt?: number
}
export interface Group { id: string; name: string; members: string[]; grants: Grant[] }
/** path acompanha o id porque o Kanban conhece o projeto pela pasta. */
export interface ProjectRef { id: string; path: string }
export interface Grant { machine: string; projects: '*' | ProjectRef[]; folders: string[]; extras: Capability[] }
export interface UserInput { name: string; email: string | null; role: Role; groups: string[]; grants: Grant[] }
export interface SignIn { id: string; kind: 'web' | 'device'; name: string; ip?: string; createdAt: number; seenAt: number; current: boolean; machine?: string }
/** Aparelho que o host conhece. pending: pareado por código, espera um administrador e ainda não abre nada. */
export interface PairedDevice { id: string; name: string; terminal: boolean; pending?: boolean }
/**
 * Resposta de POST devices com create. O token de quem entrou com a senha nasce no relay e vale em todas as máquinas da pessoa: a máquina recebe
 * só com o que o reconhecer. direct é o nome dele nesta máquina, para o acesso pela rede local: assim o token não passa por ela.
 * Isso só para quem pede com direct: true, que é o app dizendo que chama a máquina por esse nome. null: a máquina não conhece o aparelho, que só entra
 * pelo relay. limited: quem fez o token foi a máquina (host 0.3.1, app que não mandou direct, ou pedido de um aparelho limitado), e ele só vale nela.
 */
export interface NewDevice { token: string; id: string; machine: { id: string; name: string }; direct?: string | null; limited?: true }
/**
 * can é o que o papel dá fora das máquinas (quadro, pessoas, registro); o de cada máquina está em Machine.can. Em aparelho que só alcança a máquina
 * em que foi criado, só o quadro, com limited: entrar de novo com a senha troca por um que alcança todas.
 */
export interface Me { user: User; machines: Machine[]; can: Capability[]; limited?: true; /** Nome da organização; null enquanto ninguém o escreveu. */ organization?: string | null }
export type LoginInput =
  /** Só a senha: é como entram os apps 0.3.1. Vale para a conta do dono enquanto ela não tiver segundo fator. */
  | { password: string }
  /** code: os 6 dígitos do aplicativo autenticador ou um código de recuperação. */
  | { email: string; password: string; code?: string }
export interface LoginReply {
  token: string; user: Pick<User, 'id' | 'name' | 'role' | 'language'>
  /** Formato lido pelos apps 0.3.1: não muda. */
  machines: { id: string; online: boolean; name?: string; since?: number }[]
}
export interface AuditEntry {
  id: string; at: number; user: { id: string; name: string } | null; ip: string | null; machine: string | null
  /** Rota ou operação, como "ops run swap.create". params nunca leva segredo. */
  action: string; target?: string; params?: Record<string, unknown>
  result: 'ok' | 'denied' | 'failed' | 'started'; detail?: string
}

// ---------- máquina ----------

export type MachineRole = 'dev' | 'deploy' | 'other' | 'phone'
/** gitlab: há conta em pelo menos um servidor, e a máquina lista, cria e publica projetos nele. ops, terminal, desktop e devices também refletem as travas do host.json. inspect: a leitura com root do otg-admin; admin: os verbos dele que mudam a máquina. */
export type Feature = 'metrics' | 'docker' | 'services' | 'caddy' | 'updates' | 'ops' | 'inspect' | 'admin' | 'terminal' | 'desktop' | 'devices' | 'dependencies' | 'gitlab'
/** Travas de "remote" no host.json. Valem no despacho único do host, para qualquer papel. Não seguram os agentes de IA, que rodam como o mesmo usuário.
 * Ausente, a trava está aberta; só devices é o contrário: sem "devices": true escrito, está fechada. */
export type Lock = 'ops' | 'terminal' | 'desktop' | 'devices'
/** [atenção, crítico]. Em %, menos load: vezes o número de núcleos, na média de 5 min. */
export type AlertLimits = Record<'load' | 'ram' | 'swap' | 'disk', [warn: number, danger: number]>
/** O ponto de partida; cada máquina devolve os seus em MachineInfo.limits. Sem swap é sempre aviso, em qualquer tamanho de RAM. */
export const ALERT_LIMITS: AlertLimits = { load: [1, 2], ram: [80, 90], swap: [50, 80], disk: [80, 90] }
/** O que o host diz de si, no inventário e a cada poll. Quem não tem machines.view recebe só id, name e role. */
/** Os ícones que uma pessoa pode dar a uma máquina. Sem escolha, vale o do papel dela. */
export const MACHINE_ICONS = ['server', 'desktop', 'laptop', 'phone', 'tablet', 'watch', 'cloud', 'rocket', 'code', 'database', 'home', 'building', 'gamepad', 'bot', 'flask', 'star'] as const
export type MachineIcon = typeof MACHINE_ICONS[number]
export interface MachineInfo {
  id: string; name: string; role: MachineRole; icon?: MachineIcon
  user?: string; address?: string; addresses?: string[]
  /** A porta em que o ssh dela atende: a escolhida aqui ou a que ela achou sozinha. Ausente: ninguém sabe ainda. */
  sshPort?: number
  os: { id: string; name: string; version?: string; arch: string }
  cores?: number; bootedAt?: number
  /** teams: recebe e acompanha frentes de outras máquinas. Ausente: uma versão de antes disso. */
  otg: { version: string; protocol: number; latest?: string; teams?: 1 }
  /** Outro OTG na mesma máquina, com outro usuário Linux: a tela junta no mesmo bloco. */
  parent?: string
  limits: AlertLimits
  /** O relay completa o que a máquina ainda não sabe informar: numa de antes dos aparelhos por adb, devices vem com ready false e o pedido de atualizar o OTG dela. */
  features: Record<Feature, Ready>
}
/**
 * Como o relay conta de uma máquina, também desligada (últimos valores) ou ainda sem OTG (waiting). Nome e papel são os do cadastro no relay.
 * Sem machines.view vêm só id, name, role, state, seenAt e can.
 */
export interface Machine extends Partial<Omit<MachineInfo, 'id' | 'name' | 'role'>> {
  id: string; name: string; role: MachineRole
  state: 'online' | 'offline' | 'waiting'; seenAt: number | null
  can: Capability[]; metrics?: Metrics; alerts?: MachineAlert[]
  /** Montado pelo relay e cortado por papel. Ausente: o relay ainda não sabe nada dela além de estar ou não conectada. */
  power?: PowerView
}
export interface Battery { percent: number; charging: boolean; plugged: boolean }
export interface Metrics {
  at: number
  load: Known<{ one: number; five: number; cores: number }>
  cpu: Known<number>
  ram: Known<{ used: number; total: number }>
  /** total 0: a máquina não tem swap. */
  swap: Known<{ used: number; total: number }>
  disks: Known<{ mount: string; used: number; total: number }[]>
  /** last: os últimos 5 min, [descendo, subindo], só em GET machine; depois a tela acumula. */
  net: Known<{ down: number; up: number; last?: [number, number][] }>
  /** Só de aparelho próprio, como um celular antigo ou um notebook. temperature: em °C. */
  battery?: Known<Battery>; temperature?: Known<number>
}
export type Series = 'load' | 'cpu' | 'ram' | 'swap' | 'disk' | 'net.down' | 'net.up'
export type Range = '1h' | '24h' | '7d' | '30d' | '1y'
/** O que se guarda da máquina e, por menos tempo, de cada projeto. Série ou janela fora daqui responde 400. */
export const HISTORY: Record<'machine' | 'project', { series: readonly Series[]; ranges: readonly Range[] }> = {
  machine: { series: ['load', 'cpu', 'ram', 'swap', 'disk', 'net.down', 'net.up'], ranges: ['1h', '24h', '7d', '30d', '1y'] },
  project: { series: ['cpu', 'ram', 'disk', 'net.down', 'net.up'], ranges: ['1h', '24h', '7d', '30d'] },
}
export interface History {
  series: Series; range: Range; project?: string; stepMs: number; since: number; limit?: number
  /** [hora, média, pico]. Buraco na medição é ausência de ponto. */
  points: [number, number, number][]
  /** Só o que o próprio OTG executou. */
  marks: { at: number; what: Text }[]
}
export interface Consumer { id: string; kind: 'agent' | 'project' | 'unit' | 'process' | 'others'; name: string; brand?: string; ram: number | null; cpu: number | null; net?: number | null; sessions?: number }
export interface SpaceItem { id: string; what: Text; bytes: number; freeable: number; fix?: Remedy }
/** O botão de um aviso: uma operação do catálogo ou uma tela. */
export type Remedy = { op: OpId; params?: Record<string, unknown> } | { open: 'security' | 'tools' | 'network' | 'sessions' }
/**
 * O que a correção automática faz com um aviso. waiting: espera para ver se passa sozinho; working: corrigindo ou conferindo; later: tem hora marcada;
 * watch: o OTG já segura; person: precisa de você, com o motivo em why.
 */
export interface AlertCare { state: 'waiting' | 'working' | 'later' | 'watch' | 'person'; why?: Text }
/** O começo do id do aviso de pouco espaço livre, seguido do disco. É o aviso de máquina que o painel também manda como notificação. */
export const LOW_SPACE = 'space:'
export interface MachineAlert {
  id: string; level: 'warn' | 'danger'; what: Text; value?: string; fix?: Remedy
  /** Ausente: é da máquina, e todo mundo que a vê recebe. null: de algo sem projeto, que só quem tem a máquina inteira alcança. */
  project?: string | null
  /** Só com a correção automática ligada na máquina. */
  care?: AlertCare
}
/** Como o ufw e o firewalld escrevem: "443/tcp". */
export type Port = `${number}/tcp` | `${number}/udp`
/**
 * Porta que hoje responde de fora. allowed: o firewall a deixa passar (na prévia, vai deixar). docker: publicada pelo Docker, que passa por fora do ufw:
 * continua aberta mesmo sem allowed.
 */
export interface PublicPort { port: Port; process: string; unit?: string; docker?: true; allowed: boolean }
/** id: docker:<nome>, system:<unidade>, user:<unidade>, pid:<n> ou static:<pasta>. Sem project, só quem tem a máquina inteira a vê e controla. */
export interface Unit {
  id: string; kind: 'container' | 'service' | 'process' | 'static'; name: string; brand?: string; image?: string
  project?: string | null; group?: string; ports: { port: Port; address: string; public: boolean }[]; urls: string[]
  state: 'running' | 'stopped' | 'failed' | 'starting'; since?: number
  ram?: number | null; cpu?: number | null; net?: { down: number; up: number } | null; volumeBytes?: number | null
  /** O que o OTG pode fazer com ela aqui; vazio com o motivo é o cadeado da tela. */
  actions: ('logs' | 'start' | 'stop' | 'restart')[]; locked?: string
}
export interface LogPage { unit: string; lines: { at?: number; text: string }[]; cursor?: string }
export interface SecurityCheck {
  id: 'updates' | 'reboot' | 'auto-updates' | 'ssh-password' | 'ssh-root' | 'ssh-keys' | 'firewall' | 'ports' | 'swap' | 'backup'
  state: 'ok' | 'warn' | 'danger' | 'unknown'; what: Text; details?: Text[]; fix?: Remedy
}

// ---------- projetos ----------

export interface ProjectUsage {
  cpu: Known<number>; ram: Known<{ used: number; limit?: number }>
  disk: Known<{ total: number; redo: number }>
  net: Known<{ down: number; up: number; source: 'container' | 'caddy' | 'service' | 'estimate' }>
}
/** groups: cada grupo com o servidor na frente. missed: os servidores que não responderam agora. */
export interface GitlabProjects { servers: string[]; items: { repo: string; description?: string; at?: number }[]; groups?: string[]; missed?: string[] }
export interface Tech { id: string; name: string; version?: string; from?: string }
export interface ProjectInfo {
  id: string; name: string; path?: string; repo?: string; machine: string
  state: 'live' | 'running' | 'stopped' | 'failed'; urls: string[]
  /** O primeiro é o logo do projeto. */
  stack: Tech[]; usage: ProjectUsage
  deps: Known<{ vulnerable: number; worst?: Severity; outdated: number }>
  units: Unit[]; canTest: boolean
  /** O que é, de quem é e onde está publicado. Falta em máquina com OTG antigo e enquanto a primeira leitura não termina. */
  published?: Published
  /** Os outros lugares do mesmo projeto. manual: ligado à mão em "É o mesmo projeto que…". */
  links: { machine: string; project: string; manual?: boolean }[]
}
export type Severity = 'low' | 'medium' | 'high' | 'critical'
/** withheld: o nome não foi perguntado a nenhum serviço público, porque parece ser de um pacote particular. */
export interface Dependency { name: string; ecosystem: string; current: string; latest?: string; jump?: 'patch' | 'minor' | 'major'; issues?: { id: string; severity: Severity; fixedIn?: string; url?: string }[]; withheld?: true }
/** De onde saíram as dependências. total: quantas foram olhadas; withheld: quantas não foram perguntadas; partial: falta a versão mais nova de algumas. */
export interface ProjectChecks {
  from: string[]; locked: boolean; total: number; withheld: number; partial?: true
  /** Por que a última conferência falhou, quando o que se vê é de uma anterior. */
  error?: Text
  busy: ('disk' | 'dependencies')[]
}
export interface ProjectDetail extends ProjectInfo { dependencies: Known<Dependency[]>; languages: { id: string; percent: number }[]; checks?: ProjectChecks }
/** Como uma mensagem da fila vai sair (queue[].run). model null é o padrão do agente. */
export interface QueueRun { model: string | null; effort: string | null }

// ---------- ferramentas ----------

export interface Tool {
  id: string; name: string; group: 'agents' | 'code' | 'languages' | 'databases'
  installed: boolean; version?: string; latest?: string
  versions?: { version: string; active: boolean; from?: string; usedBy: string[] }[]
  from?: string; sizeBytes?: number
  login?: { state: 'ok' | 'missing' | 'expired'; account?: string; methods: ('account' | 'key')[]; keySavedAt?: number
    /** Só no GitLab, que pode ter uma conta em cada servidor: gitlab.com e as instâncias próprias. */
    servers?: { host: string; state: 'ok' | 'missing' | 'expired'; account?: string; keySavedAt?: number }[] }
  usedBy: string[]; actions: OpId[]; locked?: string
}

// ---------- operações administrativas: lista fechada ----------

/** Os parâmetros de cada operação. Não existe operação de texto livre: o que falta aqui se pede a uma IA. */
export interface OpParams {
  'unit.start': { unit: string }
  'unit.stop': { unit: string }
  'unit.restart': { unit: string }
  'updates.install': { only: 'security' | 'all' }
  'updates.auto': { enabled: boolean }
  'package.install': { name: string }
  'tool.install': { tool: string; version?: string }
  'tool.update': { tools: string[] }
  'tool.remove': { tool: string; version?: string }
  'tool.default': { tool: string; version: string }
  /** key só existe com method "key" e é gravada no host. */
  'agent.connect': { agent: 'claude' | 'codex' | 'antigravity' | 'github' | 'gitlab'; method: 'account' | 'key'; key?: string; /** Só no GitLab: o servidor. Sem ele, gitlab.com. */ host?: string; /** Só no GitHub, entrando com a conta: pede também a permissão dos quadros do GitHub Projects. */ projects?: boolean }
  'agent.disconnect': { agent: 'claude' | 'codex' | 'antigravity' | 'github' | 'gitlab'; host?: string }
  'swap.create': { sizeMb: number }
  'swap.remove': Record<string, never>
  'space.free': { what: ('docker-images' | 'docker-cache' | 'package-cache')[] }
  /** As portas que continuam abertas. A do ssh entra sempre, mesmo sem ser pedida. */
  'firewall.enable': { ports: Port[] }
  'firewall.disable': Record<string, never>
  'ssh.harden': { passwords: false; root: false }
  'machine.reboot': { when: 'now' | 'idle' }
  /** Cria o usuário Linux e um segundo OTG para ele. machine já foi cadastrada com POST machines, com parent, e code veio de lá. */
  'machine.user': { login: string; machine: string; code: string }
  'desktop.install': Record<string, never>
  'desktop.remove': Record<string, never>
  'otg.update': { version: string }
  /** target: um SshTarget. login: cria este usuário Linux e instala nele; sem login, instala na conta do ssh. */
  'remote.install': { target: string; machine: string; code: string; agents: string[]; login?: string; helper: Helper }
  /** Conserta o que impede o OTG de voltar sozinho depois de um reinício. */
  'always.fix': { items: AlwaysFix[] }
  /** Marca um serviço para voltar sozinho, ou tira a marca. */
  'unit.always': { unit: string; on: boolean }
  /** O bloco dos endereços de dev no servidor web da máquina. zone: "dev.exemplo.com". */
  'dev.site': { zone: string; on: boolean }
  /** Leva um arquivo ou uma pasta desta máquina para o Google Drive, e o traz de volta. */
  'drive.offload': { path: string }
  'drive.recall': { path: string }
}
/** O ajudante com root: nenhum, só a leitura, ou também os verbos que mudam a máquina. São duas regras de sudoers separadas. */
export type Helper = 'none' | 'read' | 'full'
export type OpId = keyof OpParams
/** Só viajam em run. Nunca entram em prévia, tarefa, auditoria, evento, saída nem argumento de processo. */
export type SecretParam = 'key' | 'code'
export type PublicParams<Id extends OpId = OpId> = Omit<OpParams[Id], SecretParam>
export interface OpRule {
  can: Capability
  /** 2 mostra a prévia; 3 também pede o nome do alvo. Todas pedem senha de até 5 min. O nível 1, só confirmar, é de ações fora deste catálogo. */
  level: 2 | 3
  /** Precisa do ajudante instalado por root; sem ele, a tela mostra o comando para copiar. */
  root: boolean
  /** Desfaz sozinha em 60 s se ninguém confirmar. */
  reverts?: true
}
export const OPERATIONS: Record<OpId, OpRule> = {
  // Contêiner e serviço do próprio usuário não usam root; o host resolve pela unidade.
  'unit.start': { can: 'services.control', level: 2, root: false },
  'unit.stop': { can: 'services.control', level: 2, root: false },
  'unit.restart': { can: 'services.control', level: 2, root: false },
  'updates.install': { can: 'system.manage', level: 2, root: true },
  'updates.auto': { can: 'system.manage', level: 2, root: true },
  'package.install': { can: 'system.manage', level: 2, root: true },
  'tool.install': { can: 'tools.manage', level: 2, root: false },
  'tool.update': { can: 'tools.manage', level: 2, root: false },
  'tool.remove': { can: 'tools.manage', level: 3, root: false },
  'tool.default': { can: 'tools.manage', level: 2, root: false },
  'agent.connect': { can: 'tools.manage', level: 2, root: false },
  'agent.disconnect': { can: 'tools.manage', level: 2, root: false },
  'swap.create': { can: 'system.manage', level: 2, root: true },
  'swap.remove': { can: 'system.manage', level: 3, root: true },
  'space.free': { can: 'system.manage', level: 2, root: true },
  'firewall.enable': { can: 'system.manage', level: 3, root: true, reverts: true },
  'firewall.disable': { can: 'system.manage', level: 3, root: true, reverts: true },
  'ssh.harden': { can: 'system.manage', level: 3, root: true, reverts: true },
  'machine.reboot': { can: 'system.manage', level: 3, root: true },
  // Cria conta no sistema e máquina no painel: não basta o extra de sistema.
  'machine.user': { can: 'machines.manage', level: 3, root: true },
  'desktop.install': { can: 'system.manage', level: 2, root: true },
  'desktop.remove': { can: 'system.manage', level: 3, root: true },
  'otg.update': { can: 'machines.manage', level: 2, root: false },
  'remote.install': { can: 'machines.manage', level: 2, root: false },
  'always.fix': { can: 'machines.manage', level: 2, root: false },
  'unit.always': { can: 'services.control', level: 2, root: false },
  'dev.site': { can: 'settings.manage', level: 2, root: true },
  'drive.offload': { can: 'machines.manage', level: 2, root: false },
  'drive.recall': { can: 'machines.manage', level: 2, root: false },
}
/** O que vai acontecer, calculado no host sem mudar nada. Vale 5 min e um uso. */
export interface Plan<Id extends OpId = OpId> {
  id: string; op: Id; params: PublicParams<Id>; machine: string; expiresAt: number
  title: Text; steps: Text[]
  /** Os comandos exatos, para ler e copiar. */
  commands: string[]
  effects: {
    /** Projetos que saem do ar e sessões que param. Os fora do alcance viram uma entrada OTHERS; total conta todos. */
    down: string[]; sessions: { id: string; title: string }[]; total: { projects: number; sessions: number }
    /** Em firewall.enable: toda porta pública em uso, com o que acontece com ela. */
    ports?: PublicPort[]
    downtimeSec?: number; downloadBytes?: number; diskBytes?: number; notes: Text[]
  }
  /** O texto a digitar no nível 3. */
  confirm?: string
  /** Não dá para rodar daqui; commands serve para copiar. */
  blocked?: Text
}
export type OpsInput =
  | { [Id in OpId]: { action: 'plan'; op: Id; params: PublicParams<Id> } }[OpId]
  | ({ action: 'run'; plan: string; confirm?: string } & Partial<Record<SecretParam, string>>)
export interface Task {
  id: string; op: OpId | 'project.clone' | 'project.test' | 'project.publish' | 'drive.setup'; machine: string; owner: string | null; title: Text
  state: 'running' | 'waiting' | 'done' | 'failed' | 'cancelled'
  steps: { what: Text; state: 'pending' | 'running' | 'done' | 'failed' }[]
  /** A tarefa espera a pessoa: abrir um link e digitar o código, colar um código, ou confirmar que ainda alcança a máquina. O endereço de onde sai o código vai em `label.params.url`, e a tela o mostra como botão. */
  asks?: { kind: 'link'; url: string; code?: string } | { kind: 'input'; label: Text } | { kind: 'keep'; until: number }
  startedAt: number; endedAt?: number; error?: Text
  /** A conversa que a tarefa preparou e começou. */
  session?: string
}
/** Saída já sem segredos, das últimas 400 linhas. */
export interface TaskDetail extends Task { output: string }
export type TaskInput = { action: 'cancel' } | { action: 'answer'; text: string } | { action: 'keep' } | { action: 'undo' }

// ---------- terminal ----------

export type TerminalTarget = { machine: true } | { project: string } | { session: string } | { ssh: string }
export interface TerminalInfo { id: string; name: string | null; created: number; cwd: string; command: string; target: TerminalTarget; owner: string | null }
/**
 * O tamanho em uso num terminal: ele é um só, e mais de uma tela pode mostrá-lo. screen é a tela de quem ele é, turn a ordem das trocas, e
 * free diz que a dona saiu.
 */
export interface TerminalSize { cols?: number; rows?: number; screen?: string; turn?: number; free?: boolean }
/**
 * O evento terminal e a resposta de snapshot. data vai em base64; snapshot é a tela inteira, no lugar do que deixou de ser mandado. offset só vale
 * dentro da mesma epoch, que muda quando o OTG da máquina reinicia; a 0.3.1 não a manda.
 */
export interface TerminalOutput extends TerminalSize { id?: string; offset?: number; data?: string; snapshot?: boolean; epoch?: string }
/** Uma área é uma aba do topo. grid é o toJSON() do dockview, opaco para o host; terminals é a ordem usada no celular. */
export interface TerminalArea { id: string; name: string; terminals: string[]; grid: unknown }
/** version evita que dois aparelhos se sobrescrevam: gravar com a versão antiga responde 409 com o arranjo atual. */
export interface TerminalLayout { version: number; active?: string; areas: TerminalArea[] }
export type TerminalInput =
  | { action: 'list' } | { action: 'layout' }
  | { action: 'save-layout'; layout: TerminalLayout }
  | { action: 'open'; id?: string; target?: TerminalTarget; name?: string; cols?: number; rows?: number }
  | { action: 'rename'; id: string; name: string }
  | { action: 'snapshot' | 'close'; id: string }
  | { action: 'resize'; id: string; cols: number; rows: number }
  | { action: 'input'; id: string; data: string }
/** Destino de ssh cadastrado. A chave privada fica no host; fingerprint é o que a pessoa conferiu. */
export interface SshTarget { id: string; name: string; user: string; address: string; port: number; fingerprint: string | null; machine?: string }

// ---------- área de trabalho e canal binário ----------

export interface DesktopState {
  state: 'missing' | 'off' | 'starting' | 'on'; viewer?: { id: string; name: string } | null
  idleStopMs: number; clipboard: boolean; install?: { downloadBytes?: number; ramBytes?: number }
  /** O que escuta dentro da máquina para a tela funcionar, sempre em 127.0.0.1. */
  ports?: { name: string; port: number }[]
}
/** take: assume o lugar de quem está conectado. */
export type DesktopInput = { action: 'open'; take?: boolean; clipboard?: boolean } | { action: 'stop' }
/** Para que serve um canal binário. Cada uso tem o próprio endereço, e o bilhete de um não abre o do outro. O que cada um exige está em src/channel/index.ts. */
export type ChannelUse = 'desktop' | 'devices'
export const CHANNEL_PATHS: Record<ChannelUse, string> = { desktop: '/v1/channel', devices: '/v1/channel/devices' }
/**
 * Bilhete de uso único, válido por 30 s, para abrir wss no endereço do uso (CHANNEL_PATHS) com os subprotocolos otg.v3, ticket.<ticket> e proof.<prova>.
 * A prova é de quem pediu: HMAC-SHA256 do bilhete, com o token do login ou do aparelho como chave, em base64url. O bilhete sozinho não abre, e o token não viaja.
 * Em desktop vale também a origem da página; em devices só entra a credencial do aplicativo, e um pedido com Origin é recusado.
 * A máquina não manda prova: ela apresenta a própria credencial em Authorization, como no poll.
 */
export interface ChannelTicket { channel: string; ticket: string; expiresAt: number }

// ---------- aparelhos por adb ----------

/** pairing: conferindo o código; connecting: o adb ainda não respondeu; connected: aparece no adb devices; away: sem canal, mas dentro do prazo, à espera de o aparelho voltar. */
export type AdbState = 'pairing' | 'connecting' | 'connected' | 'away'
/** Um aparelho Android ligado a esta máquina. Não confundir com PairedDevice, que é um acesso ao painel. Acabado o prazo, ou desligado, ele sai da lista. */
export interface AdbDevice {
  /** Feito pelo aplicativo e fixo enquanto ele estiver instalado: é por ele que a máquina devolve a mesma porta. */
  id: string; name: string; model?: string; kind: AdbKind
  /** Como ele aparece no adb devices: "127.0.0.1:25500". null enquanto só pareia. */
  address: string | null
  state: AdbState
  /** Quem ligou. Só essa pessoa e quem administra desligam. */
  by: { id: string; name: string }
  since: number
  /** Quando acaba; null: até alguém desligar. Em pairing, até quando a máquina espera o pareamento. */
  until: number | null
  /** Por que não conectou, na última tentativa. */
  error?: Text
}
export type AdbKind = 'phone' | 'watch' | 'tv'
/** Um prazo que acabou sem alguém desligar: no fim dele, quem ligou perdeu o acesso, ou a trava foi fechada. O relay escreve no registro; o que alguém desliga já está lá pelo pedido. */
export interface AdbEnd { device: string; name: string; by: { id: string; name: string }; at: number; why: 'time' | 'access' | 'lock' }
/** O que o aplicativo diz do aparelho. Nunca um endereço para a máquina alcançar: quem escolhe o destino é o aplicativo. */
export interface AdbFacts { device: string; name: string; model?: string; kind?: AdbKind }
/**
 * pair, open e resume respondem um ChannelTicket do uso devices. Os três só valem para a credencial do aplicativo, pelo painel.
 * resume: outro canal para o aparelho que já está dentro do prazo, sem mudar o prazo nem pedir a senha; fora dele, a máquina pede a confirmação, e o aplicativo faz open.
 */
export type AdbInput =
  /** code: os 6 números que o Android mostra. Nunca entra em registro, evento nem argumento de processo. */
  | ({ action: 'pair'; code: string } & AdbFacts)
  /** hours null: até alguém desligar. */
  | ({ action: 'open'; hours: 1 | 8 | null } & AdbFacts)
  | { action: 'resume'; device: string }
  | { action: 'close'; device: string }

// ---------- rotas ----------

export interface Rule {
  /** null: basta uma credencial válida; o filtro por pessoa fica na própria rota. */
  can: Capability | null
  /** hour: senha na última hora, renovada pelo uso, até 8 h; fresh: há no máximo 5 min. */
  elevate?: 'hour' | 'fresh'
  audit?: true
  /** Com esta trava do host.json fechada, o host responde 403 com lock, para qualquer papel. */
  lock?: Lock
  /** Só para login ou aparelho de uma conta: aparelho com o token feito pela máquina (Principal.paired) recebe 403. */
  account?: true
  /** No relay: a permissão é a que a pessoa tem na máquina de ":id", como nas rotas do host. Fora do alcance: 404. */
  machine?: true
  /** Não existe no host 0.3.1: o relay responde outdated em vez de repassar. */
  since?: 3
  /** Veio depois da v3, junto com este recurso: à máquina que ainda não o informa, o relay também responde outdated. */
  feature?: Feature
  /** Vale sem credencial: o próprio corpo traz o código. */
  open?: true
}
/** Com actions, a regra é a da ação pedida no corpo, e ação fora da lista não existe. */
export type RouteRule = Rule | { actions: Record<string, Rule> }
const view = (can: Capability | null): Rule => ({ can })
const added = (can: Capability | null, more: Omit<Rule, 'can' | 'since'> = {}): Rule => ({ can, since: 3, ...more })
/** O que mexe com a máquina por rota antiga segue a mesma trava das operações. */
const onMachine = (can: Capability, elevate: Rule['elevate'] = 'hour'): Rule => ({ can, elevate, audit: true, lock: 'ops' })
const terminal = { elevate: 'hour', lock: 'terminal' } as const
const adb = (more: Omit<Rule, 'can' | 'since' | 'feature'> = {}): Rule => added('devices.connect', { feature: 'devices', ...more })
/** Tudo o que passa de /pc/{id}/v1/… para o host, por "MÉTODO caminho". O que não está aqui responde 404 no relay e no host. */
export const HOST_ROUTES: Record<string, RouteRule> = {
  'GET inventory': view(null),
  'GET events': view(null),
  'GET search': view('sessions.view'),
  'GET sessions/:id': view('sessions.view'),
  'GET sessions/:id/before/:cursor': view('sessions.view'),
  'GET runtime': view('machines.view'),
  'GET dns': view('settings.manage'),
  // O host só guarda aparelhos de administrador. Para os outros papéis, o relay responde sozinho a GET devices e POST devices, com os da pessoa.
  'GET devices': { can: null, elevate: 'hour' },
  'GET uploads/:id': view('sessions.view'),
  'GET uploads/:id/content': view('sessions.view'),
  'POST pair': { can: null, open: true, audit: true },
  'POST uploads': view('sessions.write'),
  'POST uploads/:id/part': view('sessions.write'),
  'POST uploads/:id/complete': view('sessions.write'),
  'POST uploads/:id/cancel': view('sessions.write'),
  // Conversa geral pede também sessions.general; quem confere é a rota, pelo corpo.
  'POST start': view('sessions.write'),
  'POST resume': view('sessions.write'),
  'POST message': view('sessions.write'),
  'POST queue': view('sessions.write'),
  'POST decision': view('sessions.write'),
  'POST interrupt': view('sessions.write'),
  'POST session': view('sessions.write'),
  'GET resources': added('sessions.view'),
  'POST resources': { actions: { priority: added('sessions.write'), pause: added('sessions.write'), continue: added('sessions.write'), rules: added('machines.manage', { audit: true }) } },
  // Perguntar de novo a um agente quais modelos ele tem. Não muda nada na máquina.
  'POST agents': { actions: { models: added('sessions.write') } },
  /** As frentes de um pedido dividido. Ver shared/team.ts. */
  'POST team': added('sessions.write'),
  'POST command': view('sessions.write'),
  'POST transcribe': view('sessions.write'),
  'POST voice': view('sessions.write'),
  'POST revoke': view(null),
  'POST devices': { actions: {
    create: { can: null, elevate: 'hour', audit: true }, revoke: { can: null, elevate: 'hour', audit: true },
    terminal: { can: 'users.manage', elevate: 'hour', audit: true }, approve: added('users.manage', { elevate: 'fresh', audit: true, account: true }),
  } },
  'POST settings': onMachine('settings.manage'),
  'POST github': { actions: { issues: view('cards.view'), boards: view('cards.view'), cards: view('cards.view'), create: view('cards.manage'), update: view('cards.manage'), move: view('cards.manage'), draft: view('cards.manage'),
    // O que o relay pergunta pela conta desta máquina: os quadros, as issues e o que muda neles. As telas usam as rotas github do relay.
    'hub-boards': added('cards.view'), 'hub-board': added('cards.view'), 'hub-item': added('cards.view'), 'hub-states': added('cards.view'), 'hub-inbox': added('cards.view'),
    'hub-place': added('cards.manage'), 'hub-options': added('cards.manage'), 'hub-draft': added('cards.manage'), 'hub-reply': added('cards.manage'), 'hub-close': added('cards.manage'), 'hub-reopen': added('cards.manage'),
    // A pré-análise de uma issue, só com leitura, no projeto de "project".
    analyze: added('cards.manage'), analysis: added('cards.view'), 'analysis-stop': added('cards.manage') } },
  'POST git': { actions: {
    status: view('files.read'), diff: view('files.read'), log: view('files.read'), branches: view('files.read'),
    // Tudo o que muda a pasta do projeto muda o que a máquina roda depois: fecha com a mesma trava.
    stage: { can: 'files.write', lock: 'ops' }, unstage: { can: 'files.write', lock: 'ops' }, discard: { can: 'files.write', lock: 'ops' }, commit: { can: 'files.write', lock: 'ops' }, pull: { can: 'files.write', lock: 'ops' }, push: { can: 'files.write', audit: true, lock: 'ops' },
  } },
  'POST files': { actions: { list: view('files.read'), read: view('files.read'), fetch: view('files.read'), write: onMachine('files.write') } },
  'POST runtime': { actions: {
    'start-dev': onMachine('runtime.run'), 'stop-process': { can: 'runtime.run', audit: true, lock: 'ops' }, logs: view('machines.view'),
    // Faz o mesmo que unit.stop e unit.restart: pede a mesma senha recente.
    container: onMachine('services.control', 'fresh'), 'tunnel-open': onMachine('runtime.run'), 'tunnel-close': { can: 'runtime.run', audit: true },
  } },
  'POST dns': { actions: {
    'list-domains': view('settings.manage'), 'list-records': view('settings.manage'), verify: view('settings.manage'),
    configure: { can: 'settings.manage', elevate: 'hour', audit: true }, 'upsert-record': { can: 'settings.manage', elevate: 'hour', audit: true }, provision: { can: 'settings.manage', elevate: 'hour', audit: true },
    'local-expose': onMachine('settings.manage'), 'local-unexpose': onMachine('settings.manage'),
  } },
  'POST terminal': { actions: {
    list: { can: 'terminal.open', ...terminal }, open: { can: 'terminal.open', audit: true, ...terminal }, snapshot: { can: 'terminal.open', ...terminal }, close: { can: 'terminal.open', ...terminal },
    resize: { can: 'terminal.open', ...terminal }, input: { can: 'terminal.open', ...terminal },
    layout: added('terminal.open', terminal), 'save-layout': added('terminal.open', terminal), rename: added('terminal.open', terminal),
  } },
  'GET machine': added('machines.view'),
  'GET machine/history': added('machines.view'),
  'GET machine/consumers': added('machines.view'),
  'GET machine/space': added('machines.view'),
  'GET machine/units': added('published.view'),
  'GET machine/logs': added('machines.view', { audit: true }),
  'GET machine/security': added('machines.view'),
  'POST machine': { actions: {
    configure: added('machines.manage', { elevate: 'hour', audit: true }), 'dismiss-alert': added('machines.manage'), 'measure-space': added('machines.view'),
    'prepare-stop': added('machines.power', { audit: true, lock: 'ops' }), 'cancel-stop': added('machines.power', { audit: true }),
  } },
  'GET machine/work': added('machines.view'),
  'GET machine/always': added('machines.view'),
  'GET projects': added('published.view'),
  'GET projects/:id': added('published.view'),
  'POST projects': { actions: {
    gitlab: added('projects.manage'), publish: added('projects.manage', { elevate: 'hour', audit: true, lock: 'ops' }),
    add: added('projects.manage', { elevate: 'hour', audit: true }), clone: added('projects.manage', { elevate: 'hour', audit: true, lock: 'ops' }), link: added('projects.manage', { audit: true }),
    remove: added('projects.manage', { elevate: 'fresh', audit: true }), refresh: added('published.view'), test: added('tests.run', { audit: true, lock: 'ops' }),
  } },
  'GET tools': added('machines.view'),
  // A operação pedida traz a própria permissão e o próprio nível em OPERATIONS; relay e host conferem os dois. Com a trava, plan ainda responde, com blocked.
  'POST ops': { actions: { plan: added(null), run: added(null, { elevate: 'fresh', audit: true, lock: 'ops' }) } },
  // O acesso ao Google Drive nesta máquina. use traz a chave que o painel fez para ela; app entrega ao painel um app do Google que já está no rclone.
  'GET storage': added('machines.manage'),
  'POST storage': { actions: { use: added('machines.manage', { audit: true, lock: 'ops' }), forget: added('machines.manage', { audit: true }), app: added('machines.manage', { elevate: 'hour', audit: true }), space: added('machines.manage') } },
  'GET tasks': added(null),
  'GET tasks/:id': added(null),
  'POST tasks/:id': { actions: { cancel: added(null, { audit: true }), answer: added(null), keep: added(null, { audit: true }), undo: added(null, { audit: true }) } },
  'GET ssh': added('terminal.open'),
  'POST ssh': { actions: { probe: added('machines.manage', { audit: true, ...terminal }), save: added('machines.manage', { audit: true, ...terminal }), remove: added('machines.manage', { elevate: 'hour', audit: true }) } },
  'GET desktop': added('desktop.open'),
  'POST desktop': { actions: { open: added('desktop.open', { elevate: 'fresh', audit: true, lock: 'desktop' }), stop: added('desktop.open', { audit: true }) } },
  // Aparelhos Android por adb. GET e POST devices já são os acessos ao painel. Desligar não tem trava: fechá-la não pode prender o que está ligado.
  'GET devices/adb': adb(),
  'POST devices/adb': { actions: {
    pair: adb({ elevate: 'fresh', audit: true, lock: 'devices' }), open: adb({ elevate: 'fresh', audit: true, lock: 'devices' }),
    // Volta sozinho a cada queda da rede: a senha e o registro são do open que começou o prazo.
    resume: adb({ lock: 'devices' }), close: adb({ audit: true }),
  } },
  // Cortada pelo alcance, e sem comando nem pasta para quem não tem machines.view.
  'GET dev': added('published.view'),
  'POST dev': { actions: {
    up: added('runtime.run', { elevate: 'hour', audit: true, lock: 'ops' }), down: added('runtime.run', { elevate: 'hour', audit: true, lock: 'ops' }), restart: added('runtime.run', { elevate: 'hour', audit: true, lock: 'ops' }),
    logs: added('runtime.run'), configure: added('projects.manage', { elevate: 'fresh', audit: true, lock: 'ops' }), share: added('projects.manage', { elevate: 'hour', audit: true }),
    // ticket é conferida pelo projeto; forget é só do relay, quando alguém perde o acesso.
    ticket: added('published.view'), forget: added('users.manage'),
  } },
}
/** O quadro, por "MÉTODO caminho" depois de /v1/kanban. Sem cards.manage, um card novo nasce sempre em Ideias. */
export const KANBAN_ROUTES: Record<string, Rule> = {
  'GET board': view('cards.view'), 'GET projects': view('cards.view'), 'GET events': view('cards.view'), 'GET cards/:id': view('cards.view'), 'GET evidence/:id': view('cards.view'),
  'POST cards': view('cards.create'), 'PATCH cards/:id': view('cards.manage'), 'POST cards/:id/move': view('cards.manage'), 'POST cards/:id/action': view('cards.manage'),
  'POST cards/:id/comment': view('cards.comment'), 'POST cards/:id/evidence': view('cards.comment'),
  'PATCH projects/:id': view('cards.manage'), 'POST projects/:id/domain': { can: 'settings.manage', elevate: 'hour', audit: true }, 'POST controls': { can: 'cards.manage', audit: true },
}
/** O que a fila de cards soma a cada card lido. Um relay antigo não manda nenhum dos dois, e a tela então não oferece a sequência. */
export interface CardOrder { after: CardBefore | null; release: CardRelease }
/** Em POST cards e PATCH cards/:id: o id do card que vem antes; null tira da sequência. Sem o campo, nada muda. */
export interface CardOrderInput { after?: string | null }
const account = (can: Capability | null, more: Omit<Rule, 'can' | 'account'> = {}): Rule => ({ can, account: true, ...more })
/** A permissão na máquina de ":id", e não a que o papel dá fora delas. */
const onOf = (can: Capability, more: Omit<Rule, 'can' | 'account' | 'machine'> = {}): Rule => ({ can, account: true, machine: true, ...more })
/** O que o próprio relay responde, em /v1/…. O quadro segue KANBAN_ROUTES. */
export const RELAY_ROUTES: Record<string, Rule> = {
  'GET access': { can: null, open: true }, 'POST login': { can: null, open: true, audit: true }, 'POST logout': view(null), 'POST elevate': { can: null, audit: true },
  'POST session': { can: null, open: true }, 'POST device': account(null, { elevate: 'hour', audit: true }),
  'GET push': account(null), 'POST push': account(null),
  'POST setup': { can: null, open: true, audit: true }, 'POST invite': { can: null, open: true, audit: true },
  'GET me': view(null), 'PATCH me': account(null), 'POST me/password': account(null, { audit: true }), 'POST me/totp': account(null, { elevate: 'fresh', audit: true }),
  'GET me/logins': account(null), 'DELETE me/logins/:id': account(null, { audit: true }), 'POST me/request-access': account(null),
  // Aparelho que só alcança uma máquina vê aqui só ela.
  'GET machines': view(null),
  'POST machines': account('machines.manage', { elevate: 'fresh', audit: true }), 'PATCH machines/:id': account('machines.manage', { elevate: 'hour', audit: true }), 'DELETE machines/:id': account('machines.manage', { elevate: 'fresh', audit: true }),
  'POST hosts/:id/enrollment': account('machines.manage', { elevate: 'fresh', audit: true }), 'DELETE hosts/:id/enrollment': account('machines.manage', { audit: true }),
  'GET users': account('users.manage'), 'POST users': account('users.manage', { elevate: 'fresh', audit: true }), 'PATCH users/:id': account('users.manage', { elevate: 'fresh', audit: true }), 'DELETE users/:id': account('users.manage', { elevate: 'fresh', audit: true }),
  'POST users/:id/invite': account('users.manage', { elevate: 'fresh', audit: true }),
  'GET groups': account('users.manage'), 'POST groups': account('users.manage', { elevate: 'fresh', audit: true }), 'PATCH groups/:id': account('users.manage', { elevate: 'fresh', audit: true }), 'DELETE groups/:id': account('users.manage', { elevate: 'fresh', audit: true }),
  'GET audit': account('audit.view'),
  // Contas de nuvem: nenhuma resposta traz a chave.
  'GET cloud/accounts': account('machines.manage'), 'POST cloud/accounts': account('machines.manage', { elevate: 'fresh', audit: true }),
  'PATCH cloud/accounts/:id': account('machines.manage', { elevate: 'fresh', audit: true }), 'DELETE cloud/accounts/:id': account('machines.manage', { elevate: 'fresh', audit: true }),
  'GET cloud/accounts/:id/instances': account('machines.manage'), 'POST machines/:id/cloud': onOf('machines.manage', { elevate: 'fresh', audit: true }),
  // Ligar, parar e reiniciar. A prévia não muda nada; a execução leva o id dela.
  'GET machines/:id/power': onOf('machines.view'), 'PATCH machines/:id/power': onOf('machines.manage', { elevate: 'fresh', audit: true }),
  'POST machines/:id/power/start': onOf('machines.power', { elevate: 'hour', audit: true }), 'POST machines/:id/power/plan': onOf('machines.power'),
  'POST machines/:id/power/run': onOf('machines.power', { elevate: 'fresh', audit: true }), 'POST machines/:id/power/hold': onOf('sessions.write', { audit: true }),
  'GET machines/:id/power/log': onOf('machines.manage', { audit: true }),
  'GET machines/:id/snapshots': onOf('machines.manage'), 'POST machines/:id/snapshots': onOf('machines.manage', { elevate: 'fresh', audit: true }),
  // Pedido guardado para quando a máquina voltar. Se também for ligá-la, a própria rota exige machines.power e a senha da última hora.
  'GET machines/:id/wake': onOf('sessions.write'), 'POST machines/:id/wake': onOf('sessions.write', { audit: true }), 'DELETE machines/:id/wake/:job': onOf('sessions.write', { audit: true }),
  // O que o relay guardou dela, para a tela servir também com a máquina parada.
  'GET machines/:id/last': onOf('machines.view'), 'GET machines/:id/history': onOf('machines.view'),
  // O caderno de nomes (DNS). Aprovar o pedido de uma IA também é um names/run.
  'GET names': account('settings.manage'), 'POST names/plan': account('settings.manage'), 'POST names/run': account('settings.manage', { elevate: 'fresh', audit: true }),
}

// ---------- corpos e respostas das rotas novas ----------

/** O que vem depois de "?" ou no corpo. Rota ausente aqui não leva nada, ou já existia na v2 (docs/contrato-v2.md); das que existiam, só o que a v3 soma. */
export interface HostInput {
  /** No lugar de project; o resto do corpo é o de hoje. */
  'POST start': { kind: 'general' }
  /** Cria o card a partir de uma conversa geral, que continua onde está. */
  'POST session': { action: 'to-card'; session: string; project: string } | { action: 'make-cards'; session: string; project?: string; message?: number; cards: (CardDraft & { finding?: number })[] }
    | { action: 'suggest-cards'; session: string; message: number } | { action: 'ask'; session: string; question: string; after?: string } | { action: 'forget-asides'; session: string; thread: string }
  'POST devices': { action: 'approve'; device: string }
  /** project: um id ao alcance de quem pede. Séries e janelas em HISTORY. */
  'GET machine/history': { series: Series; range: Range; project?: string }
  'GET machine/consumers': { of: 'ram' | 'cpu' | 'net' }
  /** cursor: só o que veio depois; a tela repete a cada 2 s enquanto o painel está aberto. */
  'GET machine/logs': { unit: string; lines?: number; cursor?: string }
  'POST machine':
    /** confirm: o nome da máquina, digitado, para ela deixar de ser produção. */
    | { action: 'configure'; name?: string; role?: Exclude<MachineRole, 'phone'>; icon?: MachineIcon | null; address?: string | null; sshPort?: number | null; limits?: Partial<AlertLimits>; confirm?: string }
    | { action: 'dismiss-alert'; id: string; until?: number } | { action: 'measure-space' } | PrepareStop | CancelStop
  'POST projects':
    /** Só pasta dentro do alcance de quem pede; fora dele, só o administrador. */
    | { action: 'add'; path: string; name?: string } | { action: 'clone'; repo: string; parent?: string; /** Depois de baixar, instala as dependências e começa esta conversa no projeto: o corpo de POST start, sem project. */ start?: object }
    /** Os projetos das contas do GitLab desta máquina. groups: também os grupos em que dá para criar. */
    | { action: 'gitlab'; host?: string; search?: string; groups?: boolean }
    /** Cria o projeto no GitLab, liga a pasta a ele como origin e envia a branch atual. Sem group, na própria conta. */
    | { action: 'publish'; project: string; host: string; group?: string; name: string; visibility: 'private' | 'public' }
    | { action: 'link'; project: string; machine: string; other: string | null }
    /** Tira do painel; não apaga arquivo. */
    | { action: 'remove'; project: string } | { action: 'refresh'; project: string; what: 'disk' | 'dependencies' | 'stack' | /** Procura de novo onde está publicado e confere os endereços. */ 'published' } | { action: 'test'; project: string }
  'POST agents': { action: 'models'; agent: string }
  'POST resources': ResourcesInput
  'POST team': TeamInput
  'POST ops': OpsInput
  'POST tasks/:id': TaskInput
  'POST terminal': TerminalInput
  'POST ssh': { action: 'probe' | 'save'; name: string; user: string; address: string; port?: number; fingerprint?: string; /** Ao salvar: a máquina do painel a que este acesso leva, que pode informar outro endereço. */ machine?: string } | { action: 'remove'; id: string }
  'POST desktop': DesktopInput
  'POST devices/adb': AdbInput
  'POST dev': DevInput
}
export interface HostReply {
  'POST session': { card: { id: string; number: number; title: string } }
  'GET devices': { items: PairedDevice[] }
  'POST agents': ModelsAsked
  'GET resources': ResourcesReport
  'POST resources': ResourcesReport
  'POST team': { team: TeamView }
  'GET machine': { machine: MachineInfo; metrics: Metrics; alerts: MachineAlert[] }
  'GET machine/history': History
  'GET machine/consumers': { items: Consumer[] }
  'GET machine/space': { measuredAt: number | null; items: SpaceItem[] }
  'GET machine/units': { items: Unit[] }
  'GET machine/logs': LogPage
  /** O item firewall não fica ok enquanto houver porta do Docker fora das permitidas. */
  'GET machine/security': { checkedAt: number; checks: SecurityCheck[]; ports: PublicPort[]
    /** A máquina não conseguiu ler as portas em uso: "ports" só tem o que o Docker publica, ou nada. Vazia não quer dizer "nenhuma porta". */
    unread?: true }
  /** prepare-stop e cancel-stop respondem StopReply. */
  'POST machine': { machine: MachineInfo } | StopReply
  'GET machine/work': WorkReport
  'GET machine/always': AlwaysReport
  'GET projects': { items: ProjectInfo[] }
  'GET projects/:id': { project: ProjectDetail }
  /** clone, publish e test devolvem a tarefa; gitlab, a lista; os outros, o projeto. */
  'POST projects': { project?: ProjectInfo; task?: Task; gitlab?: GitlabProjects }
  'GET tools': { items: Tool[] }
  /** A resposta de plan é a prévia; a de run é a tarefa, com 202. */
  'POST ops': Plan | Task
  'GET tasks': { items: Task[] }
  'GET tasks/:id': TaskDetail
  'POST tasks/:id': Task
  'POST terminal': { items: TerminalInfo[] } | { layout: TerminalLayout } | { id: string } | { offset: number; data: string } | { ok: true }
  'GET ssh': { publicKey: string | null; items: SshTarget[] }
  'POST ssh': SshProbe | { items: SshTarget[] }
  'GET desktop': { desktop: DesktopState }
  /** open é completado pelo relay: o host nunca vê o bilhete do navegador. */
  'POST desktop': ChannelTicket | { ok: true }
  'GET devices/adb': { items: AdbDevice[] }
  /** O mesmo que em desktop; close responde ok. */
  'POST devices/adb': ChannelTicket | { ok: true }
  'GET dev': DevReport
  'POST dev': DevReply
}
/** Corpos e respostas do relay. */
export interface RelayInput {
  /** Primeira conta de uma instalação nova; code sai no terminal de quem instalou o relay e vale uma vez. */
  'POST setup': { code: string; organization: string; name: string; email: string; password: string; language: Language }
  /** Aceita o convite ou troca a senha perdida; o link leva o token depois do #, que não vai para log de servidor. */
  'POST invite': { token: string; password?: string; language?: Language }
  'POST login': LoginInput
  /** Só o cookie da própria página responde. end: encerra o login em vez de retomá-lo. */
  'POST session': { end?: boolean }
  /** A credencial do aplicativo: não vence, alcança as máquinas da pessoa mesmo desligadas agora, e se encerra na lista de aparelhos dela. */
  'POST device': { name: string }
  /** A senha da conta desta credencial; em aparelho pareado por código, a do dono dele. O código do segundo fator só se pede no login. */
  'POST elevate': { password: string }
  /** email: com que a pessoa entra. organization: só administrador. */
  'PATCH me': { name?: string; email?: string; language?: Language; organization?: string }
  /** devices: encerra também os aparelhos, e não só os outros logins. */
  'POST me/password': { current: string; next: string; devices?: boolean }
  /** begin devolve o segredo, que só vale depois de um finish com código certo, em até 10 min. */
  'POST me/totp': { step: 'begin' } | { step: 'finish'; code: string } | { step: 'remove'; code: string }
  'POST me/request-access': { machine: string; capability: Capability; note?: string }
  'POST machines': NewMachine
  /** confirm: o nome da máquina, digitado, para ela deixar de ser produção. */
  'PATCH machines/:id': { name?: string; role?: MachineRole; /** null: volta ao do papel. */ icon?: MachineIcon | null; confirm?: string }
  'POST users': UserInput
  'PATCH users/:id': Partial<UserInput> & { state?: 'active' | 'disabled' }
  'POST groups': Omit<Group, 'id'>
  'PATCH groups/:id': Partial<Omit<Group, 'id'>>
  'GET audit': { before?: string; user?: string; machine?: string; result?: AuditEntry['result'] }
  'POST cloud/accounts': CloudAccountInput
  'PATCH cloud/accounts/:id': CloudAccountPatch
  'POST machines/:id/cloud': CloudLinkInput
  'PATCH machines/:id/power': PowerRuleInput
  'POST machines/:id/power/plan': PowerPlanInput
  'POST machines/:id/power/run': PowerRunInput
  'POST machines/:id/power/hold': PowerHoldInput
  'POST machines/:id/snapshots': { name: string }
  'POST machines/:id/wake': WakeInput
  'GET machines/:id/history': { series: Series; range: Range; project?: string }
  'POST names/plan': NamesPlanInput
  'POST names/run': { plan: string; confirm?: string }
}
export interface RelayReply {
  /** email: se o login pede o e-mail ou usuário. hidden: só há o dono que veio da versão sem contas. */
  'GET access': { passwordLogin: boolean; protocol: number; accounts: boolean; setup?: boolean; email?: 'hidden' | 'optional' | 'required' }
  'POST setup': LoginReply
  /** Sem password, só confere o convite e diz para quem é. */
  'POST invite': { name: string; email: string | null } | LoginReply
  'POST login': LoginReply
  /** Vazio: ninguém tinha entrado neste navegador. expired: tinha, e o login acabou. */
  'POST session': Partial<LoginReply> & { expired?: true }
  'POST device': { token: string; id: string }
  'POST elevate': { ok: true; expiresAt: number; freshUntil: number }
  'GET me': Me
  'PATCH me': { user: User; organization: string | null }
  'GET me/logins': { items: SignIn[] }
  /** uri vira QR no próprio navegador; recovery só aparece uma vez. */
  'POST me/totp': { uri: string; secret: string } | { recovery: string[] } | { ok: true }
  'GET machines': { items: Machine[] }
  'POST machines': Enrollment
  'POST hosts/:id/enrollment': Enrollment
  'GET users': { items: User[] }
  'POST users': { user: User; inviteUrl: string }
  'POST users/:id/invite': { inviteUrl: string; expiresAt: number }
  'GET groups': { items: Group[] }
  'GET audit': { items: AuditEntry[]; next?: string }
  'GET cloud/accounts': { items: CloudAccount[] }
  'POST cloud/accounts': { account: CloudAccount }
  'PATCH cloud/accounts/:id': { account: CloudAccount }
  /** failed: o que não deu para listar, sem esconder o resto. */
  'GET cloud/accounts/:id/instances': { items: CloudFound[]; failed: { where: string; reason: Text }[] }
  'POST machines/:id/cloud': PowerReport
  'GET machines/:id/power': PowerReport
  'PATCH machines/:id/power': PowerReport
  'POST machines/:id/power/start': PowerReport
  'POST machines/:id/power/plan': PowerPlan
  /** Trabalho novo desde a prévia responde 409 com a prévia atualizada em plan. */
  'POST machines/:id/power/run': PowerReport
  'POST machines/:id/power/hold': PowerReport
  'GET machines/:id/power/log': CloudLog
  'GET machines/:id/snapshots': { items: CloudSnapshot[]; keeps: 'none' | 'single' | 'many' }
  'POST machines/:id/snapshots': { items: CloudSnapshot[]; keeps: 'none' | 'single' | 'many' }
  'GET machines/:id/wake': { items: WakeJob[] }
  'POST machines/:id/wake': { job: WakeJob }
  'GET machines/:id/last': LastSeen
  'GET machines/:id/history': History
  'GET names': NamesReport
  'POST names/plan': NamesPlan
  'POST names/run': NamesReport
}

// ---------- eventos ----------

/** Todo evento que o host v3 manda ao relay traz de quem ele é. O relay filtra por aqui e tira o campo antes de repassar. */
export interface Scoped { scope?: Place }
/**
 * Eventos que só existem na v3. O relay só os manda a quem pede GET events?v=3, para os apps 0.3.1 não receberem tipo desconhecido.
 * Com GET events?alerts=1 vai só o machine.alerts: é o que o aplicativo Android pede, e GET inventory traz a mesma lista em alerts.
 * machine.live não tem número nem fica guardado: perder um não faz falta. projects traz só os que a pessoa alcança.
 */
export type HostEventV3 =
  | { type: 'machine'; machine: MachineInfo }
  | { type: 'machine.live'; metrics: Metrics; projects?: Record<string, Pick<ProjectUsage, 'cpu' | 'ram' | 'net'>> }
  | { type: 'machine.alerts'; alerts: MachineAlert[] }
  | { type: 'machine.units' } | { type: 'projects' } | { type: 'tools' }
  | { type: 'task'; task: Task }
  | { type: 'task.output'; id: string; text: string }
  | { type: 'terminal.layout'; version: number }
  | { type: 'desktop'; desktop: DesktopState }
  /** A lista inteira dos aparelhos por adb, a cada mudança. */
  | { type: 'devices'; devices: AdbDevice[]; /** O que saiu da lista sem ninguém desligar. */ ended?: AdbEnd }
  /** Um servidor de dev, ou o que faz a máquina voltar sozinha, mudou: a tela lê de novo. */
  | { type: 'dev' } | { type: 'always' }
  /** A folga da máquina mudou, ou a prioridade de alguém: quem mostra a ordem lê GET resources de novo. */
  | { type: 'resources'; resources: ResourcesBrief }
  /** Do próprio relay: a contagem da parada sozinha mudou de fase. Sem número nem dados, pois cada pessoa vê uma parte: a tela lê GET machines de novo. */
  | { type: 'machine.power' }
/** Os que não têm número. Vão fora de items (EventsExtras), porque o relay 0.3.1 recusa o lote inteiro com um item sem seq. */
export type LiveEvent = Extract<HostEventV3, { type: 'machine.live' }>
/**
 * by: session usa reaches() com o scope do evento; owner é só de quem abriu, e admin soma os administradores; machine é de quem alcança a máquina.
 * Evento de owner sem dono é dos administradores.
 */
export interface EventRule { can: Capability | null; by: 'session' | 'owner' | 'machine'; admin?: true; since?: 3 }
/** Tipo fora desta lista só chega ao administrador. O filtro é o mesmo no relay e no host. */
export const EVENT_RULES: Record<string, EventRule> = {
  session: { can: 'sessions.view', by: 'session' }, 'session.removed': { can: 'sessions.view', by: 'session' },
  message: { can: 'sessions.view', by: 'session' }, 'message.update': { can: 'sessions.view', by: 'session' }, draft: { can: 'sessions.view', by: 'session' },
  activity: { can: 'sessions.view', by: 'session' }, queue: { can: 'sessions.view', by: 'session' }, usage: { can: 'sessions.view', by: 'session' }, aside: { can: 'sessions.view', by: 'session' },
  pending: { can: 'sessions.view', by: 'session' }, 'pending.done': { can: 'sessions.view', by: 'session' },
  upload: { can: 'sessions.write', by: 'owner' },
  terminal: { can: 'terminal.open', by: 'owner' }, 'terminal.closed': { can: 'terminal.open', by: 'owner' }, 'terminal.layout': { can: 'terminal.open', by: 'owner', since: 3 },
  machine: { can: 'machines.view', by: 'machine', since: 3 }, 'machine.live': { can: 'machines.view', by: 'machine', since: 3 }, 'machine.alerts': { can: 'machines.view', by: 'machine', since: 3 },
  'machine.units': { can: 'published.view', by: 'machine', since: 3 }, projects: { can: 'published.view', by: 'machine', since: 3 }, tools: { can: 'machines.view', by: 'machine', since: 3 },
  task: { can: null, by: 'owner', admin: true, since: 3 }, 'task.output': { can: null, by: 'owner', admin: true, since: 3 },
  desktop: { can: 'desktop.open', by: 'machine', since: 3 }, devices: { can: 'devices.connect', by: 'machine', since: 3 },
  dev: { can: 'published.view', by: 'machine', since: 3 }, always: { can: 'machines.view', by: 'machine', since: 3 },
  resources: { can: 'sessions.view', by: 'machine', since: 3 },
  'machine.power': { can: null, by: 'machine', since: 3 },
}

// ---------- entre host e relay ----------

/** O que o host v3 soma ao corpo do poll. Com isto o relay responde GET machines sem gastar um pedido, também com a máquina fora do ar. */
export interface PollInfo {
  protocol: number; info: MachineInfo; metrics: Metrics; alerts: MachineAlert[]
  /** Para o relay aplicar reaches() com pastas ao que só traz o id do projeto: avisos e machine.live. Não chega ao navegador. */
  projects: ProjectRef[]
  /** Hashes de aparelhos que esperam aprovação: o relay responde 403, e não 401, para o app não esquecer a máquina. */
  pendingDevices?: string[]
  /** /proc/sys/kernel/random/boot_id: novo a cada partida da máquina. Não chega ao navegador. */
  bootId?: string
  /** Lido no serviço de metadados do provedor. Não chega ao navegador e não vincula nada sozinho. */
  cloud?: CloudIdentity
  /** O que segura a máquina ligada. Ausente num OTG que ainda não sabe dizer: conta como ocupado. */
  work?: WorkInfo
}
/**
 * O que o relay v3 soma à resposta do poll. O host reavalia a cada resposta, sem travar nada: protocol >= 3 exige principal em todo pedido e
 * libera EventsExtras; sem protocol (relay 0.3.1) ele volta a agir como na 0.3.1, com o dono entrando.
 */
export interface PollReply {
  protocol: number
  /** Há mais de uma conta ativa: aparelho pareado por código nasce pendente, também no acesso direto. */
  approvePairing?: boolean
  /** Os usos do canal binário que este relay conhece. Ausente num relay que só tem o da área de trabalho: a máquina diz em features.devices que falta atualizar o painel. */
  channels?: ChannelUse[]
}
/** O que o host v3 soma ao lote de eventos, só depois de um poll com protocol >= 3. */
export interface EventsExtras { live?: LiveEvent[] }
/** O que o relay v3 soma a cada pedido que entrega ao host. channel só vem com o que abre um canal: POST desktop open e POST devices/adb pair, open e resume. */
export interface JobExtras { principal: Principal; channel?: { id: string; ticket: string } }

// ---------- cadastro de máquina ----------

/** parent: a máquina em que este é outro usuário Linux (machine.user). */
export interface NewMachine { id: string; name: string; role: MachineRole; parent?: string }
/** command já vem com o endereço deste relay e a versão fixa. */
export interface Enrollment { hostId: string; code: string; expiresAt: number; ttlSeconds: number; command: string }
export interface SshProbe { target: SshTarget; os: MachineInfo['os']; cores?: number; ram?: number; supported: boolean; reason?: Text; hasOtg: boolean; /** Esta conta do ssh vira root sem senha: sem isto, remote.install não cria usuário nem instala o ajudante. */ root: boolean }
