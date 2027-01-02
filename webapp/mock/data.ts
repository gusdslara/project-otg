// Dados de exemplo do servidor simulado, no formato do contrato (docs/contrato-v2.md e shared/contract.ts). Nada daqui entra no build.
// mock/contract.test.ts compara estes campos com os que o servidor de src/ devolve de verdade.
import { holdsNext, waitText, type CardBefore, type CardRelease } from '../../shared/sequence'
import table from '../../shared/situations.json'
import { machineFacts } from './machines'
import { screenshot, type Rgb } from './png'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>
export type Situation = keyof typeof table.situations
export const PASSWORD = 'otg-demo-1234'
const MIN = 60_000
export const uid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
export const labelOf = (situation: Situation) => table.situations[situation].label

/** Resultado de testes completo, como a máquina e o relay mandam. */
export const tests = (state: 'running' | 'passed' | 'failed', at: number, change: Row = {}): Row => ({
  state, total: null, passed: null, failed: null, skipped: null, failures: [], summary: '', command: 'bun test', startedAt: at - 41_000, at, durationMs: state === 'running' ? null : 41_000, source: 'agent', ...change,
})
export const NO_PROGRESS = { percent: null, done: 0, total: 0, label: '' }
/** A mesma conta da máquina: a tarefa em andamento vale meia; sem lista de tarefas o percentual é desconhecido. */
export function progressOf(todos: Row[]): Row {
  if (!todos.length) return { ...NO_PROGRESS }
  const done = todos.filter(todo => todo.state === 'completed').length, doing = todos.filter(todo => todo.state === 'in_progress')
  return { percent: Math.round((done + doing.length / 2) / todos.length * 100), done, total: todos.length, label: (doing[0] ?? todos.find(todo => todo.state === 'pending'))?.text ?? '' }
}
const todos = (...list: [string, 'pending' | 'in_progress' | 'completed'][]) => list.map(([text, state]) => ({ text, state }))

/** status e state são os campos de antes do v2.1; a máquina ainda manda os dois junto com situation. */
const LEGACY: Record<string, [string, string]> = {
  working: ['em execução', 'running'], question: ['aguardando', 'waiting_input'], permission: ['aguardando', 'waiting_input'], blocked: ['erro', 'error'], error: ['erro', 'error'],
  interrupted: ['interrompida', 'interrupted'], queued: ['em execução', 'running'], done: ['pronta', 'completed'], idle: ['pronta', 'idle'],
}
export const legacy = (situation: string) => ({ status: LEGACY[situation]![0], state: LEGACY[situation]![1] })
/** Uma linha de sessão com todos os campos que a máquina manda no inventário. */
export function sessionRow(now: number, row: Row): Row {
  const situation: Situation = row.situation ?? 'idle'
  return { providerId: row.id ? 'cli-' + row.id : null, approval: null, finished: null, answered: null, model: null, effort: null, cwd: null, mode: null, archived: false, pinned: false, dismissed: false, card: null, titleBy: 'auto', queued: 0, subagentsCount: 0,
    updated: now, ...legacy(situation), situation, situationText: labelOf(situation), situationAt: row.updated ?? now, stoppedBy: null, reason: null, progress: { ...NO_PROGRESS }, tests: null, retry: null, silentSince: null, askedAt: null, openAt: null, cardRef: null, kind: 'project', owner: 'u-ana', priority: 'normal', ownPriority: null, hold: null, pausing: null, parent: null, team: null, front: null, check: null, ...row }
}

export interface Picture { id: string; name: string; caption: string; mime: string; width: number; height: number; data: Buffer; thumb: { data: Buffer; width: number; height: number } }
let made: Picture[] | undefined
/** Prints de exemplo, gerados uma vez: os dois primeiros são anexos de conversa; os outros, prints de card. */
export function pictures(): Picture[] {
  const blue: Rgb = [56, 132, 255], green: Rgb = [22, 163, 110]
  const list: [number, string, string, number, number, Rgb, boolean][] = [
    [801, 'graficos-escuro.png', 'Gráficos no tema escuro', 1280, 800, blue, true], [802, 'graficos-celular.png', 'Gráficos no celular', 720, 1280, blue, true],
    [701, 'painel-escuro.png', 'Painel no tema escuro', 1280, 800, blue, true], [702, 'painel-celular.png', 'Painel no celular, 390 px de largura', 720, 1280, blue, true],
    [703, 'galeria.png', 'Grade nova da galeria', 1280, 800, green, false],
  ]
  return made ??= list.map(([n, name, caption, width, height, accent, dark]) => {
    const scale = 320 / Math.max(width, height), small = { width: Math.round(width * scale), height: Math.round(height * scale) }
    return { id: uid(n), name, caption, mime: 'image/png', width, height, data: screenshot(width, height, accent, dark), thumb: { ...small, data: screenshot(small.width, small.height, accent, dark) } }
  })
}
const attachment = (picture: Picture) => ({ id: picture.id, name: picture.name, mime: picture.mime, size: picture.data.length, kind: 'image' })

const patch = ['@@ -12,9 +12,14 @@', ' export function createRelay(options) {', '   const machines = new Map()', '-  const timeout = 30_000', "+  const timeout = options.timeout ?? 12_000", "+  // A máquina confirma o que chegou; o resto é entregue de novo.", '+  const pending = new Set()', ' ', '   function deliver(job) {', '-    return send(job)', '+    pending.add(job.id)', '+    return send(job)', '   }'].join('\n')
const answer = [
  '## Reconexão corrigida', '', 'O relay perdia trabalhos quando a conexão caía entre a entrega e a confirmação. Agora cada trabalho fica **pendente até a máquina confirmar**.', '',
  '| Cenário | Antes | Depois |', '|---|---:|---:|', '| Queda no meio da entrega | perdia | entrega de novo |', '| Reconexão média | 30 s | 0,8 s |', '',
  '1. A máquina manda a lista do que recebeu', '   - por conexão, com no máximo 64 itens', '   - repetidos são ignorados', '2. O relay devolve à fila o que faltou', '',
  '- [x] Teste de queda no meio da entrega', '- [x] Teste com dois processos na mesma máquina', '- [ ] Medir em rede móvel', '',
  '~~~ts', 'for (const job of machine.jobs.values()) {', '  if (job.delivered && !received.has(job.id)) machine.queued.push(job)', '}', '~~~', '', 'Detalhes na [documentação do SSE](https://html.spec.whatwg.org/multipage/server-sent-events.html).',
].join('\n').replaceAll('~~~', '\x60\x60\x60')

function longChat(now: number): Row[] {
  const list: Row[] = []
  for (let i = 1; i <= 70; i++) list.push({ sequence: i, role: i % 2 ? 'user' : 'assistant', text: i % 2 ? 'Pergunta antiga ' + i : 'Resposta antiga ' + i + ', com um pouco de texto para ocupar a tela.', at: now - 3 * 24 * 60 * MIN + i * MIN })
  return list
}
const ALL_FILES = ['image', 'pdf', 'video', 'audio', 'file']
const able = (modes: string[], attachments: string[], cards: Row = { coder: true, reviewer: true, reason: null }, reason: string | null = null) =>
  ({ ready: !reason, reason, modes: [...modes, 'bypassPermissions'], usualMode: 'bypassPermissions', attachments, questions: true, plan: true, cards: reason ? { coder: false, reviewer: false, reason } : cards })
const when = (reason: string | null = null) => ({ ready: !reason, reason })

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
export function machineData(id: string, now = Date.now()): Row {
  const notebook = id === 'notebook'
  const agents = [
    { id: 'claude', name: 'Claude Code', available: true, version: '2.3.1', switching: 'next', modelsReason: null, listing: { from: 'agent', asking: false, at: now - 5 * MIN, error: null }, efforts: LEVELS,
      models: [{ id: 'default', label: 'Padrão', resolved: 'claude-opus-5-6', efforts: LEVELS, contextWindow: 1_000_000 }, { id: 'claude-opus-5-6', label: 'Opus 5.6', resolved: 'claude-opus-5-6', efforts: LEVELS, contextWindow: 1_000_000 }, { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6', resolved: 'claude-sonnet-5-6', efforts: LEVELS, contextWindow: 1_000_000 },
        { id: 'claude-haiku-4-5', label: 'Haiku 4.5', resolved: 'claude-haiku-4-5', efforts: [], contextWindow: 200_000, more: true }, { id: 'claude-opus-4-6', label: 'Opus 4.6', resolved: 'claude-opus-4-6', efforts: ['low', 'medium', 'high', 'max'], contextWindow: 200_000, more: true }],
      commands: [{ name: 'compact', description: 'Resume o contexto' }, { name: 'review', description: 'Revisa o diff atual' }], capabilities: able(['default', 'acceptEdits', 'plan', 'auto'], ALL_FILES) },
    { id: 'antigravity', name: 'Antigravity (AGY)', available: true, version: '1.4.0', switching: 'next', modelsReason: null, listing: { from: 'agent', asking: false, at: now - 5 * MIN, error: null }, efforts: ['low', 'medium', 'high', 'xhigh'],
      models: [{ id: 'default', label: 'Padrão' }, { id: 'neon', label: 'Neon (Pro)', efforts: ['low', 'medium', 'high'], contextWindow: 512_000 }, { id: 'carbon', label: 'Carbon', efforts: ['low', 'high'], contextWindow: 512_000 }],
      capabilities: able(['default', 'acceptEdits', 'plan'], ALL_FILES) },
    // Em casa o Codex conversa, mas não programa cards; no notebook nem está instalado. Os dois casos aparecem desligados, com o motivo.
    { id: 'codex', name: 'Codex', available: !notebook, version: notebook ? null : '0.9.2', switching: 'next', modelsReason: notebook ? 'Instale o Codex nesta máquina.' : null, listing: { from: notebook ? 'known' : 'agent', asking: false, at: notebook ? null : now - 5 * MIN, error: null }, efforts: ['low', 'medium', 'high'],
      models: [{ id: 'default', label: 'Padrão' }, ...(notebook ? [{ id: 'gpt-6-luna', label: 'GPT-6-Luna' }] : [{ id: 'gpt-5.4', label: 'GPT-5.4', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', default: true, contextWindow: 272_000 }])],
      capabilities: able(['default', 'plan'], ['image', 'file'], { coder: false, reviewer: false, reason: 'O isolamento do Codex não funciona nesta máquina, então ele não pode trabalhar sozinho em cards.' }, notebook ? 'Instale o Codex nesta máquina.' : null) },
  ]
  const settings = { codexPolicy: 'default', permissions: 'skip', transcription: notebook ? 'off' : 'gemini', autoResume: 'on', autoCards: 'all', sharpen: 'all', delivery: 'off', mend: 'off', voiceKind: 'gemini', voiceModel: 'gemini-flash-latest', configured: notebook ? [] : ['geminiKey', 'githubToken'] }
  const S = (row: Row) => sessionRow(now, row)
  const ref = (n: number, title: string) => ({ id: uid(n), number: n, title })
  if (id === 'vps' || id === 'vazia') return {
    machine: { id, name: { vps: 'VPS de produção', vazia: 'Máquina nova' }[id] }, agents, settings: { ...settings, transcription: 'off', configured: [] }, localVoice: false, capabilities: { command: when(), terminal: when(), images: when(), cloneStart: when() },
    projects: id === 'vazia' ? [] : [{ id: 'p-loja', name: 'lojamodelo', repos: ['exemplo/lojamodelo'] }, { id: 'p-api', name: 'API de preços', repos: ['gitlab.com/exemplo/loja/precos'] }, { id: 'p-pagina', name: 'Página inicial', repos: [] }].map(project => ({ ...project, available: true, reason: null })),
    // Uma conversa geral: sem projeto e sem card, só de quem a abriu.
    sessions: id === 'vazia' ? [] : [S({ id: 's-geral', kind: 'general', project: 'geral', agent: 'claude', title: 'Renovar o certificado do domínio', titleBy: 'ai', situation: 'done', situationText: 'O certificado vale até março.', updated: now - 27 * 60 * MIN, finished: now - 27 * 60 * MIN, answered: now - 27 * 60 * MIN, cwd: '/home/deploy' })],
    branches: {}, messages: { 's-geral': [{ sequence: 1, role: 'user', text: 'Confira se o certificado do domínio está para vencer.', at: now - 27 * 60 * MIN - 4 * MIN }, { sequence: 2, role: 'assistant', text: 'Renovei com o Caddy. O certificado vale até março.', at: now - 27 * 60 * MIN }] }, pending: [],
    ...machineFacts(id, now),
  }
  if (notebook) return {
    ...machineFacts(id, now), machine: { id, name: 'Notebook' }, agents, settings, localVoice: false,
    // Uma máquina que oferece menos: sem terminal e, por não ter chave salva, sem transcrição (o servidor calcula a partir de settings).
    capabilities: { command: when(), terminal: when('Instale o tmux nesta máquina para usar o terminal.'), images: when(), cloneStart: when() },
    projects: [{ id: 'p-site', name: 'site', repos: ['exemplo/site'], available: true, reason: null }, { id: 'p-notas', name: 'Notas', repos: [], available: false, reason: 'A pasta /home/demo/notas não existe mais nesta máquina.' }],
    sessions: [
      S({ id: 's-site', project: 'p-site', agent: 'antigravity', title: 'Trocar a galeria da página inicial', situation: 'working', situationText: 'Executando bun run build', updated: now - MIN, situationAt: now - 4 * MIN, activity: { phase: 'tool', label: 'bun run build', since: now - 40_000 }, model: 'neon',
        titleBy: 'ai', progress: progressOf(todos(['Ler a galeria atual', 'completed'], ['Montar a grade', 'in_progress'], ['Trocar as capturas', 'pending'], ['Conferir no celular', 'pending'], ['Rodar o build', 'pending'])), cardRef: ref(16, 'Trocar a galeria da página inicial') }),
      S({ id: 's-term', project: 'p-site', agent: 'claude', title: 'Ajuste de fontes no terminal', status: 'ativa fora do OTG', state: 'idle', external: true, live: 'idle', situation: 'idle', situationText: 'Aberta no terminal da máquina.', updated: now - 20 * MIN }),
    ],
    branches: {}, messages: { 's-site': [{ sequence: 1, role: 'user', text: 'Troque a galeria por uma grade com as capturas novas.', at: now - 4 * MIN }], 's-term': [{ sequence: 1, role: 'user', text: 'As fontes estão piscando.', at: null }, { sequence: 2, role: 'assistant', text: 'Era o carregamento tardio. Corrigi com preload.', at: null }] }, pending: [],
  }
  const [wide, tall] = pictures()
  const relayTodos = todos(['Reproduzir a queda', 'completed'], ['Confirmar entregas', 'completed'], ['Medir em rede móvel', 'pending'])
  const queueTodos = todos(['Ler a fila atual', 'completed'], ['Permitir editar e reordenar', 'completed'], ['Rodar a suíte inteira', 'in_progress'], ['Abrir o PR', 'pending'])
  const storeTodos = todos(['Escrever a migration', 'completed'], ['Aplicar no banco de testes', 'in_progress'], ['Migrar os cadastros', 'pending'])
  const cacheTodos = todos(['Medir o tempo atual', 'completed'], ['Guardar as imagens no disco', 'in_progress'], ['Invalidar ao trocar a foto', 'pending'], ['Testar sem rede', 'pending'])
  const themeTodos = todos(['Ler os gráficos', 'completed'], ['Trocar as cores fixas por tokens', 'completed'], ['Conferir o contraste', 'completed'], ['Tirar os prints', 'completed'])
  const failures = ['precos > arredonda centavos', 'precos > moeda sem símbolo', 'robos > respeita o intervalo', 'robos > tenta de novo depois de 429']
  return {
    machine: { id, name: id === 'termux' ? 'Celular (Termux)' : 'Desktop de casa' }, agents, settings, localVoice: true, capabilities: { command: when(), terminal: when(), images: when(), cloneStart: when() },
    projects: [{ id: 'p-otg', name: 'project-otg', repos: ['exemplo/project-otg'] }, { id: 'p-loja', name: 'lojamodelo', repos: ['exemplo/lojamodelo'] }, { id: 'p-api', name: 'API de preços', repos: ['exemplo/precos', 'exemplo/precos-robos'] }].map(project => ({ ...project, available: true, reason: null })),
    sessions: [
      S({ id: 's-relay', project: 'p-otg', agent: 'claude', title: 'Corrigir a reconexão do relay', situation: 'done', situationText: 'Reconexão corrigida', updated: now - 6 * MIN, finished: now - 6 * MIN, answered: now - 6 * MIN, model: 'claude-opus-5-6', effort: 'high', mode: 'acceptEdits', pinned: true,
        cwd: '/home/demo/dev/project-otg', subagentsCount: 2, progress: progressOf(relayTodos), card: uid(7), cardRef: ref(7, 'Reconexão sem perder mensagens'),
        tests: tests('passed', now - 8 * MIN, { total: 23, passed: 23, failed: 0, skipped: 0, summary: '23 de 23 testes passaram.', command: 'node --test test/relay.test.ts', startedAt: now - 8 * MIN - 7100, durationMs: 7100 }) }),
      S({ id: 's-perm', project: 'p-loja', agent: 'claude', title: 'Migrar o cadastro de lojas', situation: 'permission', situationText: 'Permissão: bun run migrate --database teste', updated: now - 2 * MIN, model: 'claude-sonnet-5-6', cwd: '/home/demo/dev/lojamodelo',
        activity: { phase: 'thinking', label: '', since: now - 2 * MIN }, progress: progressOf(storeTodos), card: uid(6), cardRef: ref(6, 'Migrar o cadastro de lojas') }),
      S({ id: 's-perg', project: 'p-api', agent: 'codex', title: 'Escolher o formato dos relatórios', situation: 'question', situationText: 'Pergunta: Formato do relatório?', updated: now - 5 * MIN, activity: { phase: 'thinking', label: '', since: now - 5 * MIN }, titleBy: 'ai', cardRef: ref(18, 'Escolher o formato dos relatórios') }),
      S({ id: 's-fila', parent: 's-relay', subagentsCount: 2, project: 'p-otg', agent: 'claude', title: 'Fila de mensagens editável', situation: 'working', situationText: 'Executando bun test', updated: now - 30_000, situationAt: now - 9 * MIN, model: 'claude-opus-5-6', effort: 'high', mode: 'acceptEdits', cwd: '/home/demo/dev/project-otg',
        activity: { phase: 'tool', label: 'Comando: bun test', since: now - 20_000 }, progress: progressOf(queueTodos), tests: tests('running', now - 20_000, { startedAt: now - 20_000 }), card: uid(5), cardRef: ref(5, 'Fila de mensagens editável') }),
      S({ id: 's-direta', project: 'p-loja', agent: 'claude', title: 'Tema escuro nos gráficos do painel', titleBy: 'ai', situation: 'done', situationText: 'Os gráficos agora seguem o tema escuro.', updated: now - 18 * MIN, finished: now - 18 * MIN, answered: now - 18 * MIN, model: 'claude-opus-5-6',
        cwd: '/home/demo/dev/lojamodelo', progress: progressOf(themeTodos), cardRef: ref(10, 'Tema escuro nos gráficos do painel'), tests: tests('passed', now - 20 * MIN, { total: 64, passed: 64, failed: 0, skipped: 0, summary: '64 de 64 testes passaram.', durationMs: 18_400 }) }),
      S({ id: 's-limite', project: 'p-api', agent: 'codex', title: 'Trocar o robô de preços por filas', situation: 'blocked', situationText: 'Limite de uso até 18:00', reason: 'Limite de uso até 18:00', updated: now - 35 * MIN, finished: now - 35 * MIN }),
      S({ id: 's-parada', project: 'p-loja', agent: 'antigravity', title: 'Cache das imagens de produto', situation: 'interrupted', situationText: 'Você interrompeu a IA.', reason: 'Você interrompeu a IA.', stoppedBy: 'user', updated: now - 50 * MIN, finished: now - 50 * MIN, answered: now - 52 * MIN,
        progress: progressOf(cacheTodos) }),
      S({ id: 's-longa', project: 'p-api', agent: 'claude', title: 'Conversa longa sobre os robôs de preço', situation: 'done', situationText: 'Resposta antiga 70, com um pouco de texto para ocupar a tela.', updated: now - 26 * 60 * MIN, finished: now - 26 * 60 * MIN, answered: now - 26 * 60 * MIN }),
      S({ id: 's-erro', project: 'p-api', agent: 'antigravity', title: 'Atualizar dependências', situation: 'error', situationText: 'O agente foi fechado no meio do trabalho.', reason: 'O agente foi fechado no meio do trabalho.', updated: now - 3 * 60 * MIN, finished: now - 3 * 60 * MIN,
        tests: tests('failed', now - 3 * 60 * MIN, { total: 131, passed: 127, failed: 4, skipped: 0, failures, summary: '4 de 131 testes falharam.', durationMs: 52_000 }) }),
      S({ id: 's-hist', project: 'p-otg', agent: 'claude', title: 'Estudo do onboarding no Termux', status: 'histórico local', state: 'idle', external: true, situation: 'idle', situationText: labelOf('idle'), updated: now - 50 * 60 * MIN, used: { model: 'claude-haiku-4-5', label: null, effort: null, at: now - 50 * 60 * MIN } }),
      ...Array.from({ length: 24 }, (_, i) => S({ id: 's-antiga-' + i, project: ['p-otg', 'p-loja', 'p-api'][i % 3], agent: ['claude', 'antigravity', 'codex'][i % 3], title: 'Tarefa antiga número ' + (i + 1), ...(i === 2 ? { openAt: { tty: 'pts/3' } } : {}), ...(i === 1 ? { check: { state: 'pending', items: ['Sem commit em lojamodelo: frete.ts, carrinho.tsx.', 'Nenhum deploy foi visto depois da última mudança.'], at: now - 4 * MIN } } : {}), situation: 'done', situationText: 'Terminou.',
        updated: now - (3 + i) * 24 * 60 * MIN, finished: now - (3 + i) * 24 * 60 * MIN, answered: now - (3 + i) * 24 * 60 * MIN })),
    ],
    branches: { 's-relay': 'fix/relay', 's-perm': 'main', 's-fila': 'otg/5-fila', 's-direta': 'main' },
    subagents: { 's-fila': [
      { id: 'f1', role: 'Testar a fila no celular', status: 'running', model: 'claude-haiku-5-5', summary: 'Comando: bun test fila', startedAt: now - 3 * MIN, actions: 3 },
      { id: 'f2', role: 'Conferir os textos', status: 'done', model: 'claude-haiku-5-5', summary: 'Os textos estão certos.', startedAt: now - 6 * MIN, endedAt: now - 4 * MIN, actions: 1 },
    ], 's-relay': [
      { id: 'a2', role: 'Medir a reconexão em rede lenta', status: 'running', model: 'claude-haiku-5-5', summary: 'Comando: bun test rede-lenta', startedAt: now - 2 * MIN, actions: 2 },
      { id: 'a1', role: 'Revisor de testes', status: 'done', model: 'claude-sonnet-5-6', summary: 'Conferi os testes de queda de conexão.', startedAt: now - 9 * MIN, endedAt: now - 7 * MIN, actions: 1 },
    ] },
    agentTalks: {
      a1: [{ sequence: 1, role: 'user', text: 'Revise os testes de queda de conexão.', at: now - 9 * MIN }, { sequence: 2, role: 'tool', text: 'bun test queda', at: now - 8 * MIN, tool: { id: 'x1', name: 'Bash', kind: 'command', title: 'bun test queda', input: 'bun test queda', output: '8 testes passaram', state: 'done', startedAt: now - 8 * MIN, endedAt: now - 7.5 * MIN } }, { sequence: 3, role: 'assistant', text: 'Conferi os testes de queda de conexão. **Os 8 passam.**', at: now - 7 * MIN }],
      a2: [{ sequence: 1, role: 'user', text: 'Meça quanto a reconexão demora numa rede lenta.', at: now - 2 * MIN }, { sequence: 2, role: 'tool', text: 'bun test rede-lenta', at: now - MIN, tool: { id: 'x2', name: 'Bash', kind: 'command', title: 'bun test rede-lenta', input: 'bun test rede-lenta', state: 'running', startedAt: now - MIN } }],
    },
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
      's-fila': [
        { sequence: 1, role: 'user', text: 'Deixe editar e reordenar as mensagens que estão na fila.', at: now - 9 * MIN },
        { sequence: 2, role: 'tool', text: '', at: now - 8 * MIN, tool: { id: 'f0', name: 'TodoWrite', kind: 'plan', title: 'Plano', state: 'done', startedAt: now - 8 * MIN, endedAt: now - 8 * MIN, todos: queueTodos } },
        { sequence: 3, role: 'assistant', text: 'A fila já aceita editar e mover. Vou rodar a suíte inteira antes de abrir o PR.', at: now - MIN },
        { sequence: 4, role: 'tool', text: '', at: now - 20_000, tool: { id: 'f1', name: 'Bash', kind: 'command', title: 'bun test', input: 'bun test', state: 'running', startedAt: now - 20_000 } },
      ],
      's-direta': [
        { sequence: 1, role: 'user', text: 'Os gráficos do painel ficam brancos no tema escuro. Arrume e me mostre como ficou.', at: now - 31 * MIN },
        { sequence: 2, role: 'tool', text: '', at: now - 30 * MIN, tool: { id: 'd0', name: 'TodoWrite', kind: 'plan', title: 'Plano', state: 'done', startedAt: now - 30 * MIN, endedAt: now - 30 * MIN, todos: themeTodos } },
        { sequence: 3, role: 'tool', text: '', at: now - 21 * MIN, tool: { id: 'd1', name: 'Bash', kind: 'command', title: 'bun test', input: 'bun test', output: ' 64 pass\n 0 fail\nRan 64 tests across 9 files. [18.4s]', state: 'done', startedAt: now - 21 * MIN, endedAt: now - 20 * MIN } },
        { sequence: 4, role: 'tool', text: '', at: now - 19 * MIN, tool: { id: 'd2', name: 'Captura de tela', kind: 'other', title: 'Captura de tela', output: '[imagem]', state: 'done', startedAt: now - 19 * MIN, endedAt: now - 19 * MIN }, attachments: [attachment(wide!), attachment(tall!)] },
        { sequence: 5, role: 'assistant', text: 'Os gráficos agora seguem o tema escuro.\n\nTroquei as cores fixas pelos tokens do tema e conferi o contraste. Os dois prints acima mostram o painel no computador e no celular.', at: now - 18 * MIN },
      ],
      's-limite': [{ sequence: 1, role: 'user', text: 'Troque o robô de preços por uma fila de trabalhos.', at: now - 40 * MIN }, { sequence: 2, role: 'system', text: 'Limite de uso até 18:00', at: now - 35 * MIN }],
      's-parada': [
        { sequence: 1, role: 'user', text: 'Guarde as imagens de produto no aparelho para abrir sem rede.', at: now - 58 * MIN },
        { sequence: 2, role: 'tool', text: '', at: now - 56 * MIN, tool: { id: 'c0', name: 'TodoWrite', kind: 'plan', title: 'Plano', state: 'done', startedAt: now - 56 * MIN, endedAt: now - 56 * MIN, todos: cacheTodos } },
        { sequence: 3, role: 'assistant', text: 'Comecei pelo cache em disco.', at: now - 52 * MIN }, { sequence: 4, role: 'system', text: 'Você interrompeu a IA.', at: now - 50 * MIN },
      ],
      's-erro': [{ sequence: 1, role: 'user', text: 'Atualize as dependências e rode os testes.', at: now - 3 * 60 * MIN - 6 * MIN },
        { sequence: 2, role: 'tool', text: '', at: now - 3 * 60 * MIN - MIN, tool: { id: 'e1', name: 'Bash', kind: 'command', title: 'bun test', input: 'bun test', output: ' 127 pass\n 4 fail\nRan 131 tests across 18 files. [52s]', state: 'error', startedAt: now - 3 * 60 * MIN - 2 * MIN, endedAt: now - 3 * 60 * MIN - MIN } },
        { sequence: 3, role: 'system', text: 'O agente foi fechado no meio do trabalho.', at: now - 3 * 60 * MIN }],
      's-longa': longChat(now), 's-hist': [{ sequence: 1, role: 'user', text: 'Como o Termux instala o host?', at: now - 50 * 60 * MIN }, { sequence: 2, role: 'assistant', text: 'Pelo install.sh, com um código de uso único.', at: now - 50 * 60 * MIN }],
    },
    usage: { 's-relay': { contextTokens: 420_000, contextWindow: 1_000_000, inputTokens: 4_120_000, cacheReadTokens: 3_910_000, cacheWriteTokens: 190_000, outputTokens: 18_300, costUsd: 1.84 }, 's-fila': { contextTokens: 61_000, contextWindow: 1_000_000, inputTokens: 98_000, cacheReadTokens: 80_000, cacheWriteTokens: 17_000, outputTokens: 7200, costUsd: 0.92 },
      's-hist': { contextTokens: 38_000, contextWindow: 200_000, inputTokens: 210_000, cacheReadTokens: 170_000, cacheWriteTokens: 39_000, outputTokens: 4100 } },
    todos: { 's-relay': relayTodos, 's-fila': queueTodos, 's-perm': storeTodos, 's-parada': cacheTodos, 's-direta': themeTodos },
    ...machineFacts(id, now),
    pending: [
      { id: 'pd-1', session: 's-perm', kind: 'permission', title: 'Claude quer usar Bash', tool: 'Bash', summary: 'bun run migrate --database teste', detail: 'bun run migrate --database teste\n\nPasta: /home/demo/dev/lojamodelo', expiry: now + 25 * MIN, options: [{ id: 'allow', label: 'Permitir desta vez', kind: 'once' }, { id: 'allow_session', label: 'Permitir nesta conversa', kind: 'session' }, { id: 'deny', label: 'Negar', kind: 'deny' }] },
      { id: 'pd-2', session: 's-perg', kind: 'question', title: 'Formato do relatório?', expiry: now + 40 * MIN, questions: [{ question: 'Formato do relatório?', header: 'Exportação', options: [{ label: 'CSV', description: 'Abre em qualquer planilha' }, { label: 'PDF', description: 'Pronto para imprimir' }] }] },
    ],
  }
}

const DOING: Record<string, string> = { preparing: 'Preparando a pasta', coding: 'Em andamento', testing: 'Rodando os testes', opening_pr: 'Abrindo o PR', reviewing: 'Revisando a mudança', merging: 'Fazendo o merge', publishing: 'Publicando', checking: 'Conferindo o endereço' }
/** Como um card em A fazer começa: agora, na vez dele, ou só quando alguém liberar. */
export const releaseOf = (card: Row, project: Row): CardRelease => card.column !== 'todo' ? null : card.released || card.stage === 'queued' ? 'now' : card.queued || project.autoStart ? 'turn' : null
/**
 * O estado de um card a partir dos fatos dele, com as mesmas regras do relay (situationOf em src/kanban/domain.ts).
 * Fatos que só o simulador guarda: signal (o que a conversa de um card de sessão disse), lease ('live' com IA trabalhando, 'lost' quando a máquina sumiu), released e queued. before é o card que vem antes, como a tela o recebe.
 */
export function situationOf(card: Row, project: Row, context: { paused: boolean; reason?: string | null; seen(host: string): boolean }, before: Row | null = null): { situation: Situation; text: string } {
  const is = (situation: Situation, text?: string | null) => ({ situation, text: text || labelOf(situation) })
  const away = 'A máquina não responde agora.'
  if (card.column === 'delivered') return is('delivered', card.deployment?.healthy ? 'No ar e respondendo.' : null)
  if (card.origin === 'session') {
    if (card.column === 'ready') return is('done', card.signal?.text)
    if (card.signal?.situation === 'done' && card.check) return card.check.state === 'checking' ? is('working', 'Conferindo se terminou mesmo') : is('blocked', card.check.items.join(' '))
    if (!context.seen(card.session.host) && ['working', 'question', 'permission'].includes(card.signal?.situation ?? 'working')) return is('offline', away)
    return is(card.signal?.situation ?? 'working', card.signal?.text)
  }
  if (card.flag === 'failed') return is('error', card.flagReason)
  if (card.flag === 'paused') return is(card.hold === 'interrupted' ? 'interrupted' : 'paused', card.flagReason)
  if (card.flag && card.lease === 'lost') return is('offline', away)
  if (card.flag) return is(card.hold === 'question' ? 'question' : card.hold === 'pending' ? 'permission' : 'blocked', card.flagReason)
  if (card.column === 'ideas') return is('idle', 'Ainda é uma ideia.')
  const stopped = context.paused ? 'Parada geral' + (context.reason ? ': ' + context.reason : '.') : !project.enabled ? project.pausedReason ?? 'A automação deste projeto está desligada.' : null
  const queued = (text: string) => stopped ? is('paused', stopped) : is('queued', context.seen(project.host) ? text : 'Na fila. ' + away)
  if (card.column === 'todo') {
    if (!releaseOf(card, project)) return is('idle', 'Espera você liberar.')
    const ahead = before as CardBefore | null
    return holdsNext(ahead) && !stopped ? is('queued', waitText(ahead!).replace('{{number}}', String(ahead!.number))) : queued('Na fila para programar.')
  }
  if (card.stage === 'waiting_review') return card.automation.review || card.column === 'review' ? queued('Na fila para a review.') : is('review', 'Pronto para sua review.')
  if (card.stage === 'waiting_publish') return card.automation.publish ? queued('Na fila para publicar.') : is('publish', 'Mesclado. Falta publicar.')
  if (card.lease === 'live') return is('working', (['coding', 'reviewing'].includes(card.stage) && card.doing) || DOING[card.stage])
  if (card.lease === 'lost' || (!stopped && !context.seen(project.host))) return is('offline', away)
  return queued('Esperando vaga para continuar.')
}

const STAGE_PERCENT: Record<string, number> = { preparing: 3, coding: 5, testing: 60, opening_pr: 70, waiting_review: 73, reviewing: 80, merging: 88, waiting_publish: 94, publishing: 96, checking: 98 }
const STAGE_LABEL: Record<string, string> = { ...DOING, waiting_review: 'Esperando review', waiting_publish: 'Esperando publicação', done: 'Concluído' }
/** Um card com todos os campos que o relay manda. O que não vier em change nasce como uma ideia nova do projeto. */
export function cardRow(project: Row, number: number, now: number, change: Row): Row {
  const row: Row = { id: uid(number), number, version: 1, title: '', spec: '', acceptance: [], priority: 'normal', column: 'ideas', stage: 'idle', flag: null, flagReason: null, hold: null, position: number,
    project: { id: project.id, name: project.name, repo: project.repo, host: project.host, path: project.path }, coder: project.coder, reviewer: project.reviewer, automation: { review: project.autoReview, publish: project.autoPublish },
    inherits: { coder: true, reviewer: true, review: true, publish: true }, attempt: 0, maxAttempts: project.maxAttempts, session: null, reviewSession: null, origin: 'board', titleBy: 'user', environment: 'main', situationAt: now, stoppedBy: null,
    retryAt: null, branch: null, worktree: null, pr: null, tests: null, review: null, deployment: null, docs: null, check: null, source: null, edited: false, url: project.url, costUsd: null, createdAt: now, updatedAt: now, ...change }
  const percent = row.column === 'delivered' ? 100 : ['ideas', 'todo'].includes(row.column) ? 0 : STAGE_PERCENT[row.stage] ?? 0
  row.progress ??= { percent, done: row.acceptance.filter((item: Row) => item.done).length, total: row.acceptance.length, label: row.column === 'delivered' ? 'Concluído' : STAGE_LABEL[row.stage] ?? '' }
  return row
}

export function boardData(now = Date.now()): Row {
  const opus = { agent: 'claude', model: 'claude-opus-5-6', effort: 'high' }, reviewer = { agent: 'claude', model: 'claude-opus-5-5', effort: 'medium' }
  const base = { available: true, pausedReason: null, targetBranch: 'main', testCommand: 'bun test', deployCommand: null, autoStart: false, autoReview: false, autoPublish: false, coder: opus, reviewer, agents: {}, maxAttempts: 3, maxMinutes: 60, budgetUsd: null,
    dev: { enabled: false, branch: 'dev', deployCommand: null, url: null }, detectedTestCommand: 'bun test', urlDetected: false, failures: 0, docs: 'card' }
  const projects = [
    { id: uid(901), name: 'project-otg', repo: 'exemplo/project-otg', host: 'casa', path: '/home/demo/dev/project-otg', enabled: true, url: 'https://otg.exemplo.com.br/', ...base },
    // Com ambiente de dev ligado: os cards novos nascem e fazem merge na branch dev.
    { id: uid(902), name: 'lojamodelo', repo: 'exemplo/lojamodelo', host: 'casa', path: '/home/demo/dev/lojamodelo', enabled: true, ...base, autoStart: true, url: 'https://lojamodelo.exemplo.com.br/', urlDetected: true, failures: 1,
      dev: { enabled: true, branch: 'dev', deployCommand: 'bun run deploy:dev', url: 'https://dev.lojamodelo.exemplo.com.br/' } },
    { id: uid(903), name: 'site', repo: 'exemplo/site', host: 'notebook', path: '/home/demo/site', enabled: false, url: null, ...base },
    { id: uid(904), name: 'Robô de backup', repo: 'exemplo/backup', host: 'termux', path: '/data/data/com.termux/files/home/backup', enabled: true, url: null, ...base },
    // Entrou sozinho no quadro quando uma conversa deste projeto ganhou card.
    { id: uid(905), name: 'API de preços', repo: 'gitlab.com/exemplo/loja/precos', host: 'casa', path: '/home/demo/dev/precos', enabled: false, url: null, ...base },
  ]
  let number = 0
  const card = (project: number, column: string, stage: string, title: string, extra: Row = {}) => cardRow(projects[project]!, ++number, now, { column, stage, title, createdAt: now - 48 * 60 * MIN, updatedAt: now - number * 7 * MIN, situationAt: now - number * 7 * MIN, ...extra })
  const pr = (n: number, state = 'open') => ({ number: n, url: 'https://github.com/exemplo/project-otg/pull/' + n, state })
  const engine = (state: 'running' | 'passed' | 'failed', at: number, change: Row) => tests(state, at, { source: 'engine', ...change })
  const passed = (total: number, summary: string, at: number) => engine('passed', at, { total, passed: total, failed: 0, skipped: 0, summary })
  const fromSession = (host: string, id: string, signal: Row) => ({ origin: 'session', titleBy: 'ai', session: { host, id }, signal, inherits: { coder: false, reviewer: true, review: true, publish: true }, edited: true })
  const cards = [
    card(0, 'ideas', 'idle', 'Resumo diário por voz no relógio', { priority: 'low' }),
    card(1, 'ideas', 'idle', 'Comparar preços por bairro', { source: { kind: 'issue', title: 'Comparar preços por bairro', url: 'https://github.com/exemplo/lojamodelo/issues/2', repo: 'exemplo/lojamodelo', number: 2, author: 'ana-exemplo', board: { title: 'Roteiro', url: 'https://github.com/users/exemplo/projects/1' } } }),
    card(0, 'todo', 'idle', 'Exportar uma conversa em Markdown', { priority: 'high', spec: 'Adicionar **Exportar** no menu da conversa.\n\n- inclui ferramentas recolhidas\n- não inclui anexos', acceptance: [{ text: 'Baixa um arquivo .md com o título da conversa', done: false }, { text: 'Funciona no celular', done: false }] }),
    card(1, 'todo', 'queued', 'Aviso quando um preço cai', { environment: 'dev' }),
    card(0, 'coding', 'testing', 'Fila de mensagens editável', { session: { host: 'casa', id: 's-fila' }, lease: 'live', branch: 'otg/5-fila', worktree: '/home/demo/.otg/cards/5', attempt: 1, costUsd: 0.92, tests: engine('running', now - 20_000, { startedAt: now - 20_000 }),
      progress: { percent: 60, done: 2, total: 4, label: 'Rodando os testes' } }),
    card(1, 'coding', 'coding', 'Migrar o cadastro de lojas', { flag: 'needs_you', flagReason: 'A IA pede permissão: bun run migrate --database teste', hold: 'pending', lease: 'live', session: { host: 'casa', id: 's-perm' }, branch: 'otg/6-lojas', attempt: 2, costUsd: 1.1,
      // O resultado que ficou da tentativa 1: a de agora ainda não rodou os testes.
      tests: { ...engine('failed', now - 50 * MIN, { total: 96, passed: 94, failed: 2, skipped: 0, failures: ['lojas > migra o endereço', 'lojas > mantém o CNPJ'], summary: '2 de 96 testes falharam.', durationMs: 31_000 }), previous: true },
      environment: 'dev', progress: { percent: 22, done: 1, total: 3, label: 'Corrigindo os testes, tentativa 2 de 3' } }),
    card(0, 'ready', 'waiting_review', 'Reconexão sem perder mensagens', { session: { host: 'casa', id: 's-relay' }, branch: 'otg/7-reconexao', docs: { state: 'updated', files: ['docs/reconexao.md', 'docs/ia/relay.md'] }, pr: pr(41), tests: passed(128, '128 testes passaram em 41 s', now - 40 * MIN), attempt: 1, costUsd: 1.84,
      spec: 'O celular perde a conversa quando a rede cai no meio de uma resposta.\n\nO relay deve entregar de novo tudo o que a máquina não confirmou.', acceptance: [{ text: 'Nenhuma mensagem some depois de uma queda', done: true }, { text: 'Reconecta em menos de 2 s', done: true }] }),
    card(1, 'review', 'waiting_publish', 'Busca de lojas por nome', { pr: pr(17, 'merged'), tests: passed(64, '64 testes passaram', now - 2 * 60 * MIN), review: { state: 'approved', summary: 'Simples e bem testado.' }, docs: { state: 'missing' }, branch: 'otg/8-busca', costUsd: 0.7, environment: 'dev' }),
    card(0, 'delivered', 'done', 'Instalador de uma linha', { pr: pr(38, 'merged'), tests: passed(212, '212 testes passaram em 58 s', now - 5 * 60 * MIN), review: { state: 'approved' }, deployment: { state: 'published', url: 'https://otg.exemplo.com.br/', sha: '89f3e42aa', healthy: true, checkedAt: now - 30 * MIN }, costUsd: 2.4 }),
    // Daqui para baixo: o que entrou no v2.1. Um card criado sozinho de uma conversa, e cada estado que faltava no quadro.
    card(1, 'ready', 'waiting_review', 'Tema escuro nos gráficos do painel', { ...fromSession('casa', 's-direta', { situation: 'done', text: 'Os gráficos agora seguem o tema escuro.' }), costUsd: 0.64, check: { state: 'complete', items: [], at: now - 19 * MIN }, tests: tests('passed', now - 20 * MIN, { total: 64, passed: 64, failed: 0, skipped: 0, summary: '64 de 64 testes passaram.', durationMs: 18_400 }),
      progress: { percent: 95, done: 4, total: 4, label: 'Falta você concluir' } }),
    card(1, 'coding', 'testing', 'Exportar relatórios em PDF', { flag: 'failed', flagReason: '4 de 131 testes falharam (código 1). Limite de 3 tentativas atingido.', hold: null, branch: 'otg/11-pdf', attempt: 3, costUsd: 3.1, environment: 'dev',
      tests: engine('failed', now - 3 * 60 * MIN, { total: 131, passed: 127, failed: 4, skipped: 0, failures: ['precos > arredonda centavos', 'precos > moeda sem símbolo', 'robos > respeita o intervalo', 'robos > tenta de novo depois de 429'], summary: '4 de 131 testes falharam.', durationMs: 52_000 }),
      progress: { percent: 60, done: 1, total: 2, label: 'Corrigindo os testes, tentativa 3 de 3' }, acceptance: [{ text: 'Baixa um PDF com os preços do mês', done: true }, { text: 'Os testes passam', done: false }] }),
    card(0, 'coding', 'coding', 'Avisar no relógio quando a IA terminar', { flag: 'needs_you', flagReason: 'Limite de uso até 18:00', hold: 'limit', branch: 'otg/12-relogio', attempt: 1, costUsd: 0.4, retryAt: now + 95 * MIN, progress: { percent: 31, done: 2, total: 5, label: 'Em andamento' } }),
    card(1, 'coding', 'coding', 'Cache das imagens de produto', { flag: 'paused', flagReason: 'Você interrompeu a IA.', hold: 'interrupted', stoppedBy: 'user', session: { host: 'casa', id: 's-parada' }, branch: 'otg/13-cache', attempt: 1, costUsd: 0.3, environment: 'dev',
      progress: { percent: 24, done: 1, total: 4, label: 'Em andamento' } }),
    card(3, 'coding', 'coding', 'Backup diário das conversas', { lease: 'lost', branch: 'otg/14-backup', attempt: 1, costUsd: 0.1, progress: { percent: 12, done: 0, total: 0, label: 'Em andamento' } }),
    card(0, 'coding', 'coding', 'Atalhos de teclado no quadro', { flag: 'paused', flagReason: 'Pausado por você.', hold: 'paused', branch: 'otg/15-atalhos', attempt: 1, costUsd: 0.2, progress: { percent: 18, done: 1, total: 4, label: 'Em andamento' } }),
    card(2, 'coding', 'coding', 'Trocar a galeria da página inicial', { ...fromSession('notebook', 's-site', { situation: 'working', text: 'Executando bun run build' }), coder: { agent: 'antigravity', model: 'neon', effort: null }, costUsd: null, progress: { percent: 30, done: 1, total: 5, label: 'Montar a grade' } }),
    card(1, 'review', 'reviewing', 'Cupom de primeira compra', { lease: 'live', doing: 'Lendo o diff do PR', environment: 'dev', pr: pr(19), branch: 'otg/17-cupom', reviewSession: { host: 'casa', id: 's-antiga-0' }, attempt: 1, costUsd: 1.3, automation: { review: true, publish: false },
      tests: passed(66, '66 testes passaram em 19 s', now - 12 * MIN), acceptance: [{ text: 'O cupom vale só na primeira compra', done: true }] }),
    card(4, 'coding', 'coding', 'Escolher o formato dos relatórios', { pr: { number: 12, url: 'https://gitlab.com/exemplo/loja/precos/-/merge_requests/12', state: 'open' }, ...fromSession('casa', 's-perg', { situation: 'question', text: 'Pergunta: Formato do relatório?' }), coder: { agent: 'codex', model: null, effort: null }, progress: { percent: null, done: 0, total: 0, label: '' } }),
    // A IA disse que terminou, e a conferência achou o que ela deixou para trás.
    card(1, 'coding', 'coding', 'Corrigir o frete grátis no carrinho', { ...fromSession('casa', 's-antiga-1', { situation: 'done', text: 'Pronto, corrigido!' }), flag: 'needs_you', flagReason: 'Sem commit em lojamodelo: frete.ts, carrinho.tsx. Nenhum deploy foi visto depois da última mudança.', hold: 'other', costUsd: 0.31,
      check: { state: 'pending', items: ['Sem commit em lojamodelo: frete.ts, carrinho.tsx.', 'Nenhum deploy foi visto depois da última mudança.'], at: now - 4 * MIN }, progress: { percent: 90, done: 3, total: 3, label: 'Falta terminar' } }),
  ]
  const [, , first, second, gallery] = pictures()
  const image = (picture: Picture) => ({ id: picture.id, mime: picture.mime, width: picture.width, height: picture.height, caption: picture.caption })
  const events: Record<string, Row[]> = {}
  const add = (n: number, list: [string, string, string, boolean, (string | Picture[])?][]) => {
    events[uid(n)] = list.map(([author, kind, text, important, more], i) => ({ seq: n * 100 + i, card: uid(n), author, kind, text, important, at: now - (list.length - i) * 11 * MIN, ...(typeof more === 'string' ? { url: more } : more ? { images: more.map(image) } : {}) }))
  }
  add(7, [['system', 'state', 'Programação iniciada em casa.', false], ['coder', 'plan', 'Vou confirmar cada entrega e devolver à fila o que faltou.', true], ['coder', 'decision', 'Mantive o formato antigo para os apps que ainda não atualizaram.', true], ['system', 'tests', '128 testes passaram em 41 s.', false], ['coder', 'pr', 'PR aberto com o resumo das mudanças.', true, 'https://github.com/exemplo/project-otg/pull/41']])
  add(6, [['coder', 'blocker', 'Preciso de permissão para rodar a migration no banco de testes.', true]])
  add(9, [['reviewer', 'review', 'Aprovado.', true], ['system', 'publish', 'No ar e respondendo.', true, 'https://otg.exemplo.com.br/']])
  add(10, [['system', 'state', 'Card criado da conversa.', false], ['coder', 'plan', 'Trocar as cores fixas dos gráficos pelos tokens do tema.', true], ['system', 'tests', '64 de 64 testes passaram.', false], ['coder', 'evidence', first!.caption, false, [first!]], ['coder', 'evidence', second!.caption, false, [second!]], ['system', 'state', 'A IA terminou. Falta você concluir.', true]])
  add(11, [['system', 'tests', '4 de 131 testes falharam.', false], ['system', 'blocker', '4 de 131 testes falharam (código 1). Limite de 3 tentativas atingido.', true]])
  add(12, [['system', 'blocker', 'Limite de uso até 18:00', true]])
  add(13, [['user', 'state', 'Você interrompeu a IA.', true]])
  add(16, [['system', 'state', 'Card criado da conversa.', false], ['coder', 'evidence', gallery!.caption, false, [gallery!]]])
  add(18, [['system', 'state', 'Card criado da conversa.', false], ['coder', 'blocker', 'Pergunta: Formato do relatório?', true]])
  const evidence = new Map([[first!, uid(10)], [second!, uid(10)], [gallery!, uid(16)]].map(([picture, owner]) => [(picture as Picture).id, { ...(picture as Picture), card: owner as string }]))
  return { cards, projects, events, evidence, controls: { paused: false, reason: null, running: 3, perHost: 2 } }
}
