import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, secret, serve, type Data, type Request } from '../src/common.ts'
import { EventHub } from '../src/events.ts'
import { createHost } from '../src/host.ts'
import { acpTool, claudeTool, finishTool, TodoTracker, unifiedDiff, unsharpened } from '../src/messages.ts'
import { connectRelay, createRelay } from '../src/relay.ts'
import { Store } from '../src/store.ts'
import { unescapeOutput } from '../src/terminal/tmux.ts'
import { acpContent, claudeContent, CHUNK, codexContent, hear } from '../src/uploads.ts'
import { temporaryFolder } from './temporary.ts'

const skip = process.env.OTG_TEST_LOOPBACK !== '1'
const get = (path: string, token = '', query?: Record<string, string>): Request => ({ path, token, method: 'GET', query })
const post = (path: string, body: Data, token = '', extra: Partial<Request> = {}): Request => ({ path, token, body, method: 'POST', requestId: randomUUID(), ...extra })

async function until<T>(check: () => T | undefined | false | Promise<T | undefined | false>, ms = 5000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(15)) { const value = await check(); if (value) return value }
  throw new Error('Tempo de espera do teste excedido.')
}

// An agent that echoes the prompt; "devagar" keeps the turn open until it is cancelled or a file appears.
const mock = (path: string) => `const readline = require('node:readline'), fs = require('node:fs');
const send = message => console.log(JSON.stringify({jsonrpc:'2.0',...message}));
const say = text => send({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
console.log('linha de log que não é JSON');
readline.createInterface({input: process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({id:m.id,result:{protocolVersion:1,agentCapabilities:{promptCapabilities:{image:true,audio:true},sessionCapabilities:{resume:{}}}}});
  if (m.method === 'session/new' || m.method === 'session/resume') send({id:m.id,result:{sessionId:'s-' + process.pid}});
  if (m.method === 'session/prompt') {
    fs.appendFileSync(${JSON.stringify(join(path, 'prompts'))}, JSON.stringify(m.params.prompt) + '\\n');
    const text = m.params.prompt.at(-1).text;
    send({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'tool_call',toolCallId:'t1',title:'Editar a.txt',kind:'edit',status:'pending',rawInput:{path:'a.txt'}}}});
    send({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'tool_call_update',toolCallId:'t1',status:'completed',content:[{type:'diff',path:'a.txt',oldText:'um\\ndois',newText:'um\\ntrês'}]}}});
    say('eco: ');
    // Apart enough for a busy machine to show the two pieces in two drafts.
    setTimeout(() => say(text), 400);
    const finish = () => setTimeout(() => send({id:m.id,result:{stopReason:'end_turn'}}), 600);
    if (!text.includes('devagar')) return finish();
    const timer = setInterval(() => { if (fs.existsSync(${JSON.stringify(join(path, 'pode'))})) { clearInterval(timer); finish(); } }, 20);
  }
});`

function app(options: { file?: string; /** The folder around the project is a project too. */ root?: boolean } = {}) {
  const path = temporaryFolder('otg-live-')
  const previous = process.env.PATH
  writeFileSync(join(path, 'mock.cjs'), mock(path))
  writeFileSync(join(path, 'agy'), `#!/bin/sh\nexec "${process.execPath}" "${join(path, 'mock.cjs')}"\n`, { mode: 0o700 })
  process.env.PATH = path + ':' + previous
  const project = join(path, 'projeto')
  mkdirSync(project)
  const file = options.file ?? join(path, 'db.sqlite')
  let store = new Store(file)
  const config = { id: 'casa', name: 'Casa', database: file, projects: [{ id: 'otg', name: 'OTG', cwd: project }, ...(options.root ? [{ id: 'raiz', name: 'dev (raiz)', cwd: path }] : [])] }
  // Nothing here looks at the real services of the agents.
  const timing = { online: async () => undefined }
  let host = createHost(config, store, timing)
  const token = store.pair(store.issuePairing(), 'Web')
  const call = async (method: 'GET' | 'POST', route: string, body?: Data, extra: Partial<Request> = {}) => {
    const answer = await host.handle(method === 'GET' ? { ...get('/v1/' + route, token), ...extra } : post('/v1/' + route, body ?? {}, token, extra))
    return answer
  }
  const prompts = () => { try { return readFileSync(join(path, 'prompts'), 'utf8').trim().split('\n').map(line => JSON.parse(line)) } catch { return [] } }
  return {
    path, project, call, prompts, token, get host() { return host }, get store() { return store },
    restart() { host.close(); store.close(); store = new Store(file); host = createHost(config, store, timing) },
    close() { host.close(); store.close(); process.env.PATH = previous; rmSync(path, { recursive: true, force: true }) },
  }
}

test('histórico de eventos retoma do ponto certo e avisa quando não alcança', () => {
  const hub = new EventHub('a')
  for (let i = 0; i < 4100; i++) hub.publish('x', { i })
  assert.deepEqual(hub.since(4098)?.map(item => item.seq), [4099, 4100])
  assert.deepEqual(hub.since(4100), [])
  assert.equal(hub.since(10), undefined)
  assert.equal(hub.since(9999), undefined)
})

test('turno publica rascunho incremental, ferramenta com diff e fim da sessão', async () => {
  const a = app()
  try {
    const items: Data[] = []
    a.host.hub.subscribe(item => { if (item) items.push(item) })
    a.host.setRemoteWatch(true)
    const { session } = (await a.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'olá' })).body
    await until(() => a.store.get(session.id).status === 'pronta')
    await wait(120)
    const drafts = items.filter(item => item.type === 'draft')
    let text = ''
    for (const item of drafts) text = text.slice(0, item.offset) + item.text
    assert.equal(text, '', 'o rascunho termina limpo')
    assert.ok(drafts.some(item => item.offset > 0), 'só o acréscimo é enviado')
    const detail = (await a.call('GET', 'sessions/' + session.id, undefined, { query: { full: '1' } })).body
    const tool = detail.messages.find((message: Data) => message.tool).tool
    assert.equal(tool.state, 'done')
    assert.equal(tool.diff[0].patch, '@@ -1,2 +1,2 @@\n um\n-dois\n+três')
    assert.equal(detail.messages.at(-1).text, 'eco: olá')
    assert.ok(items.some(item => item.type === 'message.update' && item.message.tool.state === 'done'))
    assert.equal(items.filter(item => item.type === 'session').at(-1)!.session.status, 'pronta')
  } finally { a.close() }
})

test('mensagens enviadas durante o turno entram na fila, em ordem, e podem ser editadas', async () => {
  const a = app()
  try {
    const { session } = (await a.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'devagar' })).body
    await until(() => a.prompts().length === 1)
    for (const text of ['segunda', 'terceira', 'some']) assert.equal((await a.call('POST', 'message', { session: session.id, text })).body.queued, true)
    const queue = (await a.call('GET', 'sessions/' + session.id, undefined, { query: { full: '1' } })).body.queue
    await a.call('POST', 'queue', { session: session.id, action: 'remove', id: queue[2].id })
    await a.call('POST', 'queue', { session: session.id, action: 'edit', id: queue[0].id, text: 'segunda editada' })
    const moved = await a.call('POST', 'queue', { session: session.id, action: 'move', id: queue[1].id, before: queue[0].id })
    assert.deepEqual(moved.body.queue.map((item: Data) => item.text), ['terceira', 'segunda editada'])
    writeFileSync(join(a.path, 'pode'), '')
    await until(() => a.prompts().length === 3 && a.store.get(session.id).status === 'pronta')
    assert.deepEqual(a.prompts().map(prompt => prompt.at(-1).text), ['devagar', 'terceira', 'segunda editada'])
  } finally { a.close() }
})

test('enviar agora interrompe o turno e passa na frente da fila; interromper sozinho mantém a fila parada', async () => {
  const a = app()
  try {
    const { session } = (await a.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'devagar' })).body
    await until(() => a.prompts().length === 1)
    await a.call('POST', 'message', { session: session.id, text: 'depois' })
    await a.call('POST', 'message', { session: session.id, text: 'devagar urgente', now: true })
    await until(() => a.prompts().length === 2)
    assert.equal(unsharpened(a.prompts()[1].at(-1).text), 'devagar urgente')
    await until(() => a.store.get(session.id).status === 'em execução')
    await a.call('POST', 'interrupt', { session: session.id })
    await until(() => a.store.get(session.id).status === 'interrompida')
    await wait(150)
    assert.equal(a.prompts().length, 2)
    assert.equal(a.store.queue(session.id).length, 1)
  } finally { a.close() }
})

test('turno cortado por reinício continua sozinho, e a segunda queda seguida espera mais', async () => {
  const a = app()
  try {
    const { session } = (await a.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'devagar' })).body
    await until(() => a.store.get(session.id).providerId && a.prompts().length === 1)
    a.restart()
    assert.equal(a.store.get(session.id).status, 'interrompida')
    await until(() => a.prompts().length === 2, 8000)
    assert.match(a.prompts()[1].at(-1).text, /reiniciou no meio do turno/)
    a.restart()
    const [{ attempts, next }] = a.store.retries()
    assert.equal(attempts, 2)
    assert.ok(next! - Date.now() > 8000, 'a primeira espera é de 3 s, a segunda de 10 s')
  } finally { a.close() }
})

test('anexo de várias partes é retomável, conferido e chega ao agente', async () => {
  const a = app()
  try {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(CHUNK + 500)])
    const sha256 = createHash('sha256').update(png).digest('hex')
    const upload = (await a.call('POST', 'uploads', { name: '../../foto.png', size: png.length, mime: 'image/png', sha256 })).body
    assert.equal(upload.parts, 2)
    const part = (index: number, bytes = png.subarray(index * CHUNK, (index + 1) * CHUNK)) =>
      a.call('POST', `uploads/${upload.id}/part`, { index, data: bytes.toString('base64') })
    assert.equal((await part(1)).status, 200)
    assert.equal((await part(0, png.subarray(0, 10))).status, 400)
    assert.equal((await a.call('POST', `uploads/${upload.id}/complete`)).status, 409)
    assert.equal((await a.call('POST', 'message', { session: 'x', attachments: [upload.id] })).status, 404)
    a.restart()
    assert.deepEqual((await a.call('GET', 'uploads/' + upload.id)).body.received, [1])
    await part(0)
    await part(0)
    const ready = (await a.call('POST', `uploads/${upload.id}/complete`)).body
    assert.equal(ready.kind, 'image')
    assert.ok(!ready.name.includes('/'))
    const back = await Promise.all([0, 1].map(async index => Buffer.from((await a.call('GET', `uploads/${upload.id}/content`, undefined, { query: { part: String(index) } })).body.data, 'base64')))
    assert.deepEqual(Buffer.concat(back), png)
    const { session } = (await a.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'veja', attachments: [upload.id] })).body
    await until(() => a.store.get(session.id).status === 'pronta')
    const [image, text] = a.prompts()[0]
    assert.equal(image.type, 'image')
    assert.equal(Buffer.from(image.data, 'base64').length, png.length)
    assert.match(text.text, /^veja\n\nAnexos salvos nesta máquina:/)
    assert.equal(a.store.page(session.id)[0].attachments[0].id, upload.id)
    assert.equal('path' in a.store.page(session.id)[0].attachments[0], false)
  } finally { a.close() }
})

test('conteúdo adulterado é recusado e imagem falsa vira arquivo comum', async () => {
  const a = app()
  try {
    const send = async (body: Data, bytes: Buffer) => {
      const { id } = (await a.call('POST', 'uploads', { size: bytes.length, ...body })).body
      await a.call('POST', `uploads/${id}/part`, { index: 0, data: bytes.toString('base64') })
      return a.call('POST', `uploads/${id}/complete`)
    }
    assert.equal((await send({ name: 'a.txt', mime: 'text/plain', sha256: '0'.repeat(64) }, Buffer.from('oi'))).status, 422)
    assert.equal((await send({ name: 'a.png', mime: 'image/png' }, Buffer.from('<svg/>'))).body.kind, 'file')
    assert.equal((await a.call('POST', 'uploads', { name: 'a', size: 300 * CHUNK })).status, 413)
  } finally { a.close() }
})

test('cada agente recebe o anexo no formato que entende', async () => {
  const path = temporaryFolder('otg-blocos-')
  try {
    const item = (name: string, kind: any, mime: string) => { writeFileSync(join(path, name), 'x'); return { id: name, name, kind, mime, size: 1, path: join(path, name) } }
    const image = item('a.png', 'image', 'image/png'), pdf = item('b.pdf', 'pdf', 'application/pdf'), audio = item('c.mp3', 'audio', 'audio/mpeg')
    const claude = claudeContent('oi', [image, pdf, audio], await hear([image, pdf, audio], async () => 'fala transcrita')) as Data[]
    assert.deepEqual(claude.map(block => block.type), ['image', 'document', 'text'])
    assert.match(claude[2].text, /fala transcrita/)
    assert.match((claudeContent('oi', [audio], await hear([audio])) as Data[])[0].text, /não foi transcrito/)
    // O que foi dito e os quadros do vídeo chegam aos três agentes, não só ao Claude.
    const video = item('d.mp4', 'video', 'video/mp4'), heard = { ...await hear([audio, video], async file => 'fala de ' + file.name), frames: new Map([['d.mp4', [Buffer.from('q1'), Buffer.from('q2')]]]) }
    const three = [claudeContent('oi', [audio, video], heard) as Data[], codexContent('oi', [audio, video], heard), acpContent('oi', [audio, video], { image: true }, heard)]
    for (const blocks of three) { assert.equal(blocks.filter(block => block.type === 'image').length, 2); assert.match(blocks.at(-1)!.text, /fala de c\.mp3[^]*fala de d\.mp4/) }
    assert.equal(three[1][0].url, 'data:image/jpeg;base64,' + Buffer.from('q1').toString('base64'))
    assert.deepEqual(acpContent('oi', [video], {}, heard).map(block => block.type), ['resource_link', 'text'])
    assert.deepEqual(acpContent('oi', [image, audio, pdf], { image: true, audio: true, embeddedContext: true }).map(block => block.type), ['image', 'audio', 'resource', 'text'])
    assert.deepEqual(acpContent('oi', [image], {}).map(block => block.type), ['resource_link', 'text'])
    assert.equal(claudeContent('oi', []), 'oi')
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('ferramentas do Claude guardam entrada, saída, diff e tarefas', () => {
  const tool = claudeTool({ id: 't', name: 'Edit', input: { file_path: 'a.ts', old_string: 'a\nb\nc', new_string: 'a\nB\nc' } }, 'Edit: a.ts')
  assert.equal(tool.diff![0].patch, '@@ -1,3 +1,3 @@\n a\n-b\n+B\n c')
  const done = finishTool(tool, { content: [{ type: 'text', text: 'ok' }] }, { filePath: 'a.ts', structuredPatch: [{ oldStart: 10, oldLines: 1, newStart: 10, newLines: 1, lines: ['-b', '+B'] }] })
  assert.equal(done.diff![0].patch, '@@ -10,1 +10,1 @@\n-b\n+B')
  assert.equal(done.output, 'ok')
  assert.equal(finishTool(tool, { content: 'x'.repeat(50_000) }).truncated, true)
  assert.equal(unifiedDiff('a', 'igual', 'igual'), undefined)
  assert.equal(acpTool({ status: 'failed' }, tool).state, 'error')
  const tracker = new TodoTracker()
  tracker.use('TaskCreate', { subject: 'um' })
  assert.deepEqual(tracker.use('TaskUpdate', { taskId: '1', status: 'completed' }), [{ text: 'um', state: 'completed' }])
})

test('arquivos respeitam a pasta, protegem credenciais e detectam mudança concorrente', async () => {
  const a = app()
  try {
    const target = { project: 'otg' }
    writeFileSync(join(a.path, 'fora.txt'), 'segredo')
    writeFileSync(join(a.project, 'a.txt'), 'um')
    writeFileSync(join(a.project, '.env'), 'X=1')
    symlinkSync(join(a.path, 'fora.txt'), join(a.project, 'link.txt'))
    symlinkSync(join(a.project, '.env'), join(a.project, 'disfarce.txt'))
    symlinkSync(a.path, join(a.project, 'pasta'))
    const act = (body: Data) => a.call('POST', 'files', { target, ...body })
    for (const path of ['../fora.txt', 'link.txt', '.env', 'disfarce.txt', 'pasta/fora.txt', '.git/config']) {
      assert.ok([403, 404].includes((await act({ action: 'read', path })).status), path)
    }
    for (const path of ['link.txt', 'pasta/novo.txt', '../novo.txt', '.env']) {
      assert.ok([403, 404].includes((await act({ action: 'write', path, content: 'x', hash: null })).status), path)
    }
    assert.equal(readFileSync(join(a.path, 'fora.txt'), 'utf8'), 'segredo')
    const read = (await act({ action: 'read', path: 'a.txt' })).body
    writeFileSync(join(a.project, 'a.txt'), 'dois')
    assert.equal((await act({ action: 'write', path: 'a.txt', content: 'três', hash: read.hash })).status, 409)
    const fresh = (await act({ action: 'read', path: 'a.txt' })).body
    assert.equal((await act({ action: 'write', path: 'a.txt', content: 'três', hash: fresh.hash })).status, 200)
    assert.equal(readFileSync(join(a.project, 'a.txt'), 'utf8'), 'três')
    assert.ok(!(await act({ action: 'list' })).body.items.some((item: Data) => item.name === '.env'))
  } finally { a.close() }
})

test('a pasta raiz que guarda os projetos aceita conversa, vem marcada como raiz, e o projeto criado nela aparece ao fim do turno', async () => {
  const a = app({ root: true })
  try {
    const listed = async () => (await a.call('GET', 'inventory')).body.projects.filter((item: Data) => ['otg', 'raiz'].includes(item.id) || item.name === 'novo').map((item: Data) => [item.name, item.root === true, item.available])
    assert.deepEqual(await listed(), [['OTG', false, true], ['dev (raiz)', true, true]])
    const started = await a.call('POST', 'start', { project: 'raiz', agent: 'antigravity', text: 'devagar: crie o projeto novo' })
    assert.equal(started.status, 201)
    await until(() => a.prompts().length === 1)
    execFileSync('git', ['init', '-q', join(a.path, 'novo')])
    assert.equal((await listed()).length, 2)
    writeFileSync(join(a.path, 'pode'), '')
    await until(() => a.store.get(started.body.session.id).status === 'pronta')
    assert.deepEqual(await until(async () => { const now = await listed(); return now.length === 3 && now }), [['OTG', false, true], ['dev (raiz)', true, true], ['novo', false, true]])
    // No projeto novo já se começa uma conversa.
    const fresh = (await a.call('GET', 'inventory')).body.projects.find((item: Data) => item.name === 'novo')
    assert.equal((await a.call('POST', 'start', { project: fresh.id, agent: 'antigravity', text: 'olá' })).status, 201)
  } finally { a.close() }
})

test('o que a conversa gerou: os arquivos que ela escreveu e ainda existem, sem credencial nem o que está fora da pasta, e qualquer um baixa em partes', async () => {
  const a = app()
  try {
    const session = a.store.create('otg', 'claude', 'Relatório')
    const wrote = (path: string, at: number) => a.store.append(session.id, 'tool', 'Write: ' + path, at, { tool: { id: path, name: 'Write', kind: 'edit', title: 'Write: ' + path, state: 'done', diff: [{ path, patch: '+x' }] } })
    mkdirSync(join(a.project, 'docs'), { recursive: true })
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1_300_000, 7)])
    writeFileSync(join(a.project, 'docs', 'relatorio.pdf'), pdf)
    writeFileSync(join(a.project, 'nota.md'), '# Nota')
    writeFileSync(join(a.project, '.env'), 'X=1')
    writeFileSync(join(a.path, 'fora.txt'), 'segredo')
    wrote(join(a.project, 'nota.md'), 1000); wrote('docs/relatorio.pdf', 2000); wrote(join(a.project, '.env'), 3000); wrote(join(a.path, 'fora.txt'), 4000); wrote('apagado.txt', 5000); wrote('nota.md', 6000)
    // O que a pessoa mandou não foi gerado pela conversa.
    a.store.append(session.id, 'user', 'veja', 7000, { attachments: [{ id: randomUUID(), name: 'meu.png', mime: 'image/png', size: 3, kind: 'image' }] })
    const { status, body } = await a.call('GET', 'sessions/' + session.id, undefined, { query: { artifacts: '1' } })
    assert.equal(status, 200)
    assert.equal(body.known, true)
    assert.deepEqual(body.items.map((item: Data) => [item.source, item.path, item.name, item.mime, item.size, item.at]), [
      ['file', 'nota.md', 'nota.md', 'text/markdown', 6, 6000], ['file', 'docs/relatorio.pdf', 'relatorio.pdf', 'application/pdf', pdf.length, 2000]])
    const fetch = (path: string, part?: number) => a.call('POST', 'files', { target: { session: session.id }, action: 'fetch', path, ...(part === undefined ? {} : { part }) })
    const first = (await fetch('docs/relatorio.pdf')).body, second = (await fetch('docs/relatorio.pdf', 1)).body
    assert.deepEqual([first.parts, first.size, first.mime, first.name, second.part], [2, pdf.length, 'application/pdf', 'relatorio.pdf', 1])
    assert.ok(Buffer.concat([Buffer.from(first.data, 'base64'), Buffer.from(second.data, 'base64')]).equals(pdf))
    assert.equal((await fetch('docs/relatorio.pdf', 2)).status, 400)
    for (const path of ['.env', '../fora.txt', 'docs']) assert.ok([400, 403, 404].includes((await fetch(path)).status), path)
  } finally { a.close() }
})

test('git mostra, prepara, confirma e envia sem forçar', async () => {
  const a = app()
  try {
    const git = (...args: string[]) => execFileSync('git', ['-C', a.project, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' })
    const remote = join(a.path, 'remoto.git')
    execFileSync('git', ['init', '-q', '--bare', remote])
    git('init', '-q', '-b', 'main'); git('config', 'user.name', 't'); git('config', 'user.email', 't@t'); git('remote', 'add', 'origin', remote)
    writeFileSync(join(a.project, 'a b.txt'), 'um\n')
    const act = async (body: Data) => { const result = await a.call('POST', 'git', { target: { project: 'otg' }, ...body }); return result }
    assert.equal((await act({ action: 'diff', path: 'a b.txt' })).body.files[0].added, 2)
    await act({ action: 'stage', path: 'a b.txt' })
    assert.equal((await act({ action: 'commit', message: 'primeiro' })).status, 200)
    writeFileSync(join(a.project, 'a b.txt'), 'dois\n')
    const status = (await act({ action: 'status' })).body
    assert.equal(status.branch, 'main')
    assert.deepEqual(status.files, [{ path: 'a b.txt', index: '.', worktree: 'M', added: 1, removed: 1 }])
    assert.equal((await act({ action: 'diff' })).body.files[0].patch, '@@ -1 +1 @@\n-um\n+dois')
    assert.equal((await act({ action: 'discard', path: 'a b.txt' })).status, 400)
    assert.equal((await act({ action: 'push' })).status, 200)
    assert.equal(execFileSync('git', ['-C', remote, 'log', '--format=%s', 'main'], { encoding: 'utf8' }).trim(), 'primeiro')
    git('commit', '-q', '--amend', '-m', 'reescrito')
    assert.equal((await act({ action: 'push' })).status, 409)
    assert.equal((await act({ action: 'log', path: '--output=/tmp/x' })).status, 200)
  } finally { a.close() }
})

test('push e pull recusados dizem em português o que houve e o que fazer', async () => {
  const a = app()
  try {
    const run = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: 'pipe' })
    const remote = join(a.path, 'remoto.git'), other = join(a.path, 'outro')
    const act = async (action: string) => { const { status, body } = await a.call('POST', 'git', { target: { project: 'otg' }, action }); return status + ' ' + (body.error ?? '') }
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
    run(a.project, 'init', '-q', '-b', 'main')
    writeFileSync(join(a.project, 'a.txt'), 'um\n')
    run(a.project, 'add', '-A'); run(a.project, 'commit', '-qm', 'um')
    assert.match(await act('push'), /^409 .*não conseguiu falar com o repositório remoto|^409 .*não tem um repositório remoto/)
    run(a.project, 'remote', 'add', 'origin', remote)
    assert.equal(await act('push'), '200 ')
    execFileSync('git', ['clone', '-q', remote, other])
    writeFileSync(join(other, 'a.txt'), 'de outra máquina\n')
    run(other, 'commit', '-qam', 'dois'); run(other, 'push', '-q')
    writeFileSync(join(a.project, 'a.txt'), 'daqui\n')
    assert.match(await act('pull'), /^409 O pull mudaria arquivos que você alterou/)
    run(a.project, 'commit', '-qam', 'três')
    assert.match(await act('push'), /^409 O push foi recusado: o repositório remoto tem commits/)
    assert.match(await act('pull'), /^409 O pull não juntou nada/)
    assert.equal(run(a.project, 'log', '-1', '--format=%s').trim(), 'três')
  } finally { a.close() }
})

test('terminal exige liberação e devolve o que foi digitado', async t => {
  try { execFileSync('tmux', ['-V']) } catch { t.skip('tmux ausente'); return }
  assert.equal(unescapeOutput(Buffer.from('a\\033[1m\\134é')).toString(), 'a\x1b[1m\\é')
  const a = app()
  let id = ''
  try {
    assert.equal((await a.call('POST', 'terminal', { action: 'list' })).status, 403)
    a.store.allowTerminal(digest(a.token), true)
    a.host.setRemoteWatch(true)
    let output = ''
    a.host.hub.subscribe(item => { if (item?.type === 'terminal') output += Buffer.from(item.data, 'base64').toString() })
    const opened = await a.call('POST', 'terminal', { action: 'open', target: { project: 'otg' } })
    assert.equal(opened.status, 200, JSON.stringify(opened.body))
    id = opened.body.id
    await wait(300)
    await a.call('POST', 'terminal', { action: 'input', id, data: Buffer.from('echo soma-$((40+2)); pwd\r').toString('base64') })
    await until(() => output.includes('soma-42') && output.includes(a.project))
    assert.equal((await a.call('POST', 'terminal', { action: 'input', id: 'otg-x; kill-server', data: '' })).status, 400)
    assert.equal((await a.call('POST', 'terminal', { action: 'open', target: { project: 'otg' }, cols: 9999 })).status, 400)
  } finally { if (id) await a.call('POST', 'terminal', { action: 'close', id }); a.close() }
})

test('credencial de aparelho exige senha confirmada, vale sozinha e pode ser revogada', async () => {
  const a = app()
  try {
    assert.equal((await a.call('POST', 'devices', { action: 'create', name: 'S23' })).status, 403)
    const created = await a.call('POST', 'devices', { action: 'create', name: 'S23' }, { elevated: true })
    assert.equal((await a.host.handle(get('/v1/inventory', created.body.token))).status, 200)
    const list = (await a.call('GET', 'devices', undefined, { elevated: true })).body.items
    assert.deepEqual(list.map((item: Data) => item.name).sort(), ['S23', 'Web'])
    assert.equal((await a.call('POST', 'devices', { action: 'revoke', device: created.body.id }, { elevated: true })).status, 200)
    assert.equal((await a.host.handle(get('/v1/inventory', created.body.token))).status, 401)
  } finally { a.close() }
})

test('eventos atravessam o intermediador, com retomada e corte de aparelho revogado', { skip }, async () => {
  const a = app()
  const key = secret()
  const relay = createRelay({ casa: digest(key) })
  const server = serve({ bind: '127.0.0.1', port: 0 }, relay, relay.bodyLimit)
  const cancel = new AbortController()
  const readers: AbortController[] = []
  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    void connectRelay(base, 'casa', key, request => a.host.handle(request), () => a.store.deviceHashes(), cancel.signal,
      { hub: a.host.hub, watch: a.host.setRemoteWatch, terminals: () => a.store.terminalHashes() })
    await wait(300)
    const listen = async (query = '') => {
      const stop = new AbortController()
      readers.push(stop)
      const response = await fetch(base + '/pc/casa/v1/events' + query, { headers: { Authorization: 'Bearer ' + a.token }, signal: stop.signal })
      assert.equal(response.status, 200)
      const items: Data[] = []
      void (async () => {
        let text = ''
        for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
          text += chunk
          const blocks = text.split('\n\n')
          text = blocks.pop()!
          for (const block of blocks) { const line = block.split('\n').find(row => row.startsWith('data: ')); if (line) items.push(JSON.parse(line.slice(6))) }
        }
      })().catch(() => {})
      return { items, stop }
    }
    assert.equal((await fetch(base + '/pc/casa/v1/events', { headers: { Authorization: 'Bearer x' } })).status, 401)
    const first = await listen()
    await until(() => first.items[0]?.type === 'hello')
    a.host.hub.publish('teste', { n: 1 })
    const seen = await until(() => first.items.find(item => item.n === 1))
    first.stop.abort()
    a.host.hub.publish('teste', { n: 2 })
    a.host.hub.publish('terminal', { id: 'x', data: '' })
    a.host.hub.publish('teste', { n: 3 })
    await wait(200)
    const second = await listen(`?after=${seen.seq}&epoch=${a.host.hub.epoch}`)
    await until(() => second.items.some(item => item.n === 3))
    assert.deepEqual(second.items.filter(item => item.type !== 'hello').map(item => [item.type, item.n]), [['teste', 2], ['teste', 3]], 'sem perda, repetição ou terminal')
    const other = await listen('?after=1&epoch=outra')
    await until(() => other.items.some(item => item.type === 'reset'))
  } finally {
    for (const reader of readers) reader.abort()
    cancel.abort(); server.closeAllConnections(); server.close(); a.close()
  }
})
