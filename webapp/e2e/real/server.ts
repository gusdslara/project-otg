// Sobe o relay, uma máquina e o motor do Kanban de verdade (src/), com Postgres embutido, um repositório local e agentes falsos.
// Roda com node, com HOME e TMPDIR descartáveis: nada aqui lê as conversas ou as contas do usuário.
// Para provar os avisos com o site fechado num navegador de verdade: OTG_REAL_PUSH é o arquivo de chaves e inscrições do
// push (aí o relay avisa pelo serviço do navegador) e OTG_REAL_KEEP é uma pasta que sobrevive ao reinício do servidor.
import { randomBytes, scryptSync } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { digest, secret, serve } from '../../../src/common.ts'
import { createHost } from '../../../src/host.ts'
import { kanbanNotices } from '../../../src/kanban-routes.ts'
import { createPush } from '../../../src/push.ts'
import { connectRelay, createRelay } from '../../../src/relay.ts'
import { Store } from '../../../src/store.ts'
import { scene } from '../../../test/kanban/scene.ts'
import { sh, skip, startPostgres, stopCluster } from '../../../test/kanban/support.ts'

const port = Number(process.env.OTG_REAL_PORT)
if (!homedir().startsWith(tmpdir())) throw new Error('Use um HOME descartável dentro do TMPDIR.')
await startPostgres()
if (skip) throw new Error(skip)

const kept = process.env.OTG_REAL_KEEP
const folder = kept ?? mkdtempSync(join(tmpdir(), 'otg-real-'))
if (kept && !kept.startsWith(tmpdir())) throw new Error('OTG_REAL_KEEP tem de ficar dentro do TMPDIR.')
mkdirSync(folder, { recursive: true })
writeFileSync(join(folder, 'agente.cjs'), "const send = m => console.log(JSON.stringify({ jsonrpc: '2.0', ...m }))\n" +
  "const say = text => send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } })\n" +
  "const asked = new Map()\n" +
  "require('node:readline').createInterface({ input: process.stdin }).on('line', line => {\n  const m = JSON.parse(line)\n" +
  "  if (!m.method && asked.has(m.id)) { send({ id: asked.get(m.id), result: { stopReason: 'end_turn' } }); asked.delete(m.id); return }\n" +
  "  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true }, sessionCapabilities: { resume: {} } } } })\n" +
  "  if (m.method === 'session/new' || m.method === 'session/resume') send({ id: m.id, result: { sessionId: 's-' + process.pid } })\n" +
  "  if (m.method !== 'session/prompt') return\n  const text = m.params.prompt.at(-1).text\n" +
  "  send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Editar a.txt', kind: 'edit', status: 'pending', rawInput: { path: 'a.txt' } } } })\n" +
  "  send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', content: [{ type: 'diff', path: 'a.txt', oldText: 'um', newText: 'dois' }] } } })\n" +
  // O texto do pedido escolhe como o turno acaba, e "espere N" segura o fim por N segundos (dá tempo de fechar o site).
  "  const wait = Number(/espere (\\d+)/.exec(text)?.[1] ?? 0) * 1000 || (text.includes('devagar') ? 2500 : 400)\n" +
  "  const stop = text.includes('recuse') ? 'refusal' : text.includes('cancele') ? 'cancelled' : text.includes('falhe') ? 'motivo_de_teste' : 'end_turn'\n" +
  "  say('eco: ')\n  setTimeout(() => say(text), 150)\n" +
  "  if (text.includes('pergunte')) setTimeout(() => { asked.set('q' + m.id, m.id); send({ id: 'q' + m.id, method: 'elicitation/create', params: { sessionId: 's', mode: 'form', message: 'Pergunta de teste', requestedSchema: { type: 'object', properties: { cor: { type: 'string', title: 'Qual cor de teste?', enum: ['Azul', 'Verde'] } } } } }) }, wait)\n" +
  "  else if (text.includes('peça')) setTimeout(() => { asked.set('p' + m.id, m.id); send({ id: 'p' + m.id, method: 'session/request_permission', params: { sessionId: 's', toolCall: { toolCallId: 't2', title: 'Rodar o comando de teste', kind: 'execute', rawInput: { command: 'echo teste' } }, options: [{ optionId: 'sim', name: 'Permitir', kind: 'allow_once' }, { optionId: 'nao', name: 'Negar', kind: 'reject_once' }] } }) }, wait)\n" +
  "  else setTimeout(() => send({ id: m.id, result: { stopReason: stop } }), wait)\n})\n")
writeFileSync(join(folder, 'agy'), '#!/bin/sh\n[ "$1" = --version ] && echo 1.0.0 && exit\nexec "' + process.execPath + '" "' + join(folder, 'agente.cjs') + '"\n', { mode: 0o700 })
// Socket próprio: sem isto o terminal do teste cairia no mesmo tmux do host em uso.
process.env.TMUX_TMPDIR = folder
process.env.PATH = folder + ':' + process.env.PATH

const world = await scene(undefined, { enabled: false, autoStart: false, autoReview: false })
const engine = world.start()
const ticking = setInterval(() => { void engine.tick().catch(() => {}) }, 100)

const project = join(folder, 'projeto')
if (!existsSync(project)) {
  mkdirSync(project)
  sh(project, 'init', '-q', '-b', 'main')
  writeFileSync(join(project, 'a.txt'), 'um\n')
  sh(project, 'add', '-A'); sh(project, 'commit', '-qm', 'inicio')
  writeFileSync(join(project, 'a.txt'), 'dois\n')
}
const store = new Store(join(folder, 'db.sqlite'))
// bun run e2e:voz: uma pergunta do Claude do terminal, para ditar a resposta.
const question = process.env.OTG_REAL_QUESTION
// Nela o agente de mentira repete o que recebe, em voz alta: as instruções que o OTG soma ao pedido levariam minutos para ser lidas.
if (question) store.configure('sharpen', 'off')
const host = createHost({ id: 'casa', name: 'PC de teste', database: join(folder, 'db.sqlite'), projects: [{ id: 'otg', name: 'Projeto real', cwd: project }], claudeHooks: Boolean(question) }, store)
if (question) store.openHook({ id: 'pergunta', project: 'otg', providerId: 'terminal', expiry: Date.now() + 3_600_000, data: { kind: 'question', title: 'Pergunta', questions: [{ question, options: [{ label: 'Criar outro' }] }] } })

const hostToken = secret(), salt = randomBytes(16).toString('hex')
const push = process.env.OTG_REAL_PUSH ? createPush(process.env.OTG_REAL_PUSH) : undefined
if (push) await kanbanNotices(world.service, push)
const relay = createRelay({ casa: digest(hostToken) }, undefined, { salt, hash: scryptSync('senha-de-teste', salt, 32).toString('hex') }, undefined, undefined, { kanban: world.service, push })
const server = serve({ bind: '127.0.0.1', port, web: true }, relay, relay.bodyLimit)
const cancel = new AbortController()
void connectRelay('http://127.0.0.1:' + port, 'casa', hostToken, request => host.handle(request, request.webLogin === true), () => store.deviceHashes(), cancel.signal, { hub: host.hub, watch: host.setRemoteWatch, terminals: () => store.terminalHashes() })

let closing = false
async function close() {
  if (closing) return
  closing = true
  clearInterval(ticking); cancel.abort(); host.close(); server.close(); server.closeAllConnections()
  await world.close().catch(() => {}); await stopCluster().catch(() => {})
  // Os terminais do host moram no servidor tmux dele, na pasta do estado; o "otg" é o das versões antigas.
  spawnSync('tmux', ['-S', join(folder, 'terminal', 'tmux.sock'), 'kill-server'])
  spawnSync('tmux', ['-L', 'otg', 'kill-server'], { env: { ...process.env, TMUX_TMPDIR: folder } })
  store.close(); if (!kept) rmSync(folder, { recursive: true, force: true })
  process.exit(0)
}
process.on('SIGTERM', () => void close())
process.on('SIGINT', () => void close())
