import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { HttpError, type Data } from '../common.ts'

/** Where Google answers. Only the tests change it. */
export const google = { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', revoke: 'https://oauth2.googleapis.com/revoke', api: 'https://www.googleapis.com' }
/** The whole Drive: the files the person already keeps there are the point of it. */
const SCOPE = 'https://www.googleapis.com/auth/drive'
/** The address of an app installed in a computer. Nothing answers in the browser of who signs in: the address of that page is pasted back. */
const BACK = 'http://127.0.0.1:53682/'
export const FOLDER = 'application/vnd.google-apps.folder'

export interface App { id: string; secret: string }
export interface Grant extends App { refresh: string }
/** The grant is over: only the person can give another. */
export class Refused extends HttpError { constructor() { super(409, 'O Google não aceita mais este acesso. Conecte o Google Drive de novo.', { drive: 'refused' }) } }

const OUT = 'O Google não respondeu. Tente de novo em um minuto.'
async function call(url: string, init: RequestInit = {}, timeout = 20_000): Promise<Response> {
  try { return await fetch(url, { ...init, signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(init.signal ? [init.signal] : [])]) }) } catch { throw new HttpError(502, OUT) }
}
async function exchange(fields: Record<string, string>): Promise<Data> {
  const answer = await call(google.token, { method: 'POST', body: new URLSearchParams(fields) }), data = await answer.json().catch(() => ({})) as Data
  if (answer.ok) return data
  if (data.error === 'invalid_grant') throw new Refused()
  if (data.error === 'invalid_client' || data.error === 'unauthorized_client') throw new HttpError(422, 'O Google não reconhece este app. Confira o ID e a chave secreta do cliente.')
  throw new HttpError(502, OUT)
}

/** The address to sign in, and what has to be kept until the answer comes back. */
export function invite({ id }: App) {
  const verifier = randomBytes(48).toString('base64url'), state = randomBytes(24).toString('base64url')
  const url = google.auth + '?' + new URLSearchParams({ client_id: id, redirect_uri: BACK, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })
  return { url, verifier, state }
}
/** The code inside what was pasted: the whole address of the page that did not open. */
export function codeOf(pasted: string, state: string): string {
  let query: URLSearchParams
  try { query = new URL(pasted.trim()).searchParams } catch { throw new HttpError(400, 'Cole o endereço inteiro da página que não abriu, começando com http://127.0.0.1.') }
  if (query.get('error')) throw new HttpError(422, 'O Google não liberou o acesso. Comece de novo e aceite o pedido.')
  if (query.get('state') !== state) throw new HttpError(422, 'Este endereço é de outra tentativa. Comece de novo.')
  const code = query.get('code')
  if (!code) throw new HttpError(400, 'Cole o endereço inteiro da página que não abriu, começando com http://127.0.0.1.')
  return code
}
export async function accept(app: App, code: string, verifier: string): Promise<string> {
  const data = await exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: BACK, client_id: app.id, client_secret: app.secret }).catch(error => {
    throw error instanceof Refused ? new HttpError(422, 'O Google não aceitou o código, que vale poucos minutos. Comece de novo.') : error
  })
  // Each permission has a box of its own on the page of Google, and may be left out.
  if (typeof data.scope === 'string' && !data.scope.split(' ').includes(SCOPE)) throw new HttpError(422, 'Faltou marcar a permissão do Google Drive na página do Google. Comece de novo.')
  if (typeof data.refresh_token !== 'string') throw new HttpError(502, OUT)
  return data.refresh_token
}
export const revoke = (refresh: string) => call(google.revoke, { method: 'POST', body: new URLSearchParams({ token: refresh }) }).then(() => {}, () => {})

/** The files of one Drive. An access lasts an hour and is asked again a little before. */
export function createDrive(grant: () => Grant | undefined) {
  let held: { refresh: string; token: string; until: number } | undefined, asking: Promise<{ token: string; until: number }> | undefined
  const folders = new Map<string, string>()

  async function access(): Promise<{ token: string; until: number }> {
    const now = grant()
    if (!now) throw new HttpError(409, 'O Google Drive não está conectado.')
    if (held?.refresh === now.refresh && held.until - Date.now() > 5 * 60_000) return held
    return asking ??= exchange({ grant_type: 'refresh_token', refresh_token: now.refresh, client_id: now.id, client_secret: now.secret }).then(data => {
      if (typeof data.access_token !== 'string') throw new HttpError(502, OUT)
      return held = { refresh: now.refresh, token: data.access_token, until: Date.now() + (Number(data.expires_in) || 3600) * 1000 }
    }).finally(() => { asking = undefined })
  }
  async function ask(url: string, init: RequestInit = {}, timeout?: number): Promise<Response> {
    const { token } = await access(), answer = await call(url, { ...init, headers: { ...init.headers as Record<string, string>, Authorization: 'Bearer ' + token } }, timeout)
    if (answer.ok || answer.status === 308) return answer
    const reason = String(((await answer.json().catch(() => ({}))) as Data).error?.errors?.[0]?.reason ?? '')
    if (answer.status === 401) { held = undefined; throw new HttpError(502, OUT) }
    if (reason === 'storageQuotaExceeded') throw new HttpError(507, 'O Google Drive está cheio.')
    if (reason === 'accessNotConfigured' || reason === 'SERVICE_DISABLED') throw new HttpError(422, 'Ative a API do Google Drive no projeto deste app, no console do Google, e tente de novo.')
    throw answer.status === 404 ? new HttpError(404, 'Isto não está mais no Google Drive.') : new HttpError(502, OUT)
  }
  const get = async (path: string, query: Record<string, string>) => (await ask(google.api + path + '?' + new URLSearchParams(query))).json() as Promise<Data>
  const quoted = (text: string) => "'" + text.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'"
  const FIELDS = 'id,name,mimeType,size,modifiedTime,webViewLink,md5Checksum'
  const find = async (parent: string, name: string, folder?: boolean): Promise<Data | undefined> => (await get('/drive/v3/files', {
    q: `${quoted(parent)} in parents and name = ${quoted(name)} and trashed = false` + (folder ? ` and mimeType = '${FOLDER}'` : ''), fields: `files(${FIELDS})`, pageSize: '1', orderBy: 'createdTime' })).files?.[0]

  /** The id of a folder, by its path from the root of the Drive. */
  async function folder(path: string[], make = false): Promise<string> {
    let at = 'root', walked = ''
    for (const name of path) {
      walked += '/' + name
      const known = folders.get(walked)
      if (known) { at = known; continue }
      const found = await find(at, name, true) ?? (make ? await (await ask(google.api + '/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [at] }) })).json() as Data : undefined)
      if (!found) throw new HttpError(404, 'Isto não está mais no Google Drive.')
      folders.set(walked, at = found.id)
    }
    return at
  }
  const forget = <T>(work: () => Promise<T>) => work().catch(error => { if (error instanceof HttpError && error.status === 404 && folders.size) { folders.clear(); return work() } throw error })

  return {
    access,
    async about(): Promise<{ account: string; used: number | null; total: number | null }> {
      const { user, storageQuota: quota } = await get('/drive/v3/about', { fields: 'user(emailAddress),storageQuota(limit,usage)' })
      return { account: String(user?.emailAddress ?? ''), used: Number(quota?.usage) || 0, total: Number(quota?.limit) || null }
    },
    folder: (path: string[]) => forget(() => folder(path, true)),
    list: (path: string[], limit = 200) => forget(async () => {
      const { files = [], nextPageToken } = await get('/drive/v3/files', { q: `${quoted(await folder(path))} in parents and trashed = false`, fields: `nextPageToken,files(${FIELDS})`, pageSize: String(limit), orderBy: 'folder,name_natural' })
      return { items: files as Data[], more: Boolean(nextPageToken) }
    }),
    /** One file, by its path. Undefined when there is none, or when it is a folder. */
    async file(path: string[]): Promise<Data | undefined> {
      try { const found = await forget(async () => find(await folder(path.slice(0, -1)), path.at(-1)!)); return found?.mimeType === FOLDER ? undefined : found } catch (error) { if (error instanceof HttpError && error.status === 404) return; throw error }
    },
    /** The bytes, as Google sends them. */
    async read(id: string, range: string | undefined, signal: AbortSignal | undefined): Promise<Response> {
      const { token } = await access()
      try { return await fetch(google.api + '/drive/v3/files/' + encodeURIComponent(id) + '?alt=media', { headers: { Authorization: 'Bearer ' + token, ...(range ? { Range: range } : {}) }, signal }) } catch { throw new HttpError(502, OUT) }
    },
    /** Sends a file of this disk, and only says that it is there after Google tells the same size. */
    async send(path: string[], file: string): Promise<void> {
      const bytes = statSync(file).size, parent = await this.folder(path.slice(0, -1))
      const open = await ask(google.api + '/upload/drive/v3/files?uploadType=resumable&fields=id,size', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Length': String(bytes) }, body: JSON.stringify({ name: path.at(-1), parents: [parent] }) })
      const to = open.headers.get('location')
      if (!to) throw new HttpError(502, OUT)
      const done = await (await ask(to, { method: 'PUT', headers: { 'Content-Length': String(bytes) }, body: createReadStream(file) as unknown as BodyInit, duplex: 'half' } as RequestInit, 60 * 60_000)).json() as Data
      if (Number(done.size) !== bytes) throw new HttpError(502, 'A cópia chegou incompleta ao Google Drive.')
    },
    trash: async (id: string) => { await ask(google.api + '/drive/v3/files/' + encodeURIComponent(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}' }) },
    /** Of another account now. */
    clear() { held = undefined; folders.clear() },
  }
}
export type Drive = ReturnType<typeof createDrive>
