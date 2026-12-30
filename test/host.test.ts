import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import './outside.ts'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../src/common.ts'
import { claudeHook } from '../src/claude-hook.ts'
import type { SessionChange } from '../src/contract.ts'
import { hostApp, until } from './host-app.ts'

const png = (path: string, size = '900x600') => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=' + size, '-frames:v', '1', join(path, 'tela.png')])

test('projeto com problema fica de fora com o motivo, os outros funcionam, e ele volta quando a pasta volta', async () => {
  const path = '/tmp/otg-nao-existe-' + process.pid
  const b = hostApp({ config: { projects: [
    { id: 'sumiu', name: 'Sumiu', cwd: path }, { id: 'ruim id', name: 'Id ruim', cwd: '/tmp' }, null, { id: 'tmp', cwd: '/tmp' }, { id: 'tmp', name: 'Repetido', cwd: '/tmp' }, { id: 'relativo', name: 'Relativo', cwd: 'abc' },
  ], voice: { kind: 'outro', model: '?' }, pendingHours: -4 } })
  try {
    const { projects } = (await b.call('GET', 'inventory')).body
    const find = (name: string) => projects.find((item: Data) => item.name === name)
    assert.deepEqual([find('Sumiu').available, find('Sumiu').reason], [false, 'A pasta do projeto não existe mais nesta máquina.'])
    assert.deepEqual([find('Id ruim').available, find('Repetido').available, find('Relativo').available, find('Projeto 3').available], [false, false, false, false])
    assert.deepEqual([find('tmp').id, find('tmp').available, find('tmp').reason], ['tmp', true, null])
    const refused = await b.call('POST', 'start', { project: 'sumiu', agent: 'antigravity', text: 'oi' })
    assert.deepEqual([refused.status, refused.body.error], [409, 'A pasta do projeto não existe mais nesta máquina.'])
    const server = await b.call('POST', 'runtime', { action: 'start-dev', project: 'sumiu' })
    assert.deepEqual([server.status, server.body.error], [409, 'A pasta do projeto não existe mais nesta máquina.'])
    assert.equal((await b.call('GET', 'inventory')).body.sessions.length, 0, 'nada é criado numa pasta que não existe')
    mkdirSync(path)
    const started = await b.call('POST', 'start', { project: 'sumiu', agent: 'antigravity', text: 'oi' })
    assert.equal(started.status, 201)
    await b.line(started.body.session.id, 'done')
  } finally { b.close(); rmSync(path, { recursive: true, force: true }) }
})

test('linha estragada no banco aparece com aviso e não esconde as outras', async () => {
  const a = hostApp()
  try {
    const good = await a.start('boa'), bad = await a.start('outra')
    await a.line(good.id, 'done'); await a.line(bad.id, 'done')
    const db = new DatabaseSync(join(a.path, 'db.sqlite'))
    db.prepare('UPDATE sessions SET todos = ?, tests = ?, usage = ?, situation = ? WHERE id = ?').run('{quebrado', '[[', 'x', 'inventada', bad.id)
    db.prepare('UPDATE messages SET data = ? WHERE session = ?').run('{quebrado', bad.id)
    db.close()
    const { sessions } = (await a.call('GET', 'inventory')).body
    assert.equal(sessions.length, 2)
    assert.equal(sessions.find((item: Data) => item.id === good.id).situation, 'done')
    const line = sessions.find((item: Data) => item.id === bad.id)
    assert.deepEqual([line.situation, line.progress.percent, line.tests], ['done', null, null])
    assert.equal((await a.call('GET', 'sessions/' + bad.id, undefined, { query: { full: '1' } })).status, 200)
  } finally { a.close() }
})

test('cada fim de turno tem o estado certo: concluída só quando a IA respondeu', async () => {
  const a = hostApp()
  try {
    for (const [text, situation, reason] of [
      ['oi', 'done', 'Feito: oi'], ['calada', 'error', 'A IA terminou sem responder.'], ['recusar', 'blocked', 'A IA recusou o pedido.'],
      ['tokens', 'blocked', 'A IA parou no limite de tokens.'], ['quebra', 'error', ''],
    ]) {
      const { id } = await a.start(text)
      const line = await a.line(id, situation)
      if (reason) assert.equal(line.situationText, reason)
      assert.equal(line.status, situation === 'done' ? 'pronta' : 'erro', 'os apps antigos continuam entendendo')
      assert.equal(typeof line.situationAt, 'number')
      await wait(60)
      assert.equal(a.told(id).includes('done'), situation === 'done', text)
    }
    const empty = (await a.call('POST', 'start', { project: 'otg', agent: 'antigravity' })).body.session
    assert.equal((await a.line(empty.id, 'idle')).status, 'pronta')
  } finally { a.close() }
})

test('o inventário diz quando foi o último pedido, que com o fim dá quanto a IA trabalhou nele', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('primeiro')
    const done = await a.line(id, 'done')
    assert.ok(done.askedAt > 0 && done.askedAt <= done.situationAt, JSON.stringify([done.askedAt, done.situationAt]))
    await wait(30)
    await a.call('POST', 'message', { session: id, text: 'segundo' })
    const again = await until(async () => { const row = await a.line(id, 'done'); return row.askedAt > done.askedAt && row })
    assert.ok(again.askedAt > done.situationAt && again.askedAt <= again.situationAt)
  } finally { a.close() }
})

test('agente que não inicia vira falha com o motivo e guarda o que foi pedido', async () => {
  const a = hostApp({ before: path => writeFileSync(join(path, 'recusa'), '') })
  try {
    const { id } = await a.start('faça isso')
    await a.line(id, 'error')
    const { messages } = (await a.call('GET', 'sessions/' + id, undefined, { query: { full: '1' } })).body
    assert.equal(messages[0].text, 'faça isso')
    assert.equal(messages.at(-1).role, 'system')
    assert.ok(!a.told(id).includes('done'))
  } finally { a.close() }
})

test('agente que não está no PC não derruba o inventário nem os outros agentes', async () => {
  const a = hostApp()
  try {
    // Only the pretend agents of this test, and one of them was uninstalled.
    process.env.PATH = a.path + ':/usr/bin:/bin'
    rmSync(join(a.path, 'agy'))
    const { status, body } = await a.call('GET', 'inventory')
    assert.equal(status, 200)
    const of = (id: string) => body.agents.find((item: Data) => item.id === id).capabilities
    assert.deepEqual([of('antigravity').ready, of('antigravity').reason], [false, 'Instale o Antigravity (AGY) nesta máquina.'])
    assert.deepEqual([of('claude').ready, of('claude').reason], [true, null])
    const { id } = await a.start('faça isso')
    await a.line(id, 'error')
    assert.equal((await a.call('GET', 'inventory')).status, 200, 'a máquina continua respondendo')
  } finally { a.close() }
})

test('entre dois itens da fila continua trabalhando, e o fim é contado uma vez', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera um')
    await until(() => a.prompts().length === 1)
    for (const text of ['dois', 'três']) await a.call('POST', 'message', { session: id, text })
    writeFileSync(join(a.path, 'pode'), '')
    await a.line(id, 'done')
    await wait(80)
    assert.equal(a.prompts().length, 3)
    const told = a.told(id)
    assert.equal(told.indexOf('done'), told.findLastIndex(item => item !== 'done') + 1, 'nenhuma conclusão no meio: ' + told.join())
  } finally { a.close() }
})

test('permissão mostra o pedido, e responder volta a trabalhar', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('permissão')
    const line = await a.line(id, 'permission')
    assert.equal(line.situationText, 'Permissão: Publicar o site')
    assert.equal(line.status, 'aguardando')
    const { pending } = (await a.call('GET', 'inventory')).body
    await a.call('POST', 'decision', { pending: pending[0].id, option: pending[0].options[0].id })
    await a.line(id, 'done')
    const told = a.told(id)
    assert.ok(told.indexOf('permission') < told.lastIndexOf('working'))
  } finally { a.close() }
})

test('interromper diz quem foi, e fecha as ferramentas abertas', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('aberta espera')
    await until(() => a.store.page(id).some(row => row.tool?.state === 'running'))
    assert.match((await a.line(id, 'working')).situationText, /^(Executando sleep 999|Escrevendo|Usando)/)
    assert.equal((await a.call('POST', 'interrupt', { session: id })).status, 202)
    const line = await a.line(id, 'interrupted')
    assert.deepEqual([line.stoppedBy, line.situationText, line.status], ['user', 'Você interrompeu a IA.', 'interrompida'])
    const { tool } = a.store.page(id).find(row => row.tool)!
    assert.equal(tool.state, 'error')
    assert.match(tool.output, /Interrompida antes de terminar/)
    const agent = await a.start('espera')
    await until(() => a.prompts().length === 2)
    a.host.automation.interrupt(agent.id)
    assert.equal((await a.line(agent.id, 'interrupted')).stoppedBy, 'agent')
    const got = a.host.automation.get(agent.id)
    assert.deepEqual([got.running, got.stoppedBy, got.reason], [false, 'agent', 'A automação interrompeu a IA.'])
  } finally { a.close() }
})

test('tarefas, testes, uso e título da IA chegam em toda linha; o nome dado pelo dono vence', async () => {
  const a = hostApp()
  try {
    const changes: SessionChange[] = []
    a.host.automation.onSession(change => { changes.push(change) })
    const english = await a.start('inglês')
    assert.equal((await a.line(english.id, 'done')).titleBy, 'auto', 'título em inglês não é usado')
    const { id } = await a.start('etapas testes título gasto')
    const line = await a.line(id, 'done')
    assert.deepEqual(line.progress, { percent: 38, done: 1, total: 4, label: 'Escrever a tela' })
    assert.deepEqual([line.tests.state, line.tests.passed, line.tests.failed, line.tests.source], ['passed', 12, 0, 'agent'])
    assert.deepEqual([line.title, line.titleBy], ['Corrige o login sem internet', 'ai'])
    const last = await until(() => { const item = changes.at(-1); return item?.session.situation === 'done' && item })
    assert.deepEqual([last.todos.length, last.lastText, last.extern, last.usage.outputTokens], [4, 'Feito: etapas testes título gasto', false, 5])
    await a.call('POST', 'session', { session: id, action: 'rename', title: 'Meu nome' })
    await a.call('POST', 'message', { session: id, text: 'título gasto' })
    await until(() => a.prompts().length === 2)
    const after = await a.line(id, 'done')
    assert.equal(after.title, 'Meu nome')
    assert.deepEqual(a.store.usageOf(id), { contextTokens: 500, contextWindow: 1000, inputTokens: 20, outputTokens: 10 }, 'total da conversa, sem contar duas vezes a mesma parte')
  } finally { a.close() }
})

test('card ligado aparece na conversa, no evento e depois de reiniciar', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('oi')
    await a.line(id, 'done')
    const card = { id: 'c1', number: 7, title: 'Login' }
    a.host.automation.setCardRef(id, card)
    assert.deepEqual((await a.line(id)).cardRef, card)
    await until(() => a.items.some(item => item.type === 'session' && item.session.cardRef?.number === 7))
    a.restart()
    assert.deepEqual((await a.line(id)).cardRef, card)
    a.host.automation.setCardRef(id, null)
    assert.equal((await a.line(id)).cardRef, null)
  } finally { a.close() }
})

test('imagem de ferramenta vira anexo, com miniatura que cabe no relógio', async () => {
  const a = hostApp({ before: path => png(path) })
  try {
    const { id } = await a.start('imagem')
    await a.line(id, 'done')
    const message = a.store.page(id).find(row => row.attachments)!
    assert.equal(message.tool.state, 'done', 'a imagem não apaga a ferramenta')
    const [picture] = message.attachments
    assert.deepEqual([picture.mime, picture.kind], ['image/png', 'image'])
    const thumb = await a.call('GET', `uploads/${picture.id}/content`, undefined, { query: { size: 'thumb' } })
    assert.equal(thumb.status, 200)
    assert.deepEqual([thumb.body.mime, thumb.body.width, thumb.body.height], ['image/jpeg', 320, 213])
    assert.ok(Buffer.from(thumb.body.data, 'base64').length <= 61_440)
    assert.equal((await a.call('GET', `uploads/${picture.id}/content`)).body.mime, 'image/png')
  } finally { a.close() }
})

test('capacidades explicam o que falta, transcrição sem provedor pede configuração, e cartões automáticos têm ajuste', async () => {
  const a = hostApp()
  try {
    const first = (await a.call('GET', 'inventory')).body
    assert.equal(first.capabilities.transcription.ready, false)
    assert.match(first.capabilities.transcription.reason, /Gemini|OpenAI/)
    assert.deepEqual(first.capabilities.command, { ready: true, reason: null })
    assert.equal(first.settings.autoCards, 'all')
    assert.equal((await a.call('POST', 'settings', { key: 'autoCards', value: 'talvez' })).status, 400)
    await a.call('POST', 'settings', { key: 'autoCards', value: 'otg' })
    assert.equal((await a.call('GET', 'inventory')).body.settings.autoCards, 'otg')
    const bytes = Buffer.from('ID3 som')
    const { id } = (await a.call('POST', 'uploads', { name: 'fala.mp3', size: bytes.length, mime: 'audio/mpeg' })).body
    await a.call('POST', `uploads/${id}/part`, { index: 0, data: bytes.toString('base64') })
    await a.call('POST', `uploads/${id}/complete`)
    const missing = await a.call('POST', 'transcribe', { upload: id })
    assert.deepEqual([missing.status, missing.body.setup], [503, true])
    await a.call('POST', 'settings', { key: 'openaiKey', value: 'chave-de-teste' })
    assert.equal((await a.call('GET', 'inventory')).body.capabilities.transcription.ready, true)
    assert.equal((await a.call('POST', 'transcribe', { upload: id })).status, 422, 'áudio estragado não derruba nada')
  } finally { a.close() }
})

test('o comando chega ao Claude do PC com os nomes que a tela mandou', async () => {
  const a = hostApp()
  try {
    process.env.PATH = a.path + ':/usr/bin:/bin'
    const answer = { action: 'open_session', project: null, machine: null, agent: null, session: 'Fila editável', text: null }
    writeFileSync(join(a.path, 'claude'), `#!/bin/sh\n# The version, the login and the open agents are asked for in the background, and those calls write nothing down.\n[ "$1" = -p ] || exit 0\ncat > "${a.path}/lido"\necho '${JSON.stringify({ structured_output: answer })}'\n`, { mode: 0o755 })
    assert.deepEqual((await a.call('POST', 'command', { text: 'abra a fila', names: { sessions: ['Fila editável'] } })).body, answer)
    assert.equal(readFileSync(join(a.path, 'lido'), 'utf8'), '<comando>abra a fila</comando>\n<conversas>\nFila editável\n</conversas>')
    assert.equal((await a.call('POST', 'command', { text: 'abra a fila' })).status, 200, 'uma versão antiga do app manda só a frase')
  } finally { a.close() }
})

test('o inventário diz quem transcreve e quem interpreta de verdade, e o Claude do PC pode ser escolhido', async () => {
  const a = hostApp()
  try {
    const effective = async () => (await a.call('GET', 'inventory')).body.settings.effective
    const set = async (key: string, value: string) => assert.equal((await a.call('POST', 'settings', { key, value })).status, 200, key + ' ' + value)
    assert.deepEqual(await effective(), { local: false, transcription: null, dictation: null, command: 'claude', speech: null })
    // One key is enough to dictate, but not for the sound of an attachment to leave the machine, nor to interpret without a model.
    await set('openaiKey', 'chave-de-teste')
    await set('voiceKind', 'openai')
    assert.deepEqual(await effective(), { local: false, transcription: null, dictation: 'openai', command: 'claude', speech: null })
    await set('voiceModel', 'modelo')
    await set('transcription', 'openai')
    assert.deepEqual(await effective(), { local: false, transcription: 'openai', dictation: 'openai', command: 'openai', speech: null })
    // A key of Claude does not make it an outside provider.
    await set('claudeKey', 'chave-de-teste')
    await set('voiceKind', 'claude')
    await set('transcription', 'off')
    assert.deepEqual(await effective(), { local: false, transcription: null, dictation: null, command: 'claude', speech: null })
    assert.equal((await a.call('GET', 'inventory')).body.settings.voiceKind, 'claude')
    assert.equal((await a.call('POST', 'settings', { key: 'voiceKind', value: 'outro' })).status, 400)
  } finally { a.close() }
})

test('resposta de várias escolhas comporta todas as opções e mais o texto livre', async () => {
  const a = hostApp({ config: { claudeHooks: true } })
  try {
    const labels = Array.from({ length: 10 }, (_, i) => 'Opção ' + i), question = 'Quais telas?'
    a.store.openHook({ id: 'h1', project: 'otg', providerId: 'term-1', expiry: Date.now() + 60_000, data: { kind: 'question', title: 'Pergunta', questions: [{ question, multiSelect: true, options: labels.map(label => ({ label })) }] } })
    await until(async () => (await a.call('GET', 'inventory')).body.pending.length)
    const send = (answer: string[]) => a.call('POST', 'decision', { pending: 'h1', answers: { [question]: answer } })
    assert.equal((await send([...labels, 'texto livre', 'sobrou'])).status, 400)
    assert.equal((await send([...labels, 'texto livre'])).status, 200)
  } finally { a.close() }
})

test('reinício retoma o turno cortado; se não der, conta o motivo em vez de sumir', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('espera aberta')
    await until(() => a.store.page(id).some(row => row.tool?.state === 'running'))
    a.items.length = 0
    a.restart()
    assert.equal(a.store.page(id).find(row => row.tool)!.tool.state, 'error')
    writeFileSync(join(a.path, 'pode'), '')
    await a.line(id, 'done')
    assert.ok(!a.told(id).includes('interrupted'), 'retomar não avisa que parou')
    assert.match(a.prompts()[1], /reinici/i)

    rmSync(join(a.path, 'pode'))
    const other = await a.start('espera')
    await until(() => a.prompts().length === 3)
    a.restart(() => renameSync(a.project, a.project + '-fora'))
    const line = await a.line(other.id, 'interrupted')
    assert.equal(line.stoppedBy, 'restart')
    assert.match(a.store.page(other.id).at(-1)!.text, /reiniciou.*pasta/s)
  } finally { a.close() }
})

test('pergunta perdida no reinício é contada na conversa', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('permissão')
    await a.line(id, 'permission')
    a.restart()
    assert.ok(a.store.page(id).some(row => row.role === 'system' && /perguntar de novo.*Publicar o site/s.test(row.text)))
  } finally { a.close() }
})

test('Claude do terminal: trabalho, pergunta e fim são vistos sem nenhuma tela aberta, e reiniciar não conta de novo', async () => {
  const a = hostApp()
  try {
    const row = { pid: 1, cwd: a.project, kind: 'interactive', startedAt: Date.now() - 5000, sessionId: 'term-1', name: 'Ajusta o menu' }
    const last = () => a.items.filter(item => item.type === 'session' && item.session.providerId === 'term-1').at(-1)?.session
    a.claude([{ ...row, status: 'busy' }, { id: 'fundo-1', sessionId: 'fundo-1', cwd: a.project, kind: 'background', startedAt: Date.now(), name: 'Em segundo plano', state: 'blocked' }])
    await until(() => last()?.situation === 'working')
    assert.deepEqual([last().live, last().external, last().title], ['busy', true, 'Ajusta o menu'])
    await until(() => a.items.some(item => item.type === 'session' && item.session.providerId === 'fundo-1' && item.session.situation === 'question'))
    a.claude([{ ...row, status: 'waiting', waitingFor: 'permission' }])
    await until(() => last()?.situation === 'permission')
    const { id, situationAt } = last()
    // A failed look says nothing about the sessions.
    writeFileSync(join(a.path, 'claude-falha'), '')
    await wait(250)
    assert.equal(last().situation, 'permission')
    rmSync(join(a.path, 'claude-falha'))
    a.items.length = 0
    a.restart()
    await wait(250)
    assert.equal((await a.line(id, 'permission')).situationAt, situationAt)
    a.claude([{ ...row, status: 'busy' }])
    await until(() => last()?.situation === 'working')
    a.claude([])
    await until(() => last()?.situation === 'error' || last()?.situation === 'done')
    assert.equal(last().live, undefined)
    assert.ok(!a.items.some(item => item.type === 'session.removed' && item.id === id), 'a conversa que terminou continua na lista')
  } finally { a.close() }
})

test('conversa aberta no terminal com uma conferência já a caminho também é vista antes de a mensagem sair', async () => {
  const a = hostApp()
  try {
    // It reads who is open before it takes its time to answer, as a slow machine does.
    writeFileSync(join(a.path, 'claude'), `#!/bin/sh\n[ "$1" = agents ] || { echo 2.1.0; exit 0; }\nrows=$(cat "${a.path}/claude.json")\n[ -f "${a.path}/lento" ] && { rm "${a.path}/lento"; : > "${a.path}/lendo"; while [ -f "${a.path}/lendo" ]; do sleep 0.02; done; }\nprintf '%s' "$rows"\n`, { mode: 0o700 })
    const { id } = a.store.create('otg', 'claude', 'Conversa', 'c-1')
    writeFileSync(join(a.path, 'lento'), '')
    await until(() => existsSync(join(a.path, 'lendo')))
    a.claude([{ pid: 1, cwd: a.project, kind: 'interactive', startedAt: Date.now(), sessionId: 'c-1', name: 'Conversa', status: 'busy' }])
    const sending = a.call('POST', 'message', { session: id, text: 'oi' }).then(answer => answer, error => error)
    await wait(200)
    rmSync(join(a.path, 'lendo'))
    const answer = await sending
    assert.deepEqual([answer.status, answer.body?.error ?? answer.message], [409, 'Esta conversa está aberta em um terminal da máquina. Feche lá para continuar daqui.'])
  } finally { a.close() }
})

test('conversa do OTG aberta no terminal mostra o que acontece lá', async () => {
  const a = hostApp()
  try {
    const session = a.store.create('otg', 'claude', 'Minha', 'prov-1')
    a.store.append(session.id, 'assistant', 'Pronto.')
    a.store.settle(session.id, 'pronta', { situation: 'done' }, 'Pronto.')
    const db = new DatabaseSync(join(a.path, 'db.sqlite'))
    db.prepare('UPDATE sessions SET finished = 1, situationAt = 1 WHERE id = ?').run(session.id)
    db.close()
    a.claude([{ pid: 1, cwd: a.project, kind: 'interactive', startedAt: Date.now(), sessionId: 'prov-1', name: 'Minha', status: 'waiting' }])
    const line = await a.line(session.id, 'question')
    assert.deepEqual([line.state, line.live], ['waiting_input', 'waiting'])
    const { sessions } = (await a.call('GET', 'inventory')).body
    assert.equal(sessions.filter((item: Data) => item.providerId === 'prov-1').length, 1, 'não aparece duas vezes')
    const refused = await a.call('POST', 'message', { session: session.id, text: 'oi' })
    assert.equal(refused.status, 409)
    assert.match(refused.body.error, /aberta em um terminal/)
    // What is not a program of an AI is never closed, whatever the list says.
    assert.deepEqual([(await a.call('POST', 'message', { session: session.id, text: 'oi', take: true })).status, a.store.queue(session.id).length], [409, 0])
    // From two screens at once, before there is any copy.
    const [copy, twin] = await Promise.all([1, 2].map(() => a.call('POST', 'resume', { session: session.id, fork: true }))) as unknown as [Data, Data]
    assert.equal(twin.body.session?.id, copy.body.session.id, 'as duas telas chegam à mesma cópia')
    assert.equal(copy.status, 200)
    assert.notEqual(copy.body.session.id, session.id)
    assert.match(copy.body.session.title, /^Cópia · Minha/)
    // Answered again from a screen that still shows the original: the copy that exists goes on.
    const again = await Promise.all(['sim', 'pode seguir'].map(text => a.call('POST', 'resume', { session: session.id, text, fork: true })))
    assert.deepEqual(again.map(item => [item.status, item.body.session.id]), again.map(() => [200, copy.body.session.id]))
    assert.equal(a.store.list().length, 2, 'uma cópia só')
    const other = await a.call('POST', 'resume', { session: session.id, fork: true, another: true })
    assert.notEqual(other.body.session.id, copy.body.session.id, 'pedida de propósito, há outra')
  } finally { a.close() }
})

test('dar por terminada uma conversa com pergunta em aberto: a daqui para, a do terminal deixa de avisar; trabalhando, só com a confirmação', async () => {
  const a = hostApp()
  const end = async (session: string, extra: Data = {}) => await a.call('POST', 'session', { session, action: 'dismiss', ...extra }).catch(error => ({ status: error.status, body: { error: error.message, ...error.data } })) as Data
  try {
    const { id } = await a.start('permissão')
    await a.line(id, 'permission')
    const over = await end(id)
    assert.deepEqual([over.status, over.body.session.situation, over.body.session.dismissed], [200, 'idle', true], JSON.stringify(over.body))
    assert.equal((await a.call('GET', 'inventory')).body.pending.length, 0)

    const other = await a.start('espera')
    await a.line(other.id, 'working')
    const refused = await end(other.id)
    assert.deepEqual([refused.status, refused.body.force], [409, true])
    assert.deepEqual([(await end(other.id, { interrupt: true })).body.session.situation, a.store.get(other.id).status], ['idle', 'interrompida'])

    a.claude([{ pid: 1, cwd: a.project, kind: 'interactive', startedAt: Date.now(), sessionId: 'term-9', name: 'No terminal', status: 'waiting', waitingFor: 'question' }])
    const seen = await until(() => a.items.findLast(item => item.type === 'session' && item.session.providerId === 'term-9' && item.session.situation === 'question')?.session)
    assert.equal((await end(seen.id)).body.session.dismissed, true)
    await wait(250)
    assert.equal((await a.call('GET', 'inventory')).body.sessions.find((item: Data) => item.id === seen.id).situation, 'idle', 'a mesma pergunta não volta a avisar')
  } finally { a.close() }
})

test('conversa em segundo plano que parou, sem processo, segue nela mesma: duas respostas não criam cópias, e a pergunta velha não volta', async () => {
  const a = hostApp()
  try {
    a.claude([{ id: 'fundo-2', sessionId: 'fundo-2', cwd: a.project, kind: 'background', startedAt: Date.now() - 9e8, name: 'Estado atual', state: 'blocked' }])
    const seen = await until(() => a.items.findLast(item => item.type === 'session' && item.session.providerId === 'fundo-2')?.session)
    assert.deepEqual([seen.situation, seen.openAt, seen.status, seen.live], ['question', null, 'histórico local', undefined])
    const over = (await a.call('POST', 'session', { session: seen.id, action: 'dismiss' })).body.session
    assert.deepEqual([over.situation, over.dismissed], ['idle', true])
    await wait(200)
    assert.equal((await a.call('GET', 'inventory')).body.sessions.find((item: Data) => item.id === seen.id).situation, 'idle', 'encerrada continua encerrada')
    const answers = await Promise.all(['sim', 'pode seguir'].map(text => a.call('POST', 'resume', { session: seen.id, text, closedOnPc: true })))
    assert.deepEqual(answers.map(item => item.status), [200, 200])
    const [own, ...more] = a.store.list()
    assert.deepEqual([more.length, own!.providerId, own!.title.startsWith('Cópia')], [0, 'fundo-2', false])
    await until(async () => !['working', 'queued'].includes((await a.line(own!.id)).situation))
    await wait(250)
    assert.notEqual((await a.line(own!.id)).situation, 'question')
  } finally { a.close() }
})

test('a pergunta de uma conversa em segundo plano some quando ela sai da lista do Claude Code, e a conversa fica', async () => {
  const id = randomUUID()
  const a = hostApp({ before: path => {
    const cwd = join(path, 'projeto'), folder = join(path, '.claude', 'projects', cwd.replace(/[^a-z0-9]/gi, '-'))
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, id + '.jsonl'), [{ type: 'user', message: { role: 'user', content: 'Planeje o site' } }, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Posso publicar?' }] } }]
      .map(row => JSON.stringify({ sessionId: id, cwd, uuid: randomUUID(), timestamp: new Date().toISOString(), ...row }) + '\n').join(''))
  } })
  try {
    const now = async () => (await a.call('GET', 'inventory')).body.sessions.find((item: Data) => item.providerId === id)?.situation
    a.claude([{ id, sessionId: id, cwd: a.project, kind: 'background', startedAt: Date.now(), name: 'Parada', state: 'blocked' }])
    await until(async () => await now() === 'question')
    a.claude([])
    await until(async () => await now() === 'idle')
  } finally { a.close() }
})

test('conversa arquivada volta à lista quando alguém escreve nela', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('comece')
    await a.line(id, 'done')
    await a.call('POST', 'session', { session: id, action: 'archive' })
    assert.equal((await a.line(id)).archived, true)
    await a.call('POST', 'message', { session: id, text: 'mais' })
    assert.equal((await a.line(id)).archived, false)
  } finally { a.close() }
})

test('pedido do hook do terminal muda a conversa certa e fica só para leitura depois de vencer', async () => {
  const a = hostApp({ config: { claudeHooks: true } })
  try {
    a.claude([{ pid: 1, cwd: a.project, kind: 'interactive', startedAt: Date.now(), sessionId: 'term-9', name: 'Menu', status: 'busy' }])
    const before = await until(() => a.items.find(item => item.type === 'session' && item.session.providerId === 'term-9')?.session)
    a.store.openHook({ id: 'h1', project: 'otg', providerId: 'term-9', expiry: Date.now() + 60_000, data: { kind: 'question', title: 'Pergunta', questions: [{ question: 'Qual banco usar?', options: [] }] } })
    const asked = await until(() => a.items.findLast(item => item.type === 'session' && item.session.situation === 'question')?.session)
    assert.deepEqual([asked.id, asked.situationText], [before.id, 'Pergunta: Qual banco usar?'])
    assert.equal((await a.call('GET', 'inventory')).body.sessions.filter((item: Data) => item.providerId === 'term-9').length, 1)
    // Com a pergunta aberta o Claude Code já diz que espera; só depois disso ela vence. Vence agora, e não por um prazo curto, que numa máquina ocupada passava antes de a pergunta ser lida.
    a.claude([{ pid: 1, cwd: a.project, kind: 'interactive', startedAt: Date.now(), sessionId: 'term-9', name: 'Menu', status: 'waiting' }])
    await until(async () => (await a.call('GET', 'inventory')).body.sessions.find((item: Data) => item.providerId === 'term-9')?.live === 'waiting')
    ;(a.store as any).db.prepare('UPDATE hook_requests SET expiry = ?').run(Date.now())
    await until(() => a.items.some(item => item.type === 'pending.done' && item.id === 'h1'))
    await wait(200)
    const after = await a.line(before.id)
    assert.deepEqual([after.situation, after.situationText], ['question', 'Pergunta: Qual banco usar?'])
  } finally { a.close() }
})

test('o que o próprio Claude Code conta pelo hook vale mais que a olhada de fora, e fechar o terminal não repete o aviso', async () => {
  const a = hostApp({ config: { claudeHooks: true } })
  try {
    const row = { pid: 1, cwd: a.project, kind: 'interactive', startedAt: Date.now(), sessionId: 'term-2', name: 'Menu', status: 'busy' }
    const hook = (hook_event_name: string, more: Data = {}) => claudeHook({ claudeHooks: true, projects: [{ id: 'otg', cwd: a.project }] }, a.store, { hook_event_name, session_id: 'term-2', cwd: a.project, ...more })
    const last = () => a.items.findLast(item => item.type === 'session' && item.session.providerId === 'term-2')?.session
    a.claude([row])
    await hook('UserPromptSubmit')
    await until(() => last()?.situation === 'working')
    await wait(20)
    await hook('Stop', { last_assistant_message: '**Menu pronto.**\nMais detalhes.' })
    const done = await until(() => last()?.situation === 'done' && last())
    assert.equal(done.situationText, 'Menu pronto.')
    await wait(20)
    await hook('SessionEnd')
    a.claude([])
    await until(() => last()?.live === undefined)
    assert.deepEqual([last().situation, last().situationAt], ['done', done.situationAt])
  } finally { a.close() }
})
