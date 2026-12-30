import { createReadStream, createWriteStream, mkdtempSync, rmSync, statfsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import type { Text } from '../../shared/contract.ts'
import { DRIVE_FOLDERS, DRIVE_ROOT, REMOTE, type HostDrive } from '../../shared/storage.ts'
import { HttpError, object, reply, string, type Data } from '../common.ts'
import type { Call, HostModule, ModuleFactory } from '../modules.ts'
import { OpError, run } from '../system/exec.ts'
import type { OpHandle } from '../system/operation.ts'
import { keep, setting } from '../tools/accounts.ts'
import { candidates, movedOf } from './move.ts'
import * as rclone from './rclone.ts'

const DAY = 86_400_000, COPIED = 'drive.copiedAt', WHY = 'drive.why', MB = 2 ** 20
/** What opens something is not in the copy: a key is asked for again, and a copy may be read by who the Drive is shared with. */
const SECRET = /key|token|secret|senha|password|credential/i

/** The Google Drive in this machine: rclone with an access of its own, the folder, and the daily copy of the OTG. */
export const driveModule: ModuleFactory = (context): HostModule => {
  const { config, db } = context
  let busy = false, daily: NodeJS.Timeout | undefined, first: NodeJS.Timeout | undefined
  const why = (): Text | undefined => { try { return JSON.parse(setting(context, WHY) ?? '') as Text } catch { return undefined } }

  async function report(): Promise<HostDrive> {
    const on = rclone.configured(), path = rclone.mountPath(), up = on && path !== undefined && !busy ? await rclone.mounted() : false, failed = why(), copied = Number(setting(context, COPIED))
    return {
      state: busy ? 'preparing' : !on ? failed ? 'failed' : 'off' : failed || (path && !up) ? 'failed' : 'ready',
      ...(!busy && (failed || (on && path && !up)) ? { why: failed ?? { text: 'A pasta do Drive não está aberta nesta máquina. Prepare de novo.' } } : {}), ...(up ? { path } : {}), ...(copied ? { backupAt: copied } : {}), apps: rclone.apps(),
    }
  }

  function use(call: Call, key: string) {
    if (!config.relay?.url) throw new HttpError(409, 'Esta máquina não está ligada a um painel.')
    if (busy) throw new HttpError(409, 'Esta máquina já está preparando o Drive.')
    busy = true
    const done = () => { busy = false }
    try {
      context.services.tasks!.start({ op: 'drive.setup', title: { text: 'Preparar o Google Drive' }, steps: [{ text: 'Conferir o rclone' }, { text: 'Guardar o acesso desta máquina' }, { text: 'Abrir o Drive como uma pasta' }], who: call.principal, ip: call.ip }, async handle => {
        const task = handle as OpHandle
        try {
          keep(context, WHY, '')
          task.step(0, 'running')
          const file = await rclone.program() ?? await rclone.install(task.signal)
          task.step(1, 'running')
          rclone.remember(key, config.relay.url)
          const { code, err } = await run(file, ['lsd', REMOTE + ':', '--max-depth', '1', '--retries', '2'], { timeout: 60_000 })
          if (code !== 0) { rclone.forget(); throw new OpError('Esta máquina não alcançou o Google Drive. {{why}}', { why: task.clean(err.trim().split('\n').at(-1) ?? '').slice(0, 200) }) }
          task.step(2, 'running')
          if (await rclone.mountable()) {
            const disk = statfsSync(rclone.homeOf()), free = disk.bavail * disk.bsize / MB
            await rclone.mount(file, Math.round(Math.min(20_480, Math.max(1024, free / 4))))
          } else task.output('Este sistema não abre o Drive como pasta. Use o rclone, com o nome ' + REMOTE + ':\n')
          first = setTimeout(() => void copy(), 5000).unref()
        } catch (error) { keep(context, WHY, JSON.stringify(error instanceof OpError ? error.text : { text: 'Não deu para preparar o Drive nesta máquina.' })); throw error } finally { done() }
      })
    } catch (error) { done(); throw error }
  }

  /** What only this machine knows, once a day: conversations, history and settings, without the keys. */
  async function copy() {
    if (busy || !rclone.configured() || Date.now() - Number(setting(context, COPIED) ?? 0) < DAY) return
    const file = await rclone.program()
    if (!file) return
    const folder = mkdtempSync(join(tmpdir(), 'otg-copia-')), plain = join(folder, 'otg.sqlite'), name = 'otg-' + new Date().toISOString().slice(0, 10) + '.sqlite.gz'
    try {
      db.prepare('VACUUM INTO ?').run(plain)
      const other = new DatabaseSync(plain)
      try {
        for (const { name } of other.prepare('SELECT name FROM settings').all() as { name: string }[]) if (SECRET.test(name)) other.prepare('DELETE FROM settings WHERE name = ?').run(name)
        // Without this the pages of what was taken out would still be in the file.
        other.exec('VACUUM')
      } finally { other.close() }
      await pipeline(createReadStream(plain), createGzip(), createWriteStream(join(folder, name), { mode: 0o600 }))
      const to = [REMOTE + ':' + DRIVE_ROOT, DRIVE_FOLDERS.backups, String(config.id)].join('/')
      if ((await run(file, ['copyto', join(folder, name), to + '/' + name], { timeout: 30 * 60_000 })).code !== 0) return
      keep(context, COPIED, String(Date.now()))
      await run(file, ['delete', to, '--include', 'otg-*.sqlite.gz', '--min-age', '15d'], { timeout: 5 * 60_000 })
    } catch (error) { console.error('Cópia no Drive:', error instanceof Error ? error.name : 'erro desconhecido') } finally { rmSync(folder, { recursive: true, force: true }) }
  }

  return {
    routes: {
      'GET storage': async () => reply(await report() as unknown as Data),
      'POST storage': async call => {
        const body = object(call.body)
        if (body.action === 'use') { use(call, string(body.key, 'Chave', 128)); return reply(await report() as unknown as Data, 202) }
        if (body.action === 'app') return reply(rclone.appOf(body.name))
        if (body.action === 'space') return reply({ items: await candidates(context), moved: movedOf(context) })
        if (body.action === 'forget') { await rclone.unmount(); rclone.forget(); keep(context, WHY, ''); return reply(await report() as unknown as Data) }
        throw new HttpError(404, 'Operação desconhecida.')
      },
    },
    start() { daily = setInterval(() => void copy(), DAY / 24).unref(); first = setTimeout(() => void copy(), 10 * 60_000).unref() },
    close() { clearInterval(daily); clearTimeout(first) },
  }
}
