import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { cluster, database, errors, kanban, skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { cards, FALLS, linux } from './world.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

type World = Awaited<ReturnType<typeof cards>> & { board: Awaited<ReturnType<typeof kanban>>; id: string }
async function card(options: Parameters<typeof cards>[2] = {}, held: string): Promise<World> {
  const databaseUrl = await database(), board = await kanban({ databaseUrl })
  const world = await cards(board, databaseUrl, options)
  const w = { ...world, async close() {
    await world.close()
    await board.service.close()
    // Without force first: the server waits for whoever is still leaving, and cutting that one would be told as an error of the board.
    const drop = 'drop database if exists ' + new URL(databaseUrl).pathname.slice(1)
    await cluster.admin(drop).catch(() => cluster.admin(drop + ' with (force)'))
  } }
  try {
    w.hold(held)
    await w.start()
    return { ...w, board, id: await w.create() }
  } catch (error) {
    if (error instanceof Error) error.message += '\nRegistro da máquina: ' + w.log().slice(-2000)
    await w.close()
    throw error
  }
}
/** Each stage: what is held open in it, and how it shows that it began. */
const STAGES: Record<string, { hold: string; begun: (w: World) => boolean | number }> = {
  programando: { hold: 'programador', begun: w => w.heard().some(item => item.who === 'programador') },
  testando: { hold: 'teste', begun: w => w.times('teste') },
  'abrindo o PR, já aberto': { hold: 'pr', begun: w => w.lines('gh.log').includes('pr') },
  revisando: { hold: 'revisor', begun: w => w.heard().some(item => item.who === 'revisor') },
  'mesclando, já mesclado': { hold: 'merge', begun: w => w.lines('gh.log').includes('merge') },
  publicando: { hold: 'publica', begun: w => w.times('publica') },
}
const counts = (w: World) => ({ prs: w.github().prs.length, merges: w.github().merges, commits: w.delivered(), publicou: w.times('publica'), reiniciou: w.times('reinicia') })
const ONCE = { prs: 1, merges: 1, commits: 1, publicou: 1, reiniciou: 1 }
async function delivered(w: World) {
  const end = await w.settled(w.id)
  assert.deepEqual([end.column, end.flag, end.flagReason], ['delivered', null, null], w.log())
  assert.deepEqual(counts(w), ONCE)
  assert.deepEqual([w.files().includes('zz.txt'), w.lines('faltou')], [true, []], 'o projeto inteiro, em cada passo')
  assert.equal((await w.board.events(w.id)).filter((item: Data) => /^Publicado o commit/.test(item.text)).length, 1)
}

describe('card derrubado em cada etapa: um PR, um merge e uma publicação', { concurrency: 3, skip: skip || linux }, () => {
  for (const [name, { hold, begun }] of Object.entries(STAGES)) test(name, async () => {
    const w = await card({}, hold)
    try {
      await until(() => begun(w), name, 60_000)
      await wait(300)
      await w.stop()
      w.release(hold)
      await w.start()
      await delivered(w)
    } finally { await w.close() }
  })

  for (const [name, half] of [['fazendo a pasta do card', 'card'], ['fazendo a pasta da review', 'revisao'], ['fazendo a pasta da publicação', 'publicacao']] as const) test(name + ', com a máquina reiniciada', async () => {
    const w = await card({}, 'pasta-' + half)
    try {
      await until(() => w.lines('pela-metade').includes(half), name, 60_000)
      await w.reboot()
      w.release('pasta-' + half)
      await w.start()
      await delivered(w)
    } finally { await w.close() }
  })

  test('quatro vezes seguidas programando', async () => {
    const w = await card({}, 'programador')
    try {
      const heard = () => w.heard().filter(item => item.who === 'programador').length
      for (let fall = 1; fall <= 4; fall++) {
        await until(() => heard() === fall, 'a IA ouvir pela ' + fall + 'ª vez', 90_000)
        await wait(300)
        await w.stop()
        if (fall === 4) w.release('programador')
        await w.start()
      }
      await delivered(w)
      assert.equal(new Set(w.heard().filter(item => item.who === 'programador').map(item => item.id)).size, 1, 'sempre a mesma conversa')
    } finally { await w.close() }
  })

  test('trava do git deixada pela queda, na pasta do card e na da pessoa', async () => {
    const w = await card({}, 'programador')
    try {
      await until(() => w.heard().length, 'programar', 60_000)
      await w.reboot()
      const admin = join(w.project, '.git', 'worktrees'), locks = [...readdirSync(admin).map(name => join(admin, name, 'index.lock')), join(w.project, '.git', 'index.lock')]
      assert.equal(locks.length, 2)
      for (const file of locks) { writeFileSync(file, ''); utimesSync(file, 1, 1) }
      w.release('programador')
      await w.start()
      await delivered(w)
      assert.ok(existsSync(locks.at(-1)!), 'a da pessoa não é tocada')
    } finally { await w.close() }
  })
})

describe('publicação de dois passos', { concurrency: 3, skip: skip || linux }, () => {
  for (const systemd of [false, true]) for (const how of ['kill -9', 'SIGTERM'] as const) test(how + (systemd ? ', em unidade própria' : ''), async () => {
    const w = await card({ systemd }, 'publica')
    try {
      await until(() => w.times('publica'), 'publicar', 60_000)
      await wait(300)
      await FALLS[how](w)
      assert.ok(w.working().some(pid => { try { return readFileSync('/proc/' + pid + '/cmdline', 'utf8').includes('publica.sh') } catch { return false } }), 'ela continua sem o serviço')
      await w.start()
      // Back while it still runs: it is found and waited for, and nobody may start another.
      await wait(1500)
      assert.equal((await w.board.act(w.id, 'retry')).status, 409)
      assert.deepEqual([w.times('publica'), w.times('reinicia')], [1, 0])
      w.release('publica')
      await delivered(w)
      if (systemd) assert.match(w.lines('unidades').join('\n'), /--unit=otg-publicacao-/)
    } finally { await w.close() }
  })

  test('máquina reiniciada: pergunta em vez de repetir', async () => {
    const w = await card({}, 'publica')
    try {
      await until(() => w.times('publica'), 'publicar', 60_000)
      await wait(300)
      await w.reboot()
      w.release('publica')
      await w.start()
      const asked = await w.settled(w.id)
      assert.deepEqual([asked.hold, w.times('publica'), w.times('reinicia')], ['publish_uncertain', 1, 0])
      await w.board.act(w.id, 'retry')
      await until(async () => (await w.board.card(w.id)).column === 'delivered', 'entregue', 60_000)
      assert.deepEqual([w.times('publica'), w.times('reinicia')], [2, 1])
    } finally { await w.close() }
  })
})
