import { randomBytes, randomUUID } from 'node:crypto'
import type { Principal } from '../../shared/contract.ts'
import type { SharedItem, ShareLink } from '../../shared/share.ts'
import { digest, HttpError, object, reply, type Data, type Reply } from '../common.ts'
import type { RelayCall, RelayModule, RelayModuleFactory } from '../relay-modules.ts'
import { createShareStore, type KeptLink, type ShareStore } from './store.ts'

const NO_DATABASE = 'Os links de compartilhamento ficam no Postgres. Configure o banco do painel para usar isto.', OUT = 'O banco do painel está fora do ar. Tente de novo em um minuto.'
const GONE = 'Este link não existe ou foi desligado.', AWAY = 'A máquina que guarda estes arquivos está desligada ou sem conexão. Tente de novo mais tarde.'
const NOT_LISTED = 'Este arquivo não faz parte do que foi compartilhado.'
/** How long the list of a link is trusted before the machine is asked again. A file removed from the conversation stops opening within this time. */
export const shareTiming = { listMs: 20_000, misses: 20, missMs: 10 * 60_000 }
const TOKEN = /^[A-Za-z0-9_-]{43}$/

/**
 * What a conversation generated is private: only who enters the OTG and reaches the conversation sees it. A person may turn on one link for a
 * conversation, and whoever has it reads that list and those files, without an account. Nothing is copied to the panel: each reading is asked
 * of the machine in the name of who shared, cut to reading, so the link dies with their access, and answers nothing while the machine is off.
 */
export const shareModule: RelayModuleFactory = (context): RelayModule => {
  const { database, secrets } = context, store = database && createShareStore(database)
  const lists = new Map<string, { at: number; items: SharedItem[]; truncated: boolean }>(), misses = new Map<string, { count: number; until: number }>()

  const kept = (work: (store: ShareStore, call: RelayCall) => Promise<Reply>) => (call: RelayCall) => {
    if (!store) throw new HttpError(422, NO_DATABASE)
    if (!store.ready()) throw new HttpError(503, OUT)
    return work(store, call)
  }
  const bound = (id: string) => ['link', id]
  const linkOf = ({ id, token, name, at }: KeptLink): ShareLink => ({ token: secrets.open('share', token, bound(id)), by: name, at })

  /** What the conversation generated, as this person sees it in the machine. It throws what the machine refuses: a conversation of another one is 404 there. */
  async function listOf(machine: string, who: Principal, session: string): Promise<{ items: SharedItem[]; truncated: boolean }> {
    const answer = await context.ask(machine, who, { method: 'GET', path: '/v1/sessions/' + encodeURIComponent(session), query: { artifacts: '1' } })
    if (answer.status !== 200) throw new HttpError(answer.status, String(answer.body.error ?? 'A máquina não respondeu.'), answer.body)
    if (!answer.body.known) throw new HttpError(409, 'O OTG desta máquina ainda não lista o que foi gerado. Atualize-o para compartilhar.', { outdated: true })
    return { items: (answer.body.items ?? []) as SharedItem[], truncated: answer.body.truncated === true }
  }

  /** The link of an address, and who shared it as the machine sees them now. Unknown, turned off or of somebody who left: the same answer. */
  async function opened(store: ShareStore, { params, ip }: RelayCall): Promise<{ link: KeptLink; who: Principal }> {
    const from = ip ?? '', now = Date.now(), wrong = misses.get(from)
    if (wrong && wrong.count >= shareTiming.misses && now < wrong.until) throw new HttpError(429, 'Muitas tentativas. Espere alguns minutos.', { retryAfter: Math.ceil((wrong.until - now) / 1000) })
    const link = TOKEN.test(params.token ?? '') ? await store.byHash(digest(params.token!)) : undefined
    if (!link) {
      // The address has 256 bits, so nobody finds one by trying. Whoever insists waits all the same.
      if (misses.size > 5000) misses.clear()
      misses.set(from, { count: wrong && now < wrong.until ? wrong.count + 1 : 1, until: now + shareTiming.missMs })
      throw new HttpError(404, GONE)
    }
    const who = context.standing(link.user, link.machine)
    if (!who) throw new HttpError(404, GONE)
    return { link, who }
  }
  async function shared(link: KeptLink, who: Principal) {
    const known = lists.get(link.id), now = Date.now()
    if (known && now - known.at < shareTiming.listMs) return known
    let fresh
    try { fresh = await listOf(link.machine, who, link.session) } catch (error) {
      // Whoever has only the link is not told what the machine said: it is there or it is not.
      if (error instanceof HttpError && [403, 404].includes(error.status)) throw new HttpError(404, GONE)
      throw new HttpError(503, AWAY, { offline: true })
    }
    for (const [id, item] of lists) if (now - item.at > shareTiming.listMs) lists.delete(id)
    const entry = { at: now, ...fresh }
    lists.set(link.id, entry)
    return entry
  }

  return {
    routes: {
      'GET machines/:id/shares/:session': kept(async (store, { machine, principal, params }) => {
        await listOf(machine!, principal!, params.session!)
        const link = await store.of(machine!, params.session!)
        return reply({ link: link ? linkOf(link) : null })
      }),
      'POST machines/:id/shares/:session': kept(async (store, { machine, principal, params }) => {
        await listOf(machine!, principal!, params.session!)
        secrets.ready('share')
        const id = randomUUID(), token = randomBytes(32).toString('base64url')
        const link = await store.add({ id, machine: machine!, session: params.session!, token: secrets.seal('share', token, bound(id)), user: principal!.id, name: principal!.name, at: Date.now() }, digest(token))
        return reply({ link: linkOf(link) }, link.id === id ? 201 : 200)
      }),
      'DELETE machines/:id/shares/:session': kept(async (store, { machine, principal, params }) => {
        await listOf(machine!, principal!, params.session!)
        const link = await store.of(machine!, params.session!)
        if (link) { await store.remove(machine!, params.session!); lists.delete(link.id) }
        return reply({ link: null })
      }),
      'GET shared/:token': kept(async (store, call) => {
        const { link, who } = await opened(store, call), { items, truncated } = await shared(link, who)
        return reply({ by: link.name, at: link.at, items, ...(truncated ? { truncated: true } : {}) })
      }),
      'POST shared/:token/file': kept(async (store, call) => {
        const { link, who } = await opened(store, call), input: Data = object(call.body), { items } = await shared(link, who)
        const part = input.part === undefined ? 0 : input.part
        if (!Number.isSafeInteger(part) || part < 0) throw new HttpError(400, 'Parte inválida.')
        // Only what the list shows: the same address never reads another file of the folder, nor an attachment of another conversation.
        const item = items.find(item => typeof input.id === 'string' ? item.source === 'upload' && item.id === input.id : typeof input.path === 'string' && item.source === 'file' && item.path === input.path)
        if (!item) throw new HttpError(404, NOT_LISTED)
        let answer: Reply
        try {
          answer = item.source === 'upload'
            ? await context.ask(link.machine, who, { method: 'GET', path: '/v1/uploads/' + encodeURIComponent(item.id!) + '/content', query: input.thumb === true ? { size: 'thumb' } : { part: String(part) } })
            : await context.ask(link.machine, who, { method: 'POST', path: '/v1/files', body: { target: { session: link.session }, action: 'fetch', path: item.path, part } })
        } catch { throw new HttpError(503, AWAY, { offline: true }) }
        if (answer.status === 403 || answer.status === 404) throw new HttpError(404, NOT_LISTED)
        if (answer.status !== 200) throw answer.status < 500 ? new HttpError(answer.status, String(answer.body.error ?? AWAY)) : new HttpError(503, AWAY, { offline: true })
        const { data, parts, mime } = answer.body
        return reply({ data, parts, ...(typeof mime === 'string' ? { mime } : {}) })
      }),
    },
    async open() { if (store) await store.open() },
  }
}
