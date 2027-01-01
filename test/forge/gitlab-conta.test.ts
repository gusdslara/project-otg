import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import type { Tool } from '../../shared/contract.ts'
import { changeOf, cloneOf, isServer, placeOf, webOf } from '../../shared/forge.ts'
import { remoteEnv } from '../../src/automation.ts'
import { agentEnv } from '../../src/engine/guard.ts'
import { ask, askAll, GitlabError } from '../../src/forge/gitlab-api.ts'
import { gitlabRepo, hostsIn } from '../../src/forge/gitlab-hosts.ts'
import { mask } from '../../src/kanban/text.ts'
import { until } from '../host-app.ts'
import { person } from '../people.ts'
import { world } from '../system/world.ts'
import { GLAB, gitlabNet, signedIn } from './glab.ts'

const TMUX = spawnSync('/bin/sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).stdout.trim()
const TOKEN = 'glpat-' + 'Gh4_'.repeat(6), OTHER = 'proprio.' + 'Ij5-'.repeat(8), OWN = 'git.exemplo.com:8443'
const refused = (status: number, answer: number, text: RegExp) => (error: unknown) => error instanceof GitlabError && error.status === status && error.answer === answer && text.test(error.message)

test('o nome do repositório diz de onde ele é, com subgrupos e com a porta', () => {
  assert.equal(placeOf('ana/site')!.provider, 'github')
  assert.deepEqual(placeOf(OWN + '/time/web/site'), { provider: 'gitlab', host: OWN, path: 'time/web/site', owner: 'time/web', name: 'site' })
  for (const wrong of ['', 'site', 'gitlab.com/a/../b', 'gitlab.com//b', 'https://gitlab.com/a/b', 'x@gitlab.com/a/b', 'gitlab.com/a/b?x=1', 'gitlab.com/-/a']) assert.equal(placeOf(wrong), undefined, wrong)
  assert.deepEqual([webOf('ana/site'), webOf('gitlab.com/t/w/s'), cloneOf('ana/site'), cloneOf('gitlab.com/t/w/s')], ['https://github.com/ana/site', 'https://gitlab.com/t/w/s', 'ana/site', 'https://gitlab.com/t/w/s.git'])
  assert.deepEqual(['gitlab.com', OWN, 'https://gitlab.com', 'ana@gitlab.com', 'gitlab.com/x', 'localhost', 'gitlab.com:99999', 'gitlab.com#x', '-a.com'].map(isServer), [true, true, false, false, false, false, false, false, false])
  assert.deepEqual([changeOf({ number: 7, url: 'https://gitlab.com/a/b/-/merge_requests/7' }).label, changeOf({ number: 7, url: 'https://github.com/a/b/pull/7' }).label], ['MR !7', 'PR 7'])
})

test('a origem é reconhecida em https e ssh, e um servidor desconhecido não vira GitLab', () => {
  const hosts = hostsIn(`git_protocol: ssh\nhosts:\n    gitlab.com:\n        # o token\n        token:\n    ${OWN}:\n        token: "segredo-que-nao-sai"\n        ssh_host: ssh.exemplo.com\n    chave.exemplo.com:\n        use_keyring: "true"\n    github.com:\n        token: x\nhost: gitlab.com\n`)
  assert.deepEqual(hosts, [{ host: 'gitlab.com', signed: false, ssh: 'gitlab.com' }, { host: OWN, signed: true, ssh: 'ssh.exemplo.com' }, { host: 'chave.exemplo.com', signed: true, ssh: 'chave.exemplo.com', keyring: true }])
  for (const [url, repo] of [
    ['https://gitlab.com/time/web/site.git', 'gitlab.com/time/web/site'], ['https://oauth2:x@gitlab.com/time/site', 'gitlab.com/time/site'], ['git@gitlab.com:time/web/site.git', 'gitlab.com/time/web/site'], ['ssh://git@altssh.gitlab.com:443/time/site.git', 'gitlab.com/time/site'],
    ['https://' + OWN + '/time/site.git', OWN + '/time/site'], ['git@ssh.exemplo.com:time/site.git', OWN + '/time/site'], ['ssh://git@ssh.exemplo.com:2222/time/site.git', OWN + '/time/site'], ['https://gitlab.exemplo.com/time/site', 'gitlab.exemplo.com/time/site'],
    ['https://github.com/ana/site.git', undefined], ['https://outro.exemplo.com/time/site.git', undefined], ['https://gitlab.com/site', undefined], ['/srv/git/site.git', undefined],
  ] as const) assert.equal(gitlabRepo(url, hosts), repo, url)
})

/** A machine with the glab of pretend. */
const machine = (t: TestContext, accounts?: Record<string, string>) => { const a = world(t, { config: { versions: false } }); a.tool('glab', GLAB); if (accounts) signedIn(a.home, accounts); return a }
const gitlab = async (a: ReturnType<typeof machine>, who?: Parameters<typeof a.as>[0]) => ((await a.app.call('GET', 'tools', {}, a.as(who))).body.items as Tool[]).find(tool => tool.id === 'gitlab')!

test('o token vai só ao servidor dele, e outro endereço não o recebe', async t => {
  machine(t, { 'gitlab.com': TOKEN, [OWN]: OTHER })
  const sent = gitlabNet(t, ({ url }) => url.includes('/novo') ? { id: 1 } : url.includes('/mudou') ? new Response(null, { status: 301, headers: { location: '/api/v4/novo' } }) : url.includes('/fora') ? new Response(null, { status: 302, headers: { location: 'https://outro.exemplo.com/api/v4/novo' } }) : url.includes('/claro') ? new Response(null, { status: 302, headers: { location: 'http://gitlab.com/api/v4/novo' } }) : { username: 'ana' })
  await ask(OWN, 'user'); await ask('gitlab.com', 'user')
  assert.deepEqual(sent.map(({ url, token, redirect }) => [url, token, redirect]), [['https://' + OWN + '/api/v4/user', OTHER, 'manual'], ['https://gitlab.com/api/v4/user', TOKEN, 'manual']])
  assert.deepEqual((await ask('gitlab.com', 'mudou')).data, { id: 1 })
  for (const path of ['fora', 'claro']) await assert.rejects(ask('gitlab.com', path), refused(502, 0, /não levou o token/))
  await assert.rejects(ask('gitlab.com', 'mudou', { method: 'POST', body: {} }), refused(502, 0, /não levou o token/))
  assert.ok(sent.every(({ url }) => url.startsWith('https://gitlab.com/') || url.startsWith('https://' + OWN + '/')))
  sent.length = 0
  await assert.rejects(ask('terceiro.exemplo.com', 'user'), refused(409, 0, /não tem conta/))
  for (const host of ['gitlab.com@outro.exemplo.com', 'gitlab.com/x', 'localhost', 'https://gitlab.com']) await assert.rejects(ask(host, 'user'), refused(400, 0, /inválido/))
  assert.deepEqual(sent, [])
})

test('cada recusa do GitLab diz o que fazer, sem repetir o token', async t => {
  machine(t, { 'gitlab.com': TOKEN })
  let next: () => Response | Promise<Response> = () => Response.json([])
  gitlabNet(t, () => next())
  const said = (status: number, body: unknown) => () => Response.json(body, { status })
  for (const [answer, status, seen, text] of [
    [said(401, { message: '401 Unauthorized' }), 409, 401, /Entre de novo/], [said(403, { error: 'insufficient_scope' }), 403, 403, /escopo api/], [said(403, { message: '403 Forbidden' }), 403, 403, /não tem permissão/], [said(404, {}), 404, 404, /não encontrou/],
    [said(429, {}), 503, 429, /pedidos demais/], [said(400, { message: { name: ['já existe ' + TOKEN] } }), 502, 400, /name já existe/], [said(409, { message: 'SHA does not match' }), 409, 409, /SHA does not match/], [() => new Response('<html>'), 502, 0, /não respondeu como um GitLab/],
    [() => Promise.reject(new TypeError('fetch failed')), 502, 0, /Não consegui falar/], [() => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' } })), 502, 0, /certificado/],
  ] as const) { next = answer; await assert.rejects(ask('gitlab.com', 'user'), error => refused(status, seen, text)(error) && !(error as Error).message.includes(TOKEN)) }
})

test('uma lista vem com todas as páginas', async t => {
  machine(t, { 'gitlab.com': TOKEN })
  const sent = gitlabNet(t, ({ url }) => { const page = new URL(url).searchParams.get('page'); return Response.json([{ page }], { headers: { 'x-next-page': page === '3' ? '' : String(Number(page) + 1) } }) })
  assert.deepEqual((await askAll('gitlab.com', 'issues?state=opened')).map(row => row.page), ['1', '2', '3'])
  assert.ok(sent.every(({ url }) => url.includes('state=opened&per_page=100')))
  assert.equal((await askAll('gitlab.com', 'issues', 2)).length, 2)
})

test('o token do GitLab não aparece em prévia, tarefa, banco, evento, saída nem argumento, no gitlab.com e no servidor próprio', async t => {
  const a = machine(t), sent = gitlabNet(t, ({ url, token }) => token === (url.startsWith('https://gitlab.com/') ? TOKEN : OTHER) ? { username: 'ana-exemplo' } : Response.json({ message: '401 Unauthorized' }, { status: 401 }))
  assert.deepEqual([(await gitlab(a)).login!.state, (await gitlab(a)).actions.includes('agent.disconnect')], ['missing', false])
  for (const [host, key] of [[undefined, TOKEN], [OWN, OTHER]] as const) {
    const params = { agent: 'gitlab', method: 'key', ...(host ? { host } : {}) }, made = await a.plan('agent.connect', params)
    assert.ok(made.commands![0]!.includes('--hostname ' + (host ?? 'gitlab.com')))
    for (const wrong of [undefined, '', 'curta', key + ' x', key + '\n-x']) { const { status, body } = await a.start(made, { key: wrong }); assert.equal(status, 400); assert.ok(!JSON.stringify(body).includes(key)) }
    const { status, body } = await a.start(made, { key }), ended = await a.ended(body.id)
    assert.deepEqual([status, ended.state], [202, 'done'], JSON.stringify(ended))
    for (const place of [made, body, ended, a.app.store.db.prepare('SELECT * FROM tasks').all(), a.app.store.db.prepare('SELECT * FROM settings').all(), a.app.items, a.calls(), await gitlab(a), sent.map(one => one.url)]) assert.ok(!JSON.stringify(place).includes(key))
  }
  const both = await gitlab(a)
  assert.deepEqual(both.login!.servers!.map(({ host, state, account, keySavedAt }) => [host, state, account, keySavedAt! > Date.now() - 60_000]), [['gitlab.com', 'ok', 'ana-exemplo', true], [OWN, 'ok', 'ana-exemplo', true]])
  assert.ok(both.actions.includes('agent.connect') && both.actions.includes('agent.disconnect'))
  // Who only looks at the machine knows that there is an account, not whose or where.
  assert.deepEqual((await gitlab(a, person('dev', { can: ['machines.view'] }))).login, { state: 'ok', methods: ['account', 'key'] })

  assert.equal((await a.go('agent.disconnect', { agent: 'gitlab', host: OWN })).state, 'done')
  assert.deepEqual((await gitlab(a)).login!.servers!.map(item => item.host), ['gitlab.com'])
  assert.equal((await a.go('agent.disconnect', { agent: 'gitlab' })).state, 'done')
  assert.deepEqual([(await gitlab(a)).login!.state, (await gitlab(a)).login!.servers], ['missing', undefined])
})

test('um token recusado, sem escopo ou sem resposta não é guardado', async t => {
  const a = machine(t)
  let status = 401
  gitlabNet(t, () => Response.json({ error: 'insufficient_scope' }, { status }))
  for (const [next, text] of [[401, /não aceitou o token/], [403, /escopo api/], [502, /GitLab recusou/]] as const) {
    status = next
    const ended = await a.go('agent.connect', { agent: 'gitlab', method: 'key' }, { key: TOKEN })
    assert.equal(ended.state, 'failed'); assert.match(ended.error!.text, text)
  }
  assert.equal(a.calls('glab').some(call => call.args[1] === 'login'), false)
  assert.equal((await gitlab(a)).login!.state, 'missing')
})

test('o servidor é só um nome, e só o GitLab tem servidor', async t => {
  const a = machine(t)
  for (const host of ['https://gitlab.com', 'gitlab.com/x', 'ana@gitlab.com', 'localhost', '--hostname', 'github.com', '', 5]) for (const op of ['agent.connect', 'agent.disconnect'] as const) assert.equal((await a.ask(op, { agent: 'gitlab', host, ...(op === 'agent.connect' ? { method: 'key' } : {}) })).status, 400, String(host))
  assert.equal((await a.ask('agent.connect', { agent: 'github', method: 'key', host: 'gitlab.com' })).status, 400)
  a.say('versao', '1.53.0')
  assert.match((await a.plan('agent.connect', { agent: 'gitlab', method: 'key' })).blocked!.text, /Atualize antes/)
})

test('entrar com a conta do GitLab: o endereço e o código saem do terminal invisível, e a tarefa segue sozinha', { skip: !TMUX }, async t => {
  const a = machine(t)
  a.tool('tmux', 'exec ' + TMUX + ' "$@"')
  gitlabNet(t, ({ token }) => token === 'conta-por-link' ? { username: 'ana' } : Response.json({}, { status: 401 }))
  const { body } = await a.start(await a.plan('agent.connect', { agent: 'gitlab', method: 'account', host: OWN }))
  const asked = await until(async () => { const found = await a.task(body.id); if (found.endedAt) throw new Error(JSON.stringify(found)); return found.asks })
  assert.deepEqual(asked, { kind: 'link', url: 'https://' + OWN + '/oauth/device', code: '0A44L90H' })
  a.say('entrou', 'conta-por-link')
  const ended = await a.ended(body.id)
  assert.deepEqual([ended.state, ended.output], ['done', ''], JSON.stringify(ended))
  assert.deepEqual((await gitlab(a)).login!.servers!.map(item => [item.host, item.account]), [[OWN, 'ana']])
})

test('conta que venceu aparece como vencida; sem resposta do servidor ela continua valendo', async t => {
  const a = machine(t, { 'gitlab.com': TOKEN, [OWN]: OTHER })
  gitlabNet(t, ({ url }) => { if (url.includes('exemplo.com')) throw new TypeError('fetch failed'); return Response.json({}, { status: 401 }) })
  const { login } = await gitlab(a)
  assert.deepEqual([login!.state, login!.servers!.map(item => item.state)], ['ok', ['expired', 'ok']])
})

test('o git do Kanban usa a conta de cada servidor, e sem conta nada muda', t => {
  const a = machine(t), plain = remoteEnv(process.env)
  assert.equal(plain.GIT_CONFIG_COUNT, '4')
  signedIn(a.home, { [OWN]: OTHER })
  const env = remoteEnv(process.env), git = (...args: string[]) => execFileSync('/usr/bin/env', ['git', ...args], { env: { ...env, PATH: '/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin:' + a.home }, encoding: 'utf8', input: 'protocol=https\nhost=' + OWN + '\n\n' }).trim()
  assert.equal(env.GIT_CONFIG_COUNT, '8')
  for (const key of Object.keys(plain).filter(key => /^GIT_CONFIG_(KEY|VALUE)/.test(key))) assert.equal(env[key], plain[key])
  assert.equal(git('ls-remote', '--get-url', 'git@git.exemplo.com:time/site.git'), 'https://' + OWN + '/time/site.git')
  assert.equal(git('ls-remote', '--get-url', 'git@gitlab.com:time/site.git'), 'git@gitlab.com:time/site.git')
  assert.ok(!Object.entries(env).some(([name, value]) => name.startsWith('GIT_') && value?.includes(OTHER)))
  rmSync(join(a.home, '.config/glab-cli'), { recursive: true })
  assert.equal(remoteEnv(process.env).GIT_CONFIG_COUNT, '4')
})

test('a IA de um card não alcança a conta do GitLab, e um token nunca fica num registro', () => {
  const env = agentEnv({ PATH: '/bin', HOME: '/home/ana', GITLAB_TOKEN: TOKEN, GLAB_CONFIG_DIR: '/home/ana/.config/glab-cli' } as never) as Record<string, string>
  assert.deepEqual([env.GITLAB_TOKEN, env.GLAB_CONFIG_DIR], [undefined, '/var/empty/otg-card'])
  for (const secret of [TOKEN, 'gloas-' + 'a1'.repeat(32), 'glrt-t1_' + 'b2'.repeat(12), 'glpat-' + 'c3'.repeat(14) + '.01.0a1b2c3d4']) assert.ok(!mask('veio ' + secret + ' aqui').includes(secret.slice(6)), secret)
})
