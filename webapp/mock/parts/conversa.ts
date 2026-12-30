// Conversa: mensagens, fila, anexos, voz, arquivos e git.
import { CHUNK, Fail, type Part, type Pc, Reply, STEP, isOld, sleep, world } from '../core'
import { type Row, type Situation, pictures, progressOf, tests } from '../data'
import { pictureSize } from '../png'
import { asides, commands, priced, reviewTool } from './comandos'
import { line, session, situate } from './sessoes'
import { report, sessionContext, sessionUsage } from './uso'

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
class Compacted extends Error {}
export const STEPS = ['Entender o pedido', 'Rodar os testes', 'Responder']
export async function run(pc: Pc, row: Row, text: string, attachments: Row[], voice = false) {
  const stop = new AbortController()
  pc.stops.set(row.id, stop)
  const activity = (value: Row | null) => { if (value) row.activity = value; else delete row.activity; pc.hub.publish('activity', { session: row.id, activity: value }) }
  const step = async (times = 1) => { await sleep(STEP * times); if (stop.signal.aborted) throw new Error('parado') }
  // O progresso vem da lista de tarefas da própria IA, como na máquina.
  const plan = (doing: number) => progressOf((pc.data.todos ??= {})[row.id] = STEPS.map((item, at) => ({ text: item, state: at < doing ? 'completed' : at === doing ? 'in_progress' : 'pending' })))
  append(pc, row.id, { role: 'user', text, ...(attachments.length ? { attachments } : {}), ...(voice ? { how: 'voice' } : {}) })
  situate(pc, row, 'working', 'Pensando', { finished: null, stoppedBy: null, reason: null, progress: plan(0), tests: null })
  let end: [Situation, string, Row]
  try {
    if (/^\/compact(\s|$)/.test(text)) {
      activity({ phase: 'compacting', label: '', since: Date.now() })
      situate(pc, row, 'working', 'Compactando o contexto')
      await step(20)
      const before = pc.data.usage?.[row.id]?.contextTokens ?? 91_000, usage = (pc.data.usage ??= {})[row.id] = { contextWindow: 1_000_000, ...pc.data.usage[row.id], contextTokens: 38_000, compactedAt: Date.now() }
      append(pc, row.id, { role: 'system', compacted: true, text: 'Contexto compactado: de ' + Math.round(before / 1000) + ' para 38 mil tokens.' })
      pc.hub.publish('usage', { session: row.id, usage })
      throw new Compacted()
    }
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
    if (/^\/(code-review|review|ultrareview|security-review|big-bets)\b/.test(text)) append(pc, row.id, { role: 'tool', text: 'ReportFindings', tool: reviewTool() })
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
  } catch (error) { end = error instanceof Compacted ? ['done', 'Contexto compactado.', { progress: null, answered: Date.now() }] : ['interrupted', 'Você interrompeu a IA.', { stoppedBy: 'user', reason: 'Você interrompeu a IA.', tests: row.tests?.state === 'running' ? null : row.tests }] }
  delete row.draft
  pc.hub.publish('draft', { session: row.id, offset: 0, text: '' })
  activity(null)
  pc.stops.delete(row.id)
  situate(pc, row, end[0], end[1], { finished: Date.now(), ...end[2] })
  const next = pc.queue.get(row.id)?.[0], forced = pc.forced.delete(row.id)
  if (next && (forced || end[0] !== 'interrupted')) { setQueue(pc, row.id, pc.queue.get(row.id)!.slice(1)); Object.assign(row, next.run); void run(pc, row, next.text, next.attachments) }
}
export function detail(pc: Pc, id: string, before?: string | null): Row {
  const row = session(pc, id)
  const all = history(pc, id).filter(m => !before || m.sequence < Number(before))
  const messages = all.slice(-60)
  return { session: { ...line(row), subagents: pc.data.subagents?.[id] ?? [] }, messages, before: all.length > messages.length ? messages[0]!.sequence : null, running: pc.stops.has(id) || ['working', 'question', 'permission'].includes(row.situation),
    draft: row.draft ?? null, now: Date.now(), epoch: pc.hub.epoch, seq: pc.hub.seq, activity: row.activity ?? null, queue: pc.queue.get(id) ?? [], usage: pc.data.usage?.[id] ?? {}, todos: pc.data.todos?.[id] ?? [], mode: row.mode ?? 'bypassPermissions',
    cwd: row.cwd ?? '/home/demo/dev/' + row.project.replace(/^p-/, ''), branch: pc.data.branches?.[id] ?? null, card: row.card ?? null, asides: isOld(pc) ? [] : asides(pc, id).slice(-3), pending: pc.data.pending.filter((p: Row) => p.session === id), ...(row.folderProblem ? { folderProblem: row.folderProblem } : {}) }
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
    ...(isOld(pc) ? {} : { speech: pc.data.localVoice ? 'local' : null }),
    command: ['gemini', 'openai'].includes(voiceKind) && voiceModel && configured.includes(voiceKind + 'Key') ? voiceKind : 'claude',
  }
}
const beep = (() => {
  const samples = 12_000, sound = Buffer.alloc(44 + samples * 2)
  sound.write('RIFF'); sound.writeUInt32LE(36 + samples * 2, 4); sound.write('WAVEfmt ', 8); sound.writeUInt32LE(16, 16); sound.writeUInt16LE(1, 20); sound.writeUInt16LE(1, 22)
  sound.writeUInt32LE(24_000, 24); sound.writeUInt32LE(48_000, 28); sound.writeUInt16LE(2, 32); sound.writeUInt16LE(16, 34); sound.write('data', 36); sound.writeUInt32LE(samples * 2, 40)
  for (let at = 0; at < samples; at++) sound.writeInt16LE(Math.round(4000 * Math.sin(at / 12)), 44 + at * 2)
  return sound
})()
export const hash = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const MADE_PDF = 'docs/relatorio-do-tema.pdf', madePdf = Buffer.from('%PDF-1.4\n% Relatório de exemplo do servidor simulado\n')
/** O que a conversa gerou: as imagens das ferramentas dela e, na do tema escuro, um PDF, um documento e um arquivo de código. */
function artifacts(pc: Pc, id: string): Row {
  const items: Row[] = []
  for (const message of pc.data.messages?.[id] ?? []) if (message.role !== 'user') for (const item of message.attachments ?? []) items.push({ source: 'upload', id: item.id, name: item.name, mime: item.mime, size: item.size, at: message.at })
  if (id === 's-direta') {
    const at = items[0]?.at ?? Date.now()
    items.push({ source: 'file', path: MADE_PDF, name: 'relatorio-do-tema.pdf', mime: 'application/pdf', size: madePdf.length, at })
    for (const [path, mime] of [['docs/contrato.md', 'text/markdown'], ['src/relay.ts', 'application/octet-stream']] as const) if (pc.files.has(path)) items.push({ source: 'file', path, name: path.split('/').at(-1), mime, size: pc.files.get(path)!.length, at })
  }
  return { known: true, items: items.reverse(), now: Date.now() }
}
export function files(pc: Pc, data: Row): Row {
  const path = String(data.path ?? '').replace(/^\.\/?/, '')
  if (data.action === 'list') {
    const start = path ? path + '/' : ''
    const found = new Map<string, Row>()
    for (const [name, text] of pc.files) if (name.startsWith(start)) { const [head, ...rest] = name.slice(start.length).split('/'); found.set(head!, rest.length ? { name: head, type: 'dir' } : { name: head, type: 'file', size: text.length }) }
    if (!found.size) throw new Fail(404, 'Arquivo ou pasta não encontrado.')
    return { path, items: [...found.values()], truncated: false }
  }
  if (data.action === 'fetch') {
    const bytes = path === MADE_PDF ? madePdf : pc.files.has(path) ? Buffer.from(pc.files.get(path)!) : undefined
    if (!bytes) throw new Fail(404, 'Arquivo ou pasta não encontrado.')
    if (Number(data.part ?? 0) !== 0) throw new Fail(400, 'Parte inválida.')
    return { data: bytes.toString('base64'), part: 0, parts: 1, size: bytes.length, name: path.split('/').at(-1), mime: path.endsWith('.pdf') ? 'application/pdf' : path.endsWith('.md') ? 'text/markdown' : 'application/octet-stream' }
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
    'GET sessions/:id': ({ pc, id, url }) => { if (id === 'usage') return report(pc); if (id === 'commands' && !isOld(pc)) return commands(url.searchParams.get('agent')!); if (url.searchParams.get('commands') === '1' && !isOld(pc)) return commands(session(pc, id).agent); if (url.searchParams.get('asides') === '1' && !isOld(pc)) return { items: asides(pc, id) }; if (url.searchParams.get('usage') === '1' && !isOld(pc)) return sessionUsage(pc, session(pc, id)); if (url.searchParams.get('context') === '1' && !isOld(pc)) return sessionContext(pc, session(pc, id))
      if (!isOld(pc) && url.searchParams.get('artifacts') === '1') { session(pc, id); return artifacts(pc, id) }
      if (!isOld(pc) && url.searchParams.has('agents')) { session(pc, id); const items = pc.data.subagents?.[id] ?? []; return { known: session(pc, id).agent === 'claude', items, now: Date.now() } }
      if (!isOld(pc) && url.searchParams.has('agent')) { const wanted = url.searchParams.get('agent')!, agent = pc.data.subagents?.[id]?.find((item: Row) => item.id === wanted); if (!agent) throw new Fail(404, 'Subagente não encontrado nesta conversa.'); return { agent, messages: pc.data.agentTalks[wanted], cut: false, now: Date.now() } }
      if (url.searchParams.get('full') !== '1') throw new Fail(400, 'O console novo deve usar full=1.'); return detail(pc, id, url.searchParams.get('before')) },
    'GET sessions/:id/before/:cursor': ({ pc, id, second }) => detail(pc, id, second),
    'POST message': ({ pc, body }) => {
      const row = session(pc, body.session)
      priced(row.agent, body)
      const attachments = attached(body.attachments)
      const stop = pc.stops.get(row.id), now = (stop && pc.queue.get(row.id)?.findLast(item => item.run)?.run) ?? row
      const chosen = { model: body.model === undefined ? now.model ?? null : standard(pc, row, body.model), effort: body.effort === undefined ? now.effort ?? null : body.effort }
      if (body.mode) row.mode = body.mode
      if (!stop || isOld(pc)) Object.assign(row, chosen)
      if (!stop) { void run(pc, row, body.text ?? '', attachments, body.voice); return new Reply(202, { session: line(row) }) }
      const item = { id: crypto.randomUUID(), text: body.text ?? '', attachments, created: Date.now(), ...(isOld(pc) ? {} : { run: chosen }) }
      setQueue(pc, row.id, body.now ? [item, ...(pc.queue.get(row.id) ?? [])] : [...(pc.queue.get(row.id) ?? []), item])
      if (body.now) { pc.forced.add(row.id); stop.abort() }
      return new Reply(202, { session: line(row), queued: true })
    },
    'POST queue': ({ pc, body }) => {
      const list = [...(pc.queue.get(body.session) ?? [])], index = body.action === 'continue' ? list.length - 1 : list.findIndex(i => i.id === body.id)
      if (index < 0) throw new Fail(409, 'Esta mensagem já saiu da fila.')
      if (body.action === 'send') { list.unshift(...list.splice(index, 1)); setQueue(pc, body.session, list); pc.forced.add(body.session) }
      const row = session(pc, body.session), stop = pc.stops.get(row.id)
      if (body.action === 'send' && stop) { stop.abort(); return { queue: list, session: line(row) } }
      if (body.action === 'send' || body.action === 'continue') {
        pc.forced.delete(row.id)
        const [first] = list.splice(0, 1)
        setQueue(pc, row.id, list)
        void run(pc, Object.assign(row, first!.run), first!.text, first!.attachments)
        return { queue: list, session: line(row) }
      }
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
    // A conversa por voz: ouvir devolve a fala combinada (__mock/speech) e falar devolve um som de meio segundo.
    'POST voice': ({ pc, body }) => {
      if (isOld(pc)) throw new Fail(404, 'Operação inexistente.')
      if (body.action === 'say') {
        if (typeof body.text !== 'string' || !/[\p{L}\p{N}]/u.test(body.text) || body.text.length > 600) throw new Fail(400, 'Texto inválido para falar.')
        if (!pc.data.localVoice) throw new Fail(503, 'Esta máquina ainda não tem voz. Rode scripts/install-voice.sh de novo na pasta do OTG.', { setup: true })
        return { audio: beep.toString('base64'), mime: 'audio/wav' }
      }
      const able = capabilities(pc).transcription
      if (!able.ready) throw new Fail(503, able.reason, { setup: true })
      if (body.action === 'open') return { ok: true }
      if (body.action !== 'hear') throw new Fail(400, 'Ação inválida.')
      const sound = Buffer.from(String(body.audio ?? ''), 'base64')
      if (!sound.length || sound.length % 2) throw new Fail(400, 'Áudio inválido.')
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
