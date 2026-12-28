import assert from 'node:assert/strict'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { hostApp, until } from '../host-app.ts'

const detail = async (a: ReturnType<typeof hostApp>, id: string): Promise<Data> => (await a.call('GET', 'sessions/' + id, {}, { query: { full: '1' } })).body

test('pasta de trabalho que sumiu: a conversa diz, e continua em outra sabendo do que foi dito', async () => {
  const a = hostApp()
  try {
    const old = join(a.project, 'antiga')
    mkdirSync(old)
    const { id } = a.store.create('otg', 'antigravity', 'Conversa', null, old)
    await a.call('POST', 'message', { session: id, text: 'crie a soma' })
    await a.line(id, 'done')
    const provider = a.store.get(id).providerId
    assert.equal((await detail(a, id)).folderProblem, undefined)
    assert.equal((await a.call('POST', 'session', { session: id, action: 'folder', project: 'otg' })).status, 409, 'com a pasta no lugar, nada muda')
    rmSync(old, { recursive: true })
    assert.equal((await detail(a, id)).folderProblem, 'A pasta ' + old + ' não existe mais nesta máquina.')
    const refused = await a.call('POST', 'message', { session: id, text: 'continue' })
    assert.deepEqual([refused.status, /não existe mais/.test(refused.body.error)], [409, true])
    assert.equal((await a.call('POST', 'session', { session: id, action: 'folder', project: 'nenhum' })).status, 404)
    assert.equal((await a.call('POST', 'session', { session: id, action: 'folder', project: 'otg' })).status, 200)
    const moved = await detail(a, id)
    assert.deepEqual([moved.folderProblem, moved.cwd], [undefined, a.project])
    assert.match(moved.messages.at(-1).text, /não existe mais nesta máquina\. A conversa continua em OTG.*resumo/)
    assert.equal((await a.call('POST', 'message', { session: id, text: 'agora a divisão' })).status, 202)
    await until(() => a.prompts().length === 2)
    await a.line(id, 'done')
    const said = a.prompts()[1]!
    assert.match(said, /outra pasta, que não existe mais.*Pessoa: crie a soma.*IA: Feito: crie a soma.*Mensagem de agora:\n\nagora a divisão$/s)
    assert.notEqual(a.store.get(id).providerId, provider, 'é outra conversa do programa da IA')
    assert.equal(a.store.page(id).filter(row => row.role === 'user').at(-1)!.text, 'agora a divisão', 'a pessoa vê só o que escreveu')
    await a.call('POST', 'message', { session: id, text: 'e pronto' })
    await until(() => a.prompts().length === 3)
    assert.equal(a.prompts()[2], 'e pronto', 'o resumo vai uma vez')
  } finally { a.close() }
})

test('conversa geral sem a pasta dela continua, com a pasta feita de novo; a de um card fica com o card', async () => {
  const a = hostApp()
  try {
    const { session } = (await a.call('POST', 'start', { kind: 'general', agent: 'antigravity', text: 'veja o disco' })).body
    await a.line(session.id, 'done')
    const old = String(a.store.get(session.id).cwd)
    rmSync(old, { recursive: true })
    assert.equal((await a.call('POST', 'message', { session: session.id, text: 'e agora' })).status, 202)
    await until(() => a.prompts().length === 2)
    assert.deepEqual([a.prompts()[1], existsSync(old)], ['e agora', true])
    // One of another place, as after moving the data of the OTG.
    a.store.patch(session.id, { cwd: join(a.path, 'de-antes') })
    await a.line(session.id, 'done')
    assert.equal((await a.call('POST', 'message', { session: session.id, text: 'e depois' })).status, 202)
    await until(() => a.prompts().length === 3)
    assert.match(a.prompts()[2]!, /IA: Feito: veja o disco.*e depois$/s)
    assert.equal(a.store.get(session.id).cwd, old)
    const card = a.store.create('otg', 'antigravity', 'Card', null, join(a.project, 'sumiu'))
    a.store.patch(card.id, { card: 'c1' })
    const answer = await a.call('POST', 'session', { session: card.id, action: 'folder', project: 'otg' })
    assert.deepEqual([answer.status, /Retome o card/.test(answer.body.error)], [409, true])
  } finally { a.close() }
})

test('queda no meio e a pasta sumiu: a conversa para dizendo o motivo, sem apagar nada', async () => {
  const a = hostApp()
  try {
    const old = join(a.project, 'antiga')
    mkdirSync(old)
    const { id } = a.store.create('otg', 'antigravity', 'Conversa', 's-1', old)
    a.store.append(id, 'user', 'crie a soma')
    a.store.enqueue(id, 'da fila', [])
    a.store.update(id, 'em execução')
    a.restart(() => rmSync(old, { recursive: true }))
    const line = await a.line(id, 'interrupted')
    assert.match(line.situationText, /reiniciou/)
    assert.match(a.store.page(id).at(-1)!.text, /pasta desta sessão não existe mais na máquina/)
    assert.equal(a.store.queue(id).length, 1)
  } finally { a.close() }
})
