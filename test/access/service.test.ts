import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { digest, type Data } from '../../src/common.ts'
import { until } from '../host-app.ts'
import { database, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { PASSWORD, webPassword } from '../people.ts'
import { folder } from './world.ts'
import { freePort } from '../ports.ts'

await startPostgres()
after(stopCluster)
const main = new URL('../../src/main.ts', import.meta.url).pathname

function relay(file: string, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [main, 'relay', file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => { output += text })
  const ended = once(child, 'exit')
  return { child, output: () => output, ended, async stop() { if (child.exitCode === null) child.kill(); await ended } }
}

test('o serviço sobe sobre os arquivos da 0.3.1, cria a conta do dono, e com o banco fora ela continua entrando', { skip }, async () => {
  const place = folder(), port = await freePort(), file = place.file('relay.json'), base = 'http://127.0.0.1:' + port, url = await database()
  const text = JSON.stringify({ bind: '127.0.0.1', port, web: false, hosts: { casa: digest('pc-casa') }, webPassword })
  writeFileSync(file, text, { mode: 0o600 })
  writeFileSync(place.file('devices.json'), JSON.stringify({ casa: [digest('fone')] }))
  writeFileSync(place.file('access.json'), JSON.stringify({ password: digest(webPassword.salt + ':' + webPassword.hash), sessions: { [digest('web')]: Date.now() + 3_600_000 }, elevated: {}, owners: [] }))
  const ask = async (path: string, token = '', body?: Data) => {
    const answer = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Connection: 'close', 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) })
    return { status: answer.status, body: await answer.json() as Data }
  }
  try {
    let id = ''
    for (const [databaseUrl, told] of [[url, undefined], ['postgres://otg:segredo@127.0.0.1:1/otg', /O banco de contas não respondeu\. Quem já entrava continua entrando/]] as const) {
      const service = relay(file, { OTG_STATE_DIR: place.path, OTG_KANBAN_DATABASE_URL: databaseUrl })
      try {
        await until(() => { assert.equal(service.child.exitCode, null, service.output()); return service.output().includes('Intermediador OTG disponível.') }, 20_000)
        if (told) { assert.match(service.output(), told); assert.doesNotMatch(service.output(), /segredo/) }
        for (const token of ['web', 'fone', (await ask('/v1/login', '', { password: PASSWORD })).body.token]) {
          const { status, body } = await ask('/v1/me', token)
          assert.deepEqual([status, body.user?.name, body.user?.role], [200, 'Administrador', 'admin'], token)
          assert.equal(body.user.id, id ||= body.user.id)
        }
        assert.equal((await ask('/v1/access')).body.accounts, true)
      } finally { await service.stop() }
    }
    assert.equal(statSync(place.file('identity.json')).mode & 0o777, 0o600)
    assert.equal(readFileSync(file, 'utf8'), text, 'relay.json não muda')
    assert.equal(existsSync(place.file('hosts.json')), false)
  } finally { place.remove() }
})

test('0.3.1 com aparelhos e sem senha no console: o registro diz como ativar, e com a senha gravada o mesmo aparelho volta', { skip }, async () => {
  const place = folder(), port = await freePort(), file = place.file('relay.json'), base = 'http://127.0.0.1:' + port, url = await database()
  const config = { bind: '127.0.0.1', port, web: false, hosts: { casa: digest('pc-casa') } }
  writeFileSync(place.file('devices.json'), JSON.stringify({ casa: [digest('fone')] }))
  const ask = async () => { const answer = await fetch(base + '/v1/me', { headers: { Connection: 'close', Authorization: 'Bearer fone' } }); return [answer.status, (await answer.json() as Data).setup] }
  try {
    for (const [more, expected, told] of [[{}, [503, true], true], [{ webPassword }, [200, undefined], false]] as const) {
      writeFileSync(file, JSON.stringify({ ...config, ...more }), { mode: 0o600 })
      const service = relay(file, { OTG_STATE_DIR: place.path, OTG_KANBAN_DATABASE_URL: url })
      try {
        await until(() => { assert.equal(service.child.exitCode, null, service.output()); return service.output().includes('Intermediador OTG disponível.') }, 20_000)
        assert.equal(/administrador ainda não foi ativada.*activate\.ts.*webPassword/.test(service.output()), told, service.output())
        assert.deepEqual(await ask(), expected)
      } finally { await service.stop() }
    }
  } finally { place.remove() }
})

test('canal do WearPhone ligado sem token impede a partida, com o motivo escrito', async () => {
  const place = folder(), file = place.file('relay.json')
  try {
    writeFileSync(file, JSON.stringify({ bind: '127.0.0.1', port: await freePort(), web: false, hosts: {}, wearphone: { enabled: true } }), { mode: 0o600 })
    const service = relay(file, { OTG_STATE_DIR: place.path, OTG_KANBAN_DATABASE_URL: undefined })
    const [code] = await service.ended
    assert.equal(code, 1)
    assert.match(service.output(), /O canal do WearPhone está ligado sem token/)
  } finally { place.remove() }
})
