import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import type { ProjectInfo } from '../../shared/contract.ts'
import { HttpError, type Data } from '../../src/common.ts'
import { repositories } from '../../src/integrations.ts'
import { repoOf } from '../../src/projects/files.ts'
import { source } from '../../src/projects/index.ts'
import { person } from '../people.ts'
import { world } from '../system/world.ts'
import { GLAB, gitlabNet, signedIn, type Sent } from './glab.ts'

const GIT = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(), TOKEN = 'glpat-' + 'Kl6_'.repeat(6), OTHER = 'glpat-' + 'Mn7_'.repeat(6), OWN = 'git.exemplo.com:8443'
/** A machine with the real git, where the addresses of GitLab lead to folders of the test. */
function machine(t: TestContext, accounts: Record<string, string> = { 'gitlab.com': TOKEN, [OWN]: OTHER }) {
  const a = world(t, { config: { versions: false } }), bare = join(a.home, 'servidor')
  a.tool('glab', GLAB); a.tool('git', 'case " $* " in *" clone "*) export GIT_ALLOW_PROTOCOL=file ;; esac; exec ' + GIT + ' "$@"'); signedIn(a.home, accounts)
  writeFileSync(join(a.home, '.gitconfig'), `[user]\n\tname = Ana\n\temail = ana@exemplo.com\n[protocol "file"]\n\tallow = always\n[url "file://${bare}/gitlab.com/"]\n\tinsteadOf = https://gitlab.com/\n[url "file://${bare}/git/"]\n\tinsteadOf = https://${OWN}/\n`)
  const git = (cwd: string, ...args: string[]) => execFileSync(GIT, args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: a.home, GIT_CONFIG_NOSYSTEM: '1' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const folder = (name: string, origin?: string) => { const at = join(a.home, 'codigo', name); mkdirSync(at, { recursive: true }); git(at, 'init', '-q', '-b', 'main'); writeFileSync(join(at, 'a.txt'), name); git(at, 'add', '.'); git(at, '-c', 'user.name=Ana', '-c', 'user.email=ana@exemplo.com', 'commit', '-qm', 'começo'); if (origin) git(at, 'remote', 'add', 'origin', origin); return at }
  const server = (name: string) => { const at = join(bare, name + '.git'); mkdirSync(at, { recursive: true }); git(at, 'init', '-q', '--bare'); return at }
  const post = (body: Data, who?: ReturnType<typeof person>) => a.app.call('POST', 'projects', body, a.as(who))
  const add = async (path: string) => { const { status, body } = await post({ action: 'add', path }); assert.equal(status, 200, JSON.stringify(body)); return body.project as ProjectInfo }
  return { ...a, git, folder, server, post, add }
}

test('o endereço para clonar do GitLab: pelo nome, pela página e por ssh, sem confundir com o GitHub', () => {
  for (const text of ['gitlab.com/time/web/site', 'https://gitlab.com/time/web/site', 'https://gitlab.com/time/web/site.git', 'https://gitlab.com/time/web/site/-/tree/main?ref_type=heads', 'https://gitlab.com/time/web/site/-/merge_requests/4'])
    assert.deepEqual([source(text).url.replace(/\.git$/, ''), source(text).name, source(text).shown], ['https://gitlab.com/time/web/site', 'site', 'gitlab.com/time/web/site'], text)
  assert.deepEqual(source('git@gitlab.com:time/web/site.git'), { url: 'git@gitlab.com:time/web/site.git', name: 'site', shown: 'gitlab.com/time/web/site' })
  assert.deepEqual([source('exemplo/loja').url, source('https://github.com/exemplo/loja').shown], ['https://github.com/exemplo/loja.git', 'exemplo/loja'])
  for (const bad of ['gitlab.com/time/../x', 'a/b/c', 'https://gitlab.com/time/site?x=1', 'http://gitlab.com/time/site', 'github.com/exemplo/loja/x']) assert.throws(() => source(bad), HttpError, bad)
})

test('um projeto do GitLab é reconhecido pela origem, com o nome do repositório', async t => {
  const a = machine(t), site = a.folder('pasta', 'git@gitlab.com:time/web/site.git'), own = a.folder('outra', 'https://' + OWN + '/time/api.git')
  assert.deepEqual([repoOf(site), await repositories(site), repoOf(own)], ['gitlab.com/time/web/site', ['gitlab.com/time/web/site'], OWN + '/time/api'])
  assert.deepEqual([(await a.add(site)).name, (await a.add(own)).name], ['site', 'api'])
  const found = (await a.app.call('GET', 'projects', {}, a.as())).body.items as ProjectInfo[]
  assert.ok(found.some(item => item.name === 'site' && item.repo === 'gitlab.com/time/web/site'))
})

test('lista os projetos das contas, e um servidor fora do ar não esconde o outro', async t => {
  const a = machine(t); let down = false
  const sent = gitlabNet(t, ({ url }) => {
    if (url.includes('exemplo.com')) { if (down) throw new TypeError('fetch failed'); return url.includes('/groups') ? [] : [{ path_with_namespace: 'time/api', last_activity_at: '2026-12-02T00:00:00Z' }] }
    return url.includes('/groups') ? [{ full_path: 'time/web' }] : [{ path_with_namespace: 'time/web/site', description: ' Loja ', last_activity_at: '2026-12-01T00:00:00Z' }, { path_with_namespace: '../fora' }]
  })
  const { status, body } = await a.post({ action: 'gitlab', search: 'lo ja&x=1', groups: true })
  assert.equal(status, 200, JSON.stringify(body))
  assert.deepEqual(body.gitlab, { servers: ['gitlab.com', OWN], groups: ['gitlab.com/time/web'], items: [{ repo: OWN + '/time/api', at: Date.parse('2026-12-02') }, { repo: 'gitlab.com/time/web/site', description: 'Loja', at: Date.parse('2026-12-01') }] })
  assert.ok(sent.every(({ url, token }) => token === (url.startsWith('https://gitlab.com/') ? TOKEN : OTHER)))
  assert.ok(sent.some(({ url }) => url.includes('membership=true') && url.endsWith('&search=lo%20ja%26x%3D1')))
  down = true
  const part = (await a.post({ action: 'gitlab' })).body.gitlab
  assert.deepEqual([part.items.length, part.missed], [1, [OWN]])
  assert.match((await a.post({ action: 'gitlab', host: OWN })).body.error, /Não consegui falar com/)
  // The account is of the machine, so somebody who reaches only a project does not see what it has.
  assert.equal((await a.post({ action: 'gitlab' }, person('dev', { projects: ['otg'], can: ['projects.manage'] }))).status, 403)
})

test('sem conta, listar e publicar dizem onde entrar, e a máquina avisa que não sabe', async t => {
  const a = machine(t, {}), info = async () => (await a.app.call('GET', 'inventory', {}, a.as())).body.machine?.features?.gitlab
  assert.equal((await a.post({ action: 'gitlab' })).status, 409)
  assert.equal((await info())?.ready, false)
  signedIn(a.home, { 'gitlab.com': TOKEN })
  assert.equal((await info())?.ready, true)
})

test('clona pela conta do servidor, e o token não aparece em lugar nenhum', async t => {
  const a = machine(t), bare = a.server('gitlab.com/time/web/site'), seed = a.folder('semente'), parent = join(a.home, 'baixados')
  mkdirSync(parent); a.git(seed, 'push', '-q', bare, 'main'); a.git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  const { status, body } = await a.post({ action: 'clone', repo: 'gitlab.com/time/web/site', parent })
  assert.equal(status, 202, JSON.stringify(body))
  const done = await a.ended(body.task.id)
  assert.equal(done.state, 'done', JSON.stringify(done))
  assert.equal(a.git(join(parent, 'site'), 'config', '--get', 'remote.origin.url'), 'https://gitlab.com/time/web/site.git')
  const args = a.calls('git').find(call => call.args.includes('clone'))!.args
  assert.ok(args.includes('credential.https://gitlab.com.helper=!glab auth git-credential') && !args.some(arg => arg.includes(OWN)))
  const bad = await a.ended((await a.post({ action: 'clone', repo: 'gitlab.com/time/sumido', parent })).body.task.id)
  assert.equal(bad.state, 'failed')
  for (const place of [done, bad, a.calls('git'), a.app.items, readFileSync(join(parent, 'site/.git/config'), 'utf8')]) assert.ok(!JSON.stringify(place).includes(TOKEN))
})

/** A GitLab that creates projects. */
function creating(t: TestContext, more: (sent: Sent) => unknown = () => undefined) {
  return gitlabNet(t, sent => more(sent) ?? (sent.url.endsWith('/user') ? { username: 'ana' } : sent.url.includes('/groups/') ? { id: 77 } : sent.url.endsWith('/projects') ? { path_with_namespace: (sent.body.namespace_id ? 'time/web/' : 'ana/') + sent.body.path } : undefined))
}

test('publica uma pasta que só existe aqui: cria privado, liga a origem e envia a branch', async t => {
  const a = machine(t), sent = creating(t), bare = a.server('gitlab.com/time/web/loja'), at = a.folder('loja'), { id } = await a.add(at)
  const { status, body } = await a.post({ action: 'publish', project: id, host: 'gitlab.com', group: 'time/web', name: 'loja' })
  assert.equal(status, 202, JSON.stringify(body))
  const done = await a.ended(body.task.id)
  assert.equal(done.state, 'done', JSON.stringify(done))
  assert.deepEqual(sent.find(one => one.method === 'POST')!.body, { name: 'loja', path: 'loja', visibility: 'private', namespace_id: 77 })
  assert.equal(a.git(bare, 'rev-parse', 'main'), a.git(at, 'rev-parse', 'HEAD'))
  assert.deepEqual([a.git(at, 'config', '--get', 'remote.origin.url'), a.git(at, 'rev-parse', '--abbrev-ref', '@{upstream}')], ['https://gitlab.com/time/web/loja.git', 'origin/main'])
  assert.equal((await a.app.call('GET', 'projects/' + id, {}, a.as())).body.project.repo, 'gitlab.com/time/web/loja')
  for (const place of [done, a.calls(), a.app.items, readFileSync(join(at, '.git/config'), 'utf8')]) assert.ok(!JSON.stringify(place).includes(TOKEN))
  assert.match((await a.post({ action: 'publish', project: id, host: 'gitlab.com', name: 'loja' })).body.error, /já tem um repositório de origem/)
})

test('se o envio falha, a pasta volta a não ter origem, e publicar de novo usa o projeto vazio que ficou', async t => {
  const a = machine(t), at = a.folder('loja'), { id } = await a.add(at); let made = 0, empty = true
  creating(t, sent => sent.url.endsWith('/projects') && made++ ? Response.json({ message: { path: ['has already been taken'] } }, { status: 400 }) : sent.url.endsWith('/projects/ana%2Floja') ? { path_with_namespace: 'ana/loja', empty_repo: empty, visibility: 'private' } : undefined)
  const publish = async () => a.ended((await a.post({ action: 'publish', project: id, host: 'gitlab.com', name: 'loja' })).body.task.id)
  assert.equal((await publish()).state, 'failed')
  assert.doesNotMatch(readFileSync(join(at, '.git/config'), 'utf8'), /remote/)
  a.server('gitlab.com/ana/loja')
  const again = await publish()
  assert.equal(again.state, 'done', JSON.stringify(again))
  // One that already has code is of somebody, and is never written over.
  empty = false; a.git(at, 'remote', 'remove', 'origin')
  const taken = await publish()
  assert.deepEqual([taken.state, /Já existe um projeto com este nome/.test(taken.error!.text)], ['failed', true])
})

test('publicar recusa antes de criar qualquer coisa: nome, servidor, alcance e pasta sem commit', async t => {
  const a = machine(t), sent = creating(t), { id } = await a.add(a.folder('loja')), ask = { action: 'publish', project: id, host: 'gitlab.com', name: 'loja' }
  for (const [change, status] of [[{ name: '../x' }, 400], [{ name: 'a b' }, 400], [{ name: '-x' }, 400], [{ name: 'x.git' }, 400], [{ group: '../x' }, 400], [{ group: 'a?b' }, 400], [{ visibility: 'internal' }, 400], [{ host: 'terceiro.exemplo.com' }, 409], [{ host: undefined }, 409]] as const)
    assert.equal((await a.post({ ...ask, ...change })).status, status, JSON.stringify(change))
  assert.equal((await a.post(ask, person('dev', { projects: [id], can: ['projects.manage'] }))).status, 403)
  const fresh = join(a.home, 'codigo/nova'); mkdirSync(fresh); a.git(fresh, 'init', '-q'); const plain = join(a.home, 'solta'); mkdirSync(plain)
  for (const [path, text] of [[fresh, /primeiro commit/], [plain, /não é um repositório git/]] as const) { const { body } = await a.post({ ...ask, project: (await a.add(path)).id }); assert.match(body.error, text) }
  assert.deepEqual([sent.length, existsSync(join(a.home, 'servidor'))], [0, false])
})

test('issues do GitLab: lista, cria e renomeia no projeto certo, e uma pasta com os dois lados junta tudo', async t => {
  const a = machine(t)
  rmSync(join(a.home, '.gitconfig'))
  const { id } = await a.add(a.folder('site', 'https://gitlab.com/time/web/site.git')), call = (body: Data) => a.app.call('POST', 'github', { project: id, ...body }, a.as())
  const sent = gitlabNet(t, ({ method, body }) => method === 'GET' ? [{ iid: 12, title: 'Frete errado', web_url: 'https://gitlab.com/time/web/site/-/work_items/12', labels: ['bug'], updated_at: '2026-12-30T00:00:00Z' }] : { web_url: 'https://gitlab.com/time/web/site/-/issues/13', title: body.title })
  assert.deepEqual((await call({ action: 'issues' })).body, { repo: 'gitlab.com/time/web/site', repos: ['gitlab.com/time/web/site'], items: [{ number: 12, title: 'Frete errado', url: 'https://gitlab.com/time/web/site/-/work_items/12', labels: [{ name: 'bug' }], state: 'OPEN', updatedAt: '2026-12-30T00:00:00Z', repo: 'gitlab.com/time/web/site' }] })
  assert.equal((await call({ action: 'create', title: 'Nova', body: 'texto' })).body.url, 'https://gitlab.com/time/web/site/-/issues/13')
  assert.equal((await call({ action: 'update', number: 12, title: 'Frete' })).status, 200)
  assert.equal((await call({ action: 'create', repo: 'gitlab.com/outro/x', title: 'Nova' })).status, 400)
  assert.deepEqual(sent.map(({ method, url, body }) => [method, url.replace('https://gitlab.com/api/v4/projects/time%2Fweb%2Fsite/', '').split('?')[0], body]), [['GET', 'issues', undefined], ['POST', 'issues', { title: 'Nova', description: 'texto' }], ['PUT', 'issues/12', { title: 'Frete' }]])

  a.tool('gh', 'case "$*" in "issue list --repo exemplo/loja"*) echo \'[{"number":1,"title":"No GitHub","url":"https://github.com/exemplo/loja/issues/1"}]\' ;; *) exit 1 ;; esac')
  const both = join(a.home, 'juntos'); mkdirSync(both)
  for (const [name, origin] of [['loja', 'https://github.com/exemplo/loja.git'], ['site', 'https://gitlab.com/time/web/site.git']] as const) { const at = join(both, name); mkdirSync(at); a.git(at, 'init', '-q'); a.git(at, 'remote', 'add', 'origin', origin) }
  const { body } = await call({ action: 'issues', project: (await a.add(both)).id })
  assert.deepEqual(body.items.map((item: Data) => [item.repo, item.number]), [['exemplo/loja', 1], ['gitlab.com/time/web/site', 12]])
})
