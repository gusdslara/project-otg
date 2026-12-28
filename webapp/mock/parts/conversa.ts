// Conversa: mensagens, fila, anexos, voz, arquivos e git.
import { CHUNK, Fail, type Part, type Pc, Reply, STEP, isOld, sleep, world } from '../core'
import { type Row, type Situation, pictures, progressOf, tests } from '../data'
import { pictureSize } from '../png'
import { line, session, situate } from './sessoes'
import { report, sessionUsage } from './uso'

export const history = (pc: Pc, id: string): Row[] => pc.data.messages[id] ??= []
export function append(pc: Pc, id: string, message: Row) { const list = history(pc, id); const row: Row = { sequence: (list.at(-1)?.sequence ?? 0) + 1, at: Date.now(), ...message }; list.push(row); pc.hub.publish('message', { session: id, message: row }); return row }
export const setQueue = (pc: Pc, id: string, list: Row[]) => { pc.queue.set(id, list); pc.hub.publish('queue', { session: id, queue: list }) }
export const attached = (ids: string[] = []) => ids.map(id => { const u = world.uploads.get(id); if (!u || u.state !== 'ready') throw new Fail(409, 'O anexo ainda não terminou de chegar.'); return { id, name: u.name, mime: u.mime, size: u.size, kind: u.kind } })
/** Em uma conversa que continua, "Padrão" vira o nome do modelo; sem saber qual é, a máquina recusa. */
function standard(pc: Pc, row: Row, model: string): string {
  if (model !== 'default') return model
  const known = pc.data.agents.find((agent: Row) => agent.id === row.agent)?.models[0].resolved
  if (!known) throw new Fail(409, 'O agente não disse qual é o modelo padrão dele. Escolha o modelo pelo nome.')
  return known
}
export const STEPS = ['Entender o pedido', 'Rodar os testes', 'Responder']
export async function run(pc: Pc, row: Row, text: string, attachments: Row[]) {
  const stop = new AbortController()
  pc.stops.set(row.id, stop)
  const activity = (value: Row | null) => { if (value) row.activity = value; else delete row.activity; pc.hub.publish('activity', { session: row.id, activity: value }) }
  const step = async (times = 1) => { await sleep(STEP * times); if (stop.signal.aborted) throw new Error('parado') }
  // O progresso vem da lista de tarefas da própria IA, como na máquina.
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
    // Para o teste que precisa da IA trabalhando, por mais lento que o navegador esteja: só acaba quando a pessoa interrompe.
    while (/sem parar/i.test(text)) await step(10)
    message.tool = { ...tool, output: '12 testes passaram', state: 'done', endedAt: Date.now() }
    pc.hub.publish('message.update', { session: row.id, message })
    activity({ phase: 'writing', label: '', since: Date.now() })
    situate(pc, row, 'working', 'Escrevendo a resposta', { progress: plan(2), tests: tests('passed', Date.now(), { total: 12, passed: 12, failed: 0, skipped: 0, summary: '12 de 12 testes passaram.', startedAt: started, durationMs: Date.now() - started }) })
    const reply = 'Recebi: **' + (text || 'anexos') + '**.\n\n' + (attachments.length ? 'Li ' + attachments.map(a => a.name).join(', ') + '.\n\n' : '') + 'Os testes passaram e nada mais precisou mudar. Este texto chega aos poucos, como numa resposta de verdade.'
    for (let at = 0; at < reply.length; at += 14) { row.draft = reply.slice(0, at + 14); pc.hub.publish('draft', { session: row.id, offset: at, text: reply.slice(at, at + 14) }); await step() }
    append(pc, row.id, { role: 'assistant', text: reply })
    const usage = (pc.data.usage ??= {})[row.id] = { contextTokens: 91_000, contextWindow: 1_000_000, inputTokens: 120_000, cacheReadTokens: 100_000, cacheWriteTokens: 19_000, outputTokens: 900, ...(row.agent === 'claude' ? { costUsd: 0.21 } : {}) }
    pc.hub.publish('usage', { session: row.id, usage })
    if (row.model && row.model !== 'default') row.used = { model: row.model, label: null, effort: row.effort, at: Date.now() }
    end = ['done', 'Recebi: ' + (text || 'anexos') + '.', { progress: plan(3), answered: Date.now() }]
  } catch { end = ['interrupted', 'Você interrompeu a IA.', { stoppedBy: 'user', reason: 'Você interrompeu a IA.', tests: row.tests?.state === 'running' ? null : row.tests }] }
  delete row.draft
  pc.hub.publish('draft', { session: row.id, offset: 0, text: '' })
  activity(null)
  pc.stops.delete(row.id)
  situate(pc, row, end[0], end[1], { finished: Date.now(), ...end[2] })
  const next = pc.queue.get(row.id)?.[0]
  if (next) { setQueue(pc, row.id, pc.queue.get(row.id)!.slice(1)); Object.assign(row, next.run); void run(pc, row, next.text, next.attachments) }
}
export function detail(pc: Pc, id: string, before?: string | null): Row {
  const row = session(pc, id)
  const all = history(pc, id).filter(m => !before || m.sequence < Number(before))
  const messages = all.slice(-60)
  return { session: { ...line(row), subagents: pc.data.subagents?.[id] ?? [] }, messages, before: all.length > messages.length ? messages[0]!.sequence : null, running: pc.stops.has(id) || ['working', 'question', 'permission'].includes(row.situation),
    draft: row.draft ?? null, now: Date.now(), epoch: pc.hub.epoch, seq: pc.hub.seq, activity: row.activity ?? null, queue: pc.queue.get(id) ?? [], usage: pc.data.usage?.[id] ?? {}, todos: pc.data.todos?.[id] ?? [], mode: row.mode ?? 'bypassPermissions',
    cwd: row.cwd ?? '/home/demo/dev/' + row.project.replace(/^p-/, ''), branch: pc.data.branches?.[id] ?? null, card: row.card ?? null, pending: pc.data.pending.filter((p: Row) => p.session === id), ...(row.folderProblem ? { folderProblem: row.folderProblem } : {}) }
}
/** Como a máquina decide quem transcreve: sem escolha, o motor instalado nele e, só para o ditado, a primeira chave salva. */
export function transcriber(pc: Pc, dictation: boolean): string | null {
  const { transcription, configured } = pc.data.settings
  const kind = transcription || (pc.data.localVoice ? 'local' : dictation ? ['gemini', 'openai'].find(name => configured.includes(name + 'Key')) : '')
  return kind && (kind === 'local' ? pc.data.localVoice : configured.includes(kind + 'Key')) ? kind : null
}
export function capabilities(pc: Pc): Row {
  const ready = Boolean(transcriber(pc, true))
  return { ...pc.data.capabilities, transcription: { ready, reason: ready ? null : 'Para falar sem chave, rode scripts/install-voice.sh na pasta do OTG desta máquina. Ou salve uma chave do Gemini ou da OpenAI em Ajustes.' } }
}
/** As escolhas de voz como valem de verdade (settings.effective da máquina): null é ninguém. */
export function inEffect(pc: Pc): Row {
  const { configured, voiceKind, voiceModel } = pc.data.settings
  return {
    local: pc.data.localVoice, transcription: transcriber(pc, false), dictation: transcriber(pc, true),
    command: ['gemini', 'openai'].includes(voiceKind) && voiceModel && configured.includes(voiceKind + 'Key') ? voiceKind : 'claude',
  }
}
export const hash = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
export function files(pc: Pc, data: Row): Row {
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
  if ((data.hash ?? null) !== (text === undefined ? null : hash(text))) throw new Fail(409, 'O arquivo mudou na máquina desde que foi aberto.')
  pc.files.set(path, data.content)
  return { hash: hash(data.content) }
}
export function git(pc: Pc, data: Row): Row {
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

export const conversa: Part = {
  host: {
    'GET sessions/:id': ({ pc, id, url }) => { if (id === 'usage') return report(pc); if (url.searchParams.get('usage') === '1' && !isOld(pc)) return sessionUsage(pc, session(pc, id)); if (url.searchParams.get('full') !== '1') throw new Fail(400, 'O console novo deve usar full=1.'); return detail(pc, id, url.searchParams.get('before')) },
    'GET sessions/:id/before/:cursor': ({ pc, id, second }) => detail(pc, id, second),
    'POST message': ({ pc, body }) => {
      const row = session(pc, body.session)
      const attachments = attached(body.attachments)
      const stop = pc.stops.get(row.id), now = (stop && pc.queue.get(row.id)?.findLast(item => item.run)?.run) ?? row
      const chosen = { model: body.model === undefined ? now.model ?? null : standard(pc, row, body.model), effort: body.effort === undefined ? now.effort ?? null : body.effort }
      if (body.mode) row.mode = body.mode
      if (!stop || isOld(pc)) Object.assign(row, chosen)
      if (!stop) { void run(pc, row, body.text ?? '', attachments); return new Reply(202, { session: line(row) }) }
      const item = { id: crypto.randomUUID(), text: body.text ?? '', attachments, created: Date.now(), ...(isOld(pc) ? {} : { run: chosen }) }
      setQueue(pc, row.id, body.now ? [item, ...(pc.queue.get(row.id) ?? [])] : [...(pc.queue.get(row.id) ?? []), item])
      if (body.now) stop.abort()
      return new Reply(202, { session: line(row), queued: true })
    },
    'POST queue': ({ pc, body }) => {
      const list = [...(pc.queue.get(body.session) ?? [])], index = list.findIndex(i => i.id === body.id)
      if (index < 0) throw new Fail(409, 'Esta mensagem já saiu da fila.')
      const [item] = list.splice(index, 1)
      if (body.action === 'edit') list.splice(index, 0, { ...item, text: body.text })
      if (body.action === 'move') { const at = body.before ? list.findIndex(i => i.id === body.before) : list.length; list.splice(at, 0, item!) }
      setQueue(pc, body.session, list)
      return { queue: list }
    },
    'POST interrupt': ({ pc, body }) => {
      const stop = pc.stops.get(body.session), row = session(pc, body.session)
      if (stop) stop.abort()
      // As conversas de exemplo que já nascem trabalhando não têm um turno do simulador por trás.
      else if (row.situation === 'working') { delete row.activity; situate(pc, row, 'interrupted', 'Você interrompeu a IA.', { stoppedBy: 'user', reason: 'Você interrompeu a IA.', finished: Date.now(), tests: row.tests?.state === 'running' ? null : row.tests }) }
      else if (row.retry) situate(pc, row, 'interrupted', 'Você interrompeu a IA.', { stoppedBy: 'user', reason: 'Você interrompeu a IA.', retry: null })
      else throw new Fail(409, 'A sessão não está em execução.')
      return new Reply(202, { ok: true })
    },
    'POST transcribe': ({ pc, body }) => {
      const row = world.uploads.get(body.upload), able = capabilities(pc).transcription
      if (!row || row.state !== 'ready') throw new Fail(404, 'Anexo não encontrado ou expirado.')
      if (!['audio', 'video'].includes(row.kind)) throw new Fail(415, 'Este anexo não tem som para transcrever.')
      if (!able.ready) throw new Fail(503, able.reason, { setup: true })
      return { text: world.speech }
    },
    'POST files': ({ pc, body }) => files(pc, body),
    'POST git': ({ pc, body }) => git(pc, body),
    'GET uploads/:id': ({ id }) => { const row = found(id); return { id: row.id, state: row.state, parts: row.parts, received: Object.keys(row.chunks).map(Number), size: row.size, name: row.name, mime: row.mime, kind: row.kind } },
    'GET uploads/:id/content': ({ id, url }) => {
      const row = found(id)
      if (url.searchParams.get('size') === 'thumb') {
        if (row.kind !== 'image') throw new Fail(415, 'Este anexo não é uma imagem.')
        // A máquina reduz com o ffmpeg; aqui só os prints de exemplo têm miniatura, e o resto vai inteiro.
        const whole = Buffer.concat(Object.values<Buffer>(row.chunks)), small = row.thumb ?? { data: whole, ...pictureSize(whole) }
        if (!small.width) throw new Fail(422, 'Não foi possível abrir esta imagem.')
        return { data: small.data.toString('base64'), mime: small.mime ?? row.mime, width: small.width, height: small.height }
      }
      const part = Number(url.searchParams.get('part') ?? 0)
      return { data: Buffer.from(row.chunks[part]).toString('base64'), part, parts: row.parts, mime: row.mime }
    },
    'POST uploads': ({ body }) => {
      const id = crypto.randomUUID(), mime = String(body.mime)
      world.uploads.set(id, { id, name: body.name, size: body.size, mime, parts: Math.max(1, Math.ceil(body.size / CHUNK)), state: 'open', chunks: {}, kind: mime === 'application/pdf' ? 'pdf' : ['image', 'audio', 'video'].find(k => mime.startsWith(k + '/')) ?? 'file' })
      return new Reply(201, { id, chunkSize: CHUNK, parts: world.uploads.get(id)!.parts, received: [] })
    },
    'POST uploads/:id/cancel': ({ id }) => { found(id); world.uploads.delete(id); return { ok: true } },
    'POST uploads/:id/part': async ({ id, body }) => {
      const row = found(id)
      if (world.slowParts) await sleep(world.slowParts)
      if (world.failParts > 0) { world.failParts--; throw new Fail(400, 'Falha simulada na parte.') }
      const bytes = Buffer.from(body.data, 'base64')
      if (bytes.length !== (body.index === row.parts - 1 ? row.size - body.index * CHUNK : CHUNK)) throw new Fail(400, 'Tamanho da parte incorreto.')
      row.chunks[body.index] = bytes
      return { received: Object.keys(row.chunks).map(Number) }
    },
    'POST uploads/:id/complete': ({ id }) => {
      const row = found(id)
      if (Object.keys(row.chunks).length !== row.parts) throw new Fail(409, 'Ainda faltam partes do arquivo.')
      row.state = 'ready'
      return { id: row.id, name: row.name, mime: row.mime, size: row.size, kind: row.kind }
    },
  },
  control: {
    message: (body, pc) => { append(pc, body.session, { role: 'assistant', text: body.text }) },
    uploads: body => { world.slowParts = body.slow ?? 0; world.failParts = body.fail ?? 0 },
    // {text}: o que a próxima transcrição devolve.
    speech: body => { world.speech = body.text },
  },
  reset() {
    world.slowParts = 0; world.failParts = 0; world.uploads.clear(); world.speech = 'Rode os testes e me avise quando terminar.'
    // Os prints que as conversas de exemplo mostram já estão na máquina, com a miniatura pronta.
    for (const picture of pictures().slice(0, 2)) world.uploads.set(picture.id, { id: picture.id, name: picture.name, size: picture.data.length, mime: picture.mime, parts: 1, state: 'ready', chunks: { 0: picture.data }, kind: 'image', thumb: picture.thumb })
  },
}
function found(id: string): Row { const row = world.uploads.get(id); if (!row) throw new Fail(404, 'Anexo não encontrado ou expirado.'); return row }
