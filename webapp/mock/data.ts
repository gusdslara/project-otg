// Dados de exemplo do servidor simulado. Nada daqui entra no build.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>
export const PASSWORD = 'otg-demo-1234'
const MIN = 60_000

const patch = ['@@ -12,9 +12,14 @@', ' export function createRelay(options) {', '   const machines = new Map()', '-  const timeout = 30_000', "+  const timeout = options.timeout ?? 12_000", "+  // O PC confirma o que chegou; o resto é entregue de novo.", '+  const pending = new Set()', ' ', '   function deliver(job) {', '-    return send(job)', '+    pending.add(job.id)', '+    return send(job)', '   }'].join('\n')
const answer = [
  '## Reconexão corrigida', '', 'O relay perdia trabalhos quando a conexão caía entre a entrega e a confirmação. Agora cada trabalho fica **pendente até o PC confirmar**.', '',
  '| Cenário | Antes | Depois |', '|---|---:|---:|', '| Queda no meio da entrega | perdia | entrega de novo |', '| Reconexão média | 30 s | 0,8 s |', '',
  '1. O PC manda a lista do que recebeu', '   - por conexão, com no máximo 64 itens', '   - repetidos são ignorados', '2. O relay devolve à fila o que faltou', '',
  '- [x] Teste de queda no meio da entrega', '- [x] Teste com dois processos no mesmo PC', '- [ ] Medir em rede móvel', '',
  '~~~ts', 'for (const job of machine.jobs.values()) {', '  if (job.delivered && !received.has(job.id)) machine.queued.push(job)', '}', '~~~', '', 'Detalhes na [documentação do SSE](https://html.spec.whatwg.org/multipage/server-sent-events.html).',
].join('\n').replaceAll('~~~', '\x60\x60\x60')

function longChat(now: number): Row[] {
  const list: Row[] = []
  for (let i = 1; i <= 70; i++) list.push({ sequence: i, role: i % 2 ? 'user' : 'assistant', text: i % 2 ? 'Pergunta antiga ' + i : 'Resposta antiga ' + i + ', com um pouco de texto para ocupar a tela.', at: now - 3 * 24 * 60 * MIN + i * MIN })
  return list
}
export function machineData(id: string, now = Date.now()): Row {
  const agents = {
    claude: { name: 'Claude Code', available: true, version: '2.3.1', models: [{ id: 'default', label: 'Padrão', default: true }, { id: 'claude-opus-5-6', label: 'Opus 5.6' }, { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6' }], efforts: ['low', 'medium', 'high', 'max'], commands: [{ name: 'compact', description: 'Resume o contexto' }, { name: 'review', description: 'Revisa o diff atual' }] },
    antigravity: { name: 'Antigravity', available: true, version: '1.4.0' }, codex: { name: 'Codex', available: id !== 'notebook', version: '0.9.2' },
  }
  const settings = { codexPolicy: 'default', voiceKind: 'gemini', voiceModel: 'gemini-flash-latest', configured: ['githubToken'] }
  if (id === 'notebook') return {
    machine: { id, name: 'Notebook' }, agents, settings, projects: [{ id: 'p-site', name: 'Portfólio', repos: ['exemplo/site'] }, { id: 'p-notas', name: 'Notas', repos: [] }],
    sessions: [
      { id: 's-site', project: 'p-site', agent: 'antigravity', title: 'Trocar a galeria da página inicial', status: 'em execução', state: 'running', updated: now - MIN, started: now - 4 * MIN, activity: { phase: 'tool', label: 'bun run build', since: now - 40_000 }, model: 'neon' },
      { id: 's-term', project: 'p-site', agent: 'claude', title: 'Ajuste de fontes no terminal', status: 'ativa fora do OTG', external: true, live: 'idle', updated: now - 20 * MIN },
    ], messages: { 's-site': [{ sequence: 1, role: 'user', text: 'Troque a galeria por uma grade com as capturas novas.', at: now - 4 * MIN }], 's-term': [{ sequence: 1, role: 'user', text: 'As fontes estão piscando.', at: null }, { sequence: 2, role: 'assistant', text: 'Era o carregamento tardio. Corrigi com preload.', at: null }] }, pending: [],
  }
  return {
    machine: { id, name: 'Desktop de casa' }, agents, settings,
    projects: [{ id: 'p-otg', name: 'Project OTG', repos: ['exemplo/project-otg'] }, { id: 'p-prato', name: 'PratoFeito', repos: ['exemplo/pratofeito'] }, { id: 'p-api', name: 'API de preços', repos: ['exemplo/precos', 'exemplo/precos-robos'] }],
    sessions: [
      { id: 's-relay', project: 'p-otg', agent: 'claude', title: 'Corrigir a reconexão do relay', status: 'pronta', state: 'done', updated: now - 6 * MIN, finished: now - 6 * MIN, answered: now - 6 * MIN, model: 'claude-opus-5-6', effort: 'high', mode: 'acceptEdits', pinned: true, cwd: '/home/demo/dev/project-otg', branch: 'fix/relay', subagents: [{ id: 'a1', name: 'Revisor de testes', status: 'done', model: 'claude-sonnet-5-6', summary: 'Conferiu os testes de queda de conexão.' }], subagentsCount: 1 },
      { id: 's-perm', project: 'p-prato', agent: 'claude', title: 'Migrar o cadastro de lojas', status: 'aguardando', state: 'waiting_input', updated: now - 2 * MIN, started: now - 12 * MIN, model: 'claude-sonnet-5-6', cwd: '/home/demo/dev/pratofeito', branch: 'main' },
      { id: 's-perg', project: 'p-api', agent: 'codex', title: 'Escolher o formato dos relatórios', status: 'aguardando', state: 'waiting_input', updated: now - 5 * MIN, started: now - 9 * MIN },
      { id: 's-longa', project: 'p-api', agent: 'claude', title: 'Conversa longa sobre os robôs de preço', status: 'pronta', state: 'done', updated: now - 26 * 60 * MIN, finished: now - 26 * 60 * MIN },
      { id: 's-erro', project: 'p-api', agent: 'antigravity', title: 'Atualizar dependências', status: 'erro', state: 'error', updated: now - 3 * 60 * MIN, finished: now - 3 * 60 * MIN },
      { id: 's-hist', project: 'p-otg', agent: 'claude', title: 'Estudo do onboarding no Termux', status: 'histórico local', external: true, updated: now - 50 * 60 * MIN },
      ...Array.from({ length: 24 }, (_, i) => ({ id: 's-antiga-' + i, project: ['p-otg', 'p-prato', 'p-api'][i % 3], agent: ['claude', 'antigravity', 'codex'][i % 3], title: 'Tarefa antiga número ' + (i + 1), status: 'pronta', state: 'done', updated: now - (3 + i) * 24 * 60 * MIN, finished: now - (3 + i) * 24 * 60 * MIN })),
    ],
    messages: {
      's-relay': [
        { sequence: 1, role: 'user', text: 'O celular perde a conversa quando a rede cai. Descubra o motivo e corrija.', at: now - 14 * MIN },
        { sequence: 2, role: 'assistant', text: 'Vou olhar como o relay entrega os trabalhos e reproduzir a queda.', at: now - 13 * MIN },
        { sequence: 3, role: 'tool', text: '', at: now - 13 * MIN, tool: { id: 't0', name: 'TodoWrite', kind: 'plan', title: 'Plano', state: 'done', startedAt: now - 13 * MIN, endedAt: now - 13 * MIN, todos: [{ text: 'Reproduzir a queda', state: 'completed' }, { text: 'Confirmar entregas', state: 'completed' }, { text: 'Medir em rede móvel', state: 'pending' }] } },
        { sequence: 4, role: 'tool', text: '', at: now - 12 * MIN, tool: { id: 't1', name: 'Read', kind: 'read', title: 'src/relay.ts', input: '{ "file_path": "src/relay.ts" }', output: '410 linhas', state: 'done', startedAt: now - 12 * MIN, endedAt: now - 12 * MIN + 300 } },
        { sequence: 5, role: 'tool', text: '', at: now - 11 * MIN, tool: { id: 't2', name: 'Bash', kind: 'command', title: 'node --test test/relay.test.ts', input: 'node --test test/relay.test.ts', output: 'not ok 7 - entrega de novo depois da queda\n1 falhou, 22 passaram', state: 'error', startedAt: now - 11 * MIN, endedAt: now - 11 * MIN + 8200 } },
        { sequence: 6, role: 'tool', text: '', at: now - 9 * MIN, tool: { id: 't3', name: 'Edit', kind: 'edit', title: 'src/relay.ts', input: '{ "file_path": "src/relay.ts" }', state: 'done', startedAt: now - 9 * MIN, endedAt: now - 9 * MIN + 900, diff: [{ path: 'src/relay.ts', added: 5, removed: 2, patch }] } },
        { sequence: 7, role: 'tool', text: '', at: now - 8 * MIN, tool: { id: 't4', name: 'Bash', kind: 'command', title: 'node --test test/relay.test.ts', input: 'node --test test/relay.test.ts', output: '23 passaram', state: 'done', startedAt: now - 8 * MIN, endedAt: now - 8 * MIN + 7100 } },
        { sequence: 8, role: 'assistant', text: answer, at: now - 6 * MIN },
      ],
      's-perm': [{ sequence: 1, role: 'user', text: 'Migre o cadastro de lojas para a tabela nova.', at: now - 12 * MIN }, { sequence: 2, role: 'assistant', text: 'A migration está pronta. Preciso aplicá-la no banco de testes.', at: now - 3 * MIN }],
      's-perg': [{ sequence: 1, role: 'user', text: 'Prepare a exportação dos relatórios.', at: now - 9 * MIN }],
      's-longa': longChat(now), 's-hist': [{ sequence: 1, role: 'user', text: 'Como o Termux instala o host?', at: now - 50 * 60 * MIN }, { sequence: 2, role: 'assistant', text: 'Pelo install.sh, com um código de uso único.', at: now - 50 * 60 * MIN }],
    },
    usage: { 's-relay': { contextTokens: 84_200, contextWindow: 200_000, inputTokens: 412_000, outputTokens: 18_300, costUsd: 1.84 } },
    todos: { 's-relay': [{ text: 'Reproduzir a queda', state: 'completed' }, { text: 'Confirmar entregas', state: 'completed' }, { text: 'Medir em rede móvel', state: 'pending' }] },
    pending: [
      { id: 'pd-1', session: 's-perm', kind: 'permission', title: 'Executar comando', summary: 'bun run migrate --database teste', detail: 'bun run migrate --database teste\n\nPasta: /home/demo/dev/pratofeito', expiry: now + 25 * MIN, options: [{ id: 'allow', label: 'Permitir', kind: 'once' }, { id: 'allow_session', label: 'Permitir nesta sessão', kind: 'session' }, { id: 'deny', label: 'Negar', kind: 'deny' }] },
      { id: 'pd-2', session: 's-perg', kind: 'question', title: 'Formato do relatório?', expiry: now + 40 * MIN, questions: [{ question: 'Formato do relatório?', header: 'Exportação', options: [{ label: 'CSV', description: 'Abre em qualquer planilha' }, { label: 'PDF', description: 'Pronto para imprimir' }] }] },
    ],
  }
}

const uid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
export function boardData(now = Date.now()): Row {
  const opus = { agent: 'claude', model: 'claude-opus-5-6', effort: 'high' }, reviewer = { agent: 'claude', model: 'claude-opus-5-5', effort: 'medium' }
  const base = { available: true, pausedReason: null, targetBranch: 'main', testCommand: 'bun test', deployCommand: null, autoStart: false, autoReview: false, autoPublish: false, coder: opus, reviewer, maxAttempts: 3, maxMinutes: 60, budgetUsd: null, detectedTestCommand: 'bun test', urlDetected: false }
  const projects = [
    { id: uid(901), name: 'Project OTG', repo: 'exemplo/project-otg', host: 'casa', path: '/home/demo/dev/project-otg', enabled: true, url: 'https://otg.exemplo.com.br/', ...base },
    { id: uid(902), name: 'PratoFeito', repo: 'exemplo/pratofeito', host: 'casa', path: '/home/demo/dev/pratofeito', enabled: true, ...base, autoStart: true, url: 'https://pratofeito.exemplo.com.br/', urlDetected: true },
    { id: uid(903), name: 'Portfólio', repo: 'exemplo/site', host: 'notebook', path: '/home/demo/site', enabled: false, url: null, ...base },
  ]
  let number = 0
  const card = (project: number, column: string, stage: string, title: string, extra: Row = {}) => {
    const p = projects[project]!
    number++
    return { id: uid(number), number, version: 1, title, spec: '', acceptance: [], priority: 'normal', column, stage, flag: null, flagReason: null, hold: null, position: number,
      project: { id: p.id, name: p.name, repo: p.repo, host: p.host, path: p.path }, coder: opus, reviewer, automation: { review: false, publish: false }, inherits: { coder: true, reviewer: true, review: true, publish: true },
      attempt: 0, maxAttempts: 3, session: null, reviewSession: null, branch: null, worktree: null, pr: null, tests: null, review: null, deployment: null, edited: false, url: p.url, costUsd: 0, createdAt: now - 48 * 60 * MIN, updatedAt: now - number * 7 * MIN, ...extra }
  }
  const pr = (n: number, state = 'open') => ({ number: n, url: 'https://github.com/exemplo/project-otg/pull/' + n, state })
  const cards = [
    card(0, 'ideas', 'idle', 'Resumo diário por voz no relógio', { priority: 'low' }),
    card(1, 'ideas', 'idle', 'Comparar preços por bairro'),
    card(0, 'todo', 'idle', 'Exportar uma conversa em Markdown', { priority: 'high', spec: 'Adicionar **Exportar** no menu da conversa.\n\n- inclui ferramentas recolhidas\n- não inclui anexos', acceptance: [{ text: 'Baixa um arquivo .md com o título da conversa', done: false }, { text: 'Funciona no celular', done: false }] }),
    card(1, 'todo', 'queued', 'Aviso quando um preço cai'),
    card(0, 'coding', 'testing', 'Fila de mensagens editável', { session: { host: 'casa', id: 's-relay' }, branch: 'otg/5-fila', attempt: 1, costUsd: 0.92 }),
    card(1, 'coding', 'coding', 'Migrar o cadastro de lojas', { flag: 'needs_you', flagReason: 'A IA pediu permissão para rodar a migration no banco de testes.', hold: 'question', session: { host: 'casa', id: 's-perm' }, branch: 'otg/6-lojas', attempt: 2, costUsd: 1.1 }),
    card(0, 'ready', 'waiting_review', 'Reconexão sem perder mensagens', { session: { host: 'casa', id: 's-relay' }, branch: 'otg/7-reconexao', pr: pr(41), tests: { state: 'passed', summary: '128 testes passaram em 41 s' }, attempt: 1, costUsd: 1.84,
      spec: 'O celular perde a conversa quando a rede cai no meio de uma resposta.\n\nO relay deve entregar de novo tudo o que o PC não confirmou.', acceptance: [{ text: 'Nenhuma mensagem some depois de uma queda', done: true }, { text: 'Reconecta em menos de 2 s', done: true }] }),
    card(1, 'review', 'waiting_publish', 'Busca de lojas por nome', { pr: pr(17, 'merged'), tests: { state: 'passed', summary: '64 testes passaram' }, review: { state: 'approved', summary: 'Simples e bem testado.' }, branch: 'otg/8-busca', costUsd: 0.7 }),
    card(0, 'delivered', 'done', 'Instalador de uma linha', { pr: pr(38, 'merged'), tests: { state: 'passed' }, review: { state: 'approved' }, deployment: { state: 'published', url: 'https://otg.exemplo.com.br/', sha: '89f3e42aa', healthy: true, checkedAt: now - 30 * MIN }, costUsd: 2.4 }),
  ]
  const events: Record<string, Row[]> = {}
  const add = (n: number, list: [string, string, string, boolean, string?][]) => { events[uid(n)] = list.map(([author, kind, text, important, url], i) => ({ seq: n * 100 + i, card: uid(n), author, kind, text, important, at: now - (list.length - i) * 11 * MIN, ...(url ? { url } : {}) })) }
  add(7, [['system', 'state', 'Programação iniciada em casa.', false], ['coder', 'plan', 'Vou confirmar cada entrega e devolver à fila o que faltou.', true], ['coder', 'decision', 'Mantive o formato antigo para os apps que ainda não atualizaram.', true], ['system', 'tests', '128 testes passaram em 41 s.', false], ['coder', 'pr', 'PR aberto com o resumo das mudanças.', true, 'https://github.com/exemplo/project-otg/pull/41']])
  add(6, [['coder', 'blocker', 'Preciso de permissão para rodar a migration no banco de testes.', true]])
  add(9, [['reviewer', 'review', 'Aprovado.', true], ['system', 'publish', 'No ar e respondendo.', true, 'https://otg.exemplo.com.br/']])
  return { cards, projects, events, controls: { paused: false, reason: null, running: 1, perHost: 2 } }
}
