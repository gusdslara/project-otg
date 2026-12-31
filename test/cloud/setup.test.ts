import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { runSetupHostinger } from '../../src/setup-relay.ts'
import { folder } from '../access/world.ts'
import { database, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { fakeCloud, KEYS } from './fake.ts'
import { cloudWorld, written } from './support.ts'

await startPostgres()
const cloud = await fakeCloud([{ provider: 'hostinger' }])
cloud.use()
after(async () => { await cloud.close(); await stopCluster() })

test('a conta da Hostinger entra pelo terminal do servidor, conferida e cifrada, e o painel passa a usá-la', { skip }, async () => {
  const dir = folder(), url = await database(), before = { ...process.env }, said: string[] = [], log = console.log
  Object.assign(process.env, { OTG_KANBAN_DATABASE_URL: url, OTG_STATE_DIR: dir.path })
  console.log = (...words) => { said.push(words.join(' ')) }
  try {
    await assert.rejects(runSetupHostinger(['--stdin'], () => 'outra-chave-de-teste-da-hostinger-00-7B3E'))
    await runSetupHostinger(['--stdin', '--name', 'Casa'], () => KEYS.hostinger.token + '\n')
    await runSetupHostinger(['--stdin'], () => KEYS.hostinger.token)
  } finally { console.log = log; for (const name of ['OTG_KANBAN_DATABASE_URL', 'OTG_STATE_DIR']) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name] }
  assert.match(said.join('\n'), /^Conta conectada: Casa \(final 4F2A\)[^]*Token trocado na conta Casa/)
  assert.ok(!said.join().includes(KEYS.hostinger.token) && !(await written(url)).includes(KEYS.hostinger.token), 'o token não aparece')
  const a = await cloudWorld({ databaseUrl: url, options: { stateDir: dir.path } })
  try { assert.deepEqual((await a.send('GET', 'cloud/accounts')).body.items.map((item: { name: string; state: string }) => [item.name, item.state]), [['Casa', 'ok']]) } finally { await a.close(); dir.remove() }
})
