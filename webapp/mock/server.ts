// Servidor simulado do contrato v2.1: relay, dois PCs ligados, um desligado e o Kanban. Só para desenvolvimento e testes.
// Os campos seguem docs/contrato-v2.md; mock/contract.test.ts compara as respostas daqui com as do servidor de src/.
import { join, normalize } from 'node:path'
import { boardData, cardRow, legacy, machineData, PASSWORD, pictures, progressOf, sessionRow, situationOf, tests, type Row, type Situation } from './data'
import { pictureSize } from './png'

// --dist serve o build com a CSP do servidor; OTG_MOCK_DIST troca a pasta (a página de componentes de e2e/base).
const DIST = process.argv.includes('--dist')
const PORT = Number(process.env.OTG_MOCK_PORT ?? 4871)
const STEP = Number(process.env.OTG_MOCK_STEP ?? 45)
const CHUNK = 1024 * 1024
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
class Fail extends Error { status: number; extra: Row; constructor(status: number, message: string, extra: Row = {}) { super(message); this.status = status; this.extra = extra } }

class Hub {
  epoch: string = crypto.randomUUID()
  seq = 0
  items: Row[] = []
  readers = new Set<{ send(item: Row): void; close(): void }>()
  publish(type: string, data: Row) {
    const item = { ...data, seq: ++this.seq, type, at: Date.now() }
    this.items.push(item)
    if (this.items.length > 1000) this.items.shift()
    for (const reader of [...this.readers]) reader.send(item)
  }
  /** Valor do instante (card.live): vai sem id, não move o cursor de quem lê e não fica guardado. */
  pass(type: string, data: Row) { for (const reader of [...this.readers]) reader.send({ ...data, type }) }
  drop() { for (const reader of [...this.readers]) reader.close() }
  stream(url: URL, signal: AbortSignal, visible: (item: Row) => boolean = () => true) {
    const encoder = new TextEncoder()
    const after = Number(url.searchParams.get('after')), epoch = url.searchParams.get('epoch')
    let cleanup = () => {}
    const body = new ReadableStream<Uint8Array>({
      start: controller => {
        const write = (data: Row, seq?: number) => { try { controller.enqueue(encoder.encode((seq ? 'id: ' + seq + '\n' : '') + 'data: ' + JSON.stringify(data) + '\n\n')) } catch { cleanup() } }
        const reader = { send: (item: Row) => { if (visible(item)) write(item, item.seq) }, close: () => { cleanup(); try { controller.close() } catch { /* Já fechado. */ } } }
        const ping = setInterval(() => { try { controller.enqueue(encoder.encode(': ping\n\n')) } catch { cleanup() } }, 5000)
        cleanup = () => { clearInterval(ping); this.readers.delete(reader) }
        write({ type: 'hello', epoch: this.epoch, seq: this.seq })
        const first = this.items[0]?.seq ?? this.seq + 1
        if (epoch === this.epoch && after >= first - 1) for (const item of this.items) { if (item.seq > after) reader.send(item) }
        else if (epoch) write({ type: 'reset' })
        this.readers.add(reader)
        signal.addEventListener('abort', () => cleanup())
      },
      cancel: () => cleanup(),
    })
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } })
  }
}

interface Pc { id: string; online: boolean; hub: Hub; data: Row; queue: Map<string, Row[]>; stops: Map<string, AbortController>; files: Map<string, string>; terms: Map<string, Row>; devices: Row[]; git: Row[]; runtime: Row; dns: Row }
let pcs = new Map<string, Pc>()
let board: Row = {}
let boardHub = new Hub()
let kanbanOff = false
let slowParts = 0
let failParts = 0
const uploads = new Map<string, Row>()
const replies = new Map<string, { status: number; body: Row }>()
const tokens = new Set<string>()
const elevated = new Set<string>()
let github: Row = {}
let log: Row[] = []
const SPEECH = 'Rode os testes e me avise quando terminar.'
let speech = SPEECH

function makePc(id: string, online = true): Pc {
  return {
    id, online, hub: new Hub(), data: machineData(id), queue: new Map(), stops: new Map(), terms: new Map(),
    files: new Map([['README.md', '# Projeto de exemplo\n\nArquivo do servidor simulado.\n'], ['src/relay.ts', 'export const timeout = 12_000\n'], ['src/host.ts', 'export const host = true\n'], ['docs/contrato.md', '# Contrato\n']]),
    devices: [{ id: 'd'.repeat(64), name: 'Celular S23', terminal: false }, { id: 'e'.repeat(64), name: 'Relógio', terminal: false }],
    git: [{ path: 'src/relay.ts', index: '.', worktree: 'M', added: 5, removed: 2 }, { path: 'test/relay.test.ts', index: 'M', worktree: '.', added: 24, removed: 0 }, { path: 'notas.txt', index: '?', worktree: '?', added: 0, removed: 0 }],
    runtime: {
      servers: [{ port: 5173, kind: 'frontend', address: '127.0.0.1', process: 'bun', projectName: 'Project OTG', projectId: 'p-otg', command: 'bun run dev --host 127.0.0.1', pid: 4242 }, { port: 5432, kind: 'database', address: '127.0.0.1', process: 'postgres', command: 'postgres -D /var/lib/postgres/data', pid: 811 }],
      containers: [{ id: 'c1', name: 'caddy', image: 'caddy:2', state: 'running', status: 'Up 3 days', ports: '80, 443' }, { id: 'c2', name: 'pratofeito-db', image: 'postgres:18', state: 'exited', status: 'Exited (0)' }],
      tunnels: [], managed: [], tunnelConfigured: true, devProxy: { available: true },
    },
    dns: { lanIp: '192.168.0.10', devProxyAvailable: true, avahiAvailable: true, configured: ['hostingerToken'], defaultTargetIp: '203.0.113.10', localRoutes: [], mdnsRoutes: [] },
  }
}
function reset() {
  for (const pc of pcs.values()) { for (const stop of pc.stops.values()) stop.abort(); pc.hub.drop() }
  boardHub.drop()
  pcs = new Map([['casa', makePc('casa')], ['notebook', makePc('notebook')], ['termux', makePc('termux', false)]])
  board = boardData(); boardHub = new Hub(); kanbanOff = false; slowParts = 0; failParts = 0
  uploads.clear(); replies.clear(); elevated.clear(); log = []; speech = SPEECH
  // Os prints que as conversas de exemplo mostram já estão no PC, com a miniatura pronta.
  for (const picture of pictures().slice(0, 2)) uploads.set(picture.id, { id: picture.id, name: picture.name, size: picture.data.length, mime: picture.mime, parts: 1, state: 'ready', chunks: { 0: picture.data }, kind: 'image', thumb: picture.thumb })
  github = {
    issues: [{ number: 12, title: 'Terminal some ao girar o celular', url: 'https://github.com/exemplo/project-otg/issues/12', repo: 'exemplo/project-otg', labels: [{ name: 'bug' }] }],
    boards: [{ number: 1, owner: 'exemplo', title: 'Roteiro' }], statuses: [{ id: 'st1', name: 'A fazer' }, { id: 'st2', name: 'Feito' }],
    cards: [{ id: 'g1', title: 'Publicar no hub de apps', status: 'A fazer', content: { url: 'https://github.com/exemplo/project-otg/issues/9', repository: 'exemplo/project-otg', number: 9 } }, { id: 'g2', title: 'Ícone novo', status: 'Feito' }],
  }
}
reset()

// ---------- sessões ----------
const session = (pc: Pc, id: string): Row => { const row = pc.data.sessions.find((s: Row) => s.id === id); if (!row) throw new Fail(404, 'Sessão não encontrada.'); return row }
const line = ({ draft: _draft, ...row }: Row): Row => row
const touch = (pc: Pc, row: Row, change: Row) => { Object.assign(row, change, { updated: Date.now() }); pc.hub.publish('session', { session: line(row) }); follow(pc, row) }
/** Muda o estado da sessão, com os campos antigos (status, state) junto, como o PC manda. */
const situate = (pc: Pc, row: Row, situation: Situation, text: string, more: Row = {}) =>
  touch(pc, row, { ...legacy(situation), situation, situationText: text, ...(row.situation === situation ? {} : { situationAt: Date.now() }), ...more })
const history = (pc: Pc, id: string): Row[] => pc.data.messages[id] ??= []
function append(pc: Pc, id: string, message: Row) { const list = history(pc, id); const row: Row = { sequence: (list.at(-1)?.sequence ?? 0) + 1, at: Date.now(), ...message }; list.push(row); pc.hub.publish('message', { session: id, message: row }); return row }
const setQueue = (pc: Pc, id: string, list: Row[]) => { pc.queue.set(id, list); pc.hub.publish('queue', { session: id, queue: list }) }
const attached = (ids: string[] = []) => ids.map(id => { const u = uploads.get(id); if (!u || u.state !== 'ready') throw new Fail(409, 'O anexo ainda não terminou de chegar.'); return { id, name: u.name, mime: u.mime, size: u.size, kind: u.kind } })
const STEPS = ['Entender o pedido', 'Rodar os testes', 'Responder']

async function run(pc: Pc, row: Row, text: string, attachments: Row[]) {
  const stop = new AbortController()
  pc.stops.set(row.id, stop)
  const activity = (value: Row | null) => { if (value) row.activity = value; else delete row.activity; pc.hub.publish('activity', { session: row.id, activity: value }) }
  const step = async (times = 1) => { await sleep(STEP * times); if (stop.signal.aborted) throw new Error('parado') }
  // O progresso vem da lista de tarefas da própria IA, como no PC.
  const plan = (doing: number) => progressOf((pc.data.todos ??= {})[row.id] = STEPS.map((item, at) => ({ text: item, state: at < doing ? 'completed' : at === doing ? 'in_progress' : 'pending' })))
  append(pc, row.id, { role: 'user', text, ...(attachments.length ? { attachments } : {}) })
  situate(pc, row, 'working', 'Pensando', { finished: null, stoppedBy: null, reason: null, progress: plan(0), tests: null })
  let end: [Situation, string, Row]
  try {
    activity({ phase: 'thinking', label: '', since: Date.now() })
    await step(4)
    const started = Date.now()
    const tool: Row = { id: crypto.randomUUID(), name: 'Bash', kind: 'command', title: 'bun test', input: 'bun test', state: 'running', startedAt: started }
    activity({ phase: 'tool', label: 'Comando: bun test', since: started })
    situate(pc, row, 'working', 'Executando bun test', { progress: plan(1), tests: tests('running', started, { startedAt: started }) })
    const message = append(pc, row.id, { role: 'tool', text: '', tool })
    await step(/devagar/i.test(text) ? 90 : 6)
    message.tool = { ...tool, output: '12 testes passaram', state: 'done', endedAt: Date.now() }
    pc.hub.publish('message.update', { session: row.id, message })
    activity({ phase: 'writing', label: '', since: Date.now() })
    situate(pc, row, 'working', 'Escrevendo a resposta', { progress: plan(2), tests: tests('passed', Date.now(), { total: 12, passed: 12, failed: 0, skipped: 0, summary: '12 de 12 testes passaram.', startedAt: started, durationMs: Date.now() - started }) })
    const reply = 'Recebi: **' + (text || 'anexos') + '**.\n\n' + (attachments.length ? 'Li ' + attachments.map(a => a.name).join(', ') + '.\n\n' : '') + 'Os testes passaram e nada mais precisou mudar. Este texto chega aos poucos, como numa resposta de verdade.'
    for (let at = 0; at < reply.length; at += 14) { row.draft = reply.slice(0, at + 14); pc.hub.publish('draft', { session: row.id, offset: at, text: reply.slice(at, at + 14) }); await step() }
    append(pc, row.id, { role: 'assistant', text: reply })
    pc.hub.publish('usage', { session: row.id, usage: { contextTokens: 91_000, contextWindow: 200_000, inputTokens: 20_000, outputTokens: 900, costUsd: 0.21 } })
    end = ['done', 'Recebi: ' + (text || 'anexos') + '.', { progress: plan(3), answered: Date.now() }]
  } catch { end = ['interrupted', 'Você interrompeu a IA.', { stoppedBy: 'user', reason: 'Você interrompeu a IA.', tests: row.tests?.state === 'running' ? null : row.tests }] }
  delete row.draft
  pc.hub.publish('draft', { session: row.id, offset: 0, text: '' })
  activity(null)
  pc.stops.delete(row.id)
  situate(pc, row, end[0], end[1], { finished: Date.now(), ...end[2] })
  const next = pc.queue.get(row.id)?.[0]
  if (next) { setQueue(pc, row.id, pc.queue.get(row.id)!.slice(1)); void run(pc, row, next.text, next.attachments) }
}

function detail(pc: Pc, id: string, before?: string | null): Row {
  const row = session(pc, id)
  const all = history(pc, id).filter(m => !before || m.sequence < Number(before))
  const messages = all.slice(-60)
  return { session: { ...line(row), subagents: pc.data.subagents?.[id] ?? [] }, messages, before: all.length > messages.length ? messages[0]!.sequence : null, running: pc.stops.has(id) || ['working', 'question', 'permission'].includes(row.situation),
    draft: row.draft ?? null, now: Date.now(), epoch: pc.hub.epoch, seq: pc.hub.seq, activity: row.activity ?? null, queue: pc.queue.get(id) ?? [], usage: pc.data.usage?.[id] ?? {}, todos: pc.data.todos?.[id] ?? [], mode: row.mode ?? 'default',
    cwd: row.cwd ?? '/home/demo/dev/' + row.project.replace(/^p-/, ''), branch: pc.data.branches?.[id] ?? null, card: row.card ?? null, pending: pc.data.pending.filter((p: Row) => p.session === id) }
}

/**
 * O que o PC entenderia de um comando. No PC de verdade quem interpreta é uma IA (src/voice.ts); aqui bastam
 * palavras-chave, para cada tipo de ação poder ser testado. O que não casa com nada vira "iniciar uma conversa".
 */
function understand(pc: Pc, spoken: unknown): Row {
  const said = String(spoken ?? '').trim(), low = said.toLowerCase()
  const pick = (pattern: RegExp) => pattern.exec(said)?.[1]?.trim() || undefined
  const project = pc.data.projects.find((p: Row) => low.includes(p.name.toLowerCase()))?.name
  const session = pc.data.sessions.find((s: Row) => low.includes(String(s.title).toLowerCase()))?.title
  const card = pick(/#(\d+)/) ?? pick(/\bcard\s+(?:de\s+|do\s+|da\s+)?(.+?)(?:\s+(?:para|pra)\s|$)/i)
  if (!/\p{L}{2}/u.test(said)) return { action: 'unknown' }
  if (/\bpend[eê]ncias?\b|precisa de mim/.test(low)) return { action: 'list_pending' }
  if (/^(crie|criar|cria|anote|anotar|novo)\b.*\bcard\b/.test(low)) return { action: 'card_create', project, text: pick(/\bcard\b\s*(?:para\s+|de\s+|com\s+)?:?\s*([\s\S]+)/i) ?? said }
  if (/^(mova|mover|move|passe|passar)\b.*\bcard\b/.test(low)) return { action: 'card_move', project, session: card, text: pick(/\b(?:para|pra)\s+(?:a\s+coluna\s+)?(.+)$/i) }
  if (/^(programe|programar|inicie|iniciar|comece|começar)\b.*\bcard\b/.test(low)) return { action: 'card_start', project, session: card }
  if (/^(diga|dizer|responda|responder|avise|mande|envie)\b.*\b(conversa|sessão)\b/.test(low)) return { action: 'message', session, text: pick(/:\s*([\s\S]+)$/) }
  if (/^(interrompa|interromper|pare|parar)\b/.test(low)) return { action: 'interrupt', session }
  if (/^(abra|abrir)\b.*\bprojeto\b/.test(low)) return { action: 'open_project', project }
  return { action: 'start', project: 'p-otg', agent: 'claude', text: said }
}

/** Como o PC decide quem transcreve: sem escolha, o motor instalado nele e, só para o ditado, a primeira chave salva. */
function transcriber(pc: Pc, dictation: boolean): string | null {
  const { transcription, configured } = pc.data.settings
  const kind = transcription || (pc.data.localVoice ? 'local' : dictation ? ['gemini', 'openai'].find(name => configured.includes(name + 'Key')) : '')
  return kind && (kind === 'local' ? pc.data.localVoice : configured.includes(kind + 'Key')) ? kind : null
}
function capabilities(pc: Pc): Row {
  const ready = Boolean(transcriber(pc, true))
  return { ...pc.data.capabilities, transcription: { ready, reason: ready ? null : 'Para falar sem chave, rode scripts/install-voice.sh na pasta do OTG deste PC. Ou salve uma chave do Gemini ou da OpenAI em Ajustes.' } }
}
/** As escolhas de voz como valem de verdade (settings.effective do PC): null é ninguém. */
function inEffect(pc: Pc): Row {
  const { configured, voiceKind, voiceModel } = pc.data.settings
  return {
    local: pc.data.localVoice, transcription: transcriber(pc, false), dictation: transcriber(pc, true),
    command: ['gemini', 'openai'].includes(voiceKind) && voiceModel && configured.includes(voiceKind + 'Key') ? voiceKind : 'claude',
  }
}

// ---------- terminal ----------
const encode = (text: string) => Buffer.from(text).toString('base64')
function feed(pc: Pc, term: Row, text: string) { const bytes = Buffer.from(text); term.screen += text; pc.hub.publish('terminal', { id: term.id, offset: term.offset, data: bytes.toString('base64') }); term.offset += bytes.length }
function terminal(pc: Pc, data: Row): Row {
  if (data.action === 'list') return { items: [...pc.terms.values()].map(({ id, cwd }) => ({ id, created: Date.now(), cwd, command: 'bash' })) }
  if (data.action === 'open' && !data.id) {
    const id = 'otg-' + crypto.randomUUID().replaceAll('-', '').slice(0, 12)
    const prompt = '\x1b[32mdemo@' + pc.id + '\x1b[0m:\x1b[34m~/dev/project-otg\x1b[0m$ '
    const term = { id, cwd: '/home/demo/dev/project-otg', screen: prompt, line: '', prompt, offset: 0 }
    pc.terms.set(id, term)
    return { id, offset: 0, data: encode(prompt) }
  }
  const term = pc.terms.get(data.id)
  if (!term) throw new Fail(409, 'O terminal não está mais aberto.')
  if (data.action === 'snapshot' || data.action === 'open') return { id: term.id, offset: term.offset, data: encode(term.screen) }
  if (data.action === 'close') { pc.terms.delete(term.id); pc.hub.publish('terminal.closed', { id: term.id }); return { ok: true } }
  if (data.action === 'input') for (const char of Buffer.from(data.data, 'base64').toString()) {
    if (char !== '\r') { term.line += char; feed(pc, term, char); continue }
    const line = term.line; term.line = ''
    feed(pc, term, '\r\n' + (line.startsWith('echo ') ? line.slice(5) + '\r\n' : line === 'ls' ? 'README.md  \x1b[34msrc\x1b[0m  \x1b[34mtest\x1b[0m\r\n' : line ? 'bash: ' + line.split(' ')[0] + ': comando simulado\r\n' : '') + term.prompt)
  }
  return { ok: true }
}

// ---------- pasta ----------
const hash = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
function files(pc: Pc, data: Row): Row {
  const path = String(data.path ?? '').replace(/^\.\/?/, '')
  if (data.action === 'list') {
    const start = path ? path + '/' : ''
    const found = new Map<string, Row>()
    for (const [name, text] of pc.files) if (name.startsWith(start)) { const [head, ...rest] = name.slice(start.length).split('/'); found.set(head!, rest.length ? { name: head, type: 'dir' } : { name: head, type: 'file', size: text.length }) }
    if (!found.size) throw new Fail(404, 'Arquivo ou pasta não encontrado.')
    return { path, items: [...found.values()], truncated: false }
  }
  const text = pc.files.get(path)
  if (data.action === 'read') { if (text === undefined) throw new Fail(404, 'Arquivo ou pasta não encontrado.'); return { text, hash: hash(text), truncated: false, binary: false, size: text.length } }
  if ((data.hash ?? null) !== (text === undefined ? null : hash(text))) throw new Fail(409, 'O arquivo mudou no PC desde que foi aberto.')
  pc.files.set(path, data.content)
  return { hash: hash(data.content) }
}
function git(pc: Pc, data: Row): Row {
  const each = (change: (file: Row) => void) => { for (const file of pc.git) if (!data.path || file.path === data.path) change(file) }
  switch (data.action) {
    case 'status': return { branch: 'fix/relay', upstream: 'origin/fix/relay', ahead: pc.data.ahead ?? 1, behind: 0, files: pc.git, total: pc.git.length }
    case 'diff': return { files: pc.git.filter(f => f.path === data.path).map(f => ({ path: f.path, added: 2, removed: 1, patch: '@@ -1,3 +1,4 @@\n export const a = 1\n-const antigo = true\n+const novo = true\n+const extra = 2\n export default a' })) }
    case 'log': return { items: [{ sha: '970aee9c1', author: 'Demo', at: Date.now() - 3_600_000, subject: 'feat: eventos ao vivo', refs: ['HEAD'] }, { sha: 'a81ddd5f0', author: 'Demo', at: Date.now() - 7_200_000, subject: 'fix: reconexão sem perda', refs: [] }] }
    case 'branches': return { items: [{ name: 'main', at: Date.now(), current: false }, { name: 'fix/relay', at: Date.now(), current: true }] }
    case 'stage': each(f => { f.index = f.worktree === '?' ? 'A' : f.worktree === '.' ? f.index : f.worktree; f.worktree = '.' }); return { ok: true }
    case 'unstage': each(f => { if (f.index !== '?' && f.index !== '.') { f.worktree = f.index === 'A' ? '?' : f.index; f.index = f.index === 'A' ? '?' : '.' } }); return { ok: true }
    case 'discard': if (data.confirm !== true) throw new Fail(400, 'Confirme o arquivo cujas mudanças serão descartadas.'); pc.git = pc.git.filter(f => f.path !== data.path); return { ok: true }
    case 'commit': pc.git = pc.git.filter(f => ['.', '?'].includes(f.index)); pc.data.ahead = (pc.data.ahead ?? 1) + 1; return { sha: 'abc1234' }
    case 'push': pc.data.ahead = 0; return { ok: true, branch: 'fix/relay' }
    case 'pull': return { ok: true }
    default: throw new Fail(400, 'Ação git desconhecida.')
  }
}

// ---------- rotas do PC ----------
async function host(pc: Pc, method: string, path: string, url: URL, body: Row, token: string): Promise<{ status?: number; body: Row }> {
  if (method === 'GET') {
    if (path === 'inventory') return { body: { machine: pc.data.machine, settings: { ...pc.data.settings, effective: inEffect(pc) }, agents: pc.data.agents, capabilities: capabilities(pc), projects: pc.data.projects, pending: pc.data.pending, sessions: pc.data.sessions.map(line),
      sessionsTotal: pc.data.sessions.length + (pc.id === 'casa' ? 120 : 0), now: Date.now(), discovering: false } }
    if (path === 'runtime') return { body: pc.runtime }
    if (path === 'dns') return { body: pc.dns }
    if (path === 'search') { const q = url.searchParams.get('q')!.toLowerCase(); return { body: { items: pc.data.sessions.filter((s: Row) => s.title.toLowerCase().includes(q) || history(pc, s.id).some(m => m.text.toLowerCase().includes(q))).slice(0, 20).map((s: Row) => ({ session: s.id, title: s.title, project: s.project, agent: s.agent, at: s.updated, snippet: history(pc, s.id).find(m => m.text.toLowerCase().includes(q))?.text.slice(0, 120) ?? '' })) } } }
    if (path === 'devices') { if (!elevated.has(token)) throw new Fail(403, 'Confirme a senha do console para gerenciar os aparelhos.'); return { body: { items: pc.devices } } }
    const one = /^sessions\/([^/]+)$/.exec(path)
    if (one) { if (url.searchParams.get('full') !== '1') throw new Fail(400, 'O console novo deve usar full=1.'); return { body: detail(pc, decodeURIComponent(one[1]!), url.searchParams.get('before')) } }
    const upload = /^uploads\/([^/]+)(\/content)?$/.exec(path)
    if (upload) {
      const row = uploads.get(upload[1]!)
      if (!row) throw new Fail(404, 'Anexo não encontrado ou expirado.')
      if (upload[2] && url.searchParams.get('size') === 'thumb') {
        if (row.kind !== 'image') throw new Fail(415, 'Este anexo não é uma imagem.')
        // O PC reduz com o ffmpeg; aqui só os prints de exemplo têm miniatura, e o resto vai inteiro.
        const whole = Buffer.concat(Object.values<Buffer>(row.chunks)), small = row.thumb ?? { data: whole, ...pictureSize(whole) }
        if (!small.width) throw new Fail(422, 'Não foi possível abrir esta imagem.')
        return { body: { data: small.data.toString('base64'), mime: small.mime ?? row.mime, width: small.width, height: small.height } }
      }
      if (upload[2]) { const part = Number(url.searchParams.get('part') ?? 0); return { body: { data: Buffer.from(row.chunks[part]).toString('base64'), part, parts: row.parts, mime: row.mime } } }
      return { body: { id: row.id, state: row.state, parts: row.parts, received: Object.keys(row.chunks).map(Number), size: row.size, name: row.name, mime: row.mime, kind: row.kind } }
    }
    throw new Fail(404, 'Operação inexistente.')
  }
  const upload = /^uploads(?:\/([^/]+)\/(part|complete|cancel))?$/.exec(path)
  if (upload) {
    if (!upload[1]) {
      const id = crypto.randomUUID(), mime = String(body.mime)
      uploads.set(id, { id, name: body.name, size: body.size, mime, parts: Math.max(1, Math.ceil(body.size / CHUNK)), state: 'open', chunks: {}, kind: mime === 'application/pdf' ? 'pdf' : ['image', 'audio', 'video'].find(k => mime.startsWith(k + '/')) ?? 'file' })
      return { status: 201, body: { id, chunkSize: CHUNK, parts: uploads.get(id)!.parts, received: [] } }
    }
    const row = uploads.get(upload[1])
    if (!row) throw new Fail(404, 'Anexo não encontrado ou expirado.')
    if (upload[2] === 'cancel') { uploads.delete(row.id); return { body: { ok: true } } }
    if (upload[2] === 'part') {
      if (slowParts) await sleep(slowParts)
      if (failParts > 0) { failParts--; throw new Fail(400, 'Falha simulada na parte.') }
      const bytes = Buffer.from(body.data, 'base64')
      if (bytes.length !== (body.index === row.parts - 1 ? row.size - body.index * CHUNK : CHUNK)) throw new Fail(400, 'Tamanho da parte incorreto.')
      row.chunks[body.index] = bytes
      return { body: { received: Object.keys(row.chunks).map(Number) } }
    }
    if (Object.keys(row.chunks).length !== row.parts) throw new Fail(409, 'Ainda faltam partes do arquivo.')
    row.state = 'ready'
    return { body: { id: row.id, name: row.name, mime: row.mime, size: row.size, kind: row.kind } }
  }
  switch (path) {
    case 'terminal': if (!elevated.has(token)) throw new Fail(403, 'O terminal não está liberado para este aparelho.'); return { body: terminal(pc, body) }
    case 'devices': {
      if (!elevated.has(token)) throw new Fail(403, 'Confirme a senha do console para gerenciar os aparelhos.')
      // Quem entrou com a senha ganha uma credencial própria do aparelho, revogável, como no PC de verdade.
      if (body.action === 'create') {
        const name = String(body.name ?? '').trim()
        if (!name || name.length > 100) throw new Fail(400, 'Nome do aparelho inválido.')
        const created = { id: (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', ''), name, terminal: false }
        pc.devices.push(created)
        // A credencial criada vale de verdade: o app pareado por aqui entra com ela, sem terminal liberado.
        tokens.add('mock-' + created.id)
        return { status: 201, body: { token: 'mock-' + created.id, id: created.id, machine: pc.data.machine } }
      }
      const device = pc.devices.find(d => d.id === body.device)
      if (!device) throw new Fail(404, 'Aparelho não encontrado.')
      if (body.action === 'revoke') { pc.devices = pc.devices.filter(d => d !== device); tokens.delete('mock-' + device.id) } else device.terminal = body.allowed === true
      return { body: { ok: true } }
    }
    case 'files': return { body: files(pc, body) }
    case 'git': return { body: git(pc, body) }
    case 'start': case 'resume': {
      const source = path === 'resume' ? session(pc, body.session) : undefined
      const attachments = attached(body.attachments)
      const row = sessionRow(Date.now(), { id: 's-' + crypto.randomUUID().slice(0, 8), project: source?.project ?? body.project, agent: source?.agent ?? body.agent, title: (body.fork ? 'Cópia · ' : '') + (source?.title ?? (String(body.text).slice(0, 100) || 'Claude Code')),
        model: body.model ?? null, effort: body.effort ?? null, mode: body.mode ?? null, cwd: '/home/demo/dev/project-otg' })
      pc.data.sessions.unshift(row)
      pc.data.branches[row.id] = 'main'
      if (source) pc.data.messages[row.id] = history(pc, source.id).map(m => ({ ...m }))
      // Conversa aberta direto, sem card: ganha um sozinha (Ajustes: autoCards).
      if (!source && body.text) sessionCard(pc, row, String(body.text))
      if (body.text || attachments.length) void run(pc, row, body.text ?? '', attachments)
      return { status: 201, body: { session: line(row) } }
    }
    case 'message': {
      const row = session(pc, body.session)
      const attachments = attached(body.attachments)
      Object.assign(row, body.model ? { model: body.model } : {}, body.effort ? { effort: body.effort } : {}, body.mode ? { mode: body.mode } : {})
      const stop = pc.stops.get(row.id)
      if (!stop) { void run(pc, row, body.text ?? '', attachments); return { status: 202, body: { session: line(row) } } }
      const item = { id: crypto.randomUUID(), text: body.text ?? '', attachments, created: Date.now() }
      setQueue(pc, row.id, body.now ? [item, ...(pc.queue.get(row.id) ?? [])] : [...(pc.queue.get(row.id) ?? []), item])
      if (body.now) stop.abort()
      return { status: 202, body: { session: line(row), queued: true } }
    }
    case 'queue': {
      const list = [...(pc.queue.get(body.session) ?? [])], index = list.findIndex(i => i.id === body.id)
      if (index < 0) throw new Fail(409, 'Esta mensagem já saiu da fila.')
      const [item] = list.splice(index, 1)
      if (body.action === 'edit') list.splice(index, 0, { ...item, text: body.text })
      if (body.action === 'move') { const at = body.before ? list.findIndex(i => i.id === body.before) : list.length; list.splice(at, 0, item!) }
      setQueue(pc, body.session, list)
      return { body: { queue: list } }
    }
    case 'session': {
      const change = ({ rename: { title: body.title }, archive: { archived: true }, unarchive: { archived: false }, pin: { pinned: true }, unpin: { pinned: false } } as Row)[body.action]
      const row = session(pc, body.session)
      touch(pc, row, change)
      return { body: { session: line(row) } }
    }
    case 'interrupt': {
      const stop = pc.stops.get(body.session), row = session(pc, body.session)
      if (stop) stop.abort()
      // As conversas de exemplo que já nascem trabalhando não têm um turno do simulador por trás.
      else if (row.situation === 'working') { delete row.activity; situate(pc, row, 'interrupted', 'Você interrompeu a IA.', { stoppedBy: 'user', reason: 'Você interrompeu a IA.', finished: Date.now(), tests: row.tests?.state === 'running' ? null : row.tests }) }
      else throw new Fail(409, 'A sessão não está em execução.')
      return { status: 202, body: { ok: true } }
    }
    case 'transcribe': {
      const row = uploads.get(body.upload), able = capabilities(pc).transcription
      if (!row || row.state !== 'ready') throw new Fail(404, 'Anexo não encontrado ou expirado.')
      if (!['audio', 'video'].includes(row.kind)) throw new Fail(415, 'Este anexo não tem som para transcrever.')
      if (!able.ready) throw new Fail(503, able.reason, { setup: true })
      return { body: { text: speech } }
    }
    case 'decision': {
      const item = pc.data.pending.find((p: Row) => p.id === body.pending)
      if (!item) throw new Fail(409, 'Este pedido já foi respondido.')
      pc.data.pending = pc.data.pending.filter((p: Row) => p !== item)
      pc.hub.publish('pending.done', { id: item.id, session: item.session })
      const row = session(pc, item.session)
      const answer = 'Resposta recebida: ' + (body.option ?? (body.cancelled ? 'negado' : JSON.stringify(body.answers)))
      delete row.activity
      append(pc, row.id, { role: 'assistant', text: answer })
      situate(pc, row, 'done', answer, { finished: Date.now(), answered: Date.now() })
      asked(pc, item.session)
      return { body: { ok: true } }
    }
    case 'settings': { const set = new Set(pc.data.settings.configured); if (/Key$|Token$/.test(body.key)) { if (body.value) set.add(body.key); else set.delete(body.key); pc.data.settings.configured = [...set] } else pc.data.settings[body.key] = body.value; return { body: { ok: true } } }
    case 'command': return { body: understand(pc, body.text) }
    case 'runtime': return { body: runtime(pc, body) }
    case 'dns': return { body: dns(pc, body) }
    case 'github': return { body: githubCall(body) }
    case 'revoke': return { body: { ok: true } }
    default: throw new Fail(404, 'Operação inexistente.')
  }
}
function runtime(pc: Pc, data: Row): Row {
  const state = pc.runtime
  if (data.action === 'start-dev') { const project = pc.data.projects.find((p: Row) => p.id === data.project); state.managed.push({ id: 'm' + state.managed.length, project: project.id, projectName: project.name, running: true, pid: 5000 + state.managed.length, command: 'bun run dev' }) }
  else if (data.action === 'tunnel-open') {
    const url = 'https://p' + data.localPort + '.dev.exemplo.com.br/'
    if (data.mode === 'dev-proxy') return { url }
    // O destino é o do host.json do PC ('vps' aqui); o pedido só pode repeti-lo.
    if (!state.tunnelConfigured) throw new Fail(409, 'Este PC não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.')
    if (data.target !== undefined && data.target !== 'vps') throw new Fail(403, 'O túnel só abre para o destino definido no host.json deste PC.')
    state.tunnels.push({ id: 't' + state.tunnels.length, status: 'active', localPort: data.localPort, remotePort: data.remotePort ?? 42000, target: 'vps', url }); return { url }
  }
  else if (data.action === 'tunnel-close') state.tunnels = state.tunnels.filter((t: Row) => t.id !== data.id)
  else if (data.action === 'stop-process') state.managed = state.managed.map((m: Row) => m.id === data.id ? { ...m, running: false, exitCode: 0 } : m)
  else if (data.action === 'container') state.containers = state.containers.map((c: Row) => c.id === data.id ? { ...c, state: data.op === 'stop' ? 'exited' : 'running' } : c)
  else if (data.action === 'logs') return { logs: 'pronto na porta 5173\nGET / 200 12 ms\n' }
  return { ok: true }
}
function dns(pc: Pc, data: Row): Row {
  const state = pc.dns
  if (data.action === 'local-expose') { const url = 'http://' + data.slug + '.dev.exemplo.com.br/'; state.localRoutes.push({ slug: data.slug, port: data.port, url }); return { url } }
  if (data.action === 'local-unexpose') { state.localRoutes = state.localRoutes.filter((r: Row) => r.slug !== data.slug); return { ok: true } }
  if (data.action === 'configure') { for (const key of ['hostingerToken', 'cloudflareToken', 'webhookUrl', 'webhookSecret']) if (data[key] !== undefined) { const set = new Set(state.configured); if (data[key]) set.add(key); else set.delete(key); state.configured = [...set] } if (data.defaultTargetIp !== undefined) state.defaultTargetIp = data.defaultTargetIp; return state }
  if (data.action === 'list-domains') return { domains: [{ domain: 'exemplo.com.br', status: 'active' }] }
  const fqdn = data.name === '@' ? data.domain : data.name + '.' + data.domain
  if (data.action === 'verify') return { matched: true, fqdn, type: data.type, expected: data.value, actual: [data.value] }
  return data.provider === 'manual' ? { fqdn, type: data.type, value: data.value, manual: true, instructions: fqdn + ' ' + data.ttl + ' IN ' + data.type + ' ' + data.value } : { fqdn, type: data.type, value: data.value, provider: data.provider, ttl: data.ttl }
}
function githubCall(data: Row): Row {
  switch (data.action) {
    case 'issues': return { items: github.issues, repos: ['exemplo/project-otg'], repo: 'exemplo/project-otg' }
    case 'create': github.issues.unshift({ number: 13, title: data.title, url: 'https://github.com/exemplo/project-otg/issues/13', repo: data.repo, labels: [] }); return { ok: true }
    case 'update': github.issues.find((i: Row) => i.number === data.number).title = data.title; return { ok: true }
    case 'boards': return { items: github.boards }
    case 'cards': return { items: github.cards, statuses: github.statuses }
    case 'draft': github.cards.push({ id: crypto.randomUUID(), title: data.title, status: 'A fazer' }); return { ok: true }
    case 'move': github.cards.find((c: Row) => c.id === data.item).status = github.statuses.find((s: Row) => s.id === data.status).name; return { ok: true }
    default: throw new Fail(400, 'Ação do GitHub desconhecida.')
  }
}

// ---------- Kanban ----------
/** null em cada opção herda do projeto. */
const inherit = (value: Row | undefined, owner: Row) => ({ automation: { review: value?.review ?? owner.autoReview, publish: value?.publish ?? owner.autoPublish }, review: value?.review == null, publish: value?.publish == null })
const seen = (host: string) => pcs.get(host)?.online === true
const owner = (card: Row): Row => board.projects.find((p: Row) => p.id === card.project.id) ?? card.project
const facts = ({ signal: _signal, lease: _lease, released: _released, doing: _doing, ...rest }: Row): Row => rest
/** O card como o relay manda. O estado sai dos fatos do card a cada leitura; signal, lease, released e doing ficam só aqui. */
function view(card: Row, full = false): Row {
  const { spec, ...rest } = facts(card)
  const state = situationOf(card, owner(card), { paused: board.controls.paused, reason: board.controls.reason, seen })
  const running = state.situation === 'working'
  return { ...rest, ...(full ? { spec: spec ?? '' } : { excerpt: String(spec ?? '').slice(0, 280) }), situation: state.situation, situationText: state.text, stoppedBy: state.situation === 'interrupted' ? card.stoppedBy ?? 'other' : null,
    now: running ? state.text : null, tests: card.tests?.state === 'running' && !running ? null : card.tests }
}
let eventSeq = 100_000
function note(card: Row, author: string, kind: string, text: string, important = false, extra: Row = {}) {
  const event = { seq: ++eventSeq, card: card.id, author, kind, text, important, at: Date.now(), ...extra };
  (board.events[card.id] ??= []).push(event)
  boardHub.publish('card.event', { card: card.id, event })
}
function save(card: Row, change: Row) {
  const before = view(card).situation
  Object.assign(card, change, { version: card.version + 1, updatedAt: Date.now() })
  if (view(card).situation !== before) card.situationAt = Date.now()
  boardHub.publish('card', { card: view(card) })
  return { card: view(card, true) }
}
/** O valor do instante de um card com IA trabalhando; change sobrepõe o que o card tem, sem gravar nada. */
function live(card: Row, change: Row = {}) {
  const now = { ...view(card), ...change }
  boardHub.pass('card.live', { card: card.id, percent: now.progress.percent, progress: now.progress, now: now.now, situation: now.situation, situationText: now.situationText, tests: now.tests, costUsd: now.costUsd })
}
const place = (column: string, before?: string, self?: string) => {
  const list = board.cards.filter((c: Row) => c.column === column && c.id !== self).sort((a: Row, b: Row) => a.position - b.position)
  const at = before ? list.findIndex((c: Row) => c.id === before) : list.length
  const left = list[at - 1]?.position, right = list[at]?.position
  return left === undefined ? (right ?? 1) - 1 : right === undefined ? left + 1 : (left + right) / 2
}
const nextNumber = () => Math.max(...board.cards.map((c: Row) => c.number)) + 1

/**
 * O card do Kanban que roda numa conversa acompanha os pedidos dela: com um pedido em aberto ele precisa de você
 * (permissão ou pergunta); respondido o último, a IA segue e o card volta a trabalhar.
 */
function asked(pc: Pc, id: string) {
  const card = board.cards?.find((c: Row) => c.origin !== 'session' && c.session?.host === pc.id && c.session.id === id)
  if (!card) return
  const open = pc.data.pending.find((p: Row) => p.session === id)
  if (open) save(card, { flag: 'needs_you', hold: open.kind === 'question' ? 'question' : 'pending', flagReason: open.kind === 'question' ? 'A IA perguntou: ' + open.title : 'A IA pediu permissão: ' + open.title })
  else if (card.hold === 'pending' || card.hold === 'question') { note(card, 'system', 'decision', 'Pedido respondido. A IA continua.'); save(card, { flag: null, flagReason: null, hold: null }) }
}

/** O card de uma conversa acompanha a conversa: estado, progresso e testes vêm dela, e ele nunca inicia nem para nada. */
function follow(pc: Pc, row: Row) {
  const card = board.cards?.find((c: Row) => c.origin === 'session' && c.session.host === pc.id && c.session.id === row.id)
  if (!card || row.situation === 'idle') return
  const done = row.situation === 'done', column = done ? 'ready' : 'coding'
  const facts = { signal: { situation: row.situation, text: row.situationText }, tests: row.tests, stoppedBy: row.stoppedBy,
    progress: done ? { ...row.progress, percent: 95, label: 'Falta você concluir' } : { ...row.progress, percent: row.progress.total ? Math.min(95, row.progress.percent ?? 0) : null } }
  if (column === card.column && row.situation === card.signal?.situation) { Object.assign(card, facts); live(card); return }
  if (done) note(card, 'system', 'state', 'A IA terminou. Falta você concluir.', true)
  save(card, { ...facts, column, stage: done ? 'waiting_review' : 'coding' })
}
/** Uma conversa aberta direto ganha um card com nome próprio. No PC de verdade uma IA escreve o nome; aqui ele sai do começo do pedido. */
function sessionCard(pc: Pc, row: Row, text: string) {
  if (pc.data.settings.autoCards === 'off') return
  const name = pc.data.projects.find((p: Row) => p.id === row.project)?.name ?? row.project
  let project = board.projects.find((p: Row) => p.host === pc.id && p.name === name)
  if (!project) { project = { ...board.projects[0], id: crypto.randomUUID(), name, repo: null, host: pc.id, path: '/home/demo/dev/' + row.project, enabled: false, url: null, urlDetected: false, failures: 0 }; board.projects.push(project); boardHub.publish('project', { project }) }
  const title = text.replace(/\s+/g, ' ').trim().replace(/[.!?:;].*$/, '').slice(0, 60) || 'Conversa'
  const card = cardRow(project, nextNumber(), Date.now(), { id: crypto.randomUUID(), version: 0, title, column: 'coding', stage: 'coding', position: place('coding'), origin: 'session', titleBy: 'ai', session: { host: pc.id, id: row.id },
    signal: { situation: 'working', text: 'Começando' }, coder: { agent: row.agent, model: row.model, effort: row.effort }, inherits: { coder: false, reviewer: true, review: true, publish: true }, edited: true, progress: { percent: null, done: 0, total: 0, label: '' } })
  board.cards.push(card); board.events[card.id] = []
  note(card, 'system', 'state', 'Card criado da conversa.')
  save(card, {})
  row.cardRef = { id: card.id, number: card.number, title }
}
const FOLLOWS = 'Este card acompanha uma conversa. Use Concluir, Reabrir ou Arquivar, ou escreva para a conversa.'
const unflagged = { flag: null, flagReason: null, hold: null }
/** Para onde vai uma mensagem escrita no card, com as regras do relay (message em src/kanban/domain.ts): entregue ou recusada com o motivo, nunca perdida. */
function deliver(card: Row, text: string): { delivered: 'now' | 'next_round' | 'reopened'; change: Row } {
  const project = owner(card), keep = (delivered: 'now' | 'next_round' | 'reopened', change: Row = {}) => ({ delivered, change })
  if (card.origin === 'session') {
    const pc = pcs.get(card.session.host)
    if (!pc?.online) return keep('next_round')
    const row = pc.data.sessions.find((s: Row) => s.id === card.session.id)
    if (row && !pc.stops.has(row.id)) void run(pc, row, text, [])
    return keep(card.column === 'delivered' ? 'reopened' : 'now')
  }
  if (card.column === 'delivered' || card.pr?.state === 'merged') throw new Fail(409, 'O PR deste card já foi mesclado. Crie outro card com o pedido.')
  if (['ideas', 'todo'].includes(card.column) || (card.flag === 'paused' && card.hold !== 'interrupted') || ['limit', 'quota'].includes(card.hold)) return keep('next_round')
  if (card.flag !== 'failed' && ['preparing', 'coding'].includes(card.stage)) {
    const ready = !board.controls.paused && project.enabled && seen(project.host)
    // Responder é o que a conversa esperava. Um pedido de permissão aberto se responde na própria conversa.
    return keep(ready ? 'now' : 'next_round', card.flag && !(card.hold === 'pending' && card.lease === 'live') ? { ...unflagged, ...(ready ? { lease: 'live' } : {}) } : {})
  }
  note(card, 'system', 'state', 'O card voltou para a IA por causa da sua mensagem.')
  return keep('reopened', { ...unflagged, column: 'coding', stage: 'coding', attempt: 0, lease: seen(project.host) ? 'live' : null, tests: null, review: null, progress: { ...card.progress, percent: 5, label: 'Programando' } })
}
/** Os campos de um projeto que rodam comando no PC: mudar um deles pede a senha do site, como o relay faz. */
const COMMANDS = [(p: Row) => p.testCommand, (p: Row) => p.deployCommand, (p: Row) => p.dev?.deployCommand]
function kanban(method: string, path: string, body: Row, url: URL, token: string): { status?: number; body: Row } {
  if (kanbanOff) throw new Fail(503, 'O Kanban ainda não foi configurado nesta instalação.')
  if (path === 'board') return { body: { cards: board.cards.map((card: Row) => view(card)), projects: board.projects, controls: board.controls, seq: boardHub.seq, epoch: boardHub.epoch } }
  if (path === 'controls') { Object.assign(board.controls, { paused: body.paused, reason: body.paused ? body.reason ?? null : null }); boardHub.publish('controls', { controls: { paused: body.paused, reason: board.controls.reason } }); return { body: { controls: board.controls } } }
  const picture = /^evidence\/([^/]+)$/.exec(path)
  if (picture) {
    const found = board.evidence.get(decodeURIComponent(picture[1]!)), size = url.searchParams.get('size') ?? 'full'
    if (!['thumb', 'full'].includes(size)) throw new Fail(400, 'Tamanho inválido.')
    if (!found) throw new Fail(404, 'Imagem não encontrada.')
    // Um print enviado pelo dono não tem miniatura aqui: vai inteiro, como o relay faz quando não consegue reduzir.
    const { data, width, height } = size === 'thumb' && found.thumb ? found.thumb : found
    // host: de que PC é o projeto do card, como o relay manda (é por ele que o relay decide quem pode ver a imagem).
    const from = board.cards.find((card: Row) => card.id === found.card)
    return { body: { data: data.toString('base64'), mime: found.mime, width, height, host: (from && owner(from).host) ?? null } }
  }
  const project = /^projects\/([^/]+)(\/domain)?$/.exec(path)
  if (project) {
    const row = board.projects.find((p: Row) => p.id === project[1])
    if (!row) throw new Fail(404, 'Projeto não encontrado.')
    if (!project[2]) {
      if (COMMANDS.some(read => read(body) !== undefined && (read(body) || null) !== (read(row) || null)) && !elevated.has(token)) {
        throw new Fail(403, 'Os comandos de teste e de publicação rodam no PC. Abra o Terminal, confirme a senha do site e salve de novo.', { elevate: true })
      }
      Object.assign(row, body); boardHub.publish('project', { project: row }); return { body: { project: row } }
    }
    if (body.name === 'ocupado') throw new Fail(409, 'ocupado.' + body.domain + ' já existe e aponta para outro lugar. Nada foi alterado.')
    const url = 'https://' + (body.name === '@' ? '' : body.name + '.') + body.domain + '/', created = row.url !== url
    row.url = url
    return { status: created ? 201 : 200, body: { ok: true, created, fqdn: row.url.slice(8, -1), url: row.url, project: row } }
  }
  if (path === 'cards' && method === 'POST') {
    const project = board.projects.find((p: Row) => p.id === body.project)
    if (!body.title || !project) throw new Fail(400, 'Informe título e projeto.')
    const { automation, ...fields } = body
    delete fields.project
    const column = body.column ?? 'ideas'
    const card = cardRow(project, nextNumber(), Date.now(), { ...fields, id: crypto.randomUUID(), version: 0, column, position: place(column), coder: body.coder ?? project.coder, reviewer: body.reviewer ?? project.reviewer,
      automation: inherit(automation, project).automation, inherits: { coder: !body.coder, reviewer: !body.reviewer, review: inherit(automation, project).review, publish: inherit(automation, project).publish },
      // Com ambiente de dev ligado no projeto, o card nasce nele.
      environment: project.dev?.enabled ? 'dev' : 'main' })
    board.cards.push(card); board.events[card.id] = []
    note(card, 'user', 'state', 'Card criado.')
    return { status: 201, body: save(card, {}) }
  }
  const one = /^cards\/([^/]+)(?:\/(move|comment|action|evidence))?$/.exec(path)
  const card = one && board.cards.find((c: Row) => c.id === one[1])
  if (!one || !card) throw new Fail(404, 'Card não encontrado.')
  if (method === 'GET') return { body: { card: view(card, true), events: board.events[card.id] ?? [] } }
  if ((method === 'PATCH' || one[2] === 'move') && body.version !== card.version) throw new Fail(409, 'O card mudou enquanto você editava.', { card: view(card, true) })
  if (method === 'PATCH') {
    const { project: moved, ...change } = body
    delete change.version
    if (card.origin === 'session' && (moved || ['coder', 'reviewer', 'automation'].some(key => change[key] !== undefined))) throw new Fail(409, FOLLOWS)
    const target = moved && board.projects.find((p: Row) => p.id === moved)
    return { body: save(card, { ...change, ...(target ? { project: { id: target.id, name: target.name, repo: target.repo, host: target.host, path: target.path } } : {}), coder: change.coder ?? card.coder, reviewer: change.reviewer ?? card.reviewer,
      automation: change.automation ? inherit(change.automation, owner(card)).automation : card.automation, ...(change.title && change.title !== card.title ? { titleBy: 'user' } : {}) }) }
  }
  if (one[2] === 'evidence') {
    // Print enviado pelo dono: guardado no relay, então funciona com o PC desligado.
    const data = typeof body.data === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(body.data) ? Buffer.from(body.data, 'base64') : undefined
    if (!data?.length) throw new Fail(400, 'Imagem inválida.')
    if (data.length > 1_572_864) throw new Fail(413, 'A imagem passa do limite de 1,5 MB.')
    const size = pictureSize(data)
    if (!size) throw new Fail(400, 'O arquivo não é uma imagem PNG, JPEG, WebP ou GIF válida.')
    const image = { id: crypto.randomUUID(), width: size.width, height: size.height, caption: String(body.caption ?? body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || 'Imagem', mime: size.mime }
    board.evidence.set(image.id, { ...image, data, card: card.id })
    note(card, 'user', 'evidence', image.caption, false, { images: [image] })
    return { status: 201, body: { image } }
  }
  if (one[2] === 'comment') {
    const images = (body.images ?? []).map((id: string) => board.evidence.get(id)).filter(Boolean).map(({ id, width, height, caption, mime }: Row) => ({ id, width, height, caption, mime }))
    if (body.toSession !== true) { note(card, 'user', 'comment', body.text, false, images.length ? { images } : {}); return { status: 201, body: save(card, {}) } }
    const { delivered, change } = deliver(card, body.text)
    note(card, 'user', 'comment', body.text, false, images.length ? { images } : {})
    return { status: 201, body: { ...save(card, change), delivered } }
  }
  if (one[2] === 'move') {
    const [from, to] = [card.column, body.column]
    if (card.origin === 'session' && to !== from) throw new Fail(409, FOLLOWS)
    const ok = from === to || (from === 'ideas' && to === 'todo') || (to === 'ideas' && (from !== 'coding' || card.flag)) || (from === 'ready' && to === 'review' && !card.flag) || (['ready', 'review'].includes(from) && to === 'todo' && card.pr?.state !== 'merged')
    if (!ok) throw new Fail(409, 'Movimento não permitido.')
    if (from !== to) note(card, 'user', to === 'review' ? 'decision' : 'state', to === 'review' ? 'Review e merge autorizados.' : 'Card movido.')
    return { body: save(card, { column: to, position: from === to && body.before === undefined ? card.position : place(to, body.before, card.id), ...(from === to ? {} : { stage: to === 'review' ? 'waiting_review' : 'idle', ...unflagged, lease: null }) }) }
  }
  if (body.action === 'conclude' || body.action === 'reopen') {
    if (card.origin !== 'session') throw new Fail(409, 'Só cards de conversa são concluídos ou reabertos à mão.')
    const concluding = body.action === 'conclude'
    if (concluding === (card.column === 'delivered')) return { body: { card: view(card, true) } }
    if (concluding && card.column === 'coding' && card.signal?.situation === 'working') throw new Fail(409, 'A IA ainda está trabalhando. Espere terminar ou interrompa a conversa.')
    // Com pedido aberto na conversa o relay só conclui depois de o dono confirmar (force).
    const asked = card.signal?.situation
    if (concluding && body.force !== true && (asked === 'question' || asked === 'permission')) {
      throw new Fail(409, 'A conversa ainda espera ' + (asked === 'question' ? 'a resposta de uma pergunta' : 'uma permissão') + '. Responda antes, ou confirme para concluir mesmo assim.', { force: true })
    }
    note(card, 'user', 'state', concluding ? 'Concluído por você.' : 'Card reaberto.')
    return { body: save(card, concluding ? { ...unflagged, column: 'delivered', stage: 'done', progress: { ...card.progress, percent: 100, label: 'Entregue' } } : { column: 'ready', stage: 'waiting_review', progress: { ...card.progress, percent: 95, label: 'Falta você concluir' } }) }
  }
  if (card.origin === 'session' && body.action !== 'archive') throw new Fail(409, FOLLOWS)
  switch (body.action) {
    case 'start': note(card, 'user', 'state', 'Card liberado para a IA.'); return { body: save(card, { stage: 'queued', released: true }) }
    case 'pause': note(card, 'user', 'state', 'Card pausado.'); return { body: save(card, { flag: 'paused', flagReason: 'Pausado por você.', hold: 'paused', lease: null }) }
    case 'resume': note(card, 'user', 'state', 'Card retomado.'); return { body: save(card, { ...unflagged, lease: 'live' }) }
    case 'retry': note(card, 'user', 'state', 'Nova tentativa pedida.'); return { body: save(card, { ...unflagged, lease: 'live' }) }
    case 'take_over': note(card, 'user', 'state', 'Você assumiu o card.', true); return { body: save(card, { flag: 'paused', flagReason: 'Assumido por você.', hold: 'taken_over', lease: null }) }
    case 'cancel': note(card, 'user', 'state', 'Execução cancelada.', true); return { body: save(card, { ...unflagged, lease: null, column: 'ideas', stage: 'idle' }) }
    case 'publish': if (card.stage !== 'waiting_publish') throw new Fail(409, 'O card não está esperando publicação.'); note(card, 'system', 'publish', 'Publicação iniciada.', true); return { body: save(card, { stage: 'publishing', lease: 'live', progress: { ...card.progress, percent: 96, label: 'Publicando' } }) }
    case 'archive': { const result = save(card, { archivedAt: Date.now() }); board.cards = board.cards.filter((c: Row) => c !== card); return { body: result } }
    default: throw new Fail(400, 'Ação inválida.')
  }
}

// ---------- servidor ----------
const json = (body: Row, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const server = Bun.serve({
  port: PORT, hostname: '127.0.0.1', idleTimeout: 0,
  async fetch(request) {
    const url = new URL(request.url)
    const { pathname } = url
    const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
    const body: Row = ['POST', 'PATCH'].includes(request.method) ? await request.json().catch(() => ({})) as Row : {}
    try {
      if (pathname.startsWith('/__mock/')) return control(pathname.slice(8), body)
      if (pathname === '/v1/access') return json({ passwordLogin: true })
      if (pathname === '/v1/login') {
        if (body.password !== PASSWORD) throw new Fail(401, 'Senha inválida.')
        const created = crypto.randomUUID(); tokens.add(created)
        return json({ token: created, machines: [...pcs.values()].map(pc => ({ id: pc.id, online: pc.online })) })
      }
      const route = /^\/(?:pc\/([^/]+)\/)?v1\/(.+)$/.exec(pathname)
      if (!route) return DIST ? statics(pathname) : json({ error: 'Use o Vite para abrir o console.' }, 404)
      if (!tokens.has(token)) throw new Fail(401, 'Dispositivo não pareado.')
      const path = route[2]!
      if (request.method !== 'GET') log.push({ method: request.method, path: pathname, body: path.endsWith('/part') ? { index: body.index } : body })
      if (!route[1]) {
        if (path === 'logout') { tokens.delete(token); return json({ ok: true }) }
        if (path === 'elevate') { if (body.password !== PASSWORD) throw new Fail(401, 'Senha inválida.'); elevated.add(token); return json({ ok: true, expiresAt: Date.now() + 3_600_000 }) }
        if (/^hosts\/[^/]+\/enrollment$/.test(path)) return json(request.method === 'DELETE' ? { ok: true } : { hostId: path.split('/')[1], code: 'codigo-de-exemplo-0123456789', expiresAt: Date.now() + 600_000, ttlSeconds: 600 })
        if (path === 'kanban/events') { if (kanbanOff) throw new Fail(503, 'O Kanban ainda não foi configurado nesta instalação.'); return boardHub.stream(url, request.signal) }
      }
      const pc = route[1] ? pcs.get(decodeURIComponent(route[1])) : undefined
      if (route[1] && (!pc || !pc.online) && !(path === 'github' && !body.project)) throw new Fail(503, 'PC offline.', { offline: true, since: null })
      if (pc && path === 'events') return pc.hub.stream(url, request.signal, item => !item.type.startsWith('terminal') || elevated.has(token))
      const key = request.headers.get('idempotency-key')
      if (request.method !== 'GET' && !key) throw new Fail(400, 'Falta Idempotency-Key.')
      const known = key ? replies.get(key) : undefined
      if (known) return json(known.body, known.status)
      const result = pc ? await host(pc, request.method, path, url, body, token) : path.startsWith('kanban/') ? kanban(request.method, path.slice(7), body, url, token) : (() => { throw new Fail(404, 'Operação desconhecida.') })()
      const reply = { status: result.status ?? 200, body: result.body }
      if (key) replies.set(key, reply)
      return json(reply.body, reply.status)
    } catch (error) {
      if (error instanceof Fail) return json({ error: error.message, ...error.extra }, error.status)
      console.error(error)
      return json({ error: 'Falha no simulador.' }, 500)
    }
  },
})
function control(action: string, body: Row): Response {
  const pc = pcs.get(body.pc ?? 'casa')!
  if (action === 'reset') reset()
  else if (action === 'drop') { for (const p of pcs.values()) p.hub.drop(); boardHub.drop() }
  else if (action === 'online') {
    pc.online = body.online
    if (!body.online) pc.hub.drop()
    // Os cards deste PC mudam de estado (PC desligado) e o quadro fica sabendo.
    for (const card of board.cards) if ((card.session?.host ?? card.project.host) === pc.id) save(card, {})
  }
  else if (action === 'epoch') { const old = pc.hub; pc.hub = new Hub(); old.drop() }
  else if (action === 'kanban') { kanbanOff = body.off === true; boardHub.drop() }
  else if (action === 'uploads') { slowParts = body.slow ?? 0; failParts = body.fail ?? 0 }
  else if (action === 'elevation') elevated.clear()
  // {pc, change}: muda o que o PC informa em runtime, como tunnelConfigured.
  else if (action === 'runtime') Object.assign(pc.runtime, body.change)
  else if (action === 'message') append(pc, body.session, { role: 'assistant', text: body.text })
  else if (action === 'pending') { pc.data.pending.push(body.pending); pc.hub.publish('pending', { pending: body.pending }); asked(pc, body.pending.session) }
  else if (action === 'card') save(board.cards.find((c: Row) => c.number === body.number), body.change)
  // {pc, session, change}: muda uma conversa como o PC faria (situation, progress, tests...), e o card dela acompanha.
  else if (action === 'session') { const row = session(pc, body.session); if (body.change.situation) situate(pc, row, body.change.situation, body.change.situationText ?? row.situationText, body.change); else touch(pc, row, body.change) }
  // {number, change}: um card.live com os valores dados, sem gravar nada.
  else if (action === 'live') live(board.cards.find((c: Row) => c.number === body.number), body.change)
  // {text}: o que a próxima transcrição devolve.
  else if (action === 'speech') speech = body.text
  else if (action === 'log') return json({ items: log })
  else return json({ error: 'Controle desconhecido.' }, 404)
  return json({ ok: true })
}
async function statics(pathname: string): Promise<Response> {
  const path = normalize(pathname === '/' ? '/index.html' : decodeURIComponent(pathname))
  const file = Bun.file(join(process.env.OTG_MOCK_DIST ?? join(import.meta.dir, '..', 'dist'), path))
  if (path.includes('..') || !await file.exists()) return new Response('Não encontrado', { status: 404 })
  return new Response(file, { headers: { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' } })
}
console.log('Simulador em ' + server.url + (DIST ? ' servindo dist com a CSP do servidor' : ''))
