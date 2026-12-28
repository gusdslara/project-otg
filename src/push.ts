import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Capability, Language, Place, Text } from '../shared/contract.ts'
import { trText } from './i18n.ts'
import { digest, HttpError, object, reply, type Data, type Reply, type Request } from './common.ts'

/** Who a notice is for: the administrators, who reaches a machine, some people among these, whose a session is or who follows a card of the board. */
export type Audience = { admins: true } | { people: string[] } | { machine: string; users: string[]; can?: Capability } | { machine: string; can: Capability } | { machine: string; session: Place } | { project: { host: string; path: string }; card?: string }
/** With "clear" the browser takes the notice of this tag away; one that does not know the field shows the text instead. */
export type Notice = { title: Text; body: Text; tag: string; hash: string; clear?: boolean; silent?: boolean
  /** The buttons, where the browser shows them. What each id does is of the console, which asks for it with the credential it has. until: after it, they do nothing. */
  actions?: { id: string; title: Text }[]; machine?: string; until?: number
  /** Without it, of the administrators. It never goes to the browser. */
  to?: Audience }
/** What a module of the relay tells: about one machine, and only to who reaches it at the moment of the delivery. The same key rings once. */
export type PushNotice = Omit<Notice, 'to'> & { machine: string; can?: Capability; key?: string
  /** Also for who does not reach the machine any more: it is about what they did, and says nothing of the machine. */
  anywhere?: true }
/** The language of a person who gets this notice, or nothing for who does not. user null: subscribed before there were accounts. */
export type Router = (user: string | null, to: Audience) => Language | undefined
/** What already rang for a tag, or is about to. Kept on disk, so a restart neither repeats nor loses a notice. */
type Ring = { key: string; at: number; due?: number; notice?: Notice }
type Subscription = { endpoint: string; p256dh: string; auth: string; user?: string | null; credential?: string }

// The relay only ever calls the delivery services of the browsers.
const SERVICES = /^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)$/
const MAX = 500, MAX_EACH = 50
const MAX_RINGS = 1000
const derive = (salt: Buffer, key: Buffer, info: Buffer | string, size: number) => Buffer.from(hkdfSync('sha256', key, salt, info, size))

/** Node drops the zeros at the start of a private key, so one key in 256 comes out shorter than its 32 bytes. */
const whole = (key: Buffer) => Buffer.concat([Buffer.alloc(32 - key.length), key])

/** RFC 8291: only the browser that subscribed can read the notice. */
export function encrypt(target: Subscription, text: string): Buffer {
  const client = Buffer.from(target.p256dh, 'base64url')
  const own = createECDH('prime256v1')
  const publicKey = own.generateKeys()
  const key = derive(Buffer.from(target.auth, 'base64url'), own.computeSecret(client), Buffer.concat([Buffer.from('WebPush: info\0'), client, publicKey]), 32)
  const salt = randomBytes(16)
  const cipher = createCipheriv('aes-128-gcm', derive(salt, key, 'Content-Encoding: aes128gcm\0', 16), derive(salt, key, 'Content-Encoding: nonce\0', 12))
  const size = Buffer.alloc(5)
  size.writeUInt32BE(4096)
  size[4] = publicKey.length
  return Buffer.concat([salt, size, publicKey, cipher.update(text), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()])
}

export function createPush(file: string, request: typeof fetch = fetch, delay = 3000) {
  let state: { key: string; items: Subscription[]; rings: Record<string, Ring> }
  const pair = createECDH('prime256v1')
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    const stored = Buffer.from(String(saved?.key), 'base64url')
    if (stored.length < 16 || stored.length > 32) throw new Error('Chave ausente.')
    pair.setPrivateKey(whole(stored))
    const items = (Array.isArray(saved.items) ? saved.items : []).filter((item: Data) => ['endpoint', 'p256dh', 'auth'].every(name => typeof item?.[name] === 'string'))
    const rings = Object.entries<Ring>(saved.rings ?? {}).filter(([, ring]) => typeof ring?.key === 'string')
    state = { key: whole(stored).toString('base64url'), items, rings: Object.fromEntries(rings) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      // Notices are secondary: a damaged file must not keep every machine out of reach. The browsers subscribe again when opened.
      console.error('Avisos: o arquivo estava ilegível e foi recriado; o antigo ficou com o final .ruim.')
      renameSync(file, file + '.ruim')
    }
    pair.generateKeys()
    state = { key: whole(pair.getPrivateKey()).toString('base64url'), items: [], rings: {} }
    save()
  }
  const point = pair.getPublicKey()
  const publicKey = point.toString('base64url')
  const signer = createPrivateKey({ format: 'jwk', key: {
    kty: 'EC', crv: 'P-256', d: state.key,
    x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url'),
  } })
  const waiting = new Map<string, NodeJS.Timeout>()
  let router: Router = () => 'pt-BR'
  for (const [tag, ring] of Object.entries(state.rings)) if (ring.notice) wait(tag, ring)

  function save() {
    const temporary = file + '.tmp.' + process.pid
    writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 })
    renameSync(temporary, file)
  }

  function remember(tag: string, ring: Ring) {
    delete state.rings[tag]
    state.rings[tag] = ring
    const tags = Object.keys(state.rings)
    for (const old of tags.slice(0, Math.max(0, tags.length - MAX_RINGS))) if (!waiting.has(old)) delete state.rings[old]
    keep()
  }

  // Losing this record costs at most one repeated notice, so a full disk is only reported.
  function keep() {
    try { save() } catch (error) { console.error('Avisos: não foi possível guardar o registro:', (error as Data).code ?? 'erro desconhecido') }
  }

  function wait(tag: string, ring: Ring) {
    const timer = setTimeout(() => {
      waiting.delete(tag)
      const { notice } = ring
      remember(tag, { key: ring.key, at: ring.at })
      if (notice) void deliver(notice)
    }, Math.max(0, (ring.due ?? 0) - Date.now()))
    timer.unref()
    waiting.set(tag, timer)
  }

  function authorization(endpoint: string) {
    const part = (value: Data) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const claim = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({
      aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://www.rfc-editor.org/rfc/rfc8292',
    })
    return `vapid t=${claim}.${sign('sha256', Buffer.from(claim), { key: signer, dsaEncoding: 'ieee-p1363' }).toString('base64url')}, k=${publicKey}`
  }

  /** Decided now, and not when it was written: in between somebody may have lost the access. */
  async function deliver({ to = { admins: true }, title, body, actions, ...rest }: Notice) {
    // Written by version 0.3.1, as plain text.
    const say = (language: Language, text: Text | string) => typeof text === 'string' ? text : trText(language, text)
    await Promise.allSettled(state.items.map(async item => {
      const language = router(item.user ?? null, to)
      if (!language) return
      const notice = { title: say(language, title), body: say(language, body).slice(0, 300), ...(actions ? { actions: actions.map(({ id, title: text }) => ({ id, title: say(language, text) })) } : {}), ...rest }
      const response = await request(item.endpoint, {
        method: 'POST', body: new Uint8Array(encrypt(item, JSON.stringify(notice))), redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { Authorization: authorization(item.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '3600', Urgency: 'high' },
      })
      // The browser gave this subscription up.
      if (response.status === 404 || response.status === 410) remove(item.endpoint)
    }))
  }

  function remove(endpoint: unknown) {
    const next = state.items.filter(item => item.endpoint !== endpoint)
    if (next.length !== state.items.length) { state.items = next; save() }
  }

  return {
    /** Without it every subscription is of the owner, in Portuguese. */
    route(next: Router) { router = next },
    /** The login ended because somebody asked for it: this browser may be of another person from now on. */
    forget(credential: string) {
      const next = state.items.filter(item => item.credential !== credential)
      if (next.length !== state.items.length) { state.items = next; keep() }
    },
    /** Lets go of the subscriptions `stays` refuses: of a login that is gone, or of a person who has just taken the account back. */
    sweep(stays: (item: { user: string | null; credential?: string }) => boolean) {
      const next = state.items.filter(({ user = null, credential }) => stays({ user, credential }))
      if (next.length !== state.items.length) { state.items = next; keep() }
    },
    /**
     * Waits a moment, so something answered right away on the machine does not ring. The same key never rings twice for a tag,
     * even after a restart; without a key the notice only replaces one that is still waiting.
     */
    notify(notice: Notice, key = '') {
      const { tag } = notice
      if (key ? state.rings[tag]?.key === key : waiting.has(tag)) return
      clearTimeout(waiting.get(tag))
      const ring: Ring = { key, at: Date.now(), ...(state.items.length ? { due: Date.now() + delay, notice } : {}) }
      if (ring.notice) wait(tag, ring)
      remember(tag, ring)
    },
    /** Marks a state as already told, without ringing. */
    seen(tag: string, key: string) { if (state.rings[tag]?.key !== key) { this.cancel(tag); remember(tag, { key, at: Date.now() }) } },
    /** Key of the last notice of a tag. */
    last: (tag: string): string | undefined => state.rings[tag]?.key,
    cancel(tag: string) {
      clearTimeout(waiting.get(tag))
      if (!waiting.delete(tag)) return
      const ring = state.rings[tag]
      if (ring) remember(tag, { key: ring.key, at: ring.at })
    },
    handle(call: Request, who: { user: string | null; credential?: string } = { user: null }): Reply {
      if (call.method === 'GET') return reply({ publicKey })
      const data = object(call.body)
      if (data.action === 'unsubscribe') { remove(data.endpoint); return reply({ ok: true }) }
      if (data.action !== 'subscribe') throw new HttpError(400, 'Ação de aviso desconhecida.')
      const { endpoint, keys } = object(data.subscription)
      const bytes = (value: unknown) => typeof value === 'string' && value.length < 200 ? Buffer.from(value, 'base64url') : Buffer.alloc(0)
      const p256dh = bytes(keys?.p256dh), auth = bytes(keys?.auth)
      let url: URL | undefined
      try { url = new URL(endpoint) } catch { /* Reported below. */ }
      if (!url || url.protocol !== 'https:' || url.port || url.username || !SERVICES.test(url.hostname) || url.href.length > 1000
        || p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) throw new HttpError(400, 'Inscrição de avisos inválida.')
      const item = { endpoint: url.href, p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url'), user: who.user, ...(who.credential ? { credential: who.credential } : {}) }
      const others = state.items.filter(old => old.endpoint !== item.endpoint), mine = others.filter(old => (old.user ?? null) === who.user)
      const extra = new Set(mine.slice(0, Math.max(0, mine.length - MAX_EACH + 1)))
      state.items = [...others.filter(old => !extra.has(old)), item].slice(-MAX)
      save()
      return reply({ ok: true, id: digest(item.endpoint).slice(0, 12) }, 201)
    },
  }
}
export type Push = ReturnType<typeof createPush>
