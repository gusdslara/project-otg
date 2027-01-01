import { isServer } from '../../shared/forge.ts'
import { HttpError, type Data } from '../common.ts'
import { mask } from '../kanban/text.ts'
import { run, which } from '../system/exec.ts'

/** What goes out to a GitLab; the tests change it. */
export const net = { fetch: (url: string, init: RequestInit): Promise<Response> => fetch(url, init) }
const KEEP_MS = 60_000, HOPS = 3
const kept = new Map<string, { token: string; until: number }>()
export const forgetTokens = () => kept.clear()

/**
 * The token glab has for a server, asked the way git asks. It renews by itself the one of a sign-in by link. It stays only in memory, and only
 * the server it belongs to receives it.
 */
export async function tokenOf(host: string): Promise<string | undefined> {
  const saved = kept.get(host)
  if (saved && saved.until > Date.now()) return saved.token
  kept.delete(host)
  if (!isServer(host)) return
  const { code, out } = await run('glab', ['auth', 'git-credential', 'get'], { input: 'protocol=https\nhost=' + host + '\n\n', timeout: 20_000, env: { GLAB_SEND_TELEMETRY: 'false', GLAB_CHECK_UPDATE: 'false' } })
  const token = code === 0 ? /^password=(.+)$/m.exec(out)?.[1]?.trim() : undefined
  if (token) kept.set(host, { token, until: Date.now() + KEEP_MS })
  return token
}

/** answer: what the server said, or 0 when it did not get to say. */
export class GitlabError extends HttpError {
  answer: number
  constructor(status: number, message: string, answer = 0) { super(status, message); this.answer = answer }
}
const CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|ALTNAME/

/** What the server wrote, in one line and without anything that looks like a secret. */
function detailOf(body: unknown, token: string): string {
  const said = (body as Data | undefined)?.message ?? (body as Data | undefined)?.error_description ?? (body as Data | undefined)?.error
  const text = typeof said === 'string' ? said : said && typeof said === 'object' ? Object.entries(said).map(([name, why]) => name + ' ' + (Array.isArray(why) ? why.join(', ') : String(why))).join('; ') : ''
  return mask(text, [token]).replace(/\s+/g, ' ').trim().slice(0, 300)
}
function refused(host: string, status: number, body: unknown, token: string): GitlabError {
  const detail = detailOf(body, token)
  // Not a 401: the console and the apps would take it as their own login that ended.
  if (status === 401) return new GitlabError(409, `O acesso desta máquina a ${host} venceu ou foi retirado. Entre de novo em Ajustes, Contas e Drive.`, status)
  if (status === 403 && /scope/i.test(detail + String((body as Data | undefined)?.error ?? ''))) return new GitlabError(403, `O token desta máquina em ${host} não tem o escopo api. Entre de novo com um token que tenha.`, status)
  if (status === 403) return new GitlabError(403, 'A conta desta máquina não tem permissão para isto no GitLab.', status)
  if (status === 404) return new GitlabError(404, 'O GitLab não encontrou este projeto com a conta da máquina.', status)
  if (status === 429) return new GitlabError(503, 'O GitLab recebeu pedidos demais desta máquina. Tente de novo em alguns minutos.', status)
  return new GitlabError(status === 409 ? 409 : 502, detail ? 'O GitLab recusou a operação: ' + detail : 'O GitLab recusou a operação.', status)
}

export interface Asked { method?: 'GET' | 'POST' | 'PUT'; body?: Data; /** In place of the account of the machine. */ token?: string; timeoutMs?: number }
/** One call to the REST API. The token goes in the header, only over https and only to this server: a redirect to another one is refused before anything is sent. */
export async function ask(host: string, path: string, { method = 'GET', body, token: given, timeoutMs = 20_000 }: Asked = {}): Promise<{ data: any; next?: string }> {
  if (!isServer(host)) throw new GitlabError(400, 'Servidor do GitLab inválido.')
  if (!given && !which('glab')) throw new GitlabError(503, 'Instale o GitLab CLI (glab) nesta máquina para usar o GitLab.')
  const once = async (token: string) => {
    let url = new URL('https://' + host + '/api/v4/' + path)
    for (let hop = 0; ; hop++) {
      let answer: Response
      try {
        answer = await net.fetch(url.href, {
          method, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), ...(body ? { body: JSON.stringify(body) } : {}),
          headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'User-Agent': 'project-otg', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        })
      } catch (error) {
        const cause = String(((error as Data).cause as Data | undefined)?.code ?? '')
        if ((error as Error).name === 'TimeoutError') throw new GitlabError(504, 'O GitLab demorou demais para responder.')
        throw new GitlabError(502, CERTIFICATE.test(cause) ? `Esta máquina não reconhece o certificado de ${host}.` : `Não consegui falar com ${host}. Confira o endereço e a rede desta máquina.`)
      }
      if (answer.status >= 300 && answer.status < 400) {
        await answer.body?.cancel().catch(() => {})
        const to = answer.headers.get('location'), next = to && URL.canParse(to, url.href) ? new URL(to, url.href) : undefined
        // A project that changed its name answers with its new address, in the same server.
        if (next?.origin === url.origin && method === 'GET' && hop < HOPS) { url = next; continue }
        throw new GitlabError(502, `${host} mandou para outro endereço, e o OTG não levou o token até lá. Confira o endereço do GitLab.`)
      }
      const text = await answer.text().catch(() => '')
      let data: unknown
      try { data = text ? JSON.parse(text) : undefined } catch { data = undefined }
      if (!answer.ok) throw refused(host, answer.status, data, token)
      if (data === undefined || data === null || typeof data !== 'object') throw new GitlabError(502, `${host} não respondeu como um GitLab. Confira o endereço.`)
      return { data, ...(answer.headers.get('x-next-page') ? { next: answer.headers.get('x-next-page')! } : {}) }
    }
  }
  if (given) return once(given)
  const token = await tokenOf(host)
  if (!token) throw new GitlabError(409, `Esta máquina não tem conta em ${host}. Entre em Ajustes, Contas e Drive.`)
  try { return await once(token) } catch (error) {
    // It may have been renewed by somebody else in this minute.
    if (!(error instanceof GitlabError) || error.answer !== 401) throw error
    kept.delete(host)
    const again = await tokenOf(host)
    if (!again || again === token) throw error
    return once(again)
  }
}
/** Every page of a list, up to a limit. */
export async function askAll(host: string, path: string, pages = 20): Promise<Data[]> {
  const rows: Data[] = [], join = path.includes('?') ? '&' : '?'
  for (let page: string | undefined = '1', count = 0; page && count < pages; count++) {
    const { data, next }: { data: Data[]; next?: string } = await ask(host, path + join + 'per_page=100&page=' + encodeURIComponent(page))
    rows.push(...data)
    page = next
  }
  return rows
}
/** The project in an address of the API: groups and subgroups go together, escaped. */
export const projectAt = (path: string) => 'projects/' + encodeURIComponent(path)
