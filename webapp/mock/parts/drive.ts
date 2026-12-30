// O Google Drive: um acesso no painel, o que cada máquina tem dele, os arquivos e o que saiu do disco.
import type { Text } from '../../../shared/contract'
import { DRIVE_FOLDERS, DRIVE_ROOT, type DriveFile, type DriveMachine, type HostDrive, type StorageReport } from '../../../shared/storage'
import { Fail, isOld, world, type Part, type Pc } from '../core'
import type { Row } from '../data'

const MB = 1024 ** 2, GB = 1024 ** 3, DAY = 86_400_000, HOME = '/home/demo'
const text = (text: string, params?: Text['params']): Text => params ? { text, params } : { text }
let grant: StorageReport['drive'], app: StorageReport['app'], open = false, waiting = false
const folder = (name: string): DriveFile => ({ id: 'dr-' + name, name, folder: true, bytes: null, at: Date.now() - DAY, link: 'https://drive.google.com/drive/folders/' + encodeURIComponent(name) })
const file = (name: string, bytes: number): DriveFile => ({ id: 'df-' + name, name, folder: false, bytes, at: Date.now() - DAY, link: 'https://drive.google.com/file/d/' + encodeURIComponent(name) })
const tree = (): Record<string, DriveFile[]> => ({
  '': [folder(DRIVE_ROOT), folder('Jogos'), file('Contrato.pdf', 2.4 * MB)], Jogos: [file('Aventura (Brasil).iso', 4.1 * GB), file('Corrida.gba', 16 * MB)],
  [DRIVE_ROOT]: Object.values(DRIVE_FOLDERS).map(folder), [DRIVE_ROOT + '/' + DRIVE_FOLDERS.backups]: [folder('Painel'), folder('casa')],
  [DRIVE_ROOT + '/' + DRIVE_FOLDERS.releases]: [file('launcher-2.1.0.apk', 48 * MB), file('launcher-2.1.0.exe', 91 * MB)],
})
/** O que a máquina diz do Drive nela. */
const stateOf = (pc: Pc): { state: HostDrive['state']; why?: Text; seen?: number } => pc.data.drive ??= { state: 'off' }
const room = (pc: Pc): { items: Row[]; moved: Row[] } => pc.data.driveRoom ??= { items: [{ path: HOME + '/imagens/captura.iso', bytes: 6.2 * GB }, { path: HOME + '/dev/antigo', bytes: 1.4 * GB }], moved: [] }
const apps = (pc: Pc) => pc.id === 'casa' ? [{ name: 'meu-drive', tail: '203948572610' }] : []
const host = (pc: Pc): HostDrive => { const { state, why } = stateOf(pc); return { state, ...(why ? { why } : {}), ...(state === 'ready' ? { path: HOME + '/Drive', backupAt: Date.now() - DAY / 4 } : {}), apps: apps(pc) } }
function machine(pc: Pc): DriveMachine {
  if (!pc.online) return { id: pc.id, state: 'away' }
  if (isOld(pc)) return { id: pc.id, state: 'old' }
  const { state, why, seen } = stateOf(pc), list = apps(pc)
  return { id: pc.id, state: state === 'off' ? 'preparing' : state, ...(why ? { why } : {}), ...(state === 'ready' ? { path: HOME + '/Drive' } : {}), ...(seen ? { seenAt: seen } : {}), ...(list.length ? { apps: list } : {}) }
}
const report = (): Row => ({
  ...(grant ? { drive: grant, backup: { at: Date.now() - DAY / 3 } } : {}), ...(app ? { app } : {}), public: open, machines: [...world.pcs.values()].map(machine),
} satisfies StorageReport)
const each = (work: (pc: Pc) => void) => { for (const pc of world.pcs.values()) if (pc.online && !isOld(pc)) work(pc) }
const connect = () => { grant = { state: 'ok', account: 'ana@exemplo.com', since: Date.now(), used: 212 * GB, total: 2048 * GB, link: 'https://drive.google.com/drive/folders/otg' }; app = { tail: '203948572610' }; each(pc => { pc.data.drive = { state: 'ready', seen: Date.now() - 60_000 } }) }

export const drive: Part = {
  relay: {
    'GET storage': report,
    'GET storage/files': ({ url }) => {
      if (!grant) throw new Fail(409, 'O Google Drive não está conectado.')
      const path = url.searchParams.get('path') ?? '', base = DRIVE_ROOT + '/' + DRIVE_FOLDERS.releases
      return { path, items: tree()[path] ?? [], ...(open && path === base ? { address: 'https://painel.exemplo.com/baixar/' } : {}) }
    },
    'POST storage/begin': ({ body }) => {
      if (body.id !== undefined && !String(body.id).endsWith('.apps.googleusercontent.com')) throw new Fail(400, 'O ID do cliente termina em .apps.googleusercontent.com.')
      waiting = true
      return { url: 'https://exemplo.com/entrar-no-google' }
    },
    'POST storage/finish': ({ body }) => {
      if (!waiting) throw new Fail(409, 'O prazo para entrar na conta passou. Comece de novo.')
      if (!String(body.answer).includes('code=')) throw new Fail(400, 'Cole o endereço inteiro da página que não abriu, começando com http://127.0.0.1.')
      waiting = false; connect()
      return report()
    },
    'PATCH storage': ({ body }) => { open = body.enabled === true; return report() },
    'POST storage/machines': ({ body }) => { const pc = world.pcs.get(String(body.machine)); if (!pc?.online) throw new Fail(404, 'Máquina indisponível.'); pc.data.drive = { state: 'ready', seen: Date.now() }; return report() },
    'DELETE storage': () => { grant = undefined; open = false; each(pc => { pc.data.drive = { state: 'off' } }); return report() },
  },
  host: {
    'GET storage': ({ pc }) => ({ ...host(pc) }),
    'POST storage': ({ pc, body }) => {
      if (body.action === 'space') return room(pc)
      if (body.action === 'use' || body.action === 'forget') { pc.data.drive = { state: body.action === 'use' ? 'ready' : 'off' }; return { ...host(pc) } }
      throw new Fail(404, 'Operação desconhecida.')
    },
  },
  control: {
    // {on, refused, pc, state, why}: o Drive já conectado, recusado pelo Google, ou com uma máquina em outro estado.
    drive: (body, pc) => { if (body.on) connect(); if (body.refused && grant) grant = { ...grant, state: 'refused' }; if (body.state) pc.data.drive = { state: body.state, ...(body.why ? { why: text(body.why) } : {}) } },
  },
  reset() { grant = undefined; app = undefined; open = false; waiting = false },
}
/** A prévia de levar e de trazer, como a máquina a escreve. */
export function drivePlan(pc: Pc, op: string, params: Row): Row | undefined {
  if (op !== 'drive.offload' && op !== 'drive.recall') return
  const path = String(params.path), name = path.split('/').at(-1)!, remote = 'otg:' + [DRIVE_ROOT, DRIVE_FOLDERS.machines, pc.id, path.replace(HOME + '/', '')].join('/'), size = [...room(pc).items, ...room(pc).moved].find(item => item.path === path)?.bytes ?? 0
  return op === 'drive.offload'
    ? { title: text('Levar {{name}} para o Drive', { name }), steps: [text('Copiar para o Google Drive'), text('Conferir a cópia'), text('Apagar daqui')], commands: [`rclone copyto ${path} '${remote}'`, 'rm -r ' + path], effects: { notes: [text('A cópia é conferida antes de apagar daqui, e dá para trazer de volta.')], diskBytes: -size } }
    : { title: text('Trazer {{name}} de volta', { name }), steps: [text('Copiar do Google Drive'), text('Colocar no lugar')], commands: [`rclone copy '${remote}' ${path}`], effects: { notes: [text('A cópia do Drive continua lá.')], diskBytes: size } }
}
export function driveEffect(pc: Pc, op: string, params: Row) {
  const { items, moved } = room(pc), [from, to] = op === 'drive.offload' ? [items, moved] : op === 'drive.recall' ? [moved, items] : []
  const at = from?.findIndex(item => item.path === params.path) ?? -1
  if (from && at >= 0) to!.push({ ...from.splice(at, 1)[0], at: Date.now() })
}
