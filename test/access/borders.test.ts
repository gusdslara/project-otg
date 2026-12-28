import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, type Data } from '../../src/common.ts'
import { hostApp } from '../host-app.ts'
import { kanban, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { world, type World } from './world.ts'

await startPostgres()
after(stopCluster)

/** A machine that is only its calls, with the lists the test gives it. */
function machine(a: World, pc: string) {
  const own = { devices: [] as string[], terminals: [] as string[], pendingDevices: [] as string[] }
  const poll = () => a.poll(pc, { protocol: 3, instance: pc, ...own })
  return {
    own, poll,
    /** What arrives at it when somebody asks for this. */
    async hears(ask: () => Promise<Data>): Promise<Data> {
      const asked = ask()
      for (let i = 0; i < 40; i++) {
        const { job } = (await poll()).body
        if (!job) continue
        await a.call('POST', '/host/' + pc + '/result', { id: job.id, result: { status: 200, body: { ok: true } } }, 'pc-' + pc)
        if (job.request.path !== '/v1/devices' || job.request.body?.action !== 'revoke') { await asked; return job.request }
      }
      throw new Error('o pedido não chegou: ' + JSON.stringify((await asked).body))
    },
    /** A device of whoever has this login, created in this machine. */
    async makes(web: string, name = 'Fone'): Promise<string> {
      await poll()
      const asked = a.call('POST', '/pc/' + pc + '/v1/devices', { action: 'create', name, direct: true }, web), { job } = (await poll()).body, { hash } = job.request.body
      own.devices.push(hash)
      await a.call('POST', '/host/' + pc + '/result', { id: job.id, result: { status: 201, body: { id: hash } } }, 'pc-' + pc)
      return (await asked).body.token
    },
  }
}

test('a máquina só fala pelos aparelhos que nasceram nela; login e aparelho de outra chegam a ela com um nome próprio', { skip }, async () => {
  const a = await world({ kept: { devices: { casa: [digest('fone-casa')], outro: [] }, access: { owners: [digest('fone-casa')] } } })
  try {
    const casa = machine(a, 'casa'), outro = machine(a, 'outro'), web = await a.login()
    Object.assign(casa.own, { devices: [digest('fone-casa')] })
    await casa.poll()
    // Whoever creates it is another login: the one of the test has no recent password.
    const other = await a.login()
    await a.elevate(other)
    const phone = await outro.makes(other)
    const reads = (token: string) => casa.hears(() => a.call('GET', '/pc/casa/v1/inventory', undefined, token))
    const before = await reads(web)
    assert.deepEqual([(await reads('fone-casa')).token, before.token === web], ['fone-casa', false], 'o aparelho dela continua a chegar como ela o conhece')
    // Nothing it receives says how the relay knows the credential.
    assert.ok(!JSON.stringify(before).includes(digest(web)) && !JSON.stringify(await reads(phone)).includes(digest(phone)))

    const taken = [digest(web), digest(phone)]
    Object.assign(casa.own, { devices: [digest('fone-casa'), ...taken], terminals: [digest('fone-casa'), ...taken] })
    for (const token of [web, phone]) {
      const request = await reads(token)
      assert.deepEqual([request.token === token, request.webLogin, request.token], [false, true, digest('casa:' + token)])
      assert.equal((await a.call('POST', '/pc/casa/v1/terminal', { action: 'list' }, token)).body.elevate, true, 'nem o terminal ela libera por eles')
    }
    assert.equal((await casa.hears(() => a.call('POST', '/pc/casa/v1/terminal', { action: 'list' }, 'fone-casa'))).token, 'fone-casa')
    assert.deepEqual([a.kept.devices!.casa, a.kept.devices!.outro], [[digest('fone-casa')], [digest(phone)]])

    // The same through the list of what waits for an approval, which only a person can give.
    Object.assign(casa.own, { devices: [digest('fone-casa')], terminals: [], pendingDevices: taken })
    await casa.poll()
    await a.elevate(web)
    for (const device of taken) assert.equal((await a.call('POST', '/pc/casa/v1/devices', { action: 'approve', device }, web)).status, 404)
    assert.notEqual((await reads(web)).token, web)

    // Written once for each one and told once, however many times it insists, and nobody loses the access because of it.
    assert.deepEqual((await a.lines()).filter(line => line.action === 'host devices').map(line => [line.machine, line.result]), [['casa', 'denied'], ['casa', 'denied']])
    assert.equal(a.told.filter(item => item.title === 'Máquina apresentou um acesso que não é dela').length, 1)
    for (const token of [web, phone]) assert.equal((await a.call('GET', '/v1/me', undefined, token)).status, 200)
  } finally { await a.close() }
})

test('aparelho da 0.3.1 sem máquina escrita passa a ser da primeira que o tem, e só dela', { skip }, async () => {
  const a = await world({ options: { devices: { outro: [] }, access: { owners: [digest('fone')] } } })
  try {
    const casa = machine(a, 'casa'), outro = machine(a, 'outro')
    casa.own.devices = [digest('fone')]
    await casa.poll()
    assert.equal((await casa.hears(() => a.call('GET', '/pc/casa/v1/inventory', undefined, 'fone'))).token, 'fone')
    outro.own.devices = [digest('fone')]
    await outro.poll()
    assert.equal((await a.call('GET', '/pc/outro/v1/inventory', undefined, 'fone')).status, 404)
    assert.deepEqual([a.kept.devices!.casa, a.kept.devices!.outro], [[digest('fone')], []])
  } finally { await a.close() }
})

test('com o host de verdade, o aparelho criado nele continua a abrir por ele e pela outra máquina, e o login também', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    const web = await a.login()
    await a.elevate(web)
    const phone = (await a.call('POST', '/pc/casa/v1/devices', { action: 'create', name: 'Celular', direct: true }, web)).body
    await a.call('POST', '/pc/casa/v1/devices', { action: 'terminal', device: phone.id, allowed: true }, web)
    for (const token of [web, phone.token]) assert.equal((await a.call('GET', '/pc/casa/v1/inventory', undefined, token)).status, 200)
    const outro = machine(a, 'outro')
    await outro.poll()
    assert.equal((await outro.hears(() => a.call('GET', '/pc/outro/v1/inventory', undefined, phone.token))).token, digest('outro:' + phone.token))
    for (let i = 0; i < 200 && (await a.call('POST', '/pc/casa/v1/terminal', { action: 'list' }, phone.token)).status !== 200; i++) await wait(20)
    assert.equal((await a.call('POST', '/pc/casa/v1/terminal', { action: 'list' }, phone.token)).status, 200, 'o terminal liberado nele abre sem senha')
    assert.equal((await a.call('GET', '/v1/machines', undefined, phone.token)).body.items.length, 2)
    assert.deepEqual((await a.lines()).filter(line => line.action === 'host devices'), [])
  } finally { await a.close(); app.close() }
})

test('terminal liberado em uma máquina vale para os comandos do quadro dela, e nos projetos das outras a senha continua a ser pedida', { skip }, async () => {
  const board = await kanban(), a = await world({ options: { kanban: board.service } })
  try {
    const here = await board.project(), there = await board.project({}, '/repos/loja', 'outro', 'dono/loja')
    const casa = machine(a, 'casa'), web = await a.login()
    await a.elevate(web)
    const phone = await casa.makes(web)
    casa.own.terminals = [digest(phone)]
    await casa.poll()
    const save = (id: string, body: Data) => a.call('PATCH', '/v1/kanban/projects/' + id, body, phone)
    for (const body of [{ testCommand: 'npm test' }, { deployCommand: 'npm run publicar' }, { dev: { deployCommand: 'npm run publicar' } }]) {
      const refused = await save(there.id, body)
      assert.deepEqual([refused.status, refused.body.elevate], [403, true], JSON.stringify(body))
    }
    assert.equal((await save(here.id, { testCommand: 'npm test' })).status, 200)
    await a.elevate(phone)
    assert.equal((await save(there.id, { testCommand: 'npm test' })).status, 200)
  } finally { await a.close() }
})
