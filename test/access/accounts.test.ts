import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { Secret, TOTP } from 'otpauth'
import type { Role } from '../../shared/contract.ts'
import { activate, issueActivation } from '../../src/access/accounts.ts'
import { recoverAdmin } from '../../src/access/activate.ts'
import { createDoorLog, type AuditInput } from '../../src/access/audit.ts'
import { createAttempts, createCodeGuard } from '../../src/access/credentials.ts'
import { createDirectory } from '../../src/access/directory.ts'
import { hashPassword, passwordMatches, requireStrong } from '../../src/access/passwords.ts'
import { digest, type Data } from '../../src/common.ts'
import { hostApp } from '../host-app.ts'
import { database, kanban, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { PASSWORD } from '../people.ts'
import { addUser, folder, listen, world, type World } from './world.ts'

await startPostgres()
after(stopCluster)

const STRONG = 'girafa-telhado-martelo-9', OTHER = 'canoa-bigorna-violeta-4'
const send = (a: World, method: string, path: string, token = '', body?: Data, more: Data = {}) => a.call(method, '/v1/' + path, body, token, { origin: 'https://otg.exemplo.com', ...more })
/** An administrator with the password typed just now. */
async function admin(a: World, body?: Data) { const token = await a.login(body); await a.elevate(token); return token }
const tokenOf = (url: string) => /^https:\/\/otg\.exemplo\.com\/#\/convite\/([\w-]{43})$/.exec(url)![1]
/** The code of the period before, of this one or of the next, never at the end of a period. */
async function codeOf(secret: string, shift: number) {
  const left = 30_000 - Date.now() % 30_000
  if (left < 6000) await wait(left + 50)
  return new TOTP({ secret: Secret.fromBase32(secret) }).generate({ timestamp: Date.now() + shift * 30_000 })
}
const audited = async (a: World) => JSON.stringify([await a.lines(), a.kept])

test('senha nova: longa, fora das mais usadas e diferente do nome; a antiga continua valendo e fica mais forte no login', { skip }, async () => {
  for (const bad of ['curta', 'aaaaaaaaaaaaaaaa', '123qweasdzxc', 'Password1234', 'anasouza1234', 'Loja-da-Ana-2']) assert.throws(() => requireStrong(bad, ['Ana Souza', 'Loja da Ana']), (error: Data) => error.status === 400, bad)
  assert.equal(requireStrong(STRONG, ['Ana Souza']), STRONG)
  const saved = await hashPassword(STRONG)
  assert.deepEqual([saved.n, await passwordMatches(saved, STRONG), await passwordMatches(saved, STRONG + 'x'), await passwordMatches(undefined, STRONG)], [131072, true, false, false])
  const a = await world()
  try {
    assert.equal(a.directory!.owner()!.password!.n, undefined)
    await a.login()
    for (let i = 0; i < 100 && !a.directory!.owner()!.password!.n; i++) await wait(50)
    assert.equal(a.directory!.owner()!.password!.n, 131072)
    await a.login()
  } finally { await a.close() }
})

test('senha nova: palavra comum em português com uma sequência atrás é recusada; palavras sem ligação e senha sorteada passam', { skip }, async () => {
  for (const bad of ['senha12345678', 'Senha@12345678', 'S3nh4!2026!!', 'MinhaSenha123', 'flamengo2026!!', 'Brasil-1234567890', 'contraseña2026', 'motdepasse1234', 'deusefiel777', 'loja98765432']) assert.throws(() => requireStrong(bad), /fácil de adivinhar/, bad)
  assert.throws(() => requireStrong('João-1234567890', ['João Lima']), /fácil de adivinhar/)
  for (const good of [STRONG, OTHER, 'cavalo bateria grampo correto', 'estudante-verde-piano', 'pão-de-queijo-frio', 'kX9$mQ2vLp7w', '3f9a1c7e5b2d', '8301749265013', 'senha-kX9$mQ2vLp']) assert.equal(requireStrong(good), good)
  const a = await world({ password: null })
  try {
    const { code } = await issueActivation(a.directory!), first = { organization: 'Loja', name: 'Ana', email: 'ana', code }
    assert.equal((await send(a, 'POST', 'setup', '', { ...first, password: 'senha12345678' })).status, 400)
    assert.equal((await send(a, 'POST', 'setup', '', { ...first, password: STRONG })).status, 200)
  } finally { await a.close() }
})

test('códigos errados com a senha certa contam para a conta, venham de onde vierem: depois de cinco a espera cresce até quinze minutos', () => {
  const now = Date.now, told: string[] = []
  let clock = now()
  Date.now = () => clock
  try {
    const guard = createCodeGuard(user => told.push(user))
    const wait = () => { try { guard('ana'); return 0 } catch (error) { const { status, data } = error as Data; assert.deepEqual([status, data.needsCode], [429, true]); return data.retryAfter as number } }
    assert.deepEqual(Array.from({ length: 5 }, wait), [0, 0, 0, 0, 0])
    const waits = []
    for (let i = 0; i < 12; i++) { const seconds = wait(); waits.push(seconds); clock += seconds * 1000; assert.equal(wait(), 0) }
    assert.deepEqual([waits, told], [[2, 4, 8, 16, 32, 64, 128, 256, 512, 900, 900, 900], ['ana']])
    // A whole day of trying as soon as it may.
    let tried = 0
    for (const end = clock + 86_400_000; clock < end; clock += 1000) if (!wait()) tried++
    assert.ok(tried <= 97, String(tried))
    guard('bia').right()
    clock += 86_400_000
    assert.equal(wait(), 0)
    guard('ana').right()
    assert.deepEqual(Array.from({ length: 5 }, wait), [0, 0, 0, 0, 0], 'o código certo zera a conta')
  } finally { Date.now = now }
})

test('código errado com a senha certa: a espera é da conta, a pessoa é avisada e continua a entrar', { skip }, async () => {
  const place = folder(), a = await world({ options: { secretFile: place.file('secret.key') } })
  try {
    const token = await admin(a), step = (body: Data) => send(a, 'POST', 'me/totp', token, body)
    await addUser(a.directory!, 'admin', { name: 'Bia' })
    await send(a, 'PATCH', 'me', token, { email: 'ana', name: 'Ana' })
    const { secret } = (await step({ step: 'begin' })).body, { recovery } = (await step({ step: 'finish', code: await codeOf(secret, -1) })).body
    const enter = (code: string, ip: string) => send(a, 'POST', 'login', '', { email: 'ana', password: PASSWORD, code }, { ip })
    const right = await codeOf(secret, 0), wrong = String((Number(right) + 500_000) % 1_000_000).padStart(6, '0')
    const tries = await Promise.all(Array.from({ length: 8 }, (_, i) => enter(wrong, '2001:db8:' + i + '::1')))
    assert.deepEqual(tries.map(item => item.status).sort(), [401, 401, 401, 401, 401, 429, 429, 429], 'juntos também')
    assert.ok(tries.filter(item => item.status === 429).every(item => item.body.needsCode && item.body.retryAfter > 0))
    const told = a.told.filter(item => item.title === 'Alguém pode ter a sua senha')
    assert.deepEqual([told.length, told[0].hash, a.gets(told[0])], [1, '#/ajustes/conta', ['Ana']])
    assert.equal((await enter(recovery[0], '2001:db8:20::1')).status, 200, 'de uma rede nova, com um código de reserva')
    assert.equal((await enter(right, '203.0.113.7')).status, 200, 'da rede de sempre, na hora')
  } finally { await a.close(); place.remove() }
})

test('quem não entra não enche o registro: uma linha na hora por endereço, e o que se repete vira uma só, com a contagem', { skip }, async () => {
  const written: AuditInput[] = [], log = createDoorLog(entry => { written.push(entry) }), entry = { user: null, machine: null, action: 'login', result: 'denied' as const }
  for (let i = 0; i < 500; i++) log.refused({ ...entry, ip: '198.51.100.' + i % 25 }, 'login')
  // The end of an IPv6 address is chosen by whoever uses it.
  for (let i = 0; i < 9; i++) log.refused({ ...entry, ip: '2001:db8::' + i, target: 'ana' }, 'login ana')
  assert.deepEqual([written.length, new Set(written.map(item => item.ip)).size], [11, 11])
  log.flush()
  assert.deepEqual([written.length, written.slice(11).map(item => item.params!.attempts as number).sort((x, y) => x - y)], [23, [8, ...Array(10).fill(19), 300]])
  assert.equal(written.find(item => item.params?.attempts === 300)!.ip, null)
  log.flush()
  assert.equal(written.length, 23)

  const a = await world()
  try {
    await addUser(a.directory!, 'dev', { name: 'Davi' })
    const guess = (i: number, email = 'x' + i) => send(a, 'POST', 'login', '', { email, password: 'errada' }, { ip: '198.51.100.' + i })
    for (let i = 0; i < 14; i++) await guess(i)
    // Also the ones refused only for coming too fast, and one person written in two ways is one person.
    for (let i = 0; i < 30; i++) await guess(99, ['davi@exemplo.com', 'DAVI@exemplo.com '][i % 2])
    await a.enter('davi')
    const lines = async () => (await a.lines()).filter(line => line.action === 'login')
    assert.deepEqual([(await lines()).length, (await lines()).at(-1)!.result], [12, 'ok'])
    await a.relay.close()
    assert.deepEqual((await lines()).slice(12).map(line => [line.ip, line.params.attempts, line.target?.toLowerCase().trim() ?? null]).sort((x, y) => x[1] - y[1]), [[null, 4, null], ['198.51.100.99', 29, 'davi@exemplo.com']])
  } finally { await a.close() }
})

test('tentativas: a espera dobra por endereço e por conta, e quem já entrou deste endereço não é trancado por quem erra de fora', () => {
  const now = Date.now, start = now()
  let clock = start
  Date.now = () => clock
  const tries = (attempt: ReturnType<typeof createAttempts>, who: string, ip: string, known = false) => { try { attempt(who, ip, known); return 0 } catch (error) { return (error as Data).data.retryAfter as number } }
  /** Milliseconds until its turn; what is refused has none. */
  const turn = (attempt: ReturnType<typeof createAttempts>, who: string, ip: string, known = false) => { try { return attempt(who, ip, known).wait } catch { return -1 } }
  try {
    const one = createAttempts()
    assert.deepEqual(Array.from({ length: 5 }, () => tries(one, 'a', '203.0.113.1')), [0, 0, 0, 0, 0])
    const waits = []
    for (let i = 0; i < 12; i++) { const seconds = tries(one, 'x' + i, '203.0.113.1'); waits.push(seconds); clock += seconds * 1000; assert.equal(tries(one, 'x' + i, '203.0.113.1'), 0) }
    assert.deepEqual(waits, [2, 4, 8, 16, 32, 64, 128, 256, 512, 900, 900, 900])
    const told: string[] = [], many = createAttempts(who => told.push(who))
    for (let i = 0; i < 20; i++) assert.equal(turn(many, 'ana', '203.0.113.' + i), 0)
    assert.deepEqual([99, 98, 97].map(i => turn(many, 'ana', '203.0.113.' + i)), [0, 2000, 4000], 'de vários endereços, uma de cada vez')
    assert.deepEqual([turn(many, 'ana', '203.0.113.50', true), turn(many, 'bia', '203.0.113.99'), told], [0, 0, ['ana']], 'quem já entrou daqui não espera, e a outra conta também não')
    // A whole day of guesses from 250 addresses, together or spread, each one as often as it may. Every ten minutes the owner comes from a new
    // network, and once refused tries again half a minute later. Only the first burst, while no address is held yet, may refuse them.
    for (const spread of [0, 7]) {
      const day = createAttempts(), next = new Map<number, number>(), begin = clock
      let came = 0, refused = 0, again: number | undefined, longest = 0, checked = 0
      for (; clock - begin < 86_400_000; clock += 1000) {
        for (let i = 0; i < 250; i++) if ((next.get(i) ?? begin + i * spread * 1000) <= clock) try { day('ana', '198.51.100.' + i); checked++ } catch (error) { next.set(i, clock + (error as Data).data.retryAfter * 1000) }
        const time = (clock - begin) % 600_000
        if (time !== 300_000 && clock !== again) continue
        const wait = turn(day, 'ana', '192.0.2.' + (came += Number(time === 300_000)) % 250)
        if (wait >= 0) { longest = Math.max(longest, wait); again = undefined } else { refused = clock - begin; again = clock + 30_000 }
      }
      assert.ok(came === 144 && refused <= 1_200_000 && longest <= 20_000 && checked < 43_200, JSON.stringify({ came, refused, longest, checked }))
    }
    // The end of an IPv6 address is chosen by whoever uses it.
    const six = createAttempts()
    for (let i = 0; i < 5; i++) tries(six, 'p' + i, '2001:db8:1:2::' + i)
    assert.deepEqual([tries(six, 'q', '2001:db8:1:2:9::1') > 0, tries(six, 'q', '2001:db8:1:3::1')], [true, 0])
    // Written short, the zeros of the network itself are hidden.
    for (let i = 1; i < 6; i++) tries(six, 's' + i, '2001:db8:7::' + i)
    assert.deepEqual([tries(six, 'q', '2001:DB8:7:0:9::1') > 0, tries(six, 'q', '2001:db8:7:1::1'), tries(six, 'q', '::1')], [true, 0, 0])
    const right = createAttempts()
    for (let i = 0; i < 30; i++) right('ana', '203.0.113.1').right()
  } finally { Date.now = now }
})

test('instalação nova: só o código de uso único ativa o administrador, com organização, nome, usuário e senha', { skip }, async () => {
  const databaseUrl = await database(), a = await world({ databaseUrl, password: null })
  // The installer is another process: it only shares the database.
  const installer = createDirectory({ databaseUrl })
  await installer.open()
  try {
    const first = { organization: 'Loja Exemplo', name: 'Ana Souza', email: 'ana', password: STRONG, language: 'pt-BR' }
    assert.deepEqual((await send(a, 'GET', 'access')).body, { passwordLogin: false, protocol: 3, accounts: true, setup: true })
    for (const [method, path] of [['POST', 'login'], ['POST', 'invite'], ['GET', 'me'], ['GET', 'users']]) assert.deepEqual([(await send(a, method, path, '', { password: PASSWORD })).status], [503], path)
    assert.equal((await send(a, 'POST', 'setup', '', { ...first, code: 'ABCDE-FGHJK' })).status, 401)
    const lost = await issueActivation(installer), { code } = await issueActivation(installer)
    assert.match(code, /^([A-HJ-NP-Z2-9]{5}-){3}[A-HJ-NP-Z2-9]{5}$/)
    assert.equal((await send(a, 'POST', 'setup', '', { ...first, code: lost.code })).status, 401, 'o código novo substitui o anterior')
    for (const wrong of [{ organization: '' }, { name: ' ' }, { email: 'com espaço' }, { password: 'curta' }, { password: 'loja exemplo ana' }]) assert.equal((await send(a, 'POST', 'setup', '', { ...first, code, ...wrong })).status, 400, JSON.stringify(wrong))
    await a.directory!.transaction(query => query("update access.invites set expires_at = now() - interval '1 second' where tenant_id = $1"))
    assert.equal((await send(a, 'POST', 'setup', '', { ...first, code }, { ip: '203.0.113.8' })).status, 401, 'vencido')
    await a.directory!.transaction(query => query("update access.invites set expires_at = now() + interval '1 hour' where tenant_id = $1"))
    const answers = await Promise.all([1, 2].map(i => send(a, 'POST', 'setup', '', { ...first, code: code.toLowerCase().replaceAll('-', ' ') }, { ip: '203.0.113.2' + i })))
    assert.deepEqual(answers.map(item => item.status).sort((x, y) => x - y)[0], 200)
    assert.equal(answers.filter(item => item.status === 200).length, 1, 'duas pessoas com o mesmo código: entra uma')
    const { token } = answers.find(item => item.status === 200)!.body
    const { user, organization } = (await send(a, 'GET', 'me', token)).body
    assert.equal((await send(a, 'PATCH', 'me', token, { email: 'ana' })).status, 200)
    assert.equal((await send(a, 'POST', 'me/totp', token, { step: 'begin' })).body.elevate, undefined, 'quem acabou de criar a senha não a digita de novo')
    assert.deepEqual([organization, user.name, user.email, user.role, user.state], ['Loja Exemplo', 'Ana Souza', 'ana', 'admin', 'active'])
    assert.equal((await send(a, 'POST', 'setup', '', { ...first, code }, { ip: '203.0.113.9' })).status, 409)
    assert.equal((await send(a, 'POST', 'login', '', { email: 'ANA', password: STRONG })).status, 200)
    await assert.rejects(issueActivation(installer), /já foi ativada/)
    assert.doesNotMatch(await audited(a), new RegExp([STRONG, code, token].join('|')))
  } finally { await installer.close(); await a.close() }
})

test('o instalador ativa direto, o intermediador que já está no ar percebe, e o comando do servidor devolve o acesso perdido', { skip }, async () => {
  const databaseUrl = await database(), a = await world({ databaseUrl, password: null }), installer = createDirectory({ databaseUrl })
  await installer.open()
  try {
    await activate(installer, { organization: 'Loja', name: 'Ana', email: 'ana@exemplo.com', password: STRONG })
    assert.equal((await send(a, 'GET', 'access')).body.setup, undefined)
    assert.equal((await send(a, 'POST', 'login', '', { email: 'ana@exemplo.com', password: STRONG })).status, 200)
    const { token } = await recoverAdmin(installer)
    assert.deepEqual((await send(a, 'POST', 'invite', '', { token })).body, { name: 'Ana', email: 'ana@exemplo.com' })
    assert.equal((await send(a, 'POST', 'invite', '', { token, password: OTHER })).status, 200)
    assert.deepEqual([(await send(a, 'POST', 'login', '', { email: 'ana@exemplo.com', password: STRONG })).status, (await send(a, 'POST', 'login', '', { email: 'ana@exemplo.com', password: OTHER })).status], [401, 200])
    const run = (...args: string[]) => spawnSync(process.execPath, [new URL('../../src/access/activate.ts', import.meta.url).pathname, ...args], { encoding: 'utf8', env: { ...process.env, OTG_KANBAN_DATABASE_URL: databaseUrl } })
    const done = run('--endereco', 'https://otg.exemplo.com'), back = run('recuperar', 'ana@exemplo.com', '--endereco', 'https://otg.exemplo.com')
    assert.deepEqual([done.status, done.stderr.trim()], [1, 'Esta instalação já foi ativada. Entre com a sua conta.'])
    assert.match(back.stdout, /Link para Ana.*\n\n {2}https:\/\/otg\.exemplo\.com\/#\/convite\/[\w-]{43}/s)
    assert.equal(run('recuperar', 'ninguem').status, 1)
  } finally { await installer.close(); await a.close() }
})

test('convite: um uso, três dias, e adulterado não entra; trocar a senha perdida encerra os outros logins', { skip }, async () => {
  const a = await world()
  try {
    const owner = await admin(a)
    const made = await send(a, 'POST', 'users', owner, { name: 'Bia Lima', email: 'bia@exemplo.com', role: 'dev', groups: [], grants: [{ machine: 'casa', projects: [{ id: 'otg', path: '/app' }], folders: ['/srv/loja/'], extras: ['terminal.open'] }] })
    assert.deepEqual([made.status, made.body.user.state, made.body.user.grants[0].folders, Math.round((made.body.user.inviteExpiresAt - Date.now()) / 3_600_000)], [201, 'invited', ['/srv/loja'], 72])
    const token = tokenOf(made.body.inviteUrl), accept = (body: Data) => send(a, 'POST', 'invite', '', body)
    assert.deepEqual((await accept({ token })).body, { name: 'Bia Lima', email: 'bia@exemplo.com' })
    assert.equal((await accept({ token: token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A') })).status, 404)
    assert.equal((await accept({ token, password: 'bia-lima-2026' })).status, 400)
    assert.equal((await send(a, 'POST', 'login', '', { email: 'bia@exemplo.com', password: STRONG })).status, 401, 'convidada ainda não entra')
    const entered = await accept({ token, password: STRONG, language: 'es' })
    assert.deepEqual([entered.status, entered.body.user.role, entered.body.user.language], [200, 'dev', 'es'])
    assert.equal((await accept({ token, password: OTHER })).status, 404, 'usado')
    const { id } = made.body.user, again = await send(a, 'POST', 'users/' + id + '/invite', owner, {}), last = await send(a, 'POST', 'users/' + id + '/invite', owner, {})
    assert.equal((await accept({ token: tokenOf(again.body.inviteUrl) })).status, 404, 'o novo substitui o anterior')
    await a.directory!.transaction(query => query("update access.invites set expires_at = now() - interval '1 second' where tenant_id = $1"))
    assert.equal((await accept({ token: tokenOf(last.body.inviteUrl) })).status, 404, 'vencido')
    const reset = await send(a, 'POST', 'users/' + id + '/invite', owner, {})
    assert.equal((await accept({ token: tokenOf(reset.body.inviteUrl), password: OTHER })).status, 200)
    assert.equal((await send(a, 'GET', 'me', entered.body.token)).status, 401)
    assert.equal((await send(a, 'POST', 'users', owner, { name: 'Outra', email: 'BIA@exemplo.com', role: 'qa', groups: [], grants: [] })).status, 409)
    assert.doesNotMatch(await audited(a), new RegExp([STRONG, OTHER, PASSWORD, token, entered.body.token].join('|')))
  } finally { await a.close() }
})

test('segundo fator: o dono da 0.3.1 deixa de entrar só com a senha; nenhum código vale duas vezes, e desligar pede senha e código', { skip }, async () => {
  const place = folder(), a = await world({ options: { secretFile: place.file('secret.key') } })
  try {
    const token = await a.login(), other = await a.login(), step = (body: Data, as = token) => send(a, 'POST', 'me/totp', as, body)
    assert.equal((await step({ step: 'begin' })).body.fresh, true, 'pede a senha agora')
    await a.elevate(token)
    assert.equal((await step({ step: 'begin' })).status, 409, 'antes precisa de com que entrar')
    assert.equal((await send(a, 'PATCH', 'me', token, { email: 'ana', name: 'Ana' })).status, 200)
    const { uri, secret } = (await step({ step: 'begin' })).body
    assert.match(uri, /^otpauth:\/\/totp\/Project%20OTG:ana\?.*secret=/)
    assert.equal(a.directory!.owner()!.totp, null, 'só vale depois de um código certo')
    assert.equal((await step({ step: 'finish', code: '000000' })).status, 403)
    const [before, now, next] = [await codeOf(secret, -1), await codeOf(secret, 0), await codeOf(secret, 1)]
    const { recovery } = (await step({ step: 'finish', code: before })).body
    assert.deepEqual([recovery.length, new Set(recovery).size, /^([0-9a-f]{4}-){3}[0-9a-f]{4}$/.test(recovery[0])], [10, 10, true])
    assert.deepEqual([(await send(a, 'GET', 'me', token)).status, (await send(a, 'GET', 'me', other)).status], [200, 401], 'os outros logins acabam')

    const old = await send(a, 'POST', 'login', '', { password: PASSWORD })
    assert.deepEqual([old.status, old.body.error], [401, 'Atualize o aplicativo para entrar com segundo fator.'])
    const enter = (code?: string, ip = '203.0.113.20') => send(a, 'POST', 'login', '', { email: 'ana', password: PASSWORD, ...(code ? { code } : {}) }, { ip })
    const asked = await enter()
    assert.deepEqual([asked.status, asked.body.needsCode], [401, true])
    const wrong = await send(a, 'POST', 'login', '', { email: 'ana', password: 'errada', code: now })
    assert.deepEqual([wrong.status, wrong.body.needsCode], [401, undefined], 'com a senha errada não se fala em código')
    assert.equal((await enter(before)).status, 401, 'o código que ligou já foi usado')
    const both = await Promise.all([enter(now), enter(now, '203.0.113.21')])
    assert.deepEqual(both.map(item => item.status).sort(), [200, 401], 'o mesmo código, ao mesmo tempo, entra uma vez')
    assert.equal((await enter(await codeOf(secret, -5), '203.0.113.22')).status, 401, 'vencido')
    assert.deepEqual([(await enter(recovery[0].toUpperCase().replaceAll('-', ' '), '203.0.113.23')).status, (await enter(recovery[0], '203.0.113.24')).status], [200, 401], 'a reserva vale uma vez')
    // Asking for the code is an attempt too.
    const tries = []
    for (let i = 0; i < 6; i++) tries.push((await enter(undefined, '203.0.113.30')).status)
    assert.deepEqual(tries, [401, 401, 401, 401, 401, 429])

    // Another process, with the same database: the counter is there, and the secret is not readable there.
    const row = a.directory!.owner()!
    assert.ok(!row.totp!.includes(secret) && Number(row.totpCounter) > 0)
    assert.equal((await step({ step: 'remove', code: '123456' })).status, 403)
    assert.equal((await step({ step: 'remove', code: next })).status, 200)
    assert.equal((await send(a, 'POST', 'login', '', { password: PASSWORD }, { ip: '203.0.113.40' })).status, 200)
    assert.doesNotMatch(await audited(a), new RegExp([secret, before, ...recovery].join('|')))
  } finally { await a.close(); place.remove() }
})

test('minha conta: trocar a senha pede a atual e encerra os outros; ver e encerrar um login de cada vez', { skip }, async () => {
  const a = await world()
  try {
    const mine = await a.login(), other = await a.login(), third = await a.login()
    const { items } = (await send(a, 'GET', 'me/logins', mine)).body
    assert.deepEqual([items.length, items[0].current, items[0].id], [3, true, digest(mine)])
    assert.equal((await send(a, 'DELETE', 'me/logins/' + digest(third), mine)).status, 200)
    assert.deepEqual([(await send(a, 'GET', 'me', third)).status, (await send(a, 'GET', 'me', other)).status], [401, 200])
    assert.equal((await send(a, 'POST', 'me/password', mine, { current: 'errada', next: STRONG })).status, 403, 'com 401 a tela acharia que o login acabou')
    assert.equal((await send(a, 'POST', 'me/password', mine, { current: PASSWORD, next: STRONG })).status, 200)
    assert.deepEqual([(await send(a, 'GET', 'me', mine)).status, (await send(a, 'GET', 'me', other)).status, (await send(a, 'POST', 'login', '', { password: PASSWORD })).status, (await send(a, 'POST', 'login', '', { password: STRONG })).status], [200, 401, 401, 200])
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}] })
    const dev = await a.enter('davi')
    assert.equal((await send(a, 'DELETE', 'me/logins/' + digest(mine), dev)).status, 404, 'o login de outra pessoa não existe')
    assert.equal((await send(a, 'PATCH', 'me', dev, { organization: 'Minha' })).status, 403)
    assert.equal((await send(a, 'PATCH', 'me', mine, { organization: 'Loja Exemplo', language: 'fr' })).body.organization, 'Loja Exemplo')
    assert.equal((await send(a, 'PATCH', 'me', dev, { email: 'novo' })).body.elevate, true, 'mudar com que se entra pede a senha')
  } finally { await a.close() }
})

test('só administradores leem o registro e gerenciam pessoas; o segundo administrador vale como o primeiro', { skip }, async () => {
  const a = await world()
  try {
    const bia = await addUser(a.directory!, 'admin', { name: 'Bia' }), owner = a.directory!.owner()!.id
    for (const role of ['dev', 'qa', 'support', 'sales'] as Role[]) await addUser(a.directory!, role, { grants: [{}] })
    const people = [await admin(a), await admin(a, { email: 'bia@exemplo.com', password: PASSWORD })]
    for (const token of people) for (const path of ['users', 'groups', 'audit']) assert.equal((await send(a, 'GET', path, token)).status, 200, path)
    for (const role of ['dev', 'qa', 'support', 'sales']) {
      const token = await a.enter(role)
      await a.elevate(token)
      for (const [method, path, body] of [['GET', 'users'], ['GET', 'groups'], ['GET', 'audit'], ['POST', 'users', { name: 'x', email: 'x@exemplo.com', role: 'admin' }], ['PATCH', 'users/' + bia, { role: 'dev' }], ['DELETE', 'users/' + bia],
        ['POST', 'users/' + bia + '/invite', {}], ['POST', 'groups', { name: 'x' }], ['POST', 'machines', { id: 'x', name: 'X', role: 'dev' }], ['DELETE', 'machines/casa'], ['POST', 'hosts/casa/enrollment', {}]] as [string, string, Data?][]) {
        assert.equal((await send(a, method, path, token, body)).status, 403, role + ' ' + method + ' ' + path)
      }
    }
    // Nobody lowers themselves, and of two administrators who lower each other one stays.
    assert.equal((await send(a, 'PATCH', 'users/' + owner, people[0], { role: 'dev' })).status, 409)
    assert.equal((await send(a, 'DELETE', 'users/' + owner, people[0])).status, 409)
    const each = await Promise.all([send(a, 'PATCH', 'users/' + bia, people[0], { role: 'dev', grants: [] }), send(a, 'PATCH', 'users/' + owner, people[1], { state: 'disabled' })])
    assert.equal(each.filter(item => item.status === 200).length, 1)
    assert.equal(a.directory!.active().filter(user => user.role === 'admin').length, 1)
  } finally { await a.close() }
})

test('grupo e concessão: valem na hora, mudar fecha o que está aberto, e o que não existe é recusado', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    const owner = await admin(a), id = await addUser(a.directory!, 'dev', { name: 'Davi' }), dev = await a.enter('davi')
    const reaches = async () => (await a.call('GET', '/pc/casa/v1/inventory', undefined, dev)).status
    assert.equal(await reaches(), 404)
    const grant = { machine: 'casa', projects: [{ id: 'otg', path: app.project }], folders: [], extras: ['terminal.open'] }
    const made = await send(a, 'POST', 'groups', owner, { name: 'Loja', members: [id], grants: [grant] })
    assert.deepEqual([made.status, made.body.group.members, await reaches()], [201, [id], 200])
    for (const [bad, status] of [[{ ...grant, machine: 'fantasma' }, 400], [{ ...grant, folders: ['relativa'] }, 400], [{ ...grant, folders: ['/srv/../etc'] }, 400], [{ ...grant, folders: ['/'] }, 400], [{ ...grant, extras: ['users.manage'] }, 400]] as const) {
      assert.equal((await send(a, 'PATCH', 'groups/' + made.body.group.id, owner, { grants: [bad] })).status, status, JSON.stringify(bad))
      assert.equal((await send(a, 'PATCH', 'users/' + id, owner, { grants: [bad] })).status, status)
    }
    const stream = await listen(() => a.relay({ method: 'GET', path: '/pc/casa/v1/events', token: dev, query: { v: '3' } }))
    assert.equal((await send(a, 'PATCH', 'groups/' + made.body.group.id, owner, { grants: [] })).status, 200)
    for (let i = 0; i < 100 && !stream.state.ended; i++) await wait(10)
    assert.deepEqual([stream.state.ended, await reaches()], [true, 404])
    await stream.stop()
    assert.equal((await send(a, 'POST', 'groups', owner, { name: 'Loja', members: [], grants: [] })).status, 409)
    // Asked by the person: it rings for the administrators, once.
    await send(a, 'PATCH', 'users/' + id, owner, { grants: [{ machine: 'casa', projects: '*', folders: [], extras: [] }] })
    for (const _ of [1, 2]) assert.equal((await send(a, 'POST', 'me/request-access', dev, { machine: 'casa', capability: 'terminal.open', note: 'para ver o log' })).status, 200)
    assert.equal((await send(a, 'POST', 'me/request-access', dev, { machine: 'outro', capability: 'terminal.open' })).status, 404)
    const rings = a.told.filter(item => item.title === 'Pedido de acesso')
    assert.deepEqual([rings.length, rings[0].body, a.gets(rings[0])], [1, 'Davi pede mais acesso em Casa.', ['Administrador']])
    // Turning somebody off ends every login; removing takes the account away.
    assert.equal((await send(a, 'PATCH', 'users/' + id, owner, { state: 'disabled' })).body.user.state, 'disabled')
    assert.equal((await send(a, 'GET', 'me', dev)).status, 401)
    assert.equal((await send(a, 'PATCH', 'users/' + id, owner, { state: 'active' })).body.user.state, 'active')
    assert.equal((await send(a, 'GET', 'me', dev)).status, 401, 'reativar não ressuscita o login')
    assert.equal((await send(a, 'DELETE', 'users/' + id, owner)).status, 200)
    assert.equal((await send(a, 'POST', 'login', '', { email: 'davi@exemplo.com', password: PASSWORD })).status, 401)
    assert.deepEqual((await send(a, 'GET', 'groups', owner)).body.items[0].members, [])
  } finally { await a.close(); app.close() }
})

test('o registro filtra, pagina e mostra a concessão dada, sem nenhum segredo', { skip }, async () => {
  const place = folder(), a = await world({ options: { secretFile: place.file('secret.key') } })
  try {
    const owner = await admin(a), id = await addUser(a.directory!, 'qa', { name: 'Quel' })
    await send(a, 'PATCH', 'users/' + id, owner, { grants: [{ machine: 'casa', projects: [{ id: 'otg', path: '/app' }], folders: ['/srv/loja'], extras: [] }] })
    await send(a, 'POST', 'login', '', { email: 'minha senha digitada no campo errado', password: 'x' })
    for (let i = 0; i < 55; i++) await a.elevate(owner)
    await a.audit!.settled()
    const read = async (query: Data = {}) => (await send(a, 'GET', 'audit', owner, undefined, { query })).body
    const first = await read(), second = await read({ before: first.next })
    assert.deepEqual([first.items.length, second.next], [50, undefined])
    assert.ok(second.items.length > 5 && second.items.every((item: Data) => Number(item.id) < Number(first.next)))
    const [given] = second.items.filter((item: Data) => item.action === 'PATCH users/:id')
    assert.deepEqual([given.target, given.params.id, given.params.grants, given.result], ['Quel', id, ['casa: /app, /srv/loja'], 'ok'])
    const denied = await read({ result: 'denied' })
    assert.deepEqual(denied.items.map((item: Data) => [item.action, item.target, item.user]), [['login', undefined, null]])
    assert.deepEqual([(await read({ user: id })).items.length, (await send(a, 'GET', 'audit', owner, undefined, { query: { before: "1' or 1" } })).status], [0, 400])
    // Only what changed something: opening the link and giving up on the second factor leave no line, a refused link does.
    await send(a, 'PATCH', 'me', owner, { email: 'ana' })
    const token = tokenOf((await send(a, 'POST', 'users', owner, { name: 'Rui', email: 'rui', role: 'qa' })).body.inviteUrl)
    for (const body of [{ token }, { token: 'x'.repeat(43) }]) await send(a, 'POST', 'invite', '', body)
    await send(a, 'POST', 'me/totp', owner, { step: 'begin' })
    await send(a, 'DELETE', 'users/' + id, owner)
    await a.audit!.settled()
    assert.deepEqual((await read()).items.slice(0, 3).map((item: Data) => [item.action, item.target, item.result]), [['DELETE users/:id', 'Quel', 'ok'], ['invite', undefined, 'failed'], ['users', 'rui', 'ok']])
    assert.doesNotMatch(await audited(a), /campo errado|senha-de-teste/)
  } finally { await a.close(); place.remove() }
})

test('criar a máquina no painel, ativar e reiniciar o intermediador: ela continua conectada; removida, para e leva as concessões', { skip }, async () => {
  const place = folder(), databaseUrl = await database(), kept = {}, registry = place.file('hosts.json')
  let a = await world({ databaseUrl, kept, registry })
  try {
    const owner = await admin(a)
    const made = await send(a, 'POST', 'machines', owner, { id: 'vps-dev', name: 'VPS de testes', role: 'deploy' })
    assert.deepEqual([made.status, made.body.hostId, made.body.ttlSeconds, made.body.command.includes('--host vps-dev')], [201, 'vps-dev', 600, true])
    assert.ok(a.told.some(item => item.title === 'Código de ativação criado' && item.body === 'Administrador criou um código para conectar VPS de testes.'))
    const enrolled = await a.call('POST', '/host/vps-dev/enroll', { code: made.body.code }), poll = () => a.call('POST', '/host/vps-dev/poll', { devices: [], instance: 'a', received: [], protocol: 3 }, enrolled.body.token)
    assert.equal((await poll()).status, 200)
    await send(a, 'POST', 'machines', owner, { id: 'vps-dev-bia', name: 'Bia na VPS', role: 'dev', parent: 'vps-dev' })
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'vps-dev' }] })
    await a.close()
    a = await world({ databaseUrl, kept, registry })
    assert.equal((await poll()).status, 200)
    assert.equal((await send(a, 'GET', 'machines', owner)).body.items.find((item: Data) => item.id === 'vps-dev').state, 'online')
    assert.equal((await send(a, 'PATCH', 'machines/vps-dev', owner, { name: 'VPS nova' })).body.machine.name, 'VPS nova')
    assert.equal((await send(a, 'DELETE', 'machines/vps-dev', owner)).status, 409, 'ainda há um usuário Linux dela')
    assert.deepEqual([(await send(a, 'DELETE', 'machines/vps-dev-bia', owner)).status, (await send(a, 'DELETE', 'machines/vps-dev', owner)).status, (await poll()).status], [200, 200, 401])
    assert.deepEqual(a.directory!.grantsOf(a.directory!.byEmail('davi@exemplo.com')!.id), [])
    assert.doesNotMatch(await audited(a), new RegExp([made.body.code, enrolled.body.token].join('|')))
  } finally { await a.close(); place.remove() }
})

test('tirar uma máquina do papel Deploy é um ato à parte: o nome dela digitado e a senha de poucos minutos, também quando o papel vem da própria máquina', { skip }, async () => {
  const place = folder(), databaseUrl = await database(), kept: Data = {}, registry = place.file('hosts.json')
  let a = await world({ databaseUrl, kept, registry })
  try {
    const owner = await admin(a), role = async (id: string) => (await send(a, 'GET', 'machines', owner)).body.items.find((item: Data) => item.id === id).role
    await send(a, 'POST', 'machines', owner, { id: 'vps-dev', name: 'VPS de testes', role: 'deploy' })
    await a.poll('casa', { protocol: 3, name: 'Casa', info: { id: 'casa', name: 'Casa', role: 'deploy' } })
    // The hour of the password still stands, and the few minutes do not.
    await a.close()
    for (const item of Object.values<Data>(kept.access.confirmed)) item.at -= 6 * 60_000
    a = await world({ databaseUrl, kept, registry })
    await a.poll('casa', { protocol: 3, name: 'Casa', info: { id: 'casa', name: 'Casa', role: 'deploy' } })
    assert.equal((await send(a, 'PATCH', 'machines/vps-dev', owner, { name: 'VPS da loja', role: 'deploy' })).status, 200, 'o que não tira a marca só pede a hora')
    for (const [id, name] of [['vps-dev', 'VPS da loja'], ['casa', 'Casa']]) {
      for (const confirm of [undefined, 'VPS', name.toLowerCase()]) assert.equal((await send(a, 'PATCH', 'machines/' + id, owner, { role: 'dev', confirm })).status, 400, id + ' ' + confirm)
      const old = await send(a, 'PATCH', 'machines/' + id, owner, { role: 'dev', confirm: name })
      assert.deepEqual([old.status, old.body.elevate, old.body.fresh, await role(id)], [403, true, true, 'deploy'])
    }
    await a.elevate(owner)
    assert.equal((await send(a, 'PATCH', 'machines/vps-dev', owner, { role: 'dev', confirm: 'VPS da loja' })).body.machine.role, 'dev')
  } finally { await a.close(); place.remove() }
})

test('quadro por projeto e pasta: cada pessoa vê, assina e recebe aviso só do que alcança; Vendas acha os próprios pedidos', { skip }, async () => {
  const board = await kanban(), a = await world({ options: { kanban: board.service } })
  try {
    const app = await board.project({}, '/srv/app', 'casa', 'dono/app'), shop = await board.project({}, '/srv/loja/site', 'casa', 'dono/loja'), far = await board.project({}, '/srv/app', 'outro', 'dono/longe')
    const cards = { app: await board.create(app.id), shop: await board.create(shop.id), far: await board.create(far.id) }
    await a.poll('casa', { protocol: 3, projects: [{ id: 'otg', path: '/srv/app' }, { id: 'loja', path: '/srv/loja/site' }] })
    await a.poll('outro', { protocol: 3 })
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'otg', path: '/srv/app' }] }] })
    await addUser(a.directory!, 'sales', { name: 'Vera', grants: [{ projects: [], folders: ['/srv/loja'] }] })
    await addUser(a.directory!, 'sales', { name: 'Vitor', grants: [{ projects: [], folders: ['/srv/loja'] }] })
    const owner = await a.login(), dev = await a.enter('davi'), sales = await a.enter('vera'), ask = (method: string, path: string, token: string, body?: Data) => send(a, method, 'kanban/' + path, token, body)
    const ids = async (token: string) => (await ask('GET', 'board', token)).body.cards.map((card: Data) => card.id)
    assert.deepEqual([(await ids(owner)).length, await ids(dev), await ids(sales)], [3, [cards.app.id], [cards.shop.id]])
    assert.deepEqual([(await ask('GET', 'cards/' + cards.shop.id, dev)).status, (await ask('GET', 'cards/' + cards.app.id, sales)).status], [404, 404])
    assert.equal((await ask('POST', 'cards', dev, { title: 'x', project: shop.id })).status, 404)

    const stream = await listen(() => a.relay({ method: 'GET', path: '/v1/kanban/events', token: sales, query: { after: '0' } }))
    const asked = await ask('POST', 'cards', sales, { title: 'Botão de compra', project: shop.id, column: 'todo' })
    assert.deepEqual([asked.status, asked.body.card.column, asked.body.card.mine], [201, 'ideas', true])
    const mine = async (token: string) => (await ask('GET', 'board', token)).body.cards.filter((card: Data) => card.mine).map((card: Data) => card.id)
    assert.deepEqual([await mine(sales), await mine(await a.enter('vitor')), await mine(owner)], [[asked.body.card.id], [], []])
    await ask('PATCH', 'cards/' + cards.app.id, owner, { version: cards.app.version, title: 'Assunto do app' })
    await ask('POST', 'cards/' + asked.body.card.id + '/comment', sales, { text: 'é urgente', toSession: true })
    for (let i = 0; i < 200 && !stream.items.some(item => item.event?.text === 'Vera: é urgente'); i++) await wait(10)
    await stream.stop()
    assert.ok(stream.items.some(item => item.event?.text === 'Vera: é urgente'))
    assert.ok(stream.items.some(item => item.type === 'card' && item.card.id === asked.body.card.id && item.card.mine === true), 'também ao vivo')
    assert.doesNotMatch(JSON.stringify(stream.items), new RegExp('Assunto do app|' + [cards.app.id, cards.far.id].join('|')))

    const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    const image = (await ask('POST', 'cards/' + cards.shop.id + '/evidence', sales, { name: 'a.png', data: dot })).body.image.id
    await ask('GET', 'cards/' + cards.shop.id, sales)
    assert.deepEqual([(await ask('GET', 'evidence/' + image, sales)).status, (await ask('GET', 'evidence/' + image, dev)).status, (await ask('GET', 'evidence/' + image, owner)).status], [200, 404, 200])

    const gets = (project: Data, card?: string) => a.gets({ to: { project: { host: project.host, path: project.path }, card } })
    assert.deepEqual([gets(app), gets(shop, asked.body.card.id), gets(far)], [['Administrador', 'Davi'], ['Administrador', 'Vera'], ['Administrador']])
  } finally { await a.close(); await board.service.close() }
})
