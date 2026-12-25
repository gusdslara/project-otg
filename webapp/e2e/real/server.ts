// Sobe o relay, um PC e o motor do Kanban de verdade (src/), com Postgres embutido, um repositório local e agentes falsos.
// Roda com node, com HOME e TMPDIR descartáveis: nada aqui lê as conversas ou as contas do usuário.
import { randomBytes, scryptSync } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { digest, secret, serve } from '../../../src/common.ts'
import { createHost } from '../../../src/host.ts'
import { connectRelay, createRelay } from '../../../src/relay.ts'
import { Store } from '../../../src/store.ts'
import { scene } from '../../../test/kanban/scene.ts'
import { sh, skip, startPostgres, stopCluster } from '../../../test/kanban/support.ts'

const port = Number(process.env.OTG_REAL_PORT)
if (!homedir().startsWith(tmpdir())) throw new Error('Use um HOME descartável dentro do TMPDIR.')
await startPostgres()
if (skip) throw new Error(skip)

const folder = mkdtempSync(join(tmpdir(), 'otg-real-'))
writeFileSync(join(folder, 'agente.cjs'), "const send = m => console.log(JSON.stringify({ jsonrpc: '2.0', ...m }))\n" +
  "const say = text => send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } })\n" +
  "require('node:readline').createInterface({ input: process.stdin }).on('line', line => {\n  const m = JSON.parse(line)\n" +
  "  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true }, sessionCapabilities: { resume: {} } } } })\n" +
  "  if (m.method === 'session/new' || m.method === 'session/resume') send({ id: m.id, result: { sessionId: 's-' + process.pid } })\n" +
  "  if (m.method !== 'session/prompt') return\n  const text = m.params.prompt.at(-1).text\n" +
  "  send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Editar a.txt', kind: 'edit', status: 'pending', rawInput: { path: 'a.txt' } } } })\n" +
  "  send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', content: [{ type: 'diff', path: 'a.txt', oldText: 'um', newText: 'dois' }] } } })\n" +
  "  say('eco: ')\n  setTimeout(() => say(text), 150)\n  setTimeout(() => send({ id: m.id, result: { stopReason: 'end_turn' } }), text.includes('devagar') ? 2500 : 400)\n})\n")
writeFileSync(join(folder, 'agy'), '#!/bin/sh\n[ "$1" = --version ] && echo 1.0.0 && exit\nexec "' + process.execPath + '" "' + join(folder, 'agente.cjs') + '"\n', { mode: 0o700 })
// Socket próprio: sem isto o terminal do teste cairia no mesmo tmux do host em uso.
process.env.TMUX_TMPDIR = folder
process.env.PATH = folder + ':' + process.env.PATH

const world = await scene(undefined, { enabled: false, autoStart: false, autoReview: false })
const engine = world.start()
const ticking = setInterval(() => { void engine.tick().catch(() => {}) }, 100)

const project = join(folder, 'projeto')
mkdirSync(project)
sh(project, 'init', '-q', '-b', 'main')
writeFileSync(join(project, 'a.txt'), 'um\n')
sh(project, 'add', '-A'); sh(project, 'commit', '-qm', 'inicio')
writeFileSync(join(project, 'a.txt'), 'dois\n')
const store = new Store(join(folder, 'db.sqlite'))
// bun run e2e:voz: uma pergunta do Claude do terminal, para ditar a resposta.
const question = process.env.OTG_REAL_QUESTION
const host = createHost({ id: 'casa', name: 'PC de teste', database: join(folder, 'db.sqlite'), projects: [{ id: 'otg', name: 'Projeto real', cwd: project }], claudeHooks: Boolean(question) }, store)
if (question) store.openHook({ id: 'pergunta', project: 'otg', providerId: 'terminal', expiry: Date.now() + 3_600_000, data: { kind: 'question', title: 'Pergunta', questions: [{ question, options: [{ label: 'Criar outro' }] }] } })

const hostToken = secret(), salt = randomBytes(16).toString('hex')
const relay = createRelay({ casa: digest(hostToken) }, undefined, { salt, hash: scryptSync('senha-de-teste', salt, 32).toString('hex') }, undefined, undefined, { kanban: world.service })
const server = serve({ bind: '127.0.0.1', port, web: true }, relay, relay.bodyLimit)
const cancel = new AbortController()
void connectRelay('http://127.0.0.1:' + port, 'casa', hostToken, request => host.handle(request, request.webLogin === true), () => store.deviceHashes(), cancel.signal, { hub: host.hub, watch: host.setRemoteWatch, terminals: () => store.terminalHashes() })

let closing = false
async function close() {
  if (closing) return
  closing = true
  clearInterval(ticking); cancel.abort(); host.close(); server.close(); server.closeAllConnections()
  await world.close().catch(() => {}); await stopCluster().catch(() => {})
  spawnSync('tmux', ['-L', 'otg', 'kill-server'], { env: { ...process.env, TMUX_TMPDIR: folder } })
  store.close(); rmSync(folder, { recursive: true, force: true })
  process.exit(0)
}
process.on('SIGTERM', () => void close())
process.on('SIGINT', () => void close())
