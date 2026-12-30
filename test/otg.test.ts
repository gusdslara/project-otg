import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import './outside.ts'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, errorReply, reply, secret, serve, type Data, type Request } from '../src/common.ts'
import { connectRelay, createRelay } from '../src/relay.ts'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { createHost } from '../src/host.ts'
import { Store } from '../src/store.ts'
import { claudeHook } from '../src/claude-hook.ts'

const get = (path: string, token = ''): Request => ({ path, token, method: 'GET' })
const post = (path: string, body: Data, token = '', requestId = randomUUID()): Request =>
  ({ path, token, body, method: 'POST', requestId })

function workspace() {
  const path = mkdtempSync(join(tmpdir(), 'otg-test-'))
  const store = new Store(join(path, 'test.sqlite'))
  const config = { id: 'casa', name: 'Casa', claudeHooks: true, projects: [{ id: 'otg', name: 'OTG', cwd: path }] }
  const host = createHost(config, store)
  return { path, store, config, host, close: () => { host.close(); store.close(); rmSync(path, { recursive: true, force: true }) } }
}

async function until<T>(poll: () => T | undefined): Promise<T> {
  for (let i = 0; i < 150; i++) {
    const result = poll()
    if (result !== undefined) return result
    await wait(20)
  }
  throw new Error('Tempo de espera do teste excedido.')
}

test('pareamento é de uso único e revogável', async () => {
  const app = workspace()
  try {
    const code = app.store.issuePairing()
    assert.equal((await app.host.handle(get('/v1/inventory'))).status, 401)
    const pair = post('/v1/pair', { code, name: 'Android' })
    const connection = await app.host.handle(pair)
    assert.equal(connection.status, 200)
    assert.equal((await app.host.handle(pair)).status, 401)
    assert.equal((await app.host.handle(post('/v1/revoke', {}, connection.body.token))).status, 200)
    assert.equal((await app.host.handle(get('/v1/inventory', connection.body.token))).status, 401)
  } finally { app.close() }
})

test('Claude local externo recebe resposta no hook que originou a pergunta', async () => {
  const app = workspace()
  try {
    const phone = app.store.pair(app.store.issuePairing(), 'Android')
    const watch = app.store.pair(app.store.issuePairing(), 'Wear OS')
    const question = 'Qual plataforma?'
    const hook = claudeHook(app.config, app.store, {
      hook_event_name: 'PermissionRequest', session_id: 'sessao-preexistente', cwd: app.path,
      tool_name: 'AskUserQuestion', tool_input: { questions: [{ question, options: [{ label: 'Android' }] }] },
    })
    const inventory = await app.host.handle(get('/v1/inventory', watch))
    const session = inventory.body.sessions[0]
    assert.equal(session.hook, true)
    assert.equal(session.providerId, 'sessao-preexistente')
    const pending = (await app.host.handle(get('/v1/sessions/' + session.id, watch))).body.pending[0]
    assert.equal(pending.questions[0].question, question)
    const send = post('/v1/decision', { pending: pending.id, answers: { [question]: 'Android' } }, watch)
    assert.equal((await app.host.handle(send)).status, 200)
    assert.equal((await app.host.handle(send)).status, 200)
    assert.equal((await app.host.handle(post('/v1/decision', { pending: pending.id, cancelled: true }, phone))).status, 409)
    const result = await hook
    assert.equal(result.hookSpecificOutput.decision.updatedInput.answers[question], 'Android')
    assert.equal(result.hookSpecificOutput.decision.updatedInput.questions[0].question, question)
  } finally { app.close() }
})

test('intermediador separa Casa e Trabalho e volta a rotear após reconexão', async () => {
  const homeKey = secret()
  const workKey = secret()
  const relay = createRelay({ casa: digest(homeKey), trabalho: digest(workKey) }, { poll: 25, job: 150, online: 85 })
  const request = get('/pc/casa/v1/inventory', 'aparelho-casa')
  async function call(value: Request) {
    try { return await relay(value) } catch (error) { return errorReply(error) }
  }
  assert.equal((await call(request)).status, 503)
  assert.equal((await call(post('/host/casa/poll', {}, workKey))).status, 401)
  async function goOnline(name: string, hostKey: string) {
    const waiting = call(post('/host/' + name + '/poll', { devices: [digest('aparelho-' + name)] }, hostKey))
    const answer = call(get('/pc/' + name + '/v1/inventory', 'aparelho-' + name))
    const poll = await waiting
    assert.equal(poll.body.job.request.path, '/v1/inventory')
    assert.equal(poll.body.job.request.token, 'aparelho-' + name)
    const result = reply({ machine: name })
    await call(post('/host/' + name + '/result', { id: poll.body.job.id, result }, hostKey))
    assert.deepEqual(await answer, result)
  }
  await Promise.all([goOnline('casa', homeKey), goOnline('trabalho', workKey)])
  assert.equal((await call(get('/pc/casa/v1/inventory', 'desconhecido'))).status, 401)
  assert.equal((await call(get('/pc/casa/v1/inventory', 'aparelho-trabalho'))).status, 404)
  await wait(100)
  assert.equal((await call(request)).status, 503)
  await goOnline('casa', homeKey)
})

test('Antigravity de teste pede permissão, recebe a decisão e registra a resposta', async () => {
  const app = workspace()
  const previousPath = process.env.PATH
  try {
    writeFileSync(join(app.path, 'agy'), `#!/bin/sh
exec "${process.execPath}" "${join(app.path, 'mock.cjs')}" 2>"${join(app.path, 'stderr')}"
`, { mode: 0o700 })
    writeFileSync(join(app.path, 'mock.cjs'), `const readline = require('node:readline');
const send = message => console.log(JSON.stringify({jsonrpc:'2.0',...message}));
let prompt;
readline.createInterface({input: process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({id:m.id,result:{protocolVersion:1,agentCapabilities:{sessionCapabilities:{list:{},resume:{}}}}});
  if (m.method === 'session/list') send({id:m.id,result:{sessions:[]}});
  if (m.method === 'session/new') send({id:m.id,result:{sessionId:'agy-test'}});
  if (m.method === 'session/prompt') {
    prompt = m.id;
    send({id:'approval',method:'session/request_permission',params:{
      sessionId:'agy-test',toolCall:{title:'Permissão de teste'},
      options:[{optionId:'once',kind:'allow_once',name:'Aprovar uma vez'},{optionId:'always',kind:'allow_always',name:'Aprovar sempre'}]
    }});
  }
  if (m.id === 'approval' && m.result?.outcome?.optionId === 'once') {
    send({method:'session/update',params:{sessionId:'agy-test',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Permissão recebida.'}}}});
    send({id:prompt,result:{stopReason:'end_turn'}});
  }
});
`, { mode: 0o700 })
    process.env.PATH = app.path + ':' + previousPath
    app.store.configure('permissions', 'ask')
    const token = app.store.pair(app.store.issuePairing(), 'Android')
    const start = post('/v1/start', { project: 'otg', agent: 'antigravity', text: 'Teste autorizado' }, token)
    const session = (await app.host.handle(start)).body.session
    assert.equal((await app.host.handle(start)).body.session.id, session.id)
    const pending = await until(asyncPending)
    function asyncPending() {
      const status = app.store.get(session.id).status
      if (status === 'erro') assert.fail(JSON.stringify(app.store.messages(session.id)))
      return status === 'aguardando' ? true : undefined
    }
    assert.equal(pending, true)
    const detail = (await app.host.handle(get('/v1/sessions/' + session.id, token))).body
    const request = detail.pending[0]
    assert.deepEqual(request.options.map((option: Data) => [option.id, option.kind]), [['once', 'once'], ['otg_session', 'session'], ['always', 'always']])
    assert.equal((await app.host.handle(post('/v1/decision', { pending: request.id, option: 'outra' }, token))).status, 400)
    assert.equal((await app.host.handle(post('/v1/decision', { pending: request.id, option: 'once' }, token))).status, 200)
    await until(() => app.store.get(session.id).status === 'pronta' ? true : undefined)
    assert.equal(app.store.messages(session.id).at(-1)?.text, 'Permissão recebida.')
  } finally {
    process.env.PATH = previousPath
    app.close()
  }
})

test('HTTP local encaminha um pareamento e reutiliza a mesma máquina', { skip: process.env.OTG_TEST_LOOPBACK !== '1' }, async () => {
  const app = workspace()
  const hostKey = secret()
  const server = serve({ bind: '127.0.0.1', port: 0, web: true }, createRelay({ casa: digest(hostKey) }, { poll: 40, job: 10_000, online: 1200 }))
  const abort = new AbortController()
  let connector: Promise<void> | undefined
  try {
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const consolePage = await fetch(url)
    assert.equal(consolePage.status, 200)
    assert.match(consolePage.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
    assert.match(await consolePage.text(), /Project OTG/)
    const code = app.store.issuePairing()
    const sendPair = () => fetch(url + '/pc/casa/v1/pair', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, name: 'Relógio' }),
    })
    assert.equal((await sendPair()).status, 503)
    connector = connectRelay(url, 'casa', hostKey, app.host.handle, () => app.store.deviceHashes(), abort.signal)
    let response = await sendPair()
    for (let i = 0; response.status === 503 && i < 10; i++) {
      await wait(25)
      response = await sendPair()
    }
    assert.equal(response.status, 200)
    const paired = await response.json()
    const inventory = await fetch(url + '/pc/casa/v1/inventory', { headers: { Authorization: 'Bearer ' + paired.token } })
    assert.equal(inventory.status, 200)
    assert.equal((await inventory.json()).machine.id, 'casa')
  } finally {
    abort.abort()
    await connector
    if (server.listening) {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
    app.close()
  }
})

test('interpretador recebe apenas a transcrição e devolve uma intenção validada', async context => {
  const { interpret } = await import('../src/voice.ts')
  const variables = ['OTG_GEMINI_API_KEY', 'OTG_OPENAI_API_KEY']
  const original = variables.map(key => process.env[key])
  context.after(() => variables.forEach((name, index) => {
    if (original[index] === undefined) delete process.env[name]
    else process.env[name] = original[index]
  }))
  variables.forEach(key => process.env[key] = 'fake-key')
  const text = 'No projeto OTG, diga ao Claude: revise os testes'
  const intent = { action: 'message', project: 'OTG', machine: null, agent: 'claude', session: null, text: 'revise os testes' }
  const calls = context.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body))
    if (url.startsWith('https://api.openai.com/')) {
      assert.equal(body.store, false)
      assert.equal(body.input, text)
      return Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(intent) }] }] })
    }
    assert.equal(body.contents[0].parts[0].text, text)
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(intent) }] } }] })
  })
  // The names of the conversations stay on the machine: another company only gets the sentence.
  const names = { projects: ['OTG'], sessions: ['Conversa reservada'] }
  assert.deepEqual(await interpret({ kind: 'gemini', model: 'teste' }, text, undefined, names), intent)
  assert.deepEqual(await interpret({ kind: 'openai', model: 'teste' }, text, undefined, names), intent)
  assert.equal(calls.mock.callCount(), 2)
  // "Quero este projeto agora" and "pausa isso" are commands too.
  for (const change of [{ action: 'prioritize', text: 'now' }, { action: 'pause', project: null, session: 'Fila', text: null }]) {
    Object.assign(intent, change)
    assert.deepEqual(await interpret({ kind: 'gemini', model: 'teste' }, text), intent)
  }
})

test('configuração compartilhada exige pareamento e mantém o segredo fora das respostas',async()=>{
  const app=workspace()
  try {
    const phone=app.store.pair(app.store.issuePairing(),'Telefone')
    const watch=app.store.pair(app.store.issuePairing(),'Relógio')
    const value='chave-de-teste-sem-valor'
    const body={key:'geminiKey',value}
    assert.equal((await app.host.handle(post('/v1/settings',body))).status,401)
    assert.equal((await app.host.handle(post('/v1/settings',body,phone))).status,200)
    const inventory=await app.host.handle(get('/v1/inventory',watch))
    assert.ok(inventory.body.settings.configured.includes('geminiKey'))
    assert.ok(!JSON.stringify(inventory).includes(value))
    assert.equal((await app.host.handle(post('/v1/settings',{key:'geminiKey',value:''},watch))).status,200)
    assert.equal(app.store.setting('geminiKey'),undefined)
  } finally { app.close() }
})

test('login web lista os PCs com uma senha e encerra o acesso ao sair', async () => {
  const { scryptSync } = await import('node:crypto')
  const salt = 'otg-test'
  const password = secret()
  const relay = createRelay({trabalho:digest(secret())}, undefined, {
    salt, hash:scryptSync(password,salt,32).toString('hex'),
  })
  await assert.rejects(relay(post('/v1/login',{password:'incorreta'})), /Senha inválida/)
  const login = await relay(post('/v1/login',{password}))
  assert.deepEqual(login.body.machines,[{id:'trabalho',online:false}])
  assert.ok(login.body.token)
  assert.equal((await relay(post('/v1/logout',{},login.body.token))).status,200)
})

test('quadro GitHub é atendido pela VPS com o PC offline, e issues continuam no PC', async () => {
  const { scryptSync } = await import('node:crypto')
  const salt = 'otg-test'
  const password = secret()
  const calls: unknown[] = []
  const relay = createRelay({trabalho:digest(secret())}, undefined, { salt, hash:scryptSync(password,salt,32).toString('hex') },
    async data => { calls.push(data); return { items: [] } })
  const login = await relay(post('/v1/login',{password}))
  assert.deepEqual((await relay(post('/pc/trabalho/v1/github',{action:'boards'},login.body.token))).body,{items:[]})
  assert.deepEqual(calls,[{action:'boards'}])
  await assert.rejects(relay(post('/pc/trabalho/v1/github',{action:'issues',project:'p'},login.body.token)), /fora do ar/)
  await assert.rejects(relay(post('/pc/trabalho/v1/github',{action:'boards'},'estranho')), /fora do ar|não pareado/)
  assert.equal(calls.length,1)
})

test('histórico paginado preserva mensagens antigas e o texto de mensagens longas', async () => {
  const app=workspace()
  try {
    const token=app.store.pair(app.store.issuePairing(),'Navegador')
    const session=app.store.create('otg','codex','Conversa longa')
    const expected=Array.from({length:65},(_,i)=>i+' '+('á'.repeat(i===2?18000:1250)))
    for (const text of expected) app.store.append(session.id,'assistant',text)
    const path='/v1/sessions/'+session.id
    let page=await app.host.handle(get(path,token))
    const chunks=[]
    while(true){
      assert.equal(page.status,200)
      assert.ok(Buffer.byteLength(JSON.stringify(page.body.messages))<42000)
      chunks.unshift(...page.body.messages.map((m:Data)=>m.text))
      if(!page.body.before)break
      page=await app.host.handle(get(path+'/before/'+page.body.before,token))
    }
    assert.equal(chunks.join(''),expected.join(''))
  } finally { app.close() }
})

test('permissões oferecem os três escopos e o inventário entrega o pedido completo', async () => {
  const { claudeOptions, claudeUpdates } = await import('../src/agents.ts')
  assert.deepEqual(claudeOptions().map(option => option.kind), ['once', 'session', 'always', 'deny'])
  assert.deepEqual(claudeOptions(false).map(option => option.kind), ['once', 'deny'])
  assert.deepEqual(claudeUpdates('Bash', { command: 'npm test' }, undefined, 'allow'), [])
  assert.deepEqual(claudeUpdates('Bash', { command: 'npm test' }, undefined, 'allow_session'),
    [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }] }])
  const suggested = [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }] }]
  assert.equal(claudeUpdates('Bash', { command: 'npm test' }, suggested, 'allow_always')[0].destination, 'localSettings')
  assert.equal(claudeUpdates('Bash', { command: 'npm test' }, suggested, 'allow_always')[0].rules[0].ruleContent, 'npm test:*')
})

test('enrollment seguro de host offline: uso único, vinculado ao host, revogável e exige login web', async () => {
  const { scryptSync } = await import('node:crypto')
  const salt = 'otg-enroll-test'
  const password = secret()
  const persisted: Array<[string, string]> = []
  const relay = createRelay(
    { termux: digest(secret()), casa: digest(secret()) },
    { poll: 50, job: 500, online: 500 },
    { salt, hash: scryptSync(password, salt, 32).toString('hex') },
    undefined,
    (hostId, hash) => {
      persisted.push([hostId, hash])
      return true
    },
  )

  // Sem login web não pode gerar código
  await assert.rejects(relay(post('/v1/hosts/termux/enrollment', {})), /Entre com a senha/)
  // Sem código emitido não pode ativar
  await assert.rejects(relay(post('/host/termux/enroll', { code: 'x'.repeat(24) })), /inválido ou expirado/)

  const login = await relay(post('/v1/login', { password }))
  const webToken = login.body.token

  // O login sozinho não basta: gerar código pede a senha de poucos minutos atrás
  await assert.rejects(relay(post('/v1/hosts/termux/enrollment', {}, webToken)), (error: { data?: Record<string, unknown> }) => error.data?.elevate === true && error.data.fresh === true)
  await relay(post('/v1/elevate', { password }, webToken))

  // Gera e revoga código
  const first = await relay(post('/v1/hosts/termux/enrollment', {}, webToken))
  assert.equal(first.status, 200)
  assert.equal(first.body.hostId, 'termux')
  assert.ok(typeof first.body.code === 'string' && first.body.code.length >= 24)
  assert.equal((await relay({ method: 'DELETE', path: '/v1/hosts/termux/enrollment', token: webToken })).status, 200)
  await assert.rejects(relay(post('/host/termux/enroll', { code: first.body.code })), /inválido ou expirado/)

  // Gera novo código e tenta usar em outro host (casa) -> falha
  const second = await relay(post('/v1/hosts/termux/enrollment', {}, webToken))
  await assert.rejects(relay(post('/host/casa/enroll', { code: second.body.code })), /inválido ou expirado/)

  // Resgata no host correto (termux) -> sucesso único e rotaciona credencial
  const redeemed = await relay(post('/host/termux/enroll', { code: second.body.code }))
  assert.equal(redeemed.status, 200)
  assert.equal(redeemed.body.ok, true)
  assert.equal(redeemed.body.persisted, true)
  assert.equal(redeemed.body.hash, digest(redeemed.body.token))
  assert.deepEqual(persisted, [['termux', redeemed.body.hash]])

  // Reuso do mesmo código falha (uso único)
  await assert.rejects(relay(post('/host/termux/enroll', { code: second.body.code })), /inválido ou expirado/)

  // Novo token autentica o poll do host imediatamente
  const polled = await relay(post('/host/termux/poll', { devices: [] }, redeemed.body.token))
  assert.equal(polled.status, 200)
})
