import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cliGraphql, createHub, HubError, tokenGraphql, type HubAction } from '../../src/github/hub.ts'
import { onlyOf } from '../../src/integrations.ts'
import { fakeGithub } from './fake.ts'

const kind = async (work: Promise<unknown>) => { try { await work } catch (error) { assert.ok(error instanceof HubError, String(error)); return [error.kind, error.status] as const } throw new Error('não falhou') }

test('lê o quadro em páginas, com issue, PR e rascunho', async () => {
  const github = fakeGithub(), hub = createHub(github.graphql), board = github.board()
  for (let at = 0; at < 130; at++) github.place(board, github.add({ kind: at === 0 ? 'DraftIssue' : at === 1 ? 'PullRequest' : 'Issue', body: 'a <!-- escondido --> ' + 'b'.repeat(500) }))
  const found = await hub('hub-board', { owner: 'dono', number: board.number })
  assert.deepEqual([found.items.length, found.truncated, found.field.options.length], [130, false, 3])
  assert.deepEqual(found.items.slice(0, 3).map((item: any) => item.kind), ['draft', 'pr', 'issue'])
  assert.ok(found.items[3].excerpt.length <= 280 && !found.items[3].excerpt.includes('escondido'))
  assert.equal(found.items[0].repo, null)
  assert.deepEqual((await hub('hub-boards', {})).boards.length, 1)
})

test('cada motivo do GitHub vira um aviso próprio, e nenhum é 401', async () => {
  const github = fakeGithub(), hub = createHub(github.graphql), board = github.board(), ask = () => kind(hub('hub-board', { owner: 'dono', number: board.number }))
  github.state.scope = false
  assert.deepEqual(await ask(), ['scope', 403])
  // Sem a permissão dos quadros, as issues continuam.
  github.add()
  assert.equal((await hub('hub-inbox', { repos: ['dono/app', 'dono/sumiu'] })).repos.map((item: any) => item.problem?.kind ?? item.issues.length).join(), '1,missing')
  github.state.scope = true
  github.state.fail = () => ({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] })
  assert.deepEqual(await ask(), ['limit', 429])
  const http = (status: number, body: object, headers = {}) => createHub(tokenGraphql('segredo', async () => new Response(JSON.stringify(body), { status, headers })))('hub-boards', {})
  assert.deepEqual(await kind(http(401, { message: 'Bad credentials' })), ['login', 409])
  assert.deepEqual(await kind(http(403, { message: 'Forbidden' }, { 'retry-after': '60' })), ['limit', 429])
  assert.deepEqual(await kind(http(502, {})), ['network', 504])
  assert.deepEqual(await kind(createHub(tokenGraphql('segredo', async () => { throw new TypeError('fetch failed') }))('hub-boards', {})), ['network', 504])
  const gh = (out: string, err: string) => createHub(cliGraphql(async () => ({ out, err })))('hub-boards', {})
  assert.deepEqual(await kind(gh('', 'To get started with GitHub CLI, please run:  gh auth login')), ['login', 409])
  assert.deepEqual(await kind(gh('{"data":null,"errors":[{"type":"INSUFFICIENT_SCOPES","message":"x"}]}', 'gh: x')), ['scope', 403])
})

test('a mesma resposta mandada duas vezes vira um comentário só', async () => {
  const github = fakeGithub(), hub = createHub(github.graphql), issue = github.add()
  for (let time = 0; time < 2; time++) await hub('hub-reply', { id: issue.id, text: 'Obrigado!', key: 'chave' })
  assert.equal(issue.comments.length, 1)
  await hub('hub-reply', { id: issue.id, text: 'Obrigado!', key: 'outra' })
  assert.equal(issue.comments.length, 2)
})

test('o que não é id nem nome não chega ao GitHub', async () => {
  const github = fakeGithub(), hub = createHub(github.graphql)
  for (const [action, data] of [['hub-item', { id: 'a") { x }' }], ['hub-board', { owner: 'a b', number: 1 }], ['hub-board', { owner: 'dono', number: 0 }], ['hub-inbox', { repos: ['só-um'] }], ['hub-place', { project: 'P', item: 'I', field: 'F', option: '{}' }]] as [HubAction, object][]) {
    await assert.rejects(hub(action, data), (error: any) => error.status === 400, action)
  }
  assert.equal(github.state.asked, 0)
})

test('quem pede pelo projeto só alcança as issues dos repositórios dele', async () => {
  const github = fakeGithub(), hub = createHub(github.graphql), mine = github.add(), other = github.add({ repo: 'dono/outro' }), pull = github.add({ kind: 'PullRequest' }), only = (data: object) => onlyOf(hub, ['Dono/App'], data)
  await only({ action: 'hub-item', id: mine.id })
  await only({ action: 'hub-inbox', repos: ['dono/app'] })
  for (const data of [{ action: 'hub-close', id: other.id }, { action: 'hub-reply', id: pull.id }, { action: 'hub-inbox', repos: ['dono/app', 'dono/outro'] }, { action: 'hub-inbox' }]) await assert.rejects(only(data), (error: any) => error.status === 404)
})
