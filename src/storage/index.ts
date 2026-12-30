import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Text } from '../../shared/contract.ts'
import { DRIVE_FOLDERS, DRIVE_ROOT, type DriveMachine, type DriveState, type HostDrive, type StorageReport } from '../../shared/storage.ts'
import { digest, HttpError, object, reply, string, type Data, type Reply, type Request } from '../common.ts'
import type { RelayCall, RelayContext, RelayModule } from '../relay-modules.ts'
import { accept, codeOf, createDrive, FOLDER, invite, Refused, revoke, type App, type Drive, type Grant } from './google.ts'

/** What stays in the Postgres. sealed only opens with the key of the vault, and the key of each machine is only known by its hash. */
interface Kept {
  app?: { sealed: string; tail: string }; grant?: { sealed: string; account: string; since: number; state: DriveState }
  public?: boolean; machines?: Record<string, { hash: string; seen?: number }>; backup?: { name: string; at: number }
}
const NAME = 'drive', NO_DATABASE = 'O acesso ao Google Drive fica no Postgres. Configure o banco do painel para usar isto.', OUT = 'O banco do painel está fora do ar. Tente de novo em um minuto.'
const HOUR = 3_600_000, COPIES = 14, SIGN_IN_MS = 15 * 60_000
/** Where the panel leaves a dump per day. Only the tests change it. */
export const dumps = { folder: '/backups' }
const say = (text: string, params?: Text['params']): Text => params ? { text, params } : { text }
const textOf = (error: unknown): Text => say(error instanceof HttpError ? error.message : 'O Google não respondeu. Tente de novo em um minuto.')
/** A path of the Drive, piece by piece. */
function pathOf(value: unknown): string[] {
  const parts = String(value ?? '').split('/').filter(Boolean)
  if (parts.length > 24 || parts.some(part => part.length > 255 || part === '.' || part === '..' || /[\0-\x1f]/.test(part))) throw new HttpError(400, 'Pasta inválida.')
  return parts
}

/**
 * One Google Drive for every machine of the panel. The person signs in once, and the access stays in the vault here. A machine only has a key of
 * its own, which this relay changes for an access of one hour: taking it away from a machine, or from all, takes effect without touching them.
 */
export function storageModule(context: RelayContext): RelayModule & StorageService {
  const { secrets, services, tellAdmins } = context, bound = [NAME]
  let waiting: { app: App; verifier: string; state: string; until: number } | undefined, space: { used: number | null; total: number | null; at: number } | undefined, link = '', stopped: Text | undefined
  const told = new Map<string, HostDrive & { at: number }>(), tries = new Map<string, number>()
  const book = () => { const { kept } = services; if (!kept) throw new HttpError(422, NO_DATABASE); if (!kept.ready()) throw new HttpError(503, OUT); return kept }
  const now = (): Kept => book().get<Kept>(NAME) ?? {}
  const change = (work: (kept: Kept) => Kept) => book().change<Kept>(NAME, kept => work(kept ?? {}))
  const open = <T>(sealed: string): T => JSON.parse(secrets.open('cloud', sealed, bound))
  const seal = (value: object) => secrets.seal('cloud', JSON.stringify(value), bound)
  const drive: Drive = createDrive(() => { const { grant } = now(); return grant && open<Grant>(grant.sealed) })

  /** Whether Google still takes the access is noted once, and told once. */
  async function noted<T>(work: () => Promise<T>): Promise<T> {
    const mark = async (state: DriveState) => { const { grant } = now(); if (!grant || grant.state === state) return; await change(kept => kept.grant ? { ...kept, grant: { ...kept.grant, state } } : kept)
      if (state === 'refused') tellAdmins({ title: say('O Google Drive desconectou'), body: say('As máquinas não alcançam mais os arquivos de lá. Conecte de novo em Ajustes, Contas e Drive.'), hash: '#/ajustes/contas' }) }
    try { const answer = await work(); await mark('ok'); return answer } catch (error) { if (error instanceof Refused) await mark('refused').catch(() => {}); throw error }
  }

  // ---------- the machines ----------

  /** Asks a machine to use the Drive, with a new key of its own. */
  async function give(machine: string, who: Parameters<RelayContext['ask']>[1]) {
    const key = randomBytes(32).toString('base64url'), before = now().machines?.[machine]
    // Written before: the machine tries the key at once.
    await change(kept => ({ ...kept, machines: { ...kept.machines, [machine]: { hash: digest(key) } } }))
    const answer = await context.ask(machine, who, { method: 'POST', path: 'storage', body: { action: 'use', key } }).catch((error): Reply => ({ status: 502, body: { error: textOf(error).text } }))
    // Refused, or busy with the one it had.
    if (answer.status !== 202) await change(kept => { const { [machine]: _new, ...others } = kept.machines ?? {}; return { ...kept, machines: before ? { ...others, [machine]: before } : others } })
    hear(machine, answer)
  }
  function hear(machine: string, { status, body }: Reply) {
    if (status === 200 || status === 202) told.set(machine, { ...body as HostDrive, at: Date.now() })
    // The machine has this version and said why not, such as the lock of its owner.
    else if (status === 403 || status === 409) told.set(machine, { state: 'failed', why: say(String(body.error)), apps: told.get(machine)?.apps ?? [], at: Date.now() })
  }
  const look = async (machine: string, who: Parameters<RelayContext['ask']>[1]) => hear(machine, await context.ask(machine, who, { method: 'GET', path: 'storage' }))
  const online = () => context.machines.list().filter(({ id }) => { const state = context.told(id); return state?.state === 'online' && state.protocol >= 3 }).map(({ id }) => id)
  /** A machine that arrives, or that did not manage before, is set up without anybody asking. */
  async function care(machine: string) {
    if (!services.kept?.ready()) return
    const { grant, machines = {} } = now()
    const who = context.system(machine)
    await look(machine, who)
    // It was away when the Drive was disconnected.
    if (!grant) { if (['ready', 'failed'].includes(told.get(machine)?.state ?? '')) await context.ask(machine, who, { method: 'POST', path: 'storage', body: { action: 'forget' } }); return }
    if (!machines[machine] || told.get(machine)?.state === 'off') await give(machine, who)
  }
  const quietly = (machine: string) => {
    if (Date.now() - (tries.get(machine) ?? 0) < 60_000) return
    tries.set(machine, Date.now())
    void care(machine).catch(() => { /* Away or older: it is asked again when it comes back. */ })
  }
  const withAll = async (call: RelayCall, work: (machine: string, who: Parameters<RelayContext['ask']>[1]) => Promise<unknown>) => {
    await Promise.allSettled(online().map(async machine => { const who = context.principal(call.token, machine); if (who?.can.includes('machines.manage')) await work(machine, who) }))
  }

  // ---------- the copy of the panel ----------

  async function copyPanel() {
    if (!services.kept?.ready()) return
    const { grant, backup } = now()
    if (!grant || grant.state !== 'ok' || !existsSync(dumps.folder)) return
    try {
      const name = readdirSync(dumps.folder).filter(file => /^otg-\d{4}-\d{2}-\d{2}\.dump$/.test(file)).sort().at(-1)
      if (!name || name === backup?.name || Date.now() - statSync(join(dumps.folder, name)).mtimeMs < 5000) return
      const place = [DRIVE_ROOT, DRIVE_FOLDERS.backups, 'Painel']
      await noted(() => drive.send([...place, name], join(dumps.folder, name)))
      await change(kept => ({ ...kept, backup: { name, at: Date.now() } }))
      stopped = undefined
      const old = (await drive.list(place)).items.filter(item => /^otg-\d{4}-\d{2}-\d{2}\.dump$/.test(item.name)).sort((a, b) => b.name.localeCompare(a.name)).slice(COPIES)
      for (const item of old) await drive.trash(item.id)
    } catch (error) { stopped = (error as NodeJS.ErrnoException).code === 'EACCES' ? say('O painel não pode ler as próprias cópias. Atualize o painel com o instalador da versão nova.') : textOf(error) }
  }

  // ---------- what the screen reads ----------

  async function report(call: RelayCall): Promise<StorageReport> {
    const kept = now(), { grant } = kept
    if (grant && (!space || Date.now() - space.at > 60_000)) await noted(async () => {
      const [{ used, total }, id] = await Promise.all([drive.about(), drive.folder([DRIVE_ROOT])])
      space = { used, total, at: Date.now() }; link = 'https://drive.google.com/drive/folders/' + encodeURIComponent(id)
    }).catch(() => {})
    await withAll(call, async (machine, who) => { if (Date.now() - (told.get(machine)?.at ?? 0) > 3000) await look(machine, who) })
    const after = now()
    return {
      ...(after.grant ? { drive: { state: after.grant.state, account: after.grant.account, since: after.grant.since, used: space?.used ?? null, total: space?.total ?? null, link: link || 'https://drive.google.com/' } } : {}),
      ...(kept.app ? { app: { tail: kept.app.tail } } : {}), public: kept.public === true, machines: context.machines.list().map(({ id }) => stateOf(id, after)),
      ...(after.backup || stopped ? { backup: { ...(after.backup ? { at: after.backup.at } : {}), ...(stopped ? { why: stopped } : {}) } } : {}),
    }
  }
  function stateOf(id: string, { machines = {} }: Kept): DriveMachine {
    const said = told.get(id), state = context.told(id), seen = machines[id]?.seen, more = { ...(seen ? { seenAt: seen } : {}), ...(said?.apps.length ? { apps: said.apps } : {}) }
    if (state?.state !== 'online') return { id, state: 'away', ...more }
    if (!said) return { id, state: 'old' }
    return { id, state: said.state === 'off' ? 'preparing' : said.state, ...(said.why ? { why: said.why } : {}), ...(said.path ? { path: said.path } : {}), ...more }
  }

  async function appFor(call: RelayCall): Promise<App> {
    const { from, name, id, secret } = object(call.body), kept = now().app
    if (from !== undefined) {
      const machine = string(from, 'Máquina', 128), who = context.principal(call.token, machine)
      if (!who) throw new HttpError(404, 'Máquina indisponível.')
      const answer = await context.ask(machine, who, { method: 'POST', path: 'storage', body: { action: 'app', name: string(name, 'Nome', 128) } })
      if (answer.status !== 200) throw new HttpError(answer.status, String(answer.body.error ?? 'Máquina indisponível.'))
      return { id: string(answer.body.id, 'ID do cliente', 256), secret: string(answer.body.secret, 'Chave secreta do cliente', 256) }
    }
    if (id === undefined && kept) return open<App>(kept.sealed)
    const app = { id: string(id, 'ID do cliente', 256).trim(), secret: string(secret, 'Chave secreta do cliente', 256).trim() }
    if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(app.id)) throw new HttpError(400, 'O ID do cliente termina em .apps.googleusercontent.com.')
    return app
  }

  const listening = context.onPoll((machine, fresh) => { if (fresh) { told.delete(machine); tries.delete(machine) } if (fresh || !told.has(machine)) quietly(machine) })
  let hourly: NodeJS.Timeout | undefined
  return {
    routes: {
      'GET storage': async call => reply(await report(call) as unknown as Data),
      'GET storage/files': async ({ query, origin }) => {
        const path = pathOf(query?.path), { items, more } = await noted(() => drive.list(path)), base = [DRIVE_ROOT, DRIVE_FOLDERS.releases]
        const open = now().public && base.every((part, index) => path[index] === part)
        return reply({ path: path.join('/'), ...(more ? { cut: true } : {}), ...(open && origin ? { address: origin + '/baixar/' + path.slice(2).map(part => encodeURIComponent(part) + '/').join('') } : {}),
          items: items.map(item => ({ id: item.id, name: item.name, folder: item.mimeType === FOLDER, bytes: item.size === undefined ? null : Number(item.size), at: Date.parse(item.modifiedTime) || 0, link: String(item.webViewLink ?? '') })) })
      },
      'POST storage/begin': async call => {
        book(); secrets.ready('cloud')
        const app = await appFor(call), { url, verifier, state } = invite(app)
        waiting = { app, verifier, state, until: Date.now() + SIGN_IN_MS }
        return reply({ url })
      },
      'POST storage/finish': async call => {
        const held = waiting
        if (!held || held.until < Date.now()) throw new HttpError(409, 'O prazo para entrar na conta passou. Comece de novo.')
        const refresh = await accept(held.app, codeOf(string(object(call.body).answer, 'Endereço', 4096), held.state), held.verifier)
        // Tried before it is kept: with the API of the Drive off, for example, nothing would work.
        const { account } = await createDrive(() => ({ ...held.app, refresh })).about()
        await change(kept => ({ ...kept, app: { sealed: seal(held.app), tail: held.app.id.slice(0, 12) }, grant: { sealed: seal({ ...held.app, refresh }), account, since: Date.now(), state: 'ok' }, machines: kept.grant?.account === account ? kept.machines : {} }))
        waiting = undefined; drive.clear(); space = undefined; stopped = undefined
        await noted(async () => { for (const name of Object.values(DRIVE_FOLDERS)) await drive.folder([DRIVE_ROOT, name]) })
        await withAll(call, give)
        void copyPanel()
        return reply(await report(call) as unknown as Data)
      },
      'PATCH storage': async call => {
        const { enabled } = object(call.body)
        if (typeof enabled !== 'boolean') throw new HttpError(400, 'Valor inválido.')
        await change(kept => ({ ...kept, public: enabled }))
        return reply(await report(call) as unknown as Data)
      },
      'POST storage/machines': async call => {
        const machine = string(object(call.body).machine, 'Máquina', 128), who = context.principal(call.token, machine)
        if (!who?.can.includes('machines.manage')) throw new HttpError(404, 'Máquina indisponível.')
        if (!now().grant) throw new HttpError(409, 'O Google Drive não está conectado.')
        await give(machine, who)
        return reply(await report(call) as unknown as Data)
      },
      'DELETE storage': async call => {
        const { grant } = now()
        await withAll(call, (machine, who) => context.ask(machine, who, { method: 'POST', path: 'storage', body: { action: 'forget' } }))
        await change(({ app }) => app ? { app } : {})
        if (grant) await revoke(open<Grant>(grant.sealed).refresh)
        drive.clear(); told.clear(); space = undefined
        return reply(await report(call) as unknown as Data)
      },
    },
    async handle(request) {
      if (request.path === '/drive/token') return exchangeKey(request)
      return hand(request)
    },
    open() { hourly ??= setInterval(() => { void copyPanel(); for (const machine of online()) quietly(machine) }, HOUR).unref(); setTimeout(() => void copyPanel(), 60_000).unref(); return Promise.resolve() },
    close() { listening(); clearInterval(hourly) },
  }

  /** What rclone asks when its hour is over. It speaks the language of OAuth, so it needs to know nothing about the OTG. */
  async function exchangeKey({ method, body }: Request): Promise<Reply> {
    const refused = { status: 400, body: { error: 'invalid_grant' } }
    if (method !== 'POST' || typeof body?.refresh_token !== 'string') return refused
    const hash = digest(body.refresh_token), found = Object.entries(now().machines ?? {}).find(([, item]) => item.hash === hash)
    if (!found || !now().grant || !context.machines.list().some(({ id }) => id === found[0])) return refused
    const { token, until } = await noted(() => drive.access())
    if (Date.now() - (found[1].seen ?? 0) > 10 * 60_000) await change(kept => kept.machines?.[found[0]] ? { ...kept, machines: { ...kept.machines, [found[0]]: { ...kept.machines[found[0]], seen: Date.now() } } } : kept)
    return reply({ access_token: token, token_type: 'Bearer', expires_in: Math.max(60, Math.floor((until - Date.now()) / 1000) - 60) })
  }
  /** GET /baixar/<path>: a file of the folder of releases, for anybody, and only while the owner leaves it public. */
  async function hand({ method, path, signal, range }: Request): Promise<Reply> {
    const none = new HttpError(404, 'Arquivo não encontrado.')
    if (method !== 'GET' || !services.kept?.ready() || !now().public || !now().grant) throw none
    let parts: string[]
    try { parts = path.slice('/baixar/'.length).split('/').map(decodeURIComponent) } catch { throw none }
    if (!parts.length || parts.some(part => !part || part.startsWith('.') || part.includes('/'))) throw none
    const found = await noted(() => drive.file([DRIVE_ROOT, DRIVE_FOLDERS.releases, ...pathOf(parts.join('/'))]))
    // A document of Google has no bytes of its own.
    if (!found || found.size === undefined) throw none
    const answer = await drive.read(found.id, range && /^bytes=\d*-\d*$/.test(range) ? range : undefined, signal)
    if (![200, 206, 416].includes(answer.status)) throw new HttpError(502, 'O Google não respondeu. Tente de novo em um minuto.')
    const kept = ['content-length', 'content-range'].flatMap(name => { const value = answer.headers.get(name); return value ? [[name, value]] : [] })
    return { status: answer.status, body: {}, file: { headers: { ...Object.fromEntries(kept), 'Accept-Ranges': 'bytes', 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=300',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(found.name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase()), ...(found.md5Checksum ? { ETag: '"' + found.md5Checksum + '"' } : {}) }, content: answer.body } }
  }
}
export interface StorageService { handle(request: Request): Promise<Reply> }
/** The addresses that are neither of the console nor of a machine. */
export const isStorage = (path: string) => path === '/drive/token' || path.startsWith('/baixar/')
