import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statfsSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Text } from '../../shared/contract.ts'
import { DRIVE_FOLDERS, DRIVE_ROOT, REMOTE } from '../../shared/storage.ts'
import type { HostContext } from '../modules.ts'
import { effectsOf } from '../system/effects.ts'
import { cleanEnv, follow, OpError, run, written } from '../system/exec.ts'
import { fields, invalid, text, type Operation, type OpHandle } from '../system/operation.ts'
import { keep, setting } from '../tools/accounts.ts'
import { configured, homeOf, mountPath, mounted, program } from './rclone.ts'

/** What left this disk. packed: a folder that went as a single file, with its md5. */
export interface Moved { path: string; remote: string; bytes: number; at: number; packed?: string }
export interface Candidate { path: string; bytes: number }
const MOVED = 'drive.moved', FEW = 1000, NOTE = '.no-drive.txt', BIG = 200 * 2 ** 20, GONE = 'Isto não está mais nesta máquina.'
export const movedOf = (context: Pick<HostContext, 'db'>): Moved[] => { try { return JSON.parse(setting(context, MOVED) ?? '[]') } catch { return [] } }
const save = (context: HostContext, list: Moved[]) => keep(context, MOVED, list.length ? JSON.stringify(list) : '')

/** Only what is inside the personal folder, whole and by its real place. */
function placeOf(value: unknown): string {
  if (typeof value !== 'string' || value.length > 4096 || !value.startsWith('/') || /[\0-\x1f]/.test(value) || value.split('/').includes('..')) throw invalid('pasta')
  return value.replace(/\/+$/, '')
}
const inside = (path: string, folder: string) => path === folder || path.startsWith(folder + sep)
/** Why something has to stay: other things of this machine are looked for exactly there. */
function refusal(path: string, context: HostContext): Text | undefined {
  const home = realpathSync(homeOf())
  let real: string
  try { if (lstatSync(path).isSymbolicLink()) return text('Isto é um atalho, e não ocupa espaço.'); real = realpathSync(path) } catch { return text(GONE) }
  if (real !== path || !inside(path, home) || path === home) return text('Só dá para levar o que está dentro da sua pasta pessoal.')
  if (relative(home, path).startsWith('.')) return text('As pastas que começam com ponto guardam contas e ajustes dos programas. Elas ficam aqui.')
  const drive = mountPath()
  if (drive && (inside(path, drive) || inside(drive, path))) return text('Isto já está no Google Drive.')
  for (const kept of [context.stateDir, join(import.meta.dirname, '../..')]) if (existsSync(kept) && realpathSync(kept) !== home && (inside(realpathSync(kept), path) || inside(path, realpathSync(kept)))) return text('O próprio OTG usa esta pasta.')
  const project = context.projects().find(item => inside(item.path, path) && item.path !== home)
  if (project) return text('O projeto {{name}} está nesta pasta. Tire-o do painel antes de levar.', { name: project.name })
}
interface Look { files: number; bytes: number; newest: number; plain: boolean }
/** plain: only files that keep everything they are in the Drive, which has no links nor programs. */
function measure(path: string): Look {
  const found: Look = { files: 0, bytes: 0, newest: 0, plain: true }
  const walk = (at: string) => {
    const seen = lstatSync(at)
    found.newest = Math.max(found.newest, seen.mtimeMs)
    if (seen.isDirectory()) { for (const name of readdirSync(at)) walk(join(at, name)); return }
    found.files++; found.bytes += seen.size
    if (!seen.isFile() || (seen.mode & 0o111 && at !== path)) found.plain = false
  }
  walk(path)
  return found
}
export async function candidates(context: HostContext): Promise<Candidate[]> {
  const home = realpathSync(homeOf()), { out } = await run('du', ['-x', '-k', '-a', '-d', '3', '-t', '200M', home], { timeout: 90_000 })
  const found = out.split('\n').flatMap(line => { const [size, path] = line.split('\t'); return path && Number(size) * 1024 >= BIG && !relative(home, path).split(sep).includes('node_modules') && !refusal(path, context) ? [{ path, bytes: Number(size) * 1024 }] : [] })
  // The whole folder is offered, and not also each thing inside it.
  return found.filter(item => !found.some(other => other !== item && inside(item.path, other.path))).sort((a, b) => b.bytes - a.bytes).slice(0, 20)
}

const need = async () => { const file = configured() ? await program() : undefined; if (!file) throw new OpError('O Google Drive não está conectado nesta máquina.'); return file }
/** Two programs in a line, with the md5 of what passes between them. */
async function piped(task: OpHandle, from: [string, string[]], to: [string, string[]]): Promise<string> {
  const hash = createHash('md5'), env = cleanEnv(), one = spawn(from[0], from[1], { env, stdio: ['ignore', 'pipe', 'pipe'], signal: task.signal }), two = spawn(to[0], to[1], { env, stdio: ['pipe', 'ignore', 'pipe'], signal: task.signal })
  const ends = [one, two].map(child => new Promise<void>((done, fail) => {
    let said = ''
    child.stderr!.setEncoding('utf8').on('data', (part: string) => { said = (said + part).slice(-2000) })
    child.once('error', fail); child.once('close', code => code === 0 ? done() : fail(new OpError('{{line}}', { line: task.clean(said.trim().split('\n').at(-1) || 'Erro ' + code).slice(0, 300) })))
  }))
  const results = await Promise.allSettled([pipeline(one.stdout!, new Transform({ transform(chunk, _encoding, next) { hash.update(chunk); next(null, chunk) } }), two.stdin!), ...ends])
  if (task.signal.aborted) throw new OpError('Cancelada.')
  const failed = results.slice(1).find(item => item.status === 'rejected') ?? results.find(item => item.status === 'rejected')
  if (failed) throw (failed as PromiseRejectedResult).reason
  return hash.digest('hex')
}
const validate = (params: unknown) => ({ path: placeOf(fields(params, ['path']).path) })
const LIMIT = 6 * 3_600_000

export const driveOffload: Operation<'drive.offload'> = {
  validate, limitMs: LIMIT,
  async plan({ path }, context, who) {
    const blocked = (!configured() || !await program() ? text('O Google Drive não está conectado nesta máquina.') : undefined) ?? refusal(path, context), look = blocked ? undefined : measure(path), pack = look && packs(path, look)
    const to = target(path, context), notes = [text('A cópia é conferida antes de apagar daqui, e dá para trazer de volta.'), ...(pack ? [text('São muitos arquivos, ou há programas entre eles: a pasta vai como um arquivo só (.tar.gz).')] : [text('No lugar fica um atalho: os programas continuam abrindo por aqui, com a velocidade da internet.')])]
    return { title: text('Levar {{name}} para o Drive', { name: basename(path) }), steps: [text('Copiar para o Google Drive'), text('Conferir a cópia'), text('Apagar daqui')], ...(blocked ? { blocked } : {}),
      commands: blocked ? [] : [pack ? `tar -czf - ${written({ file: basename(path), args: [] })} | rclone rcat ${written({ file: to + '.tar.gz', args: [] })}` : written({ file: 'rclone', args: [statSync(path).isDirectory() ? 'copy' : 'copyto', path, to] }), written({ file: 'rm', args: ['-r', path] })],
      effects: effectsOf(context, who, { notes, ...(look ? { diskBytes: -look.bytes } : {}) }) }
  },
  async run({ path }, _secrets, task, context) {
    const refused = refusal(path, context)
    if (refused) throw new OpError(refused.text, refused.params)
    const file = await need(), look = measure(path), pack = packs(path, look), folder = statSync(path).isDirectory()
    task.step(0, 'running')
    let to = target(path, context) + (pack ? '.tar.gz' : '')
    // The same place may have been taken before, and that copy is still good.
    if ((await run(file, ['lsf', to, '--max-depth', '1'], { timeout: 60_000 })).code === 0) to = target(path, context) + ' ' + new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-') + (pack ? '.tar.gz' : '')
    let sum: string | undefined
    if (pack) sum = await piped(task, ['tar', ['-C', dirname(path), '-czf', '-', '--', basename(path)]], [file, ['rcat', to, '--retries', '1']])
    else await follow(task, { file, args: [folder ? 'copy' : 'copyto', path, to, '--stats', '15s', '--stats-one-line', '--stats-log-level', 'NOTICE', ...(folder ? ['--create-empty-src-dirs'] : [])] })
    task.step(1, 'running')
    if (pack) { if (!(await run(file, ['md5sum', to], { timeout: 120_000 })).out.startsWith(sum + ' ')) throw new OpError('A cópia no Drive não é igual à daqui. Nada foi apagado.') }
    else await follow(task, folder ? { file, args: ['check', path, to, '--one-way'] } : { file, args: ['check', dirname(path), dirname(to), '--one-way', '--include', '/' + basename(path).replace(/[*?[\]{}\\]/g, '\\$&')] }).catch(() => { throw new OpError('A cópia no Drive não é igual à daqui. Nada foi apagado.') })
    const now = measure(path)
    if (now.files !== look.files || now.bytes !== look.bytes || now.newest !== look.newest) throw new OpError('Algo mudou aqui durante a cópia. Nada foi apagado: tente de novo.')
    task.step(2, 'running')
    await task.firm(async () => {
      save(context, [...movedOf(context).filter(item => item.path !== path), { path, remote: to.slice(REMOTE.length + 1), bytes: look.bytes, at: Date.now(), ...(sum ? { packed: sum } : {}) }])
      rmSync(path, { recursive: true, force: true })
      const drive = await mounted() ? mountPath() : undefined
      if (!pack && drive) symlinkSync(join(drive, to.slice(REMOTE.length + 1)), path)
      else writeFileSync(path + NOTE, `Está no Google Drive: ${to.slice(REMOTE.length + 1)}\nPara trazer de volta: Project OTG, Ajustes, Contas e Drive.\n`)
    })
  },
}
const packs = (path: string, { files, plain }: Look) => statSync(path).isDirectory() && (files > FEW || !plain)
const target = (path: string, { config }: HostContext) => [REMOTE + ':' + DRIVE_ROOT, DRIVE_FOLDERS.machines, String(config.id), relative(homeOf(), path)].join('/')

export const driveRecall: Operation<'drive.recall'> = {
  validate, limitMs: LIMIT,
  async plan({ path }, context, who) {
    const found = movedOf(context).find(item => item.path === path), disk = statfsSync(homeOf())
    const blocked = !found ? text('Isto não foi levado por aqui.') : !configured() ? text('O Google Drive não está conectado nesta máquina.') : disk.bavail * disk.bsize < found.bytes * 1.1 + 2 ** 30 ? text('Não há espaço nesta máquina para trazer de volta.') : undefined
    return { title: text('Trazer {{name}} de volta', { name: basename(path) }), steps: [text('Copiar do Google Drive'), text('Colocar no lugar')], ...(blocked ? { blocked } : {}), commands: found ? [written({ file: 'rclone', args: ['copy', REMOTE + ':' + found.remote, path] })] : [],
      effects: effectsOf(context, who, { notes: [text('A cópia do Drive continua lá.')], ...(found ? { diskBytes: found.bytes } : {}) }) }
  },
  async run({ path }, _secrets, task, context) {
    const found = movedOf(context).find(item => item.path === path), file = await need()
    if (!found) throw new OpError('Isto não foi levado por aqui.')
    const drive = mountPath(), link = (() => { try { return readlinkSync(path) } catch { return undefined } })()
    if (existsSync(path) && !(link && drive && inside(link, drive))) throw new OpError('Já existe outra coisa em {{path}}.', { path })
    const part = join(dirname(path), '.' + basename(path) + '.trazendo'), from = REMOTE + ':' + found.remote
    rmSync(part, { recursive: true, force: true })
    try {
      task.step(0, 'running')
      if (found.packed) {
        await follow(task, { file: 'mkdir', args: ['-p', part] })
        if (await piped(task, [file, ['cat', from]], ['tar', ['-xzf', '-', '-C', part]]) !== found.packed) throw new OpError('A cópia do Drive mudou desde que foi feita. Nada foi trocado aqui.')
      } else {
        const isFile = (await run(file, ['lsf', from, '--files-only', '--max-depth', '1'], { timeout: 60_000 })).out.trim() === basename(found.remote)
        await follow(task, { file, args: [isFile ? 'copyto' : 'copy', from, part, '--stats', '15s', '--stats-one-line', '--stats-log-level', 'NOTICE'] })
      }
      task.step(1, 'running')
      await task.firm(async () => {
        if (link) rmSync(path)
        renameSync(found.packed ? join(part, basename(path)) : part, path)
        rmSync(path + NOTE, { force: true })
        save(context, movedOf(context).filter(item => item.path !== path))
      })
    } finally { rmSync(part, { recursive: true, force: true }) }
  },
}
