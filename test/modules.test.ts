import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { HOST_ROUTES, type Lock, type Principal, type RouteRule } from '../shared/contract.ts'
import type { Data, HttpError } from '../src/common.ts'
import { createGithub } from '../src/github-api.ts'
import { routesOf } from '../src/modules.ts'
import { matchRoute } from '../src/routes.ts'
import { hostApp } from './host-app.ts'
import { person } from './people.ts'

const as = (principal: Principal) => ({ principal, token: 'credencial-do-relay' })
const actionsOf = (rule: RouteRule): (string | undefined)[] => 'actions' in rule ? Object.keys(rule.actions) : [undefined]
const pathOf = (key: string) => key.split(' ')[1].replace(':cursor', '10').replace(/:\w+/, 'abc')

test('toda rota do contrato tem um módulo só, e o que está fora dele não existe', async () => {
  const a = hostApp()
  try {
    const routes = routesOf(a.host.modules)
    assert.deepEqual([...routes.keys()].sort(), Object.keys(HOST_ROUTES).sort())
    assert.throws(() => routesOf([...a.host.modules, { routes: { 'GET tools': () => ({ status: 200, body: {} }) } }]), /dois donos/)
    assert.throws(() => routesOf([{ routes: { 'GET senha': () => ({ status: 200, body: {} }) } }]), /fora do contrato/)
    for (const [method, route, body] of [['GET', 'senhas'], ['GET', 'machine/tudo'], ['GET', 'sessions/a/b'], ['POST', 'inventory'], ['POST', 'files', { action: 'apagar' }], ['POST', 'runtime', { action: 'constructor' }],
      ['POST', 'dns', {}], ['POST', 'devices', { action: 'promover' }], ['POST', 'ops', { action: 'plan', op: 'shell' }], ['GET', '../inventory']] as [string, string, Data?][]) {
      assert.equal((await a.call(method as 'GET', route, body, { elevated: true })).status, 404, method + ' ' + route)
      assert.equal((await a.call(method as 'GET', route, body, as(person('admin')))).status, 404, 'relay: ' + method + ' ' + route)
    }
    assert.deepEqual(matchRoute(HOST_ROUTES, 'GET', 'sessions/abc/before/12')?.params, { id: 'abc', cursor: '12' })
    // What this version does not have yet says so, instead of pretending that it does not exist.
    for (const route of ['machine', 'machine/units', 'projects', 'tools', 'tasks', 'ssh', 'desktop']) {
      const answer = await a.call('GET', route)
      assert.ok(answer.status === 200 || (answer.status === 501 && answer.body.outdated === true), route + ' ' + answer.status)
    }
    assert.deepEqual(((await a.call('GET', 'dev')) as { body: Data }).body, { items: [] })
    assert.equal((await a.call('POST', 'dev', { action: 'logs', id: 'web' })).status, 404)
    assert.equal((await a.call('POST', 'machine', { action: 'prepare-stop', id: '../a' }, as(person('admin')))).status, 400)
    assert.equal((await a.call('POST', 'machine', { action: 'prepare-stop', id: 'a-1' }, as(person('dev')))).body.capability, 'machines.power')
  } finally { a.close() }
})

test('cada papel abre o que é dele e recebe o nome da permissão que falta, direto no host', async () => {
  const a = hostApp()
  try {
    const session = await a.start('oi')
    const target = { project: 'otg' }
    for (const [who, allowed, denied, capability] of [
      [person('admin'), ['GET', 'dns'], undefined, undefined],
      [person('dev'), ['POST', 'git', { action: 'branches', target }], ['GET', 'dns'], 'settings.manage'],
      [person('qa'), ['GET', 'sessions/' + session.id], ['POST', 'message', { session: session.id, text: 'oi' }], 'sessions.write'],
      [person('support'), ['GET', 'search'], ['POST', 'files', { action: 'read', target, path: 'a' }], 'files.read'],
      [person('sales'), ['GET', 'inventory'], ['GET', 'sessions/' + session.id], 'sessions.view'],
    ] as [Principal, [string, string, Data?], [string, string, Data?] | undefined, string | undefined][]) {
      const open = await a.call(allowed[0] as 'GET', allowed[1], allowed[2], { ...as(who), query: { q: 'oi' } })
      // A folder that is not a repository answers 409: the permission was there.
      assert.ok([200, 409].includes(open.status), who.role + ' ' + allowed[1] + ' ' + open.status)
      if (!denied) continue
      const shut = await a.call(denied[0] as 'GET', denied[1], denied[2], as(who))
      assert.equal(shut.status, 403, who.role)
      assert.equal(shut.body.capability, capability)
    }
    const seen = (await a.call('GET', 'inventory', undefined, as(person('sales')))).body
    assert.deepEqual([seen.sessions, seen.pending, seen.agents, Object.keys(seen.machine).sort()], [[], [], [], ['id', 'name', 'role']])
    assert.ok((await a.call('GET', 'inventory', undefined, as(person('dev')))).body.machine.otg.protocol >= 3)
    // An extra adds to the role; the operation asked for brings its own permission.
    const plan = (who: Principal) => a.call('POST', 'ops', { action: 'plan', op: 'unit.stop', params: { unit: 'docker:web' } }, as(who))
    assert.equal((await plan(person('dev'))).body.capability, 'services.control')
    assert.equal((await plan(person('dev', { can: [...person('dev').can, 'services.control'] }))).body.capability, undefined)
  } finally { a.close() }
})

test('a senha vale uma hora, renovada pelo uso até oito, ou cinco minutos no que é mais sério', async () => {
  const a = hostApp()
  try {
    const now = Date.now(), minutes = (count: number, more: Data = {}) => ({ ...as(person('admin', { confirmedAt: now - count * 60_000 })), ...more })
    const settings = (extra: Data) => a.call('POST', 'settings', { key: 'autoCards', value: 'otg' }, extra)
    const container = (extra: Data) => a.call('POST', 'runtime', { action: 'container', id: '../x', op: 'stop' }, extra)
    assert.equal((await settings(minutes(50))).status, 200)
    assert.equal((await settings(minutes(70))).body.elevate, true)
    assert.equal((await settings(minutes(70, { elevated: true }))).status, 200, 'o relay renovou pelo uso')
    assert.equal((await settings(minutes(9 * 60, { elevated: true }))).body.elevate, true, 'o teto é de oito horas')
    assert.equal((await settings(as(person('admin', { confirmedAt: undefined })))).status, 403)
    assert.notEqual((await container(minutes(4))).status, 403)
    const late = await container(minutes(6, { elevated: true }))
    assert.deepEqual([late.status, late.body.elevate, late.body.fresh], [403, true, true])
    // The clock that counts is the one of the relay, which wrote the time of the password.
    assert.equal((await container({ ...as(person('admin', { confirmedAt: now + 3_600_000 })), at: now + 3_600_000 + 400_000 })).status, 403)
    // Two clocks are never the same, but a password from far ahead would never expire.
    assert.notEqual((await container(minutes(-0.5))).status, 403)
    for (const ahead of [minutes(-2), minutes(-2, { elevated: true }), minutes(-1e6, { elevated: true })]) { assert.equal((await container(ahead)).body.fresh, true); assert.equal((await settings(ahead)).body.elevate, true) }
    // Without accounts there is no password to ask here, so what is new does not open.
    assert.equal((await a.call('POST', 'ops', { action: 'run', plan: 'x' })).body.elevate, true)
    assert.equal((await a.call('GET', 'devices')).status, 403)
  } finally { a.close() }
})

test('com a trava fechada nenhuma rota equivalente passa, nem para administrador', async () => {
  const a = hostApp({ config: { remote: { ops: false, terminal: false, desktop: false } } })
  const b = hostApp({ config: { remote: { ops: false } } })
  try {
    const shut: Record<Lock, [string, string][]> = { ops: [], terminal: [], desktop: [], devices: [] }
    for (const [key, rule] of Object.entries(HOST_ROUTES)) for (const action of actionsOf(rule)) {
      const one = 'actions' in rule ? rule.actions[action!] : rule
      if (one.lock) shut[one.lock].push([key, action!])
    }
    // The same list the documents promise to the owner of the machine.
    assert.deepEqual(shut.ops.map(([key, action]) => [key.slice(5), action].filter(Boolean).join(' ')).sort(), ['dev configure', 'dev down', 'dev restart', 'dev up', 'dns local-expose', 'dns local-unexpose', 'files write',
      'git commit', 'git discard', 'git pull', 'git push', 'git stage', 'git unstage', 'machine prepare-stop', 'ops run', 'projects clone', 'projects publish', 'projects test',
      'runtime container', 'runtime start-dev', 'runtime stop-process', 'runtime tunnel-open', 'settings', 'storage use'])
    assert.ok(shut.terminal.some(([key, action]) => key === 'POST ssh' && action === 'probe') && shut.terminal.filter(([key]) => key === 'POST terminal').length >= 9)
    assert.deepEqual(shut.desktop, [['POST desktop', 'open']])
    assert.deepEqual(shut.devices, [['POST devices/adb', 'pair'], ['POST devices/adb', 'open'], ['POST devices/adb', 'resume']])
    for (const [lock, routes] of Object.entries(shut)) for (const [key, action] of routes) {
      const body = { action, project: 'otg', id: 'web', op: 'stop', localPort: 5173, target: { project: 'otg' }, plan: 'x', path: 'package.json', content: '{}', message: 'x', confirm: true, key: 'autoCards', value: 'otg' }
      for (const extra of [as(person('admin')), { elevated: true }]) {
        const answer = await a.call('POST', pathOf(key), body, extra)
        assert.deepEqual([answer.status, answer.body.lock], [403, lock], key + ' ' + action)
      }
    }
    // Nothing was written, and reading goes on.
    assert.equal(existsSync(join(a.project, 'package.json')), false)
    assert.equal((await a.call('POST', 'files', { action: 'list', target: { project: 'otg' }, path: '.' }, as(person('admin')))).status, 200)
    // The plan still answers, to show the command to copy, and one lock does not close the others.
    assert.notEqual((await a.call('POST', 'ops', { action: 'plan', op: 'swap.create', params: { sizeMb: 1024 } }, as(person('admin')))).body.lock, 'ops')
    assert.notEqual((await b.call('POST', 'terminal', { action: 'list' }, as(person('admin')))).body.lock, 'terminal')
    const { machine, capabilities } = (await a.call('GET', 'inventory')).body
    assert.deepEqual([machine.features.ops.ready, machine.features.desktop.reason, capabilities.terminal.ready], [false, 'Travado no host.json desta máquina.', false])
    const typo = hostApp({ config: { remote: { ops: 'false' } } })
    try { assert.equal((await typo.call('POST', 'runtime', { action: 'start-dev', project: 'otg' })).body.lock, 'ops', 'erro de digitação não abre a máquina') } finally { typo.close() }
  } finally { a.close(); b.close() }
})

test('quem tem um projeto não vê nem alcança o outro: inventário, busca, detalhe, eventos e ações', async () => {
  const a = hostApp({ before: path => mkdirSync(join(path, 'outro')) , config: { autoProjects: false } })
  try {
    a.host.context.addProject({ path: join(a.path, 'outro'), name: 'Outro' })
    const other = a.host.context.projects().find(project => project.name === 'Outro')!
    const dev = as(person('dev')), all = as(person('dev', { projects: '*' })), folder = as(person('dev', { projects: [], folders: [realpathSync(join(a.path, 'outro'))] }))
    const after = String(a.host.hub.seq)
    const mine = await a.start('assunto comum meu')
    const theirs = (await a.call('POST', 'start', { project: other.id, agent: 'antigravity', text: 'assunto comum alheio permissão' })).body.session
    const question = await (async () => { for (;;) { const found = (await a.call('GET', 'inventory')).body.pending[0]; if (found) return found; await new Promise(done => setTimeout(done, 20)) } })()
    const seen = async (extra: Data) => { const { sessions, projects, pending } = (await a.call('GET', 'inventory', undefined, extra)).body; return [sessions.map((item: Data) => item.id), projects.map((item: Data) => item.id), pending.length] }
    assert.deepEqual(await seen(dev), [[mine.id], ['otg'], 0])
    assert.deepEqual(await seen(folder), [[theirs.id], [other.id], 1])
    assert.equal((await seen(all))[0].length, 2)
    const found = (extra: Data) => a.call('GET', 'search', undefined, { ...extra, query: { q: 'assunto comum' } }).then(answer => answer.body.items.map((item: Data) => item.session))
    assert.deepEqual(await found(dev), [mine.id])
    assert.deepEqual(await found(folder), [theirs.id])
    for (const [method, route, body] of [['GET', 'sessions/' + theirs.id], ['POST', 'message', { session: theirs.id, text: 'oi' }], ['POST', 'interrupt', { session: theirs.id }], ['POST', 'session', { session: theirs.id, action: 'pin' }],
      ['POST', 'queue', { session: theirs.id, id: 'x', action: 'remove' }], ['POST', 'files', { action: 'list', target: { session: theirs.id } }], ['POST', 'files', { action: 'list', target: { project: other.id } }],
      ['POST', 'git', { action: 'status', target: { project: other.id } }], ['POST', 'start', { project: other.id, agent: 'antigravity', text: 'oi' }], ['POST', 'runtime', { action: 'start-dev', project: other.id }],
      ['POST', 'runtime', { action: 'stop-process', pid: process.pid }], ['POST', 'github', { action: 'issues', project: other.id }], ['POST', 'github', { action: 'boards' }]] as [string, string, Data?][]) {
      assert.equal((await a.call(method as 'GET', route, body, dev)).status, 404, route + ' ' + JSON.stringify(body))
    }
    assert.equal((await a.call('POST', 'decision', { pending: question.id, option: 'allow_once' }, dev)).status, 409)
    // What is told now and what is told again to who comes back go through the same filter.
    const watch = async (extra: Data) => {
      const stop = new AbortController(), seen: Data[] = []
      const { stream } = await a.call('GET', 'events', undefined, { ...extra, query: { after, epoch: a.host.hub.epoch } })
      const ended = stream!(chunk => { for (const line of chunk.split('\n')) if (line.startsWith('data: ')) seen.push(JSON.parse(line.slice(6))); return true }, stop.signal)
      await a.call('POST', 'session', { session: theirs.id, action: 'rename', title: 'Nome novo ' + Math.random() })
      await a.call('POST', 'session', { session: mine.id, action: 'rename', title: 'Nome novo ' + Math.random() })
      await new Promise(done => setTimeout(done, 150))
      stop.abort(); await ended
      return seen
    }
    const heard = await watch(dev)
    assert.ok(heard.some(item => item.session?.id === mine.id && /Nome novo/.test(item.session.title)) && heard.some(item => item.type === 'message'))
    assert.doesNotMatch(JSON.stringify(heard), new RegExp(theirs.id + '|alheio|"scope"'))
    assert.match(JSON.stringify(await watch(folder)), /alheio/)
  } finally { a.close() }
})

test('os quadros do GitHub são da conta inteira: quem tem um projeto não os abre, nem dizendo o projeto dele', async () => {
  const a = hostApp({ before: path => writeFileSync(join(path, 'gh'), `#!/bin/sh\necho "$@" >> "${path}/gh.log"\ncase "$2" in\nitem-list) echo '{"items":[{"id":"I1"}]}';;\nfield-list) echo '{"fields":[{"id":"F1","name":"Status","options":[{"id":"S1"}]}]}';;\nlist) echo '{"projects":[{"id":"Q1","number":7,"title":"Quadro alheio"}]}';;\n*) echo '{"id":"P1"}';;\nesac\n`, { mode: 0o700 }) })
  const calls = () => existsSync(join(a.path, 'gh.log')) ? readFileSync(join(a.path, 'gh.log'), 'utf8') : ''
  try {
    const actions = [{ action: 'boards' }, { action: 'cards', board: 7 }, { action: 'move', board: 7, item: 'I1', status: 'S1' }, { action: 'draft', board: 7, owner: 'alheio', title: 'x' }]
    for (const body of actions) for (const project of [undefined, 'otg']) {
      const refused = await a.call('POST', 'github', { ...body, ...(project ? { project } : {}) }, as(person('dev')))
      assert.deepEqual([refused.status, /quadros são da conta/.test(refused.body.error)], [404, true], body.action + ' ' + project)
    }
    for (const role of ['qa', 'support', 'sales'] as const) assert.equal((await a.call('POST', 'github', { action: 'cards', board: 7, project: 'otg' }, as(person(role)))).status, 404, role)
    assert.equal(calls(), '', 'o gh nem é chamado')
    for (const body of actions) for (const who of [person('admin'), person('dev', { projects: '*' })]) assert.equal((await a.call('POST', 'github', { ...body, project: 'otg' }, as(who))).status, 200, body.action)
    assert.match(calls(), /project item-edit/)
    // Issues are of the project, so they still answer: this folder just has no repository.
    assert.match((await a.call('POST', 'github', { action: 'issues', project: 'otg' }, as(person('dev')))).body.error, /não é um repositório do GitHub/)
  } finally { a.close() }
})

test('gh sem login ou token recusado na máquina não responde 401, que tiraria a pessoa do console', async () => {
  const a = hostApp({ before: path => writeFileSync(join(path, 'gh'), '#!/bin/sh\necho "To get started with GitHub CLI, please run: gh auth login" >&2\nexit 4\n', { mode: 0o700 }) })
  try {
    const answer = await a.call('POST', 'github', { action: 'boards' }, as(person('admin')))
    assert.deepEqual([answer.status, /gh auth login/.test(answer.body.error)], [409, true])
  } finally { a.close() }
  await assert.rejects(createGithub('vencido', async () => new Response('{}', { status: 401 }))({ action: 'boards' }), (error: HttpError) => error.status === 409)
})

test('projeto que é pasta de um repositório maior: o git mostra e muda só o que está nela', async () => {
  const a = hostApp({ config: { autoProjects: false } })
  try {
    const mono = join(a.path, 'mono'), put = (name: string, text: string) => writeFileSync(join(mono, name), text), read = (name: string) => readFileSync(join(mono, name), 'utf8')
    const git = (...args: string[]) => execFileSync('git', ['-C', mono, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: 'pipe' })
    for (const name of ['a', 'b', 'a2']) mkdirSync(join(mono, name), { recursive: true })
    git('init', '-q', '-b', 'main')
    for (const name of ['a', 'b', 'a2']) { put(name + '/x.txt', name + '\n'); git('add', '-A'); git('commit', '-qm', 'historico de ' + name) }
    const mine = a.host.context.addProject({ path: join(mono, 'a') }), other = a.host.context.addProject({ path: join(mono, 'b') }), target = { project: mine.id }
    for (const name of ['a', 'b', 'a2']) { put(name + '/x.txt', 'mudança em ' + name + '\n'); put(name + '/novo.txt', 'novo em ' + name + '\n') }
    symlinkSync('../b/novo.txt', join(mono, 'a/atalho'))
    put('b/pronto.txt', 'x'); git('add', 'b/pronto.txt')
    const only = as(person('dev', { projects: [mine.id] })), act = (body: Data, who: Data = only) => a.call('POST', 'git', { target, ...body }, who)
    const status = (await act({ action: 'status' })).body
    assert.deepEqual(status.files.map((item: Data) => [item.path, item.added]).sort(), [['a/atalho', 0], ['a/novo.txt', 0], ['a/x.txt', 1]])
    assert.deepEqual((await act({ action: 'diff' })).body.files.map((item: Data) => item.path), ['a/x.txt'])
    assert.deepEqual((await act({ action: 'diff', staged: true })).body.files, [])
    assert.deepEqual((await act({ action: 'diff', path: 'a/novo.txt' })).body.files.map((item: Data) => item.path), ['a/novo.txt'])
    assert.deepEqual((await act({ action: 'log' })).body.items.map((item: Data) => item.subject), ['historico de a'])
    for (const path of ['b/x.txt', 'b/novo.txt', 'a2/x.txt', 'a/../b/x.txt', '.', join(mono, 'b/x.txt')]) for (const action of ['diff', 'log', 'stage', 'unstage', 'discard']) {
      assert.equal((await act({ action, path, confirm: true })).status, 403, action + ' ' + path)
    }
    assert.equal((await act({ action: 'diff', path: 'a/atalho' })).status, 403, 'o atalho não leva para fora')
    for (const action of ['commit', 'push', 'pull']) { const refused = await act({ action, message: 'x' }); assert.deepEqual([refused.status, /repositório maior/.test(refused.body.error)], [403, true], action) }
    const staged = () => git('diff', '--cached', '--name-only').trim().split('\n')
    assert.equal((await act({ action: 'stage' })).status, 200)
    assert.deepEqual(staged(), ['a/atalho', 'a/novo.txt', 'a/x.txt', 'b/pronto.txt'])
    assert.equal((await act({ action: 'unstage' })).status, 200)
    assert.deepEqual(staged(), ['b/pronto.txt'])
    assert.equal((await act({ action: 'discard', path: 'a/x.txt', confirm: true })).status, 200)
    assert.deepEqual([read('a/x.txt'), read('b/x.txt')], ['a\n', 'mudança em b\n'])
    // Who reaches the folder of the repository, or the whole machine, works on it as before.
    for (const who of [person('admin'), person('dev', { projects: [mine.id], folders: [realpathSync(mono)] })]) assert.equal((await act({ action: 'log' }, as(who))).body.items.length, 3)
    assert.equal((await act({ action: 'commit', message: 'tudo' }, as(person('dev', { projects: [mine.id, other.id] })))).status, 403, 'duas pastas não são o repositório')
    // A worktree kept somewhere else is of the repository it came from.
    const whole = a.host.context.addProject({ path: mono }), tree = join(a.path, 'arvore')
    git('worktree', 'add', '-q', '-b', 'card', tree)
    const row = a.store.create(whole.id, 'antigravity', 'Card', null, realpathSync(tree))
    const commit = (projects: string[]) => a.call('POST', 'git', { target: { session: row.id }, action: 'commit', message: 'x' }, as(person('dev', { projects })))
    assert.equal((await commit([whole.id])).status, 409, 'nada preparado, mas a permissão estava lá')
  } finally { a.close() }
})

test('a conversa geral é só de quem abriu: nem outro administrador a encontra', async () => {
  const a = hostApp()
  try {
    const ana = as(person('admin', { id: 'ana' })), bia = as(person('admin', { id: 'bia' })), after = String(a.host.hub.seq)
    const row = a.store.create('geral', 'antigravity', 'Segredo da Ana', null, null, { owner: 'ana', kind: 'general' })
    a.store.append(row.id, 'user', 'palavra rara')
    const loose = a.store.create('geral', 'antigravity', 'Sem dono', null, null, { kind: 'general' })
    a.store.append(loose.id, 'user', 'palavra solta')
    a.store.onSession(row.id); a.store.onSession(loose.id)
    await new Promise(done => setTimeout(done, 80))
    for (const [who, sees] of [[ana, true], [bia, false], [{}, true]] as [Data, boolean][]) {
      const { sessions, projects } = (await a.call('GET', 'inventory', undefined, who)).body
      assert.equal(sessions.some((item: Data) => item.id === row.id), sees)
      assert.ok(sessions.some((item: Data) => item.id === loose.id), 'sem dono é dos administradores')
      assert.ok(projects.some((item: Data) => item.id === 'geral'))
      assert.equal((await a.call('GET', 'search', undefined, { ...who, query: { q: 'palavra rara' } })).body.items.length, sees ? 1 : 0)
      assert.equal((await a.call('GET', 'sessions/' + row.id, undefined, { ...who, query: { full: '1' } })).status, sees ? 200 : 404)
      const stop = new AbortController(), heard: string[] = []
      const { stream } = await a.call('GET', 'events', undefined, { ...who, query: { after, epoch: a.host.hub.epoch } })
      const ended = stream!(chunk => { heard.push(chunk); return true }, stop.signal)
      stop.abort(); await ended
      assert.equal(heard.join('').includes(row.id), sees)
    }
    assert.equal((await a.call('GET', 'inventory', undefined, as(person('dev', { projects: '*' })))).body.sessions.length, 0)
  } finally { a.close() }
})

test('projeto adicionado aparece sem reiniciar e continua; o tirado não volta, nem pela busca de repositórios', async () => {
  const a = hostApp({ before: path => { for (const folder of ['novo', 'projeto/interno/.git']) mkdirSync(join(path, folder), { recursive: true }); symlinkSync(join(path, 'novo'), join(path, 'atalho')) } })
  try {
    const ids = async () => (await a.call('GET', 'inventory')).body.projects.map((item: Data) => item.name).sort()
    assert.deepEqual(await ids(), ['OTG', 'interno'])
    let told = 0
    a.host.onProjects(() => told++)
    const added = a.host.context.addProject({ path: join(a.path, 'atalho'), name: 'Projeto novo' })
    assert.equal(added.path, realpathSync(join(a.path, 'novo')))
    assert.deepEqual(a.host.context.addProject({ path: added.path }), added, 'a mesma pasta não entra duas vezes')
    assert.deepEqual(await ids(), ['OTG', 'Projeto novo', 'interno'])
    assert.ok(a.items.some(item => item.type === 'projects') && told === 1)
    assert.ok(a.host.roots().includes(added.path))
    a.restart()
    assert.deepEqual(await ids(), ['OTG', 'Projeto novo', 'interno'])
    const inner = a.host.context.projects().find(project => project.name === 'interno')!
    a.host.context.removeProject(inner.id)
    a.host.context.removeProject('otg')
    assert.deepEqual(await ids(), ['Projeto novo'])
    a.restart()
    assert.deepEqual(await ids(), ['Projeto novo'])
    assert.ok(a.host.isHidden(inner.path) && existsSync(inner.path), 'nada é apagado do disco')
    a.host.context.addProject({ path: inner.path })
    a.restart()
    assert.deepEqual(await ids(), ['Projeto novo', 'interno'])
    for (const path of ['/', 'relativo', join(a.path, 'nada')]) assert.throws(() => a.host.context.addProject({ path }))
  } finally { a.close() }
})

test('tirar uma pasta do painel não leva junto os repositórios de dentro dela, nem depois de reiniciar', async () => {
  const a = hostApp({ before: path => { for (const name of ['um', 'dois']) mkdirSync(join(path, 'projeto', name, '.git'), { recursive: true }) } })
  try {
    const names = () => a.host.context.projects().map(project => project.name).sort(), before = a.host.context.projects().filter(project => project.name !== 'OTG')
    a.host.context.removeProject('otg')
    assert.deepEqual(names(), ['dois', 'um'])
    a.restart()
    assert.deepEqual(names(), ['dois', 'um'])
    assert.deepEqual(a.host.context.projects().map(project => project.id).sort(), before.map(project => project.id).sort(), 'com o mesmo código, para as conversas continuarem neles')
    a.host.context.removeProject(before[0].id)
    a.restart()
    assert.equal(names().length, 1)
  } finally { a.close() }
})

test('a API nunca grava o que roda sozinho, e o .otgignore fecha a leitura', async () => {
  const a = hostApp()
  try {
    mkdirSync(join(a.project, 'dados')); mkdirSync(join(a.project, 'sub/.claude'), { recursive: true }); mkdirSync(join(a.project, '.github'))
    for (const [name, text] of Object.entries({ '.otgignore': '# privado\n/dados/\n*.csv\n!livre.csv\n', 'dados/a.txt': 'x', 'conta.csv': 'x', 'livre.csv': 'x', 'nota.txt': 'x', 'banco.sqlite': 'x', 'terraform.tfstate': 'x', 'secrets.yml': 'x' })) writeFileSync(join(a.project, name), text)
    const act = (body: Data, extra: Data = as(person('admin'))) => a.call('POST', 'files', { target: { project: 'otg' }, ...body }, extra)
    for (const path of ['.claude/settings.json', 'sub/.claude/x', '.github/w.yml', '.gitignore', '.gitattributes', '.husky/pre-commit', '.envrc', '.otgignore', '.GITHUB/x', 'sub/../.envrc']) {
      for (const extra of [as(person('admin')), {}]) assert.ok([403, 404].includes((await act({ action: 'write', path, content: 'x' }, extra)).status), path)
      if (path !== '.otgignore') assert.equal(existsSync(join(a.project, path)), false, path)
    }
    assert.match(readFileSync(join(a.project, '.otgignore'), 'utf8'), /privado/)
    assert.equal((await act({ action: 'write', path: 'livre.txt', content: 'x' })).status, 200)
    assert.deepEqual((await act({ action: 'list', path: '' })).body.items.map((item: Data) => item.name).sort(), ['.github', '.otgignore', 'livre.csv', 'livre.txt', 'nota.txt', 'sub'])
    for (const path of ['dados/a.txt', 'conta.csv', 'banco.sqlite', 'terraform.tfstate', 'secrets.yml']) assert.equal((await act({ action: 'read', path })).status, 403, path)
  } finally { a.close() }
})

test('anexo é de quem enviou e de quem vê a conversa que o mostra', async () => {
  const a = hostApp()
  try {
    const dev = as(person('dev')), other = as(person('dev', { id: 'dev-2', projects: [] })), colleague = as(person('qa'))
    const { body } = await a.call('POST', 'uploads', { name: 'nota.txt', size: 2, mime: 'text/plain' }, dev)
    const part = { index: 0, data: Buffer.from('oi').toString('base64') }
    assert.equal((await a.call('POST', `uploads/${body.id}/part`, part, other)).status, 404)
    assert.equal((await a.call('POST', `uploads/${body.id}/part`, part, dev)).status, 200)
    assert.deepEqual(a.items.find(item => item.type === 'upload')?.scope, { owner: 'dev-1' })
    assert.equal((await a.call('POST', `uploads/${body.id}/complete`, {}, dev)).status, 200)
    assert.equal((await a.call('GET', `uploads/${body.id}/content`, undefined, colleague)).status, 404)
    const session = (await a.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'veja', attachments: [body.id] }, dev)).body.session
    assert.equal(session.owner, 'dev-1')
    assert.equal((await a.call('GET', `uploads/${body.id}/content`, undefined, colleague)).status, 200)
    assert.equal((await a.call('GET', `uploads/${body.id}/content`, undefined, other)).status, 404)
  } finally { a.close() }
})
