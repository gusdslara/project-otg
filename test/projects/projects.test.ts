import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ProjectDetail, ProjectInfo, Task, Unit } from '../../shared/contract.ts'
import { HttpError, type Data } from '../../src/common.ts'
import { source } from '../../src/projects/index.ts'
import { until } from '../host-app.ts'
import { person } from '../people.ts'
import { container, world } from '../system/world.ts'
import { fill, samples } from './samples.ts'

type Options = NonNullable<Parameters<typeof world>[1]>
/** A host with one project of Next.js, whose units and measures are of the test. */
function place(t: TestContext, options: Options = {}) {
  const w = world(t, { files: Object.fromEntries(Object.entries(samples['Next.js com npm'].files).map(([name, content]) => ['projeto/' + name, content])), ...options })
  const post = (body: Data, who?: ReturnType<typeof person>, extra: Data = {}) => w.app.call('POST', 'projects', body, { ...w.as(who), ...extra })
  const list = async (who?: ReturnType<typeof person>): Promise<ProjectInfo[]> => { const { status, body } = await w.app.call('GET', 'projects', {}, w.as(who)); assert.equal(status, 200, JSON.stringify(body)); return body.items }
  const get = async (id: string, who?: ReturnType<typeof person>) => w.app.call('GET', 'projects/' + id, {}, w.as(who))
  return { ...w, post, list, get }
}
const web = (more: Partial<Unit> = {}): Unit => container('web', { project: 'otg', urls: ['https://loja.exemplo.com'], ports: [{ port: '3000/tcp', public: false }] as unknown as Unit['ports'], image: 'exemplo/web:1', ...more })

test('GET projects conta versões, estado, endereço, unidades e o que ainda não foi medido, sem esperar por medida nenhuma', async t => {
  const a = place(t, { units: [web()] }), [project] = await a.list()
  assert.equal(project.id, 'otg')
  assert.deepEqual(project.stack.map(item => item.id), ['nextdotjs', 'typescript', 'postgresql', 'docker'])
  assert.deepEqual([project.state, project.urls, project.units.length, project.canTest], ['live', ['https://loja.exemplo.com'], 1, false])
  assert.equal(project.path, realpathSync(a.app.project))
  assert.equal('unknown' in project.deps && project.deps.unknown, 'pending')
  assert.equal('unknown' in project.usage.disk && project.usage.disk.unknown, 'pending')
})

test('o estado: publicado, rodando à mão, caído e parado', async t => {
  const a = place(t, { units: [web()] }), state = async (...units: Unit[]) => { a.units.splice(0, a.units.length, ...units); return (await a.list())[0].state }
  assert.equal(await state(web()), 'live')
  assert.equal(await state(web({ urls: [] })), 'running')
  // A development server behind the proxy has an address and is not published.
  assert.equal(await state({ ...web(), id: 'pid:10', kind: 'process' }), 'running')
  assert.equal(await state(web(), web({ id: 'docker:fila', state: 'failed' })), 'failed')
  assert.equal(await state(web({ state: 'stopped' })), 'stopped')
  assert.equal(await state(), 'stopped')
})

test('cada pessoa vê os projetos ao alcance dela, e sem "ver máquinas" não vê porta, medida, imagem nem pasta', async t => {
  const a = place(t, { units: [web()] }), admin = await a.list(person('admin'))
  assert.deepEqual(admin.map(item => item.id), ['otg'])
  assert.deepEqual(await a.list(person('dev', { projects: ['outro'] })), [])
  assert.equal((await a.get('otg', person('dev', { projects: ['outro'] }))).status, 404)
  assert.equal((await a.get('nao-existe')).status, 404)
  const low = person('sales'), [seen] = await a.list(low)
  assert.ok(!low.can.includes('machines.view'))
  assert.equal(seen.path, undefined)
  assert.deepEqual([seen.urls, seen.stack[0].version, seen.units[0].ports, seen.units[0].image], [['https://loja.exemplo.com'], '16.1.2', [], undefined])
  for (const one of [...Object.values(seen.usage), seen.deps]) assert.equal('unknown' in one && one.unknown, 'denied')
  const { body } = await a.get('otg', low)
  assert.equal(body.project.dependencies.unknown, 'denied')
  assert.equal(body.project.checks, undefined)
  assert.ok(!JSON.stringify(body).includes(a.app.path))
})

test('o detalhe traz as linguagens e diz que as dependências ainda não foram conferidas', async t => {
  const a = place(t)
  fill(a.app.project, { 'app/page.tsx': 'export default 1\n'.repeat(40), 'app/estilo.css': 'a{}\n' })
  const { body } = await a.get('otg'), project = body.project as ProjectDetail
  assert.equal(project.languages[0].id, 'typescript')
  assert.equal('unknown' in project.dependencies && project.dependencies.unknown, 'pending')
})

test('adicionar aparece sem reiniciar e continua depois; tirar não volta e não apaga a pasta', async t => {
  const a = place(t), path = join(a.app.path, 'codigo/precos')
  fill(path, samples.Go.files)
  const { status, body } = await a.post({ action: 'add', path, name: 'API de preços' })
  assert.equal(status, 200, JSON.stringify(body))
  assert.deepEqual([body.project.name, body.project.stack[0].name, body.project.stack[0].version], ['API de preços', 'Go', '1.26.1'])
  assert.ok(a.app.items.some(item => item.type === 'projects'))
  a.restart()
  assert.deepEqual((await a.list()).map(item => item.name).sort(), ['API de preços', 'OTG'])
  const gone = await a.post({ action: 'remove', project: body.project.id })
  assert.equal(gone.status, 200, JSON.stringify(gone.body))
  assert.equal((await a.get(body.project.id)).status, 404)
  a.restart()
  assert.deepEqual((await a.list()).map(item => item.name), ['OTG'])
  assert.ok(existsSync(join(path, 'go.mod')))
})

test('um projeto do host.json tirado e posto de volta é o mesmo: id, conversas, vínculo e nome novo, também depois de reiniciar', async t => {
  const a = place(t), path = a.app.project, dev = person('dev', { projects: ['otg'] })
  const talk = async (text: string) => { const { status, body } = await a.app.call('POST', 'start', { project: 'otg', agent: 'antigravity', text }, a.as()); assert.equal(status, 201, JSON.stringify(body)); return body.session.id as string }
  const talks = async () => (await a.app.call('GET', 'inventory', {}, a.as())).body.sessions.map((item: Data) => item.id).sort()
  const first = await talk('antes')
  await a.app.line(first, 'done')
  assert.equal((await a.post({ action: 'remove', project: 'otg' })).status, 200)
  const { body } = await a.post({ action: 'add', path, name: 'Nome novo' })
  assert.deepEqual([body.project.id, body.project.name], ['otg', 'Nome novo'])
  const second = await talk('depois')
  await a.app.line(second, 'done')
  await a.post({ action: 'link', project: 'otg', machine: 'vps', other: 'loja' })
  assert.deepEqual(await talks(), [first, second].sort())
  a.restart()
  const [project, ...rest] = await a.list()
  assert.deepEqual([project.id, project.name, project.links.length, rest.length], ['otg', 'Nome novo', 1, 0])
  assert.deepEqual(await talks(), [first, second].sort())
  assert.equal((await a.list(dev)).length, 1)
  // Without a name it comes back with the one it had.
  await a.post({ action: 'remove', project: 'otg' })
  a.restart()
  assert.deepEqual(await a.list(), [])
  assert.deepEqual([(await a.post({ action: 'add', path })).body.project].map(item => [item.id, item.name]), [['otg', 'Nome novo']])
})

test('adicionar e clonar fora do alcance é recusado no host, também por um atalho', async t => {
  const a = place(t), mine = join(a.app.path, 'meus'), other = join(a.app.path, 'alheio')
  for (const path of [join(mine, 'a'), join(other, 'b')]) mkdirSync(path, { recursive: true })
  symlinkSync(other, join(mine, 'atalho'))
  const who = person('dev', { projects: [], folders: [realpathSync(mine)] })
  for (const path of [join(other, 'b'), join(mine, 'atalho/b'), join(a.app.path, 'nao-existe')]) assert.equal((await a.post({ action: 'add', path }, who)).status, 403, path)
  assert.equal((await a.post({ action: 'add', path: 'meus/a' }, who)).status, 400)
  assert.equal((await a.post({ action: 'clone', repo: 'exemplo/loja', parent: other }, who)).status, 403)
  assert.equal((await a.post({ action: 'clone', repo: 'exemplo/loja', parent: join(mine, 'atalho') }, who)).status, 403)
  assert.equal(a.calls('git').filter(call => call.args.includes('clone')).length, 0)
  const { status, body } = await a.post({ action: 'add', path: join(mine, 'a') }, who)
  assert.equal(status, 200, JSON.stringify(body))
  // What was added inside the folders of the person is of the person too.
  assert.deepEqual((await a.list(who)).map(item => item.name), ['a'])
})

test('clonar é uma tarefa: baixa numa pasta de lado, coloca no painel e não deixa resto quando falha', async t => {
  const a = place(t), parent = join(a.app.path, 'codigo')
  mkdirSync(parent)
  a.tool('git', 'for one in "$@"; do :; done; case "$*" in *recusado*) echo "remote: Repository not found." >&2; exit 128 ;; *" clone "*) mkdir -p "$one/.git"; echo "module exemplo.com/x" >"$one/go.mod"; printf "go 1.26\\n" >>"$one/go.mod" ;; esac')
  const { status, body } = await a.post({ action: 'clone', repo: 'exemplo/precos', parent }), task = body.task as Task
  assert.equal(status, 202, JSON.stringify(body))
  assert.deepEqual([task.op, task.title.text, task.title.params], ['project.clone', 'Clonar {{name}}', { name: 'exemplo/precos' }])
  const done = await a.ended(task.id)
  assert.equal(done.state, 'done', JSON.stringify(done.error))
  const args = a.calls('git').find(call => call.args.includes('clone'))!.args
  assert.deepEqual(args.slice(-3, -1), ['--', 'https://github.com/exemplo/precos.git'])
  assert.ok(args.includes('core.hooksPath=/dev/null') && args.includes('--no-recurse-submodules'))
  assert.ok((await a.list()).some(item => item.name === 'precos' && item.stack[0]?.version === '1.26'))
  assert.equal((await a.post({ action: 'clone', repo: 'exemplo/precos', parent })).status, 409)

  const bad = await a.ended((await a.post({ action: 'clone', repo: 'exemplo/recusado', parent })).body.task.id)
  assert.equal(bad.state, 'failed')
  assert.match(bad.error!.text, /^Não achei este repositório/)
  assert.deepEqual(readdirSync(parent), ['precos'])
})

test('começar num projeto que esta máquina não tem: baixa ao lado dos do mesmo dono, instala e a conversa começa sozinha', async t => {
  const a = place(t), parent = join(a.app.path, 'codigo/exemplo')
  mkdirSync(join(parent, 'loja'), { recursive: true })
  a.tool('git', `case "$PWD $*" in *"/loja remote get-url origin"|*"/precos remote get-url origin") echo "https://github.com/exemplo/$(basename "$PWD").git"; exit 0 ;; *"rev-parse --show-prefix") exit 0 ;; esac
for one in "$@"; do :; done; case "$*" in *recusado*) echo "remote: Repository not found." >&2; exit 128 ;; *" clone "*) mkdir -p "$one/.git" "$one/api"; echo '{}' >"$one/package.json"; echo '{}' >"$one/bun.lock"; echo "module exemplo.com/x" >"$one/api/go.mod" ;; esac`)
  a.tool('bun', 'pwd > "$PWD/instalado"')
  a.tool('go', 'echo "sem rede" >&2; exit 1')
  writeFileSync(join(parent, 'loja/README.md'), 'loja')
  mkdirSync(join(parent, 'loja/.git')); writeFileSync(join(parent, 'loja/.git/config'), '[remote "origin"]\n\turl = https://github.com/exemplo/loja.git\n')
  assert.equal((await a.post({ action: 'add', path: join(parent, 'loja') })).status, 200)
  const start = { agent: 'antigravity', text: 'Corrija o frete' }
  const { status, body } = await a.post({ action: 'clone', repo: 'exemplo/precos', start })
  assert.equal(status, 202, JSON.stringify(body))
  assert.equal(body.task.steps.length, 4)
  const done = await a.ended(body.task.id)
  assert.equal(done.state, 'done', JSON.stringify(done.error))
  assert.ok(existsSync(join(parent, 'precos/instalado')), 'ao lado do outro do mesmo dono, com as dependências')
  const { body: kept } = await a.app.call('GET', 'tasks/' + body.task.id, {}, a.as())
  assert.ok(kept.session)
  const { body: talk } = await a.app.call('GET', 'sessions/' + kept.session, {}, a.as()), project = (await a.list()).find(item => item.name === 'precos')!
  assert.equal(talk.session.project, project.id)
  // What could not be installed is said in the conversation, and did not stop it.
  assert.ok(talk.messages.some((item: Data) => item.role === 'system' && /go mod download \(api\): sem rede/.test(item.text)), JSON.stringify(talk.messages))
  // Asked again, by a screen that did not know: the folder that is already there is used.
  const again = await a.ended((await a.post({ action: 'clone', repo: 'exemplo/precos', start })).body.task.id)
  assert.equal(again.state, 'done', JSON.stringify(again.error))
  assert.equal(a.calls('git').filter(call => call.args.includes('clone')).length, 1)

  const bad = await a.ended((await a.post({ action: 'clone', repo: 'exemplo/recusado', start })).body.task.id)
  assert.deepEqual([bad.state, existsSync(join(parent, 'recusado'))], ['failed', false])
  // Refused before anything is downloaded.
  const reader = person('dev', { can: ['projects.manage', 'published.view'] })
  assert.equal((await a.post({ action: 'clone', repo: 'exemplo/outro', start }, reader)).status, 403)
  assert.equal((await a.post({ action: 'clone', repo: 'exemplo/outro', start: { agent: 'nenhum' } })).status, 400)
})

test('o projeto tem o nome do repositório, a segunda cópia diz a pasta dela, e um repositório com outros dentro não é pasta raiz', async t => {
  const a = place(t, { config: { autoProjects: true } }), at = (...parts: string[]) => join(a.app.path, 'codigo', ...parts)
  const repo = (folder: string, remote?: string) => { mkdirSync(join(folder, '.git'), { recursive: true }); writeFileSync(join(folder, '.git/config'), remote ? '[remote "origin"]\n\turl = https://github.com/' + remote + '.git\n' : '') }
  repo(at('sistema'), 'Exemplo/loja-web'); repo(at('sistema', 'externos', 'motor'), 'outros/motor'); repo(at('rascunho'))
  const names = async () => Object.fromEntries((await a.app.call('GET', 'inventory', {}, a.as())).body.projects.filter((item: Data) => item.id !== 'otg').map((item: Data) => [item.name, item.root === true]))
  // O nome escrito à mão só vale para o que não é um repositório.
  const { body } = await a.post({ action: 'add', path: at('sistema'), name: 'dev/loja' })
  assert.equal(body.project.name, 'loja-web')
  await a.post({ action: 'add', path: at('rascunho'), name: 'Rascunhos' })
  assert.deepEqual(await names(), { 'loja-web': false, motor: false, Rascunhos: false })
  repo(at('terceiros', 'loja-web'), 'exemplo/loja-web')
  const copy = (await a.post({ action: 'add', path: at('terceiros', 'loja-web') })).body.project
  // A que já se chama como o repositório passa a ser a dele; a outra continua distinguível.
  assert.deepEqual(await names(), { 'loja-web (sistema)': false, motor: false, Rascunhos: false, 'loja-web': false })
  assert.equal(copy.name, 'loja-web')
  await a.post({ action: 'remove', project: copy.id })
  assert.deepEqual(await names(), { 'loja-web': false, motor: false, Rascunhos: false })
  await a.post({ action: 'add', path: at() })
  assert.equal((await names()).codigo, true)
})

test('o endereço para clonar: nada de senha, de opção do git nem de outro protocolo', () => {
  assert.equal(source('exemplo/loja').url, 'https://github.com/exemplo/loja.git')
  assert.deepEqual(source('https://git.exemplo.com/time/loja.git'), { url: 'https://git.exemplo.com/time/loja.git', name: 'loja', shown: 'git.exemplo.com/time/loja' })
  assert.equal(source('git@github.com:exemplo/loja.git').name, 'loja')
  for (const bad of ['--upload-pack=x/y', 'ext::sh -c x', 'file:///etc', '/etc/passwd', 'http://exemplo.com/a/b', 'https://exemplo.com/a/..', '../a', 'a', 'git@-oProxyCommand=x:a/b', 'https://exemplo.com/a/b?c=d', 'exemplo/..', '']) assert.throws(() => source(bad), HttpError, bad)
  assert.throws(() => source('https://ana:segredo@github.com/a/b'), /senha/)
})

test('a trava de operações do host.json fecha clonar e testar, e deixa o resto', async t => {
  const a = place(t, { config: { remote: { ops: false } } })
  for (const body of [{ action: 'clone', repo: 'exemplo/loja' }, { action: 'test', project: 'otg' }]) { const answer = await a.post(body); assert.deepEqual([answer.status, answer.body.lock], [403, 'ops']) }
  assert.equal((await a.post({ action: 'refresh', project: 'otg', what: 'stack' })).status, 200)
})

test('rodar os testes é uma tarefa na pasta do projeto, uma de cada vez, com a saída', async t => {
  const a = place(t)
  a.tool('npm', 'pwd; while [ ! -e pode ]; do espera-real 0.02; done; echo "Tests  3 passed (3)"')
  assert.equal((await a.post({ action: 'test', project: 'otg' })).status, 409)
  writeFileSync(join(a.app.project, 'package.json'), '{"scripts":{"test":"vitest"}}')
  await a.post({ action: 'refresh', project: 'otg', what: 'stack' })
  assert.equal((await a.list())[0].canTest, true)
  const { status, body } = await a.post({ action: 'test', project: 'otg' })
  assert.equal(status, 202, JSON.stringify(body))
  assert.equal((await a.post({ action: 'test', project: 'otg' })).status, 409)
  writeFileSync(join(a.app.project, 'pode'), '')
  const done = await a.ended(body.task.id)
  assert.equal(done.state, 'done', JSON.stringify(done.error))
  assert.match(done.output, /projeto\nTests {2}3 passed/)
  assert.deepEqual(a.calls('npm')[0].args, ['run', 'test'])
})

test('ligar à mão ao projeto de outra máquina fica guardado, e soltar desfaz', async t => {
  const a = place(t)
  const { body } = await a.post({ action: 'link', project: 'otg', machine: 'vps', other: 'loja' })
  assert.deepEqual(body.project.links, [{ machine: 'vps', project: 'loja', manual: true }])
  a.restart()
  assert.equal((await a.list())[0].links.length, 1)
  assert.equal((await a.post({ action: 'link', project: 'otg', machine: 'casa', other: 'x' })).status, 400)
  assert.deepEqual((await a.post({ action: 'link', project: 'otg', machine: 'vps', other: null })).body.project.links, [])
})

test('o vínculo com outra máquina só aparece a quem cuida dos projetos: o id de lá pode ser o nome de um cliente', async t => {
  const a = place(t), low = person('sales', { projects: ['otg'] })
  await a.post({ action: 'link', project: 'otg', machine: 'vps', other: 'cliente-secreto' })
  assert.ok(!low.can.includes('projects.manage'))
  assert.deepEqual((await a.list(low))[0].links, [])
  assert.doesNotMatch(JSON.stringify((await a.get('otg', low)).body), /cliente-secreto/)
  assert.equal((await a.list(person('admin')))[0].links.length, 1)
})

test('medir o disco de uma pasta enorme não segura a conferência de outro projeto', async t => {
  const a = place(t, { config: { dependencies: true } })
  a.tool('du', 'while [ ! -e "$STATE/medir" ]; do espera-real 0.02; done')
  a.tool('curl', 'exit 7')
  const path = join(a.app.path, 'enorme')
  mkdirSync(path)
  await a.post({ action: 'add', path })
  const asked = await a.post({ action: 'refresh', project: 'otg', what: 'dependencies' })
  assert.equal(asked.status, 200, JSON.stringify(asked.body))
  const { checks, deps } = await until(async () => { const { project } = (await a.get('otg')).body; return project.checks.busy.length ? undefined : project }, 4000)
  assert.deepEqual([checks.busy, deps.unknown], [[], 'error'])
  assert.deepEqual((await a.get((await a.list()).find(item => item.name === 'enorme')!.id)).body.project.checks.busy, ['disk'])
  a.say('medir')
})

test('o disco é medido à parte: a resposta não espera, e o valor chega com a hora', async t => {
  const a = place(t)
  a.tool('du', 'while [ ! -e "$STATE/medir" ]; do espera-real 0.02; done; for one in "$@"; do :; done; printf "3000\\t%s/node_modules\\n5000\\t%s\\n" "$one" "$one"')
  const before = Date.now(), { status, body } = await a.post({ action: 'refresh', project: 'otg', what: 'disk' })
  assert.equal(status, 200)
  assert.equal(body.project.usage.disk.unknown, 'pending')
  assert.deepEqual((await a.get('otg')).body.project.checks.busy, ['disk'])
  assert.equal((await a.list()).length, 1)
  a.say('medir')
  const disk = await until(async () => { const { disk } = (await a.list())[0].usage; return 'value' in disk ? disk : undefined })
  assert.deepEqual(disk.value, { total: 5000 * 1024, redo: 3000 * 1024 })
  assert.ok(disk.at >= before)
})
