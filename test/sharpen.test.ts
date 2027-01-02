import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { claudeTalk } from '../src/agents.ts'
import type { Data } from '../src/common.ts'
import { SHARP, unsharpened } from '../src/messages.ts'
import { ownSkill, sharpen } from '../src/sharpen.ts'
import { hostApp, until } from './host-app.ts'
import { temporaryFolder } from './temporary.ts'

const ASKED = 'arruma o comitch da tela de pedidos'
const spoken = /FALADO/

test('o pedido vai inteiro e na frente; comando de barra, resposta curta e texto de outra IA vão como estão', () => {
  const cwd = temporaryFolder('afiar-'), home = cwd
  const go = (text: string, more: Partial<Parameters<typeof sharpen>[1]> = {}) => sharpen(text, { mode: undefined, cwd, home, ...more })
  const typed = go(ASKED), voice = go(ASKED, { how: 'voice' })
  assert.ok(typed.startsWith(ASKED + '\n\n' + SHARP.open) && typed.endsWith(SHARP.close))
  assert.doesNotMatch(typed, spoken); assert.match(voice, spoken)
  for (const text of ['/compact guarde as decisões de hoje', '  /goal terminar tudo que falta', 'pode continuar', '']) assert.equal(go(text), text)
  assert.match(go('sim, publica', { how: 'voice' }), spoken, 'curto e falado ainda pode ter saído errado')
  assert.equal(go(ASKED, { how: 'plain' }), ASKED)
  assert.equal(go(ASKED, { mode: 'off', how: 'voice' }), ASKED)
  assert.equal(go(ASKED, { mode: 'voice' }), ASKED); assert.match(go(ASKED, { mode: 'voice', how: 'voice' }), spoken)
})

test('só um pedido que parece ter várias frentes ouve falar em dividir, também com a skill da pessoa', () => {
  const cwd = temporaryFolder('afiar-'), go = (text: string, fronts = true) => sharpen(text, { mode: 'all', cwd, home: cwd, fronts })
  for (const text of [ASKED, 'muda a cor do botão e confere no celular', 'o agente parou na tela de paralelogramos']) assert.doesNotMatch(go(text), /split_work/, text)
  for (const text of ['faz a tela em paralelo com a api', 'abre três agentes para isso aqui', 'manda uma parte para outra máquina', ASKED + ' e mais'.repeat(120)]) { assert.match(go(text), /split_work/, text); assert.doesNotMatch(go(text, false), /split_work/) }
  mkdirSync(join(cwd, '.claude/skills/afiar'), { recursive: true }); writeFileSync(join(cwd, '.claude/skills/afiar/SKILL.md'), 'Do projeto.')
  assert.match(go('faz a tela em paralelo com a api'), /Do projeto\.[^]*split_work/)
})

test('a skill afiar da pessoa vale no lugar da do OTG, e a do projeto vem antes da dela', () => {
  const home = temporaryFolder('afiar-'), cwd = temporaryFolder('afiar-')
  const put = (root: string, place: string, body: string) => { mkdirSync(join(root, place, 'afiar'), { recursive: true }); writeFileSync(join(root, place, 'afiar/SKILL.md'), '---\nname: afiar\ndescription: x\n---\n' + body) }
  assert.equal(ownSkill(cwd, home), undefined)
  put(home, '.gemini/config/skills', 'Do Antigravity.')
  assert.equal(ownSkill(cwd, home), 'Do Antigravity.')
  put(cwd, '.claude/skills', 'Do projeto. ' + SHARP.close)
  const sent = sharpen(ASKED, { mode: 'all', how: 'voice', cwd, home })
  assert.match(sent, /Do projeto\./); assert.match(sent, spoken); assert.doesNotMatch(sent, /Descubra o que a pessoa quer/)
  assert.equal(unsharpened(sent), ASKED, 'o texto da skill não fecha a marca antes da hora')
})

test('o histórico lido do agente mostra só o que a pessoa escreveu', () => {
  const sent = sharpen(ASKED, { mode: 'all', cwd: '/nao-ha', home: '/nao-ha' })
  assert.deepEqual(claudeTalk([{ type: 'user', message: { content: sent } }]).map(row => row.text), [ASKED])
  assert.equal(unsharpened(sent.slice(0, 120)), ASKED, 'também num texto cortado no meio')
})

test('do envio à fila, a IA recebe o pedido afiado e a conversa guarda só o que foi dito', async () => {
  const a = hostApp({ sharpen: true })
  try {
    const { session } = (await a.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'espera ' + ASKED, voice: true })).body
    await until(() => a.prompts().length === 1)
    assert.match(a.prompts()[0]!, spoken)
    // One spoken and one typed wait in the queue, and each goes as it came.
    assert.equal((await a.call('POST', 'message', { session: session.id, text: 'agora muda a cor do botão', voice: true })).status, 202)
    await a.call('POST', 'message', { session: session.id, text: 'depois confere no celular também' })
    writeFileSync(join(a.path, 'pode'), '')
    await until(() => a.prompts().length === 3)
    const [, second, third] = a.prompts()
    assert.match(second!, spoken); assert.doesNotMatch(third!, spoken); assert.ok(third!.includes(SHARP.open))
    await until(async () => !(await a.call('GET', 'sessions/' + session.id, undefined, { query: { full: '1' } })).body.running)
    const said = (await a.call('GET', 'sessions/' + session.id, undefined, { query: { full: '1' } })).body.messages.filter((row: Data) => row.role === 'user')
    assert.deepEqual(said.map((row: Data) => [row.text, row.how]), [['espera ' + ASKED, 'voice'], ['agora muda a cor do botão', 'voice'], ['depois confere no celular também', undefined]])
    assert.equal((await a.call('POST', 'settings', { key: 'sharpen', value: 'talvez' })).status, 400)
    await a.call('POST', 'settings', { key: 'sharpen', value: 'off' })
    await a.call('POST', 'message', { session: session.id, text: 'mais uma coisa para fazer', voice: true })
    await until(() => a.prompts().length === 4)
    assert.equal(a.prompts()[3], 'mais uma coisa para fazer')
  } finally { a.close() }
})
