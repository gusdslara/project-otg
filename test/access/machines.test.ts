import assert from 'node:assert/strict'
import { existsSync, statSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMachines } from '../../src/access/machines.ts'
import { digest, errorReply, type Data } from '../../src/common.ts'
import { createRelay } from '../../src/relay.ts'
import { PASSWORD, webPassword } from '../people.ts'
import { folder } from './world.ts'

test('máquina incluída no painel continua depois de reiniciar, sem mexer no relay.json, de um jeito que a 0.3.1 entende', async () => {
  const place = folder(), file = place.file('hosts.json'), configured = Object.freeze({ casa: digest('pc-casa'), fora: digest('pc-fora') })
  try {
    const a = createMachines(configured, { file })
    assert.throws(() => a.add({ id: 'casa', name: 'Outra', role: 'dev' }), /Já existe/)
    assert.throws(() => a.add({ id: '../x', name: 'X', role: 'dev' }), /letras/)
    a.add({ id: 'vps-dev', name: 'VPS de testes', role: 'deploy' })
    a.add({ id: 'vps-dev-ana', name: 'Ana na VPS', role: 'dev', parent: 'vps-dev' })
    await a.rotate('vps-dev', digest('nova'))
    a.update('casa', { name: 'Escritório' })
    a.remove('fora')
    assert.equal(statSync(file).mode & 0o777, 0o600)

    const b = createMachines(configured, { file })
    assert.deepEqual(b.list().map(({ id, name, role, parent }) => [id, name, role, parent]), [
      ['casa', 'Escritório', undefined, undefined], ['vps-dev', 'VPS de testes', 'deploy', undefined], ['vps-dev-ana', 'Ana na VPS', 'dev', 'vps-dev']])
    assert.deepEqual([b.get('casa')!.hash, b.get('vps-dev')!.hash], [configured.casa, digest('nova')])

    // What version 0.3.1 does with this file: it takes the hash of an entry only when it replaces the one of relay.json.
    const saved = place.json('hosts.json'), hosts: Data = { ...configured }
    for (const [id, entry] of Object.entries<Data>(saved)) if (configured[id as 'casa'] && entry?.replaces === configured[id as 'casa'] && /^[a-f0-9]{64}$/.test(String(entry.hash))) hosts[id] = entry.hash
    assert.deepEqual(Object.keys(hosts), ['casa', 'fora'])
    assert.equal(hosts.casa, configured.casa)
    assert.notEqual(hosts.fora, configured.fora, 'a máquina removida também não entra na versão antiga')
    // And how it writes the file back, keeping what it does not know.
    writeFileSync(file, JSON.stringify({ ...saved, casa: { replaces: configured.casa, hash: digest('da-antiga') } }))
    const c = createMachines(configured, { file })
    assert.deepEqual([c.get('casa')!.hash, c.get('vps-dev')!.name, c.get('fora')], [digest('da-antiga'), 'VPS de testes', undefined])

    // Whoever edits the credential in relay.json by hand wins over what was saved for the old one.
    assert.equal(createMachines({ casa: digest('a-mao') }, { file }).get('casa')!.hash, digest('a-mao'))
    writeFileSync(file, '{quebrado')
    assert.deepEqual(createMachines(configured, { file }).list().map(item => item.id), ['casa', 'fora'])
    assert.ok(existsSync(file + '.ruim'), 'o que havia fica guardado')
    assert.throws(() => createMachines(configured).add({ id: 'x', name: 'X', role: 'dev' }), (error: Data) => error.status === 422)
  } finally { place.remove() }
})

test('o ícone escolhido fica no cadastro, volta ao do papel quando é tirado e só aceita os da lista', async () => {
  const place = folder(), file = place.file('hosts.json'), configured = { casa: digest('pc-casa') }
  try {
    const a = createMachines(configured, { file })
    a.update('casa', { icon: 'star' })
    assert.deepEqual([createMachines(configured, { file }).get('casa')!.icon, a.get('casa')!.hash], ['star', configured.casa])
    assert.throws(() => a.update('casa', { icon: '<svg>' as never }), (error: Data) => error.status === 400)
    a.update('casa', { name: 'Escritório' })
    assert.equal(a.get('casa')!.icon, 'star')
    a.update('casa', { icon: null })
    assert.deepEqual([createMachines(configured, { file }).get('casa')!.icon, a.get('casa')!.name], [undefined, 'Escritório'])
  } finally { place.remove() }
})

test('a marca de produção atravessa a 0.3.1, também quando ela troca a credencial da máquina, e sai com a máquina', async () => {
  const place = folder(), file = place.file('hosts.json'), configured = { casa: digest('pc-casa'), fora: digest('pc-fora') }
  try {
    const a = createMachines(configured, { file })
    a.markProduction('casa', true); a.markProduction('fora', true)
    a.update('casa', { name: 'Escritório' })
    assert.deepEqual([a.production('casa'), a.list().map(item => item.id)], [true, ['casa', 'fora']])
    // How 0.3.1 writes the file when it gives a machine another credential.
    writeFileSync(file, JSON.stringify({ ...place.json('hosts.json'), casa: { replaces: configured.casa, hash: digest('da-antiga') } }))
    const b = createMachines(configured, { file })
    assert.deepEqual([b.production('casa'), b.get('casa')!.hash, b.list().map(item => item.id)], [true, digest('da-antiga'), ['casa', 'fora']])
    b.remove('fora')
    b.markProduction('casa', false)
    const c = createMachines(configured, { file })
    assert.deepEqual([c.production('casa'), c.production('fora')], [false, false])
    // Without a file it stands while the service does.
    const d = createMachines(configured)
    d.markProduction('casa', true)
    assert.equal(d.production('casa'), true)
  } finally { place.remove() }
})

test('a credencial antiga da máquina vale até ela chamar com a nova; a removida para na hora', async () => {
  const place = folder(), file = place.file('hosts.json')
  try {
    const machines = createMachines({ casa: digest('pc-casa') }, { file })
    machines.add({ id: 'nova', name: 'Nova', role: 'dev' })
    const relay = createRelay(machines, { poll: 20, job: 200, online: 1000 }, webPassword)
    const call = async (path: string, body: Data = {}, token = '', method = 'POST') => { try { return await relay({ method, path, token, body, origin: 'https://otg.exemplo.com' }) } catch (error) { return errorReply(error) } }
    const web = (await call('/v1/login', { password: PASSWORD })).body.token, poll = (token: string, id = 'casa') => call('/host/' + id + '/poll', { devices: [], instance: 'a', received: [] }, token)
    await call('/v1/elevate', { password: PASSWORD }, web)
    const enroll = async (id: string) => (await call('/host/' + id + '/enroll', { code: (await call('/v1/hosts/' + id + '/enrollment', {}, web)).body.code })).body
    const { command } = (await call('/v1/hosts/nova/enrollment', {}, web)).body
    assert.equal(command, 'curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host nova')
    assert.equal((await poll('', 'nova')).status, 401, 'sem código ninguém fala por ela')
    assert.equal((await poll((await enroll('nova')).token, 'nova')).status, 200)
    const { token, persisted } = await enroll('casa')
    assert.equal(persisted, true)
    assert.deepEqual([(await poll('pc-casa')).status, (await poll(token)).status, (await poll('pc-casa')).status], [200, 200, 401])
    assert.equal(createMachines({ casa: digest('pc-casa') }, { file }).get('casa')!.hash, digest(token))
    // The installation failed after the first code and was done again: the machine on the air never stopped.
    const [first, second] = [await enroll('casa'), await enroll('casa')]
    assert.deepEqual([(await poll(token)).status, (await poll(first.token)).status, (await poll(second.token)).status, (await poll(token)).status], [200, 401, 200, 401])
    machines.remove('nova')
    assert.equal((await poll(token, 'nova')).status, 401)
    assert.deepEqual((await call('/v1/machines', undefined, web, 'GET')).body.items.map((item: Data) => item.id), ['casa'])
  } finally { place.remove() }
})
