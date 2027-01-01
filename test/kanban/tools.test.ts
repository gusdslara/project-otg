import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { Diary } from '../../src/engine/diary.ts'
import { detectTest, manifestUrl } from '../../src/engine/discover.ts'
import { createGit } from '../../src/engine/git.ts'
import { createGithubCli, parsePr } from '../../src/engine/github.ts'
import { agentEnv, protectedFiles, scriptsChanged, secretFile } from '../../src/engine/guard.ts'
import { coderTools, createCardMcp, reviewerTools, serveCardMcp } from '../../src/engine/mcp.ts'
import { commandDeployer, runSteps } from '../../src/engine/process.ts'
import { coderPrompt, readVerdict, reviewerPrompt } from '../../src/engine/prompts.ts'
import { parseCommand } from '../../src/kanban/command.ts'
import { localEnv, remoteEnv, repository, sh, temporary, until } from './support.ts'

const rpc = (method: string, params: Data = {}, id: number | undefined = 1) => ({ jsonrpc: '2.0', id, method, params })

test('MCP: token abre só o próprio card, e só enquanto a execução dura', async () => {
  const mcp = createCardMcp('segredo')
  const calls: string[] = []
  const open = (card: string) => mcp.open(card + ':1:coder', { tools: coderTools, call: async name => { calls.push(card + ':' + name); return card } })
  const [a, b] = [open('a'), open('b')]
  const server = await serveCardMcp(mcp)
  const post = async (token: string, body: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(server.url, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers } })
    return { status: response.status, body: await response.json().catch(() => null) as Data }
  }
  try {
    assert.equal((await post(a, rpc('initialize', { protocolVersion: '2025-06-18' }))).body.result.protocolVersion, '2025-06-18')
    assert.equal((await post(a, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202)
    assert.deepEqual((await post(a, rpc('tools/list'))).body.result.tools.map((tool: Data) => tool.name), ['card_get', 'card_add_evidence', 'card_comment', 'card_request_input', 'card_report_url', 'card_check_criterion', 'dev_server', 'card_request_address'])
    assert.equal((await post(a, rpc('tools/call', { name: 'card_get', arguments: { card: 'b' } }))).body.result.content[0].text, 'a')
    assert.equal((await post(b, rpc('tools/call', { name: 'card_get' }))).body.result.content[0].text, 'b')
    assert.ok((await post(a, rpc('tools/call', { name: 'card_submit_review' }))).body.error)
    assert.equal((await post(a, rpc('tools/list'), { Origin: 'https://example.com' })).status, 403)
    assert.equal((await post('outro', rpc('tools/list'))).status, 401)
    mcp.close(a)
    assert.equal((await post(a, rpc('tools/list'))).status, 401)
    assert.equal((await post(b, rpc('tools/list'))).status, 200)
    assert.deepEqual(calls, ['a:card_get', 'b:card_get'])
    assert.equal(open('a'), a)
  } finally { await server.close() }
})

test('a orientação do card traz os argumentos de todas as ferramentas e manda não procurar os esquemas', () => {
  const snapshot = { title: 'Soma', spec: '', acceptance: [] }
  for (const [text, tools] of [[coderPrompt(1, snapshot, 'feature/1-soma', null, ''), coderTools], [reviewerPrompt(1, snapshot, 'main', 'a'.repeat(40), 'passaram'), reviewerTools]] as const) {
    for (const tool of tools) {
      const line = text.split('\n').find(item => item.startsWith('- ' + tool.name + ' {'))!
      for (const key of Object.keys(tool.inputSchema.properties)) assert.match(line, new RegExp('\\b' + key + '\\??: '), tool.name)
    }
    assert.match(text, /Não liste nem leia a pasta de esquemas/)
  }
  assert.match(coderPrompt(1, snapshot, 'b', null, ''), /- card_check_criterion \{index: número, done\?: true \| false\}/)
})

test('ambiente da IA não leva credenciais', () => {
  const env = agentEnv({ PATH: '/bin', HOME: '/h', GH_TOKEN: 'x', GITHUB_TOKEN: 'x', SSH_AUTH_SOCK: '/s', DATABASE_URL: 'x', HOSTINGER_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', AWS_PROFILE: 'x', DBUS_SESSION_BUS_ADDRESS: 'x' })
  assert.deepEqual([env.PATH, env.HOME], ['/bin', '/h'])
  assert.ok(!Object.values(env).includes('x') && !env.SSH_AUTH_SOCK)
})

test('arquivos protegidos e arquivos de segredo', () => {
  const file = (path: string, status = 'M') => protectedFiles([{ path, status }]).length > 0
  for (const path of ['.github/workflows/ci.yml', '.husky/pre-commit', 'app/.claude/settings.json', 'CLAUDE.md', 'vps-deploy.json', 'Dockerfile', 'deploy/compose.yaml', 'docker-compose.prod.yml', '.env.example', 'db/migrations/001.sql']) assert.ok(file(path), path)
  assert.ok(file('.github/a.yml', 'D'))
  assert.ok(!file('src/kanban/migrations/002.sql', 'A'))
  for (const path of ['src/app.ts', 'docs/deploy.md', 'src/environment.ts']) assert.ok(!file(path), path)
  assert.ok(secretFile('.env.production') && secretFile('a/release.jks') && !secretFile('.env.example'))
  const scripts = (value: Data) => JSON.stringify({ scripts: value })
  assert.ok(scriptsChanged(scripts({ test: 'vitest' }), scripts({ test: 'true' })))
  assert.ok(scriptsChanged(scripts({}), scripts({ postinstall: 'node x.js' })))
  assert.ok(!scriptsChanged(scripts({ test: 'vitest', dev: 'a' }), scripts({ test: 'vitest', dev: 'b', 'test:e2e': 'playwright' })))
})

test('veredito só vale completo e para o commit exato', () => {
  const sha = 'a'.repeat(40)
  const block = (data: Data) => 'texto\n```json\n' + JSON.stringify(data) + '\n```'
  assert.equal(readVerdict(block({ verdict: 'approved', head_sha: sha, summary: 'ok' }), sha)?.state, 'approved')
  for (const bad of ['aprovado!', block({ verdict: 'approved', head_sha: 'b'.repeat(40), summary: 'ok' }), block({ verdict: 'sim', head_sha: sha, summary: 'ok' }), block({ verdict: 'approved', head_sha: sha })]) assert.equal(readVerdict(bad, sha), null)
})

test('processo: sem shell, com limite de tempo, cancelamento e morte dos filhos', async () => {
  const cwd = temporary('proc')
  const run = (command: string, extra: Partial<Parameters<typeof runSteps>[1]> = {}) => runSteps(parseCommand(command), { cwd, env: { PATH: process.env.PATH }, timeoutMs: 10_000, ...extra })
  assert.deepEqual(await run('A=1 node -e "console.log(process.env.A, process.env.HOME)"'.replace('(', '(')), { code: 0, output: '1 undefined\n', timedOut: false })
  assert.equal((await run('node -e "process.exit(3)" && touch nunca')).code, 3)
  assert.ok(!existsSync(join(cwd, 'nunca')))
  assert.equal((await run('programa-que-nao-existe')).code, 127)
  assert.equal((await run('sleep 30', { timeoutMs: 50 })).timedOut, true)
  writeFileSync(join(cwd, 'filho.sh'), 'sleep 60 &\necho $! > pid\nwait\n')
  const cancel = new AbortController()
  const running = run('sh filho.sh', { signal: cancel.signal })
  const pid = await until(() => { try { return Number(readFileSync(join(cwd, 'pid'), 'utf8')) } catch { return 0 } })
  cancel.abort(new Error('parar'))
  await assert.rejects(running, /parar/)
  await until(() => { try { return readFileSync('/proc/' + pid + '/stat', 'utf8').includes(') Z') } catch { return true } })
  rmSync(cwd, { recursive: true })
})

test('publicação recebe o commit e mascara a saída', async () => {
  const cwd = temporary('deploy')
  writeFileSync(join(cwd, 'publicar.sh'), 'echo "$OTG_SHA TOKEN=abcdef123"\nexit 2\n')
  const deployer = commandDeployer({ parse: parseCommand, folder: join(cwd, 'publicacoes'), pollMs: 20, fetch: (async (url: string) => new Response('', { status: url.endsWith('ok') ? 200 : 502 })) as typeof fetch })
  const result = await deployer.publish({ cwd, command: 'sh publicar.sh', sha: 'abc', signal: new AbortController().signal, started() {} })
  assert.ok(typeof result === 'object')
  assert.equal(result.ok, false)
  assert.equal(result.output.trim(), 'abc TOKEN=[segredo]')
  assert.equal(await deployer.healthy('https://a/ok', new AbortController().signal), true)
  assert.equal(await deployer.healthy('https://a/x', new AbortController().signal), false)
  rmSync(cwd, { recursive: true })
})

test('git: hooks do repositório não rodam, só a branch do card é enviada e nada é forçado', async () => {
  const repo = repository()
  const git = createGit({ env: remoteEnv, localEnv })
  const dir = join(repo.folder, 'card')
  await git.fetch(repo.checkout, 'main')
  await git.addWorktree(repo.checkout, dir, 'feature/1-a', git.target('main'))
  for (const hook of ['pre-commit', 'post-commit', 'pre-push', 'reference-transaction']) writeFileSync(join(repo.checkout, '.git/hooks', hook), '#!/bin/sh\ntouch ' + repo.folder + '/invadiu\nexit 1\n', { mode: 0o755 })
  writeFileSync(join(dir, 'a "b"\tc.txt'), 'a')
  const head = await git.commitAll(dir, 'feat: a')
  assert.equal(await git.commitAll(dir, 'feat: a'), head)
  await git.push(dir, 'feature/1-a')
  assert.equal(await git.remoteHead(dir, 'feature/1-a'), head)
  assert.ok(!existsSync(join(repo.folder, 'invadiu')))
  await assert.rejects(git.push(dir, 'main'), /branches de cards/)
  assert.deepEqual(await git.changes(dir, git.target('main'), head), [{ status: 'A', path: 'a "b"\tc.txt' }])
  repo.commit('feature/1-a', 'outro.txt', 'x')
  writeFileSync(join(dir, 'b.txt'), 'b')
  await git.commitAll(dir, 'feat: b')
  await assert.rejects(git.push(dir, 'feature/1-a'))
  const before = await git.configKey(dir)
  sh(dir, 'config', 'user.name', 'x')
  assert.equal(await git.configKey(dir), before)
  sh(dir, 'config', 'filter.x.clean', 'programa')
  assert.notEqual(await git.configKey(dir), before)
  writeFileSync(join(dir, 'solto.txt'), 'x')
  assert.equal(await git.removeWorktree(repo.checkout, dir), false)
  assert.ok(existsSync(dir))
  repo.remove()
})

test('GitHub CLI: argumentos, estado das verificações e comentário sem repetição', async () => {
  const calls: string[][] = []
  const row = { number: 7, url: 'https://github.com/d/a/pull/7', state: 'OPEN', headRefOid: 'a', mergeable: 'MERGEABLE', mergeCommit: null, statusCheckRollup: [] as Data[] }
  const github = createGithubCli({ run: async args => {
    calls.push(args)
    if (args[1] === 'create') return 'aviso\n' + row.url
    if (args[0] === 'api') return calls.some(call => call[1] === 'comment') ? 'x\n\n<!-- otg:m1 -->' : ''
    if (args[1] === 'list') return JSON.stringify([{ ...row, number: 5, isCrossRepository: true }, { ...row, number: 6, state: 'CLOSED' }, row])
    if (args[1] === 'merge' && args.includes('--merge')) throw new Error('GitHub: Merge commits are not allowed on this repository.')
    return JSON.stringify(row)
  } })
  assert.equal((await github.create('d/a', { branch: 'feature/1', base: 'main', title: 't', body: '-b' })).number, 7)
  assert.equal((await github.find('d/a', 'feature/1'))!.number, 7)
  await github.comment('d/a', 7, 'm1', 'oi')
  await github.comment('d/a', 7, 'm1', 'oi')
  assert.equal(calls.filter(call => call[1] === 'comment').length, 1)
  await github.merge('d/a', 7, 'abc')
  assert.deepEqual(calls.at(-1), ['pr', 'merge', '7', '--repo', 'd/a', '--match-head-commit', 'abc', '--squash'])
  const checks = (...list: Data[]) => parsePr({ ...row, statusCheckRollup: list }).checks.state
  assert.equal(checks(), 'none')
  assert.equal(checks({ name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' }, { context: 'b', state: 'SUCCESS' }), 'passed')
  assert.equal(checks({ name: 'a', status: 'IN_PROGRESS', conclusion: '' }), 'pending')
  assert.equal(checks({ name: 'a', status: 'QUEUED' }, { name: 'b', status: 'COMPLETED', conclusion: 'TIMED_OUT' }), 'failed')
})

test('descoberta de testes e endereço do projeto', () => {
  const dir = temporary('disc')
  assert.equal(detectTest(dir), null)
  writeFileSync(join(dir, 'go.mod'), '')
  assert.equal(detectTest(dir), 'go test ./...')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1', check: 'node --test' } }))
  assert.equal(detectTest(dir), 'npm run check')
  writeFileSync(join(dir, 'bun.lock'), '')
  assert.equal(detectTest(dir), 'bun run check')
  const manifest = (data: Data) => { writeFileSync(join(dir, 'vps-deploy.json'), JSON.stringify(data)); return manifestUrl(dir) }
  assert.equal(manifest({ domain: 'App.Example.com' }), 'https://app.example.com/')
  assert.equal(manifest({ domains: [{ domain: 'velho.example.com', skip: true }, { domain: 'api.example.com' }] }), 'https://api.example.com/')
  assert.equal(manifest({ domain: 'a.com/../x' }), null)
  // Sem manifesto na raiz, vale o da parte que é publicada (api/, server/), desde que não haja dois endereços.
  rmSync(join(dir, 'vps-deploy.json'))
  assert.equal(manifestUrl(dir), null)
  const part = (name: string, domain: string) => { mkdirSync(join(dir, name), { recursive: true }); writeFileSync(join(dir, name, 'vps-deploy.json'), JSON.stringify({ domain })) }
  part('api', 'api.example.com'); part('node_modules/outro', 'x.example.com'); part('.cache', 'y.example.com')
  assert.equal(manifestUrl(dir), 'https://api.example.com/')
  part('web', 'www.example.com')
  assert.equal(manifestUrl(dir), null)
  assert.equal(manifest({ domain: 'app.example.com' }), 'https://app.example.com/')
  rmSync(dir, { recursive: true })
})

test('diário reabre com os mesmos dados e recusa versão mais nova', () => {
  const dir = temporary('diario')
  mkdirSync(join(dir, 'x'))
  const file = join(dir, 'x', 'd.sqlite')
  const one = new Diary(file)
  one.saveRun('c', { a: 1 })
  const secret = one.secret()
  one.close()
  const two = new Diary(file)
  assert.deepEqual([two.run('c'), two.secret(), two.runs()], [{ a: 1 }, secret, [{ card: 'c', a: 1 }]])
  two.close()
  rmSync(dir, { recursive: true })
})

test('o site de um repositório só vale quando é da conta e não veio com a cópia nem é uma página sobre ele', async () => {
  const home = (answer: object) => createGithubCli({ run: async args => { assert.equal(args[1], 'repos/ana/loja'); return JSON.stringify({ homepage: 'https://loja.exemplo.com', fork: false, parent: { homepage: null }, permissions: { push: true }, ...answer }) } }).homepage('ana/loja')
  assert.equal(await home({}), 'https://loja.exemplo.com/')
  assert.equal(await home({ homepage: 'loja.exemplo.com' }), 'https://loja.exemplo.com/')
  assert.equal(await home({ permissions: { push: false } }), null)
  assert.equal(await home({ permissions: null }), null)
  assert.equal(await home({ fork: true, parent: { homepage: 'https://loja.exemplo.com' } }), null)
  assert.equal(await home({ fork: true, parent: { homepage: 'https://original.exemplo.com' } }), 'https://loja.exemplo.com/')
  for (const homepage of ['https://discord.gg/abc', 'https://github.com/outro/original', 'em breve', '', null]) assert.equal(await home({ homepage }), null, String(homepage))
})
