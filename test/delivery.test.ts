import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../src/common.ts'
import { forbids, missingOf, startDelivery } from '../src/delivery.ts'
import { workOf } from '../src/finish.ts'
import { hostApp, until } from './host-app.ts'
import { temporaryFolder } from './temporary.ts'

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@exemplo.com', '-c', 'commit.gpgSign=false', ...args], { cwd, stdio: 'pipe' }).toString()
/** A repository whose main branch was sent long ago. */
function start(dir: string, origin: string) {
  mkdirSync(dir, { recursive: true })
  git(dirname(origin), 'init', '-q', '--bare', '-b', 'main', origin); git(dir, 'init', '-q', '-b', 'main'); git(dir, 'remote', 'add', 'origin', origin)
  writeFileSync(join(dir, 'a.ts'), '1'); git(dir, 'add', '.')
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@exemplo.com', 'commit', '-qm', 'começo'], { cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' } })
  git(dir, 'push', '-q', '-u', 'origin', 'main')
}
function clone() { const root = temporaryFolder('otg-entrega-'), dir = join(root, 'loja'); start(dir, join(root, 'origem.git')); return { root, dir } }
const since = Date.now() - 1000
let at = 0
const row = (role: string, text: string, tool?: Data): Data => ({ sequence: ++at, role, text, at: since, ...(tool ? { tool } : {}) })
const edit = (path: string) => row('tool', '', { name: 'Edit', kind: 'edit', state: 'done', diff: [{ path }] })
const run = (input: string, output = '') => row('tool', '', { name: 'Bash', kind: 'command', state: 'done', input, output })
const see = (rows: Data[], cwd: string) => missingOf(workOf((before = Infinity) => rows.filter(item => item.sequence < before).slice(-2), cwd), cwd)
const put = (dir: string, file: string, text = 'x') => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text) }

test('a entrega vai do commit à branch principal: cada passo que falta é dito, e juntar tudo num commit só conta como feito', async () => {
  const { dir } = clone(), rows = [row('user', 'mude a loja'), edit('a.ts')]
  git(dir, 'checkout', '-q', '-b', 'ajuste'); put(dir, 'a.ts', '2')
  assert.deepEqual(await see(rows, dir), ['Sem commit em loja: a.ts.'])
  git(dir, 'commit', '-qam', 'um'); put(dir, 'a.ts', '3'); git(dir, 'commit', '-qam', 'dois'); rows.push(run('git commit -qam dois'))
  assert.deepEqual(await see(rows, dir), ['Commits sem push em loja: 2.', 'Commits fora da main em loja: 2.'])
  git(dir, 'push', '-q', 'origin', 'ajuste')
  assert.deepEqual(await see(rows, dir), ['Commits fora da main em loja: 2.'])
  // The pull request is merged on the site, as one commit, and other work gets there after it: this copy only knows after asking.
  const other = join(dirname(dir), 'outra')
  git(dirname(dir), 'clone', '-q', join(dirname(dir), 'origem.git'), other)
  put(other, 'a.ts', '3'); git(other, 'commit', '-qam', 'junto'); put(other, 'b.ts'); git(other, 'add', '.'); git(other, 'commit', '-qm', 'outro'); git(other, 'push', '-q', 'origin', 'HEAD:main')
  assert.deepEqual(await see(rows, dir), [])
})

test('mudança feita por comando conta pelo nome; a de outra conversa na mesma pasta, conversa sem trabalho e pasta só visitada, não', async () => {
  const { root, dir } = clone()
  put(dir, 'novo.ts'); put(dir, 'alheio.ts')
  assert.deepEqual(await see([row('user', 'crie'), run('printf x > novo.ts')], dir), ['Sem commit em loja: novo.ts.'])
  assert.deepEqual(await see([row('user', 'o que há aqui?'), run('ls; cat novo.ts')], dir), [])
  assert.deepEqual(await see([row('user', 'o que há lá?'), run('cd ' + dir + ' && git status')], root), [])
})

test('deploy de projeto da VPS e versão nova de aplicativo são cobrados depois da última mudança; documento e teste, não', async () => {
  const { dir } = clone(), ask = row('user', 'corrija'), sent = (...files: string[]) => { for (const file of files) put(dir, file, String(++at)); git(dir, 'add', '.'); git(dir, 'commit', '-qm', 'x'); git(dir, 'push', '-q', 'origin', 'main') }
  const deploy = 'Nenhum deploy foi visto depois da última mudança.', app = 'O aplicativo mudou, e nenhuma versão nova dele foi publicada.'
  sent('vps-deploy.json', 'a.ts', 'docs/uso.md', 'android/app/Tela.kt')
  assert.deepEqual(await see([ask, edit('a.ts')], dir), [deploy])
  assert.deepEqual(await see([ask, edit('a.ts'), run('deployer up', 'No ar.'), run('git commit -m x')], dir).then(list => list.filter(item => item !== app)), [], 'o commit depois de publicar não desfaz a publicação')
  assert.deepEqual(await see([ask, edit('docs/uso.md')], dir), [])
  assert.deepEqual(await see([ask, edit('test/a.test.ts')], dir), [])
  assert.deepEqual(await see([ask, edit('android/app/Tela.kt'), run('deployer up', 'No ar.')], dir), [app])
  assert.deepEqual(await see([ask, edit('android/app/Tela.kt'), run('deployer up', 'No ar.'), run('gh release create v2 app.apk')], dir), [])
  assert.deepEqual(await see([ask, run('gh release create v2 app.apk'), run('deployer up', 'No ar.'), edit('android/app/Tela.kt')], dir), [deploy, app])
})

test('quem pediu para não entregar é obedecido; reclamar do que não foi feito não é pedir para não fazer', async () => {
  for (const text of ['mude, sem commit', 'corrija, mas não faça o deploy', 'não commite ainda', 'nunca dê push na main', 'não precisa publicar', 'sem fazer push']) assert.ok(forbids(text), text)
  for (const text of ['você não fez o commit', 'não esqueça do push', 'faça commit e deploy', 'não ficou bom, publique de novo', 'por que não foi feito o merge?']) assert.ok(!forbids(text), text)
  const { dir } = clone()
  put(dir, 'a.ts', '2')
  assert.deepEqual(await see([row('user', 'mude, sem commit'), edit('a.ts')], dir), [])
})

const system = (a: ReturnType<typeof hostApp>, id: string) => a.store.page(id, undefined, 400).filter(item => item.role === 'system').map(item => item.text)
/** The host with the look at the delivery, as the service puts them together. */
function delivering(on = true) {
  const a = hostApp()
  start(a.project, join(a.path, 'origem.git'))
  if (on) { a.store.configure('delivery', 'on'); writeFileSync(join(a.path, 'pode'), '') }
  const watch = startDelivery({ automation: a.host.automation, store: a.store, folder: id => a.host.projects.get(id)?.cwd, onError: error => { throw error } })
  return { ...a, close() { watch.stop(); a.close() } }
}

test('a IA que para antes do commit volta sozinha para terminar, e a conversa diz por quê', async () => {
  const a = delivering()
  try {
    const session = await a.start('entrega da loja')
    await until(() => a.prompts().length === 2)
    assert.match(a.prompts()[1]!, /Aviso do OTG[^]*Sem commit em projeto: loja\.ts\./)
    await until(() => a.store.get(session.id).status === 'pronta' && git(a.project, 'log', 'origin/main', '--format=%s').startsWith('loja'))
    await wait(300)
    assert.equal(a.prompts().length, 2)
    assert.deepEqual(system(a, session.id), ['O trabalho parou antes do fim da entrega, e a IA voltou para terminar. Sem commit em projeto: loja.ts.'])
    // What the OTG said is not a message of the person.
    assert.deepEqual(a.store.page(session.id).filter(item => item.role === 'user').map(item => item.text), ['entrega da loja'])
  } finally { a.close() }
})

test('uma vez por pedido: se ainda faltar, a conversa diz o que falta e espera a pessoa; o pedido seguinte tem a vez dele', async () => {
  const a = delivering()
  try {
    writeFileSync(join(a.path, 'teimosa'), '')
    const session = await a.start('entrega da loja'), left = 'A entrega ainda não terminou. Sem commit em projeto: loja.ts.'
    await until(() => system(a, session.id).includes(left))
    await wait(300)
    assert.equal(a.prompts().length, 2)
    await a.call('POST', 'message', { session: session.id, text: 'outra entrega' })
    await until(() => system(a, session.id).filter(text => text === left).length === 2)
    assert.equal(a.prompts().length, 4)
  } finally { a.close() }
})

test('um turno que quebra continua sozinho quando a pessoa quer o trabalho terminado, e desiste depois de duas voltas', async () => {
  const a = delivering()
  try {
    const session = await a.start('quebra')
    await until(() => system(a, session.id).some(text => /A IA parou com um erro e a conversa não continuou sozinha/.test(text)))
    assert.equal(a.prompts().length, 3)
    assert.equal(a.store.get(session.id).situation, 'error')
  } finally { a.close() }
})

test('desligado, que é o padrão, nada é cobrado; com a fila cheia a cobrança espera o último pedido', async () => {
  const a = delivering(false)
  try {
    assert.equal((await a.call('GET', 'inventory')).body.settings.delivery, 'off')
    const session = await a.start('entrega da loja')
    await until(() => a.store.get(session.id).status === 'pronta')
    await wait(300)
    assert.equal(a.prompts().length, 1)
    assert.equal((await a.call('POST', 'settings', { key: 'delivery', value: 'talvez' })).status, 400)
    assert.equal((await a.call('POST', 'settings', { key: 'delivery', value: 'on' })).status, 200)
    await a.call('POST', 'message', { session: session.id, text: 'espera entrega um' })
    await a.call('POST', 'message', { session: session.id, text: 'entrega dois' })
    writeFileSync(join(a.path, 'pode'), '')
    await until(() => a.prompts().length === 4)
    assert.deepEqual(a.prompts().slice(1, 3), ['espera entrega um', 'entrega dois'])
    assert.match(a.prompts()[3]!, /Aviso do OTG/)
    assert.ok(existsSync(join(a.project, 'loja.ts')))
  } finally { a.close() }
})
