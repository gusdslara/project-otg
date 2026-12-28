import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { alive, devWorld, until } from './world.ts'

const MAIN = join(import.meta.dirname, '../../src/main.ts')

test('otg dev liga, mostra, lê e para o servidor da pasta, e não tem comando, política nem acesso', async t => {
  const world = devWorld(t, { names: ['Loja', 'Blog'] }), inside = join(world.folder(), 'src/telas')
  mkdirSync(inside, { recursive: true })
  const otg = (args: string[], cwd = inside) => new Promise<{ code: number | null; out: string; err: string }>(done => {
    const child = spawn(process.execPath, [MAIN, 'dev', ...args], { cwd, env: { PATH: process.env.PATH, HOME: world.root, OTG_STATE_DIR: world.root } })
    let out = '', err = ''
    child.stdout.setEncoding('utf8').on('data', text => { out += text }); child.stderr.setEncoding('utf8').on('data', text => { err += text })
    child.once('close', code => done({ code, out: out.trim(), err: err.trim() }))
  })
  assert.match((await otg(['status'])).err, /não está ligado/)
  world.start()
  await until(() => { try { return (statSync(join(world.root, 'dev.sock')).mode & 0o777) === 0o600 } catch { return false } })
  assert.equal((await otg(['status'])).out, 'Nenhum servidor de desenvolvimento neste projeto. Use otg dev up.')
  assert.deepEqual([(await otg(['up'])).code, (await otg(['up'])).err], [1, 'Não achei como ligar este projeto. Diga o comando dele.'])
  const { port } = await world.make()
  const on = await otg(['up'])
  assert.deepEqual([on.code, on.out], [0, 'web: ligado em http://localhost:' + port])
  assert.deepEqual([(await otg(['status'])).out, (await otg(['logs', '--linhas', '5'])).out, (await otg(['status'], world.folder('blog'))).out.startsWith('Nenhum')], ['web: ligado em http://localhost:' + port, 'abrindo verde', true])
  assert.deepEqual([(await otg(['down'])).out, (await otg(['status', '/'])).err], ['web: desligado', 'Esta pasta não é de nenhum projeto do OTG.'])
  await until(() => !world.pids().some(alive))
  world.leave('quebra')
  const broken = await otg(['up'])
  assert.deepEqual([broken.code, broken.out], [1, 'web: não abriu\n  O programa terminou: Falta a tabela pedidos'])
  for (const args of [['configure'], ['share'], ['up', '--comando', 'x'], ['ticket'], ['restart', '--politica', 'always']]) assert.equal((await otg(args)).code, 1, args.join(' '))
  assert.equal((await world.list()).items[0]!.policy, 'manual')
})
