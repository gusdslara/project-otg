import { CAPABILITIES, type Machine, type MachineAlert, type Me, type Metrics, type ProjectInfo, type Unit } from '@/lib/contract'
import { msg, tr } from '@/lib/i18n'
import type { AgentInfo, Board, Card, Inventory, KanbanProject, Pending, Progress, Session } from '@/lib/types'
import type { Real } from './answer'

/**
 * Os dados de exemplo do tutorial: duas máquinas, três projetos, conversas em cada situação e um quadro com um card por coluna.
 * Na tela estreita (real.small) só uma coisa espera a pessoa, para os botões da Home caberem juntos na tela: um card pronto para review.
 * Todo nome diz que é exemplo, os endereços são os reservados para documentação (203.0.113.0/24 e exemplo.com) e os textos saem no idioma da tela.
 * Nada aqui muda sozinho nem é guardado: world() monta tudo de novo a cada entrada no tutorial.
 */
export const MACHINES = [
  { id: 'exemplo-dev', name: msg('Servidor de exemplo'), role: 'dev' as const },
  { id: 'exemplo-producao', name: msg('Produção de exemplo'), role: 'deploy' as const },
]
const [DEV, PROD] = MACHINES.map(machine => machine.id) as [string, string]
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, GB = 1024 ** 3, MB = 1024 ** 2
const uid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const ready = { ready: true, reason: null }

export interface World { read(pc: string, path: string, query: URLSearchParams): unknown }

export function world(real: Real): World {
  const now = Date.now()
  const can = CAPABILITIES.filter(real.may)
  const known = <T>(value: T) => ({ value, at: now })
  const metrics = (load: number, cores: number, cpu: number, ram: [number, number], swap: [number, number], disk: [number, number], net: [number, number]): Metrics => ({
    at: now, load: known({ one: load, five: load, cores }), cpu: known(cpu), ram: known({ used: ram[0] * GB, total: ram[1] * GB }), swap: known({ used: swap[0] * GB, total: swap[1] * GB }),
    disks: known([{ mount: '/', used: disk[0] * GB, total: disk[1] * GB }]), net: known({ down: net[0], up: net[1] }),
  })
  const features = Object.fromEntries(['metrics', 'docker', 'services', 'caddy', 'updates', 'ops', 'inspect', 'admin', 'terminal', 'desktop', 'devices', 'gitlab', 'dependencies'].map(name => [name, { ready: true }])) as NonNullable<Machine['features']>
  const alerts: Record<string, MachineAlert[]> = { [PROD]: [], [DEV]: [{ id: 'ram', level: 'warn', what: { text: 'RAM em {{value}}.', params: { value: '84%' } }, value: '84%' }] }
  const small = real.small === true
  const machines: Machine[] = [
    { id: DEV, name: tr(MACHINES[0]!.name), role: 'dev', user: 'exemplo', address: '203.0.113.20', addresses: ['203.0.113.20'], sshPort: 22, os: { id: 'ubuntu', name: 'Ubuntu', version: '26.04', arch: 'x86_64' }, cores: 8, bootedAt: now - 9 * DAY,
      metrics: metrics(1.8, 8, 24, [13.4, 16], [0.3, 4], [96, 240], [420_000, 96_000]) },
    { id: PROD, name: tr(MACHINES[1]!.name), role: 'deploy', user: 'exemplo', address: '203.0.113.10', addresses: ['203.0.113.10'], sshPort: 22, os: { id: 'debian', name: 'Debian', version: '13', arch: 'x86_64' }, cores: 4, bootedAt: now - 63 * DAY,
      metrics: metrics(1.1, 4, 31, [4.5, 7.8], [0.2, 2], [58, 154], [1_900_000, 5_400_000]) },
  ].map(machine => ({ ...machine, otg: { version: '0.23.0', teams: 1, protocol: 3 }, limits: { load: [1, 2], ram: [80, 90], swap: [50, 80], disk: [80, 90] }, features, state: 'online', seenAt: now, can, alerts: alerts[machine.id] } as Machine))

  const LEVELS = ['low', 'medium', 'high']
  const agent = (id: string, name: string, version: string, models: [string, string][]): AgentInfo => ({
    id, name, available: true, version, switching: 'next', listing: { from: 'agent', asking: false, at: now - 5 * MIN, error: null }, efforts: LEVELS.map(level => ({ id: level, label: level })), defaultEffort: 'medium', defaultModel: 'default', commands: [],
    models: [{ id: 'default', label: tr('Padrão'), resolved: models[0]![0], efforts: LEVELS }, ...models.map(([model, label]) => ({ id: model, label, resolved: model, efforts: LEVELS }))],
    capabilities: { ready: true, reason: null, modes: ['default', 'acceptEdits', 'plan', 'bypassPermissions'], usualMode: 'bypassPermissions', attachments: ['image', 'pdf', 'file'], questions: true, plan: true, cards: { coder: true, reviewer: true, reason: null } },
  })
  const agents = [agent('claude', 'Claude Code', '2.3.1', [['claude-opus-5-6', 'Opus 5.6'], ['claude-sonnet-5-6', 'Sonnet 5.6']]), agent('codex', 'Codex', '0.9.2', [['gpt-5.4', 'GPT-5.4']])]

  const NONE: Progress = { percent: null, done: 0, total: 0, label: '' }
  const LEGACY: Record<string, [string, string]> = { working: ['em execução', 'running'], permission: ['aguardando', 'waiting_input'], question: ['aguardando', 'waiting_input'], done: ['pronta', 'completed'], idle: ['pronta', 'idle'] }
  const session = (row: Partial<Session> & Pick<Session, 'id' | 'project' | 'title' | 'situation'>): Session => ({
    agent: 'claude', status: LEGACY[row.situation!]![0], state: LEGACY[row.situation!]![1], providerId: null, model: 'claude-opus-5-6', effort: 'medium', mode: 'bypassPermissions', archived: false, pinned: false, dismissed: false, card: null, titleBy: 'ai', queued: 0, subagentsCount: 0,
    updated: now - 2 * MIN, started: now - 30 * MIN, situationAt: now - 2 * MIN, stoppedBy: null, reason: null, progress: NONE, tests: null, retry: null, silentSince: null, askedAt: now - 12 * MIN, openAt: null, cardRef: null, kind: 'project', owner: real.me?.user.id ?? null, priority: 'normal', ownPriority: null, hold: null, pausing: null, parent: null, team: null, front: null, check: null, ...row,
  })
  const loja = { id: 'p-loja', name: tr('Loja de exemplo'), repos: ['exemplo/loja-de-exemplo'], available: true, reason: null }
  const site = { id: 'p-site', name: tr('Site de exemplo'), repos: ['exemplo/site-de-exemplo'], available: true, reason: null }
  const api = { id: 'p-api', name: tr('API de exemplo'), repos: ['exemplo/api-de-exemplo'], available: true, reason: null }
  const cardRef = (n: number, title: string) => ({ id: uid(n), number: n, title })
  const T = {
    carrinho: tr('Carrinho de compras com frete'), contato: tr('Página de contato com formulário'), migrar: tr('Migrar o cadastro de clientes'), relatorio: tr('Relatório de vendas do mês'),
    certificado: tr('Conferir o certificado do domínio'), busca: tr('Busca de produtos por nome'), tema: tr('Tema escuro no site'), cupom: tr('Cupom de desconto no carrinho'), avaliacoes: tr('Avaliações dos produtos'),
  }
  const pending: Record<string, Pending[]> = {
    [DEV]: small ? [] : [{ id: 'pd-exemplo', session: 's-migrar', kind: 'permission', title: tr('Claude quer usar Bash'), summary: 'bun run migrate --database teste', detail: 'bun run migrate --database teste', expiry: now + 25 * MIN,
      options: [{ id: 'allow', label: tr('Permitir desta vez'), kind: 'once' }, { id: 'allow_session', label: tr('Permitir nesta conversa'), kind: 'session' }, { id: 'deny', label: tr('Negar'), kind: 'deny' }] }],
    [PROD]: [],
  }
  const sessions: Record<string, Session[]> = {
    [DEV]: [
      session({ id: 's-carrinho', project: loja.id, title: T.carrinho, situation: 'working', situationText: tr('Rodando os testes'), activity: { phase: 'tool', label: 'bun test', since: now - 40_000 }, branch: 'otg/3-carrinho', card: uid(3), cardRef: cardRef(3, T.carrinho),
        progress: { percent: 60, done: 2, total: 4, label: tr('Rodando os testes') }, cwd: '/home/exemplo/loja-de-exemplo' }),
      session({ id: 's-migrar', project: loja.id, title: T.migrar, ...(small ? { situation: 'working' as const, situationText: tr('Rodando os testes'), progress: { percent: 25, done: 1, total: 4, label: tr('Rodando os testes') } } : { situation: 'permission' as const, situationText: tr('Pede permissão') }), branch: 'otg/4-cadastro', card: uid(4), cardRef: cardRef(4, T.migrar), updated: now - 4 * MIN, cwd: '/home/exemplo/loja-de-exemplo' }),
      session({ id: 's-contato', project: site.id, agent: 'codex', model: 'gpt-5.4', title: T.contato, situation: 'done', situationText: tr('Página pronta, com os testes passando.'), updated: now - 50 * MIN, finished: now - 50 * MIN, answered: now - 50 * MIN, branch: 'main', cwd: '/home/exemplo/site-de-exemplo' }),
    ],
    [PROD]: [
      session({ id: 's-certificado', project: 'geral', kind: 'general', title: T.certificado, situation: 'done', situationText: tr('O certificado vale por mais 80 dias.'), updated: now - 3 * HOUR, finished: now - 3 * HOUR, answered: now - 3 * HOUR, cwd: '/home/exemplo' }),
    ],
  }
  const inventory = (pc: string): Inventory => ({
    protocol: 3, now, seq: 0, discovering: false, machine: machines.find(machine => machine.id === pc)!, agents, resources: { level: 'ok', why: [], held: 0, full: false, move: true }, alerts: alerts[pc],
    settings: { codexPolicy: 'default', permissions: 'skip', transcription: 'off', autoResume: 'on', autoCards: 'all', sharpen: 'all', delivery: 'off', mend: 'off', effective: { local: false, transcription: null, dictation: null, command: 'claude', speech: null } },
    capabilities: { command: ready, terminal: ready, images: ready, cloneStart: ready, transcription: { ready: false, reason: null } },
    projects: pc === DEV ? [loja, site, api] : [loja, api], sessions: sessions[pc] ?? [], sessionsTotal: sessions[pc]?.length ?? 0, pending: pending[pc] ?? [],
  })

  const pick = { agent: 'claude', model: 'claude-opus-5-6', effort: 'medium' }
  const projects: KanbanProject[] = [[901, loja, 'https://loja.exemplo.com/'] as const, [902, site, 'https://exemplo.com/'] as const].map(([n, project, url]) => ({
    id: uid(n), name: project.name, repo: project.repos[0], host: DEV, path: '/home/exemplo/' + project.repos[0]!.split('/')[1], enabled: true, url, available: true, pausedReason: null, targetBranch: 'main', testCommand: 'bun test', deployCommand: null,
    autoStart: true, autoReview: true, autoPublish: false, coder: pick, reviewer: pick, maxAttempts: 3, maxMinutes: 60, budgetUsd: null, dev: { enabled: false, branch: 'dev', deployCommand: null, url: null }, detectedTestCommand: 'bun test', urlDetected: true, failures: 0, docs: 'off',
  }))
  const card = (n: number, title: string, project: 0 | 1, row: Partial<Card> & Pick<Card, 'column' | 'stage' | 'situation'>): Card => ({
    id: uid(n), number: n, version: 1, title, acceptance: [], priority: 'normal', flag: null, flagReason: null, hold: null, position: n, project: { id: projects[project]!.id, name: projects[project]!.name, repo: projects[project]!.repo, host: DEV, path: projects[project]!.path },
    coder: pick, reviewer: pick, automation: { review: true, publish: false }, inherits: { coder: true, reviewer: true, review: true, publish: true }, attempt: 0, maxAttempts: 3, session: null, reviewSession: null, origin: 'board', titleBy: 'user', environment: 'main',
    situationAt: now - 10 * MIN, stoppedBy: null, retryAt: null, branch: null, worktree: null, pr: null, tests: null, review: null, deployment: null, docs: null, check: null, source: null, edited: false, url: projects[project]!.url, costUsd: null, createdAt: now - 2 * DAY, updatedAt: now - 10 * MIN,
    progress: NONE, excerpt: '', after: null, release: null, situationText: '', now: null, ...row,
  })
  const passed = { state: 'passed' as const, total: 48, passed: 48, failed: 0, skipped: 0, failures: [], summary: tr('48 testes passaram'), command: 'bun test', startedAt: now - 41 * MIN, at: now - 40 * MIN, durationMs: 41_000, source: 'engine' as const }
  const board: Board = { seq: 0, controls: { paused: false, reason: null, running: 1, perHost: 2 }, projects, cards: [
    card(1, T.avaliacoes, 0, { column: 'ideas', stage: 'idle', situation: 'idle', excerpt: tr('Quem comprou dá uma nota e escreve o que achou.') }),
    card(2, T.tema, 1, { column: 'todo', stage: 'queued', situation: 'queued', situationText: tr('Na fila') }),
    card(3, T.carrinho, 0, { column: 'coding', stage: 'testing', situation: 'working', situationText: tr('Rodando os testes'), now: tr('Rodando os testes'), attempt: 1, session: { host: DEV, id: 's-carrinho' }, branch: 'otg/3-carrinho', progress: { percent: 60, done: 2, total: 4, label: tr('Rodando os testes') } }),
    card(4, T.migrar, 0, { column: 'coding', stage: 'coding', ...(small ? { situation: 'working' as const, situationText: tr('Rodando os testes'), progress: { percent: 25, done: 1, total: 4, label: tr('Rodando os testes') } } : { flag: 'needs_you' as const, situation: 'permission' as const, situationText: tr('Pede permissão') }), attempt: 1, session: { host: DEV, id: 's-migrar' }, branch: 'otg/4-cadastro' }),
    card(5, T.busca, 0, { column: 'ready', stage: 'waiting_review', situation: 'review', situationText: tr('Pronto para sua review'), branch: 'otg/5-busca', tests: passed, pr: { number: 12, url: 'https://github.com/exemplo/loja-de-exemplo/pull/12', state: 'open' } }),
    card(6, T.cupom, 0, small ? { column: 'delivered', stage: 'done', situation: 'delivered', situationText: tr('Entregue'), tests: passed, pr: { number: 11, url: 'https://github.com/exemplo/loja-de-exemplo/pull/11', state: 'merged' } } : { column: 'review', stage: 'waiting_publish', situation: 'publish', situationText: tr('Aprovado: falta publicar'), branch: 'otg/6-cupom', tests: passed, review: { state: 'approved', summary: tr('Simples e bem testado.') }, pr: { number: 11, url: 'https://github.com/exemplo/loja-de-exemplo/pull/11', state: 'merged' } }),
    card(7, T.contato, 1, { column: 'delivered', stage: 'done', situation: 'delivered', situationText: tr('Entregue'), tests: passed, pr: { number: 4, url: 'https://github.com/exemplo/site-de-exemplo/pull/4', state: 'merged' }, updatedAt: now - 50 * MIN }),
  ] }
  // O que cada máquina tem: na de desenvolvimento os projetos rodam para teste; na de produção estão no ar, atrás do Caddy.
  const container = (name: string, brand: string, image: string, project: string | null, more: Partial<Unit> = {}): Unit => ({
    id: 'docker:' + name, kind: 'container', name, brand, image, project, ports: [], urls: [], state: 'running', ram: 120 * MB, cpu: 1, net: { down: 4000, up: 9000 }, volumeBytes: null, actions: ['logs', 'stop', 'restart'], since: now - 4 * DAY, ...more,
  })
  const units: Record<string, Unit[]> = {
    [DEV]: [container('loja-de-exemplo-db', 'postgresql', 'postgres:18', loja.id, { ports: [{ port: '5432/tcp', address: '127.0.0.1', public: false }] })],
    [PROD]: [
      container('caddy', 'caddy', 'caddy:2', null, { ports: [{ port: '80/tcp', address: '0.0.0.0', public: true }, { port: '443/tcp', address: '0.0.0.0', public: true }], ram: 48 * MB }),
      container('loja-de-exemplo-web', 'nextdotjs', 'loja-de-exemplo:12', loja.id, { ports: [{ port: '3000/tcp', address: '127.0.0.1', public: false }], urls: ['https://loja.exemplo.com'], ram: 410 * MB, cpu: 12 }),
      container('loja-de-exemplo-db', 'postgresql', 'postgres:18', loja.id, { ports: [{ port: '5432/tcp', address: '127.0.0.1', public: false }], ram: 380 * MB, cpu: 4, volumeBytes: 9.4 * GB }),
      { id: 'user:api-de-exemplo', kind: 'service', name: 'api-de-exemplo', brand: 'go', project: api.id, ports: [{ port: '8080/tcp', address: '127.0.0.1', public: false }], urls: ['https://api.exemplo.com'], state: 'running', since: now - 12 * DAY, ram: 74 * MB, cpu: 3, net: null, actions: ['logs', 'stop', 'restart'] },
    ],
  }
  const usage = (cpu: number, ram: number, disk: number, down: number, up: number): ProjectInfo['usage'] => ({ cpu: known(cpu), ram: known({ used: ram * MB }), disk: known({ total: disk * GB, redo: disk * 0.4 * GB }), net: known({ down, up, source: 'container' as const }) })
  const info = (pc: string, project: { id: string; name: string; repos: string[] }, more: Partial<ProjectInfo>): ProjectInfo => ({
    id: project.id, name: project.name, machine: pc, repo: project.repos[0], path: (pc === DEV ? '/home/exemplo/' : '/srv/') + project.repos[0]!.split('/')[1], state: 'stopped', urls: [], stack: [], usage: usage(0, 0, 1, 0, 0), deps: known({ vulnerable: 0, outdated: 0 }),
    units: units[pc]!.filter(unit => unit.project === project.id), canTest: true, links: [], ...more,
  })
  const next = [{ id: 'nextdotjs', name: 'Next.js', version: '16' }, { id: 'postgresql', name: 'PostgreSQL', version: '18' }, { id: 'docker', name: 'Docker' }], astro = [{ id: 'astro', name: 'Astro', version: '6' }], go = [{ id: 'go', name: 'Go', version: '1.26' }]
  const infos: Record<string, ProjectInfo[]> = {
    [DEV]: [
      info(DEV, loja, { state: 'running', stack: next, usage: usage(2, 640, 5.8, 900, 400), deps: known({ vulnerable: 0, outdated: 3 }), links: [{ machine: PROD, project: loja.id }] }),
      info(DEV, site, { stack: astro }),
      info(DEV, api, { stack: go, links: [{ machine: PROD, project: api.id }] }),
    ],
    [PROD]: [
      info(PROD, loja, { state: 'live', urls: ['https://loja.exemplo.com'], stack: next, usage: usage(16, 790, 14, 1_200_000, 4_100_000), links: [{ machine: DEV, project: loja.id }] }),
      info(PROD, api, { state: 'live', urls: ['https://api.exemplo.com'], stack: go, usage: usage(3, 74, 0.6, 80_000, 210_000), links: [{ machine: DEV, project: api.id }] }),
    ],
  }
  const day = { input: 11_280, cacheRead: 17_860_000, cacheWrite: 902_400, output: 131_600, calls: 197 }, times = (by: number) => Object.fromEntries(Object.entries(day).map(([key, value]) => [key, value * by]))
  const used = (pc: string) => ({ at: now, reading: null, whole: true, agents: [], projects: [{ id: loja.id, name: loja.name }],
    rows: pc === DEV ? [{ agent: 'claude', model: 'claude-opus-5-6', label: 'Opus 5.6', project: loja.id, today: day, week: times(5), month: times(19) }] : [] })

  const user = real.me?.user
  const me: Me | undefined = user && real.me ? { ...real.me, user, machines, can: real.me.can } : undefined

  return {
    read(pc, path) {
      const at = machines.find(machine => machine.id === pc)
      if (pc && !at) return undefined
      if (!at) switch (path) {
        // Sem conta (um OTG de antes das contas), quem usa é o dono, que pode tudo: o exemplo responde como aquele servidor.
        case 'me': return me
        case 'machines': return { items: machines }
        case 'kanban/board': return board
        case 'kanban/cards': return { items: [] }
        case 'wake': return { items: [] }
        case 'finance/access': return { view: false, manage: false, ready: false, people: [] }
        case 'github/issues': return { projects: [], issues: [], canManage: false }
        // O painel de exemplo está na versão de quem o vê: nenhuma atualização é oferecida no meio do tutorial.
        case 'updates': return { version: '', at: now, notes: [], how: 'manual' }
      }
      else switch (path) {
        case 'inventory': return inventory(pc)
        case 'machine': return { machine: at, metrics: at.metrics, alerts: alerts[pc] }
        case 'machine/units': return { items: units[pc] }
        case 'projects': return { items: infos[pc] }
        case 'tasks': return { items: [] }
        case 'sessions/usage': return used(pc)
      }
      return undefined
    },
  }
}
