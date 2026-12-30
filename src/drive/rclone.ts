import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { arch, homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { REMOTE, type DriveApp } from '../../shared/storage.ts'
import { HttpError } from '../common.ts'
import { OpError, run, which } from '../system/exec.ts'
import { present } from '../system/places.ts'
import { web } from '../tools/latest.ts'

/** The first one that keeps free space on the disk while the Drive is open as a folder. The one of some systems is older. */
const ENOUGH = [1, 65]
const UNIT = 'otg-drive.service', SECTION = /^\[(.+)\]\s*$/
const home = () => process.env.HOME || homedir()
export const homeOf = home

export async function version(file: string): Promise<number[]> { return (/v(\d+)\.(\d+)/.exec((await run(file, ['version'])).out) ?? []).slice(1).map(Number) }
/** The rclone of the system when it is new enough, or the one the OTG put beside the other tools. */
export async function program(): Promise<string | undefined> {
  for (const file of [join(home(), '.local/bin/rclone'), which('rclone')]) {
    if (!file || !existsSync(file)) continue
    const [major = 0, minor = 0] = await version(file)
    if (major > ENOUGH[0]! || (major === ENOUGH[0] && minor >= ENOUGH[1]!)) return file
  }
}
/** One file out of a zip, without needing a program for it. */
export function unzip(zip: Buffer, wanted: RegExp): Buffer | undefined {
  const end = zip.lastIndexOf(Buffer.from('504b0506', 'hex'))
  if (end < 0) return
  for (let at = zip.readUInt32LE(end + 16), left = zip.readUInt16LE(end + 10); left > 0; left--) {
    const [size, name, extra, note, local] = [zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)]
    if (wanted.test(zip.toString('utf8', at + 46, at + 46 + name))) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28), content = zip.subarray(start, start + size)
      return zip.readUInt16LE(at + 10) === 0 ? content : inflateRawSync(content)
    }
    at += 46 + name + extra + note
  }
}
/** From who publishes it, checked against the sums they publish, and only for this user. */
export async function install(signal: AbortSignal): Promise<string> {
  const kind = ({ x64: 'amd64', arm64: 'arm64', arm: 'arm-v7' } as Record<string, string>)[arch()], system = ({ linux: 'linux', android: 'linux', darwin: 'osx' } as Record<string, string>)[process.platform]
  if (!kind || !system) throw new OpError('Não sei instalar o rclone nesta máquina. Instale-o e tente de novo.')
  const base = 'https://downloads.rclone.org/', limit = AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)])
  const read = async (path: string) => { const answer = await web.fetch(base + path, limit).catch(() => undefined); if (!answer?.ok) throw new OpError('Não deu para baixar o rclone. Confira a internet desta máquina.'); return Buffer.from(await answer.arrayBuffer()) }
  const now = /v\d+\.\d+(\.\d+)?/.exec((await read('version.txt')).toString())?.[0]
  if (!now) throw new OpError('Não deu para baixar o rclone. Confira a internet desta máquina.')
  const name = `rclone-${now}-${system}-${kind}.zip`, [sums, zip] = await Promise.all([read(now + '/SHA256SUMS'), read(now + '/' + name)])
  const right = sums.toString().split('\n').map(line => line.trim().split(/\s+/)).find(([, file]) => file === name)?.[0]
  if (!right || createHash('sha256').update(zip).digest('hex') !== right) throw new OpError('O arquivo baixado não é o que foi publicado. Nada foi instalado.')
  const content = unzip(zip, /\/rclone$/), to = join(home(), '.local/bin/rclone')
  if (!content) throw new OpError('O arquivo baixado não é o que foi publicado. Nada foi instalado.')
  mkdirSync(dirname(to), { recursive: true }); writeFileSync(to + '.novo', content); chmodSync(to + '.novo', 0o755); renameSync(to + '.novo', to)
  return to
}

const settingsFile = () => process.env.RCLONE_CONFIG || join(process.env.XDG_CONFIG_HOME || join(home(), '.config'), 'rclone/rclone.conf')
type Section = { name: string; lines: string[] }
function sections(): Section[] {
  let text = ''
  try { text = readFileSync(settingsFile(), 'utf8') } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new HttpError(409, 'O OTG não pode ler a configuração do rclone desta máquina.') }
  if (/^\s*(#.*\n)*\s*RCLONE_ENCRYPT_V/m.test(text)) throw new HttpError(409, 'A configuração do rclone desta máquina tem senha, e o OTG não consegue escrever nela.')
  const found: Section[] = [{ name: '', lines: [] }]
  for (const line of text.split('\n')) { const name = SECTION.exec(line)?.[1]; if (name) found.push({ name, lines: [line] }); else found.at(-1)!.lines.push(line) }
  return found
}
/** The other accounts the person has in rclone are never touched. */
function write(list: Section[]) {
  const file = settingsFile(), text = list.map(({ lines }) => lines.join('\n').trimEnd()).filter(Boolean).join('\n\n') + '\n'
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); writeFileSync(file + '.otg', text, { mode: 0o600 }); renameSync(file + '.otg', file)
}
const field = ({ lines }: Section, name: string) => lines.map(line => line.split('=')).find(([key]) => key!.trim() === name)?.slice(1).join('=').trim() ?? ''
export const configured = () => { try { return sections().some(({ name }) => name === REMOTE) } catch { return false } }
/** The key only opens at this panel, which changes it for an access of one hour. Google never sees it, and nothing here opens the account by itself. */
export function remember(key: string, panel: string) {
  const token = JSON.stringify({ access_token: 'vencido', token_type: 'Bearer', refresh_token: key, expiry: '2020-01-01T00:00:00Z' })
  write([...sections().filter(({ name }) => name !== REMOTE), { name: REMOTE, lines: [`[${REMOTE}]`, 'type = drive', 'scope = drive', 'client_id = otg', 'client_secret = otg', 'token_url = ' + panel.replace(/\/+$/, '') + '/drive/token', 'stop_on_upload_limit = true', 'token = ' + token] }])
}
export function forget() { const all = sections(); if (all.some(({ name }) => name === REMOTE)) write(all.filter(({ name }) => name !== REMOTE)) }
/** Apps of Google the person already made for rclone. */
const ofGoogle = () => { try { return sections().filter(section => section.name !== REMOTE && field(section, 'type') === 'drive' && field(section, 'client_id') && field(section, 'client_secret')) } catch { return [] } }
export function apps(): DriveApp[] {
  const seen = new Set<string>()
  return ofGoogle().flatMap(section => { const id = field(section, 'client_id'); if (seen.has(id)) return []; seen.add(id); return [{ name: section.name, tail: id.slice(0, 12) }] })
}
export function appOf(name: unknown): { id: string; secret: string } {
  const found = ofGoogle().find(section => section.name === name)
  if (!found) throw new HttpError(404, 'Este app do Google não está mais no rclone desta máquina.')
  return { id: field(found, 'client_id'), secret: field(found, 'client_secret') }
}

const ctl = (...args: string[]) => run('systemctl', ['--user', ...args], { timeout: 60_000 })
/** Undefined: this system cannot show the Drive as a folder, and rclone is used by itself. */
export async function mountable(): Promise<boolean> {
  return process.platform === 'linux' && !process.env.TERMUX_VERSION && present('/dev/fuse') && Boolean(which('fusermount3') ?? which('fusermount')) && present('/run/systemd/system') && (await ctl('show', '--property=Version', '--value')).code === 0
}
const unitFile = () => join(process.env.XDG_CONFIG_HOME || join(home(), '.config'), 'systemd/user', UNIT)
export const mounted = async () => (await ctl('is-active', UNIT)).out.trim() === 'active'
/** Where the unit of now puts it. */
export function mountPath(): string | undefined { try { return /^# Pasta: (.+)$/m.exec(readFileSync(unitFile(), 'utf8'))?.[1] } catch { return undefined } }

/** cache: how much of what was read stays in this disk, so that an ISO opened twice comes once. */
export async function mount(file: string, cacheMb: number): Promise<string> {
  const empty = (path: string) => { try { return lstatSync(path).isDirectory() && !readdirSync(path).length } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' } }
  await ctl('stop', UNIT)
  const path = [mountPath(), join(home(), 'Drive'), join(home(), 'Drive do OTG')].find(item => item && empty(item))
  if (!path) throw new OpError('A pasta {{path}} já tem arquivos. Mude o nome dela e tente de novo.', { path: join(home(), 'Drive') })
  mkdirSync(path, { recursive: true }); mkdirSync(dirname(unitFile()), { recursive: true })
  const quoted = (text: string) => '"' + text.replaceAll('%', '%%').replaceAll('"', '\\"') + '"'
  writeFileSync(unitFile(), `# Escrito pelo Project OTG: o Google Drive como uma pasta desta máquina.
# Pasta: ${path}
[Unit]
Description=Google Drive do Project OTG
StartLimitIntervalSec=0

[Service]
Type=notify
ExecStart=${quoted(file)} mount ${REMOTE}: ${quoted(path)} --config ${quoted(settingsFile())} --vfs-cache-mode full --vfs-cache-max-size ${cacheMb}M --vfs-cache-min-free-space 2G --vfs-cache-max-age 72h --dir-cache-time 10m --poll-interval 30s --umask 077
Restart=on-failure
RestartSec=20
TimeoutStartSec=90

[Install]
WantedBy=default.target
`)
  await ctl('daemon-reload')
  const { code } = await ctl('enable', '--now', UNIT)
  if (code !== 0) throw new OpError('O Drive não abriu como pasta. Veja o motivo com: journalctl --user -u otg-drive')
  return path
}
export async function unmount() {
  if (!existsSync(unitFile())) return
  await ctl('disable', '--now', UNIT); rmSync(unitFile(), { force: true }); await ctl('daemon-reload')
}
