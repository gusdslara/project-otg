import { randomUUID, randomBytes, timingSafeEqual, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
const deriveKey = promisify(scrypt)
import { EventHub, eventStream, type Item } from './events.ts'
import type { Kanban } from './kanban/index.ts'
import { kanbanRequest } from './kanban-routes.ts'
import type { Push } from './push.ts'
import { digest, HttpError, id, object, reply, secret, tokenMatches, type Data, type Reply, type Request } from './common.ts'

type Job = { id: string; request: Request; delivered?: boolean; finish: (result: Reply) => void }
type Machine = {
  hash: string
  seen: number
  jobs: Map<string, Job>
  waiting?: (job?: Job) => void
  waitingInstance?: string
  queued: Job[]
  devices: Set<string>
  terminals: Set<string>
  hub: EventHub
  watchers: number
  pairingMinute: number
  pairingAttempts: number
  enrollment?: { hash: string; expiresAt: number }
  enrollIssueMinute: number
  enrollIssueAttempts: number
  enrollRedeemMinute: number
  enrollRedeemAttempts: number
}

export function createRelay(
  credentials: Record<string, string>,
  timing = { poll: 12_000, job: 22_000, online: 28_000 },
  webPassword?: { salt: string; hash: string },
  github?: (data: Data) => Promise<Data>,
  onHostHashUpdated?: (hostId: string, hash: string) => boolean | Promise<boolean>,
  { push, kanban, devices, onDevices }: {
    push?: Push
    kanban?: Kanban
    /** Paired devices of each PC as of the last run, so they are recognized while that PC is off. */
    devices?: Record<string, string[]>
    onDevices?: (devices: Record<string, string[]>) => void
  } = {},
) {
  const sessions = new Map<string, number>()
  // A recent password check opens the terminal and the device list; it slides while in use.
  const elevated = new Map<string, number>()
  const ELEVATED_MS = 3_600_000
  let windowStart = Date.now()
  let attempts = new Map<string, number>()
  let totalAttempts = 0
  const machines = new Map<string, Machine>()
  for (const [key, hash] of Object.entries(credentials)) {
    id(key, 'Máquina')
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Credencial de máquina inválida.')
    machines.set(key, {
      hash,
      seen: 0,
      jobs: new Map(),
      queued: [],
      devices: new Set(devices?.[key]),
      terminals: new Set(),
      hub: new EventHub(''),
      watchers: 0,
      pairingMinute: 0,
      pairingAttempts: 0,
      enrollIssueMinute: 0,
      enrollIssueAttempts: 0,
      enrollRedeemMinute: 0,
      enrollRedeemAttempts: 0,
    })
  }

  function deliver(job: Job): Reply {
    job.delivered = true
    return reply({ job: { id: job.id, request: job.request } })
  }

  async function poll(machine: Machine, body: Data, signal?: AbortSignal): Promise<Reply> {
    machine.seen = Date.now()
    const instance = typeof body.instance === 'string' ? body.instance.slice(0, 64) : undefined
    // The host confirms what arrived. Anything handed to a connection that died in between is delivered again.
    if (Array.isArray(body.received)) {
      const received = new Set(body.received)
      for (const job of machine.jobs.values()) {
        if (job.delivered && !received.has(job.id)) {
          job.delivered = false
          machine.queued.push(job)
        }
      }
    }
    const queued = machine.queued.shift()
    if (queued) return deliver(queued)
    if (machine.waiting) {
      // The same process reconnecting replaces its own stale connection; another process must wait.
      if (!instance || machine.waitingInstance !== instance) throw new HttpError(409, 'Já existe uma conexão para esta máquina.')
      machine.waiting()
    }
    const next = await new Promise<Job | undefined>(resolve => {
      const timer = setTimeout(() => finish(), timing.poll)
      const gone = () => finish()
      function finish(job?: Job) {
        clearTimeout(timer)
        signal?.removeEventListener('abort', gone)
        if (machine.waiting === finish) machine.waiting = undefined
        resolve(job)
      }
      machine.waiting = finish
      machine.waitingInstance = instance
      if (signal?.aborted) finish()
      else signal?.addEventListener('abort', gone, { once: true })
    })
    return next ? deliver(next) : reply({ live: machine.watchers > 0 })
  }

  const isSignedIn = (token: string) => Boolean(token && (sessions.get(digest(token)) || 0) > Date.now())

  async function checkPassword(password: unknown, ip: string | undefined, now: number) {
    if (now - windowStart >= 60000) { attempts = new Map(); totalAttempts = 0; windowStart = now }
    const client = ip || 'local'
    const tries = (attempts.get(client) ?? 0) + 1
    attempts.set(client, tries)
    // One address cannot lock everyone else out; the total only bounds the password hashing cost.
    if (tries > 15 || ++totalAttempts > 300) throw new HttpError(429, 'Aguarde um minuto antes de tentar novamente.')
    if (!webPassword || typeof password !== 'string' || password.length > 256) throw new HttpError(401, 'Senha inválida.')
    const hash = await deriveKey(password, webPassword.salt, 32) as Buffer
    if (!timingSafeEqual(hash, Buffer.from(webPassword.hash, 'hex'))) throw new HttpError(401, 'Senha inválida.')
  }

  // Only an authenticated PC may send large bodies (inventories and transcripts).
  const bodyLimit = (method: string, path: string, token: string) => {
    const machine = method === 'POST' ? machines.get(/^\/host\/([a-z0-9._-]+)\/(?:result|events)$/i.exec(path)?.[1] ?? '') : undefined
    if (machine && tokenMatches(token, machine.hash)) return 8 * 1024 * 1024
    const upload = /^\/pc\/([a-z0-9._-]+)\/v1\/uploads\/[a-f0-9-]{36}\/part$/i.exec(path)
    const target = upload && machines.get(upload[1])
    return target && (isSignedIn(token) || target.devices.has(digest(token))) ? 2 * 1024 * 1024 : undefined
  }

  const handler = async (request: Request): Promise<Reply> => {
    const { method, path, token, body } = request
    if (method === 'GET' && path === '/health') return reply({ ok: true })
    const now = Date.now()
    const signedIn = isSignedIn(token)
    if (method === 'GET' && path === '/v1/access') return reply({passwordLogin:Boolean(webPassword)})
    if (method === 'POST' && path === '/v1/login' && webPassword) {
      await checkPassword(body?.password, request.ip, now)
      for (const [key,expiry] of sessions) if (expiry <= now) sessions.delete(key)
      const credential = randomBytes(32).toString('base64url')
      sessions.set(digest(credential),now+8*3600000)
      return reply({token:credential,machines:[...machines].map(([id,m])=>({id,online:now-m.seen<=timing.online}))})
    }
    if (method === 'POST' && path === '/v1/logout') {
      sessions.delete(digest(token))
      elevated.delete(digest(token))
      return reply({ok:true})
    }
    if (method === 'POST' && path === '/v1/elevate') {
      if (!signedIn) throw new HttpError(401, 'Entre com a senha do console.')
      await checkPassword(body?.password, request.ip, now)
      elevated.set(digest(token), now + ELEVATED_MS)
      return reply({ ok: true, expiresAt: now + ELEVATED_MS })
    }
    if (path === '/v1/push') {
      if (!signedIn) throw new HttpError(401, 'Entre com a senha do console.')
      if (!push) throw new HttpError(503, 'Avisos no navegador não estão configurados.')
      return push.handle(request)
    }
    if (path.startsWith('/v1/kanban/')) {
      return kanbanRequest(kanban, request, () => isSignedIn(token) || [...machines.values()].some(item => item.devices.has(digest(token))))
    }
    const enrollAdmin = /^\/v1\/hosts\/([a-z0-9._-]+)\/enrollment$/i.exec(path)
    if (enrollAdmin) {
      if (!signedIn) throw new HttpError(401, 'Entre com a senha do console para gerar um código de ativação.')
      const targetId = enrollAdmin[1]
      const target = machines.get(targetId)
      if (!target) throw new HttpError(404, 'Máquina indisponível.')
      if (method === 'DELETE') {
        target.enrollment = undefined
        return reply({ ok: true })
      }
      if (method === 'POST') {
        const minute = Math.floor(now / 60_000)
        if (minute !== target.enrollIssueMinute) {
          target.enrollIssueMinute = minute
          target.enrollIssueAttempts = 0
        }
        if (++target.enrollIssueAttempts > 10) {
          throw new HttpError(429, 'Muitos códigos gerados. Aguarde um minuto.')
        }
        const ttlSeconds = 600
        const code = randomBytes(24).toString('base64url')
        const expiresAt = now + ttlSeconds * 1000
        target.enrollment = { hash: digest(code), expiresAt }
        return reply({ hostId: targetId, code, expiresAt, ttlSeconds })
      }
      throw new HttpError(404, 'Operação desconhecida.')
    }
    const route = /^\/(host|pc)\/([a-z0-9._-]+)\/(.+)$/i.exec(path)
    const found = route && machines.get(route[2])
    if (!route || !found) throw new HttpError(404, 'Máquina indisponível.')
    const machine: Machine = found
    const [, surface, hostId, action] = route
    if (surface === 'host') {
      if (action === 'enroll') {
        if (method !== 'POST') throw new HttpError(404, 'Operação desconhecida.')
        const minute = Math.floor(now / 60_000)
        if (minute !== machine.enrollRedeemMinute) {
          machine.enrollRedeemMinute = minute
          machine.enrollRedeemAttempts = 0
        }
        if (++machine.enrollRedeemAttempts > 10) {
          throw new HttpError(429, 'Muitas tentativas de ativação. Aguarde um minuto.')
        }
        const code = body?.code
        if (
          typeof code !== 'string' ||
          code.length < 16 ||
          code.length > 128 ||
          !machine.enrollment ||
          now > machine.enrollment.expiresAt ||
          !tokenMatches(code, machine.enrollment.hash)
        ) {
          throw new HttpError(401, 'Código de ativação inválido ou expirado.')
        }
        machine.enrollment = undefined
        const newToken = secret()
        const newHash = digest(newToken)
        machine.hash = newHash
        let persisted = false
        if (onHostHashUpdated) {
          try {
            persisted = Boolean(await onHostHashUpdated(hostId, newHash))
          } catch {
            persisted = false
          }
        }
        return reply({ ok: true, hostId, token: newToken, hash: newHash, persisted })
      }
      if (method !== 'POST' || !tokenMatches(token, machine.hash)) throw new HttpError(401, 'Credencial de máquina inválida.')
      if (action.startsWith('kanban/')) {
        if (!kanban) throw new HttpError(503, 'O Kanban ainda não foi configurado no intermediador.')
        return kanban.handleHost(hostId, request)
      }
      if (action === 'poll') {
        const devices = body?.devices
        if (!Array.isArray(devices) || devices.length > 512 || devices.some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) {
          throw new HttpError(400, 'Lista de dispositivos inválida.')
        }
        const changed = devices.length !== machine.devices.size || devices.some((hash: string) => !machine.devices.has(hash))
        machine.devices = new Set(devices)
        if (changed) onDevices?.(Object.fromEntries([...machines].map(([key, item]) => [key, [...item.devices]])))
        machine.terminals = new Set((Array.isArray(body?.terminals) ? body.terminals : []).filter((hash: unknown) => typeof hash === 'string' && machine.devices.has(hash)))
        return poll(machine, object(body), request.signal)
      }
      if (action === 'events') {
        const data = object(body)
        const epoch = id(data.epoch, 'Época')
        const items = (Array.isArray(data.items) ? data.items : []) as Item[]
        if (items.length > 1000 || items.some(item => !Number.isSafeInteger(item?.seq) || typeof item.type !== 'string')) throw new HttpError(400, 'Eventos inválidos.')
        const { hub } = machine
        // A gap or a new process means clients must read the state again.
        if (hub.epoch !== epoch || (items.length && items[0].seq > hub.seq + 1)) hub.restart(epoch, items.length ? items[0].seq - 1 : Number(data.seq) || 0)
        for (const item of items) {
          hub.accept(item)
          if (item.type === 'pending' && item.pending) {
            push?.notify({ title: 'Precisa de você', body: (item.pending.kind === 'permission' ? 'Pedido de permissão' : 'Pergunta') + ' em ' + hostId,
              tag: 'pending:' + item.pending.id, hash: `#/s/${encodeURIComponent(item.pending.session)}?pc=${encodeURIComponent(hostId)}` })
          } else if (item.type === 'pending.done') push?.cancel('pending:' + item.id)
        }
        return reply({ seq: hub.seq, live: machine.watchers > 0 })
      }
      if (action === 'result') {
        const data = object(body)
        const result = object(data.result)
        const allowed = Number.isInteger(result.status) && result.status >= 200 && result.status <= 599
        if (!allowed) throw new HttpError(400, 'Resposta inválida.')
        const job = machine.jobs.get(id(data.id))
        const content = object(result.body)
        if (job && result.status >= 200 && result.status < 300) {
          if (['/v1/pair', '/v1/devices'].includes(job.request.path) && typeof content.token === 'string') machine.devices.add(digest(content.token))
          if (job.request.path === '/v1/devices' && job.request.body?.action === 'revoke') machine.devices.delete(String(job.request.body.device))
          if (job.request.path === '/v1/revoke') machine.devices.delete(digest(job.request.token))
        }
        job?.finish(reply(content, result.status))
        return reply({ ok: true })
      }
      throw new HttpError(404, 'Operação desconhecida.')
    }
    const allowed = (method === 'GET' && /^v1\/(inventory|runtime|dns|search|devices|events|uploads\/[a-f0-9-]{36}(?:\/content)?|sessions\/[a-z0-9._-]+(?:\/before\/\d{1,10})?)$/i.test(action))
      || (method === 'POST' && /^v1\/(pair|start|resume|message|decision|interrupt|settings|github|command|revoke|runtime|dns|queue|session|git|files|terminal|devices|uploads(?:\/[a-f0-9-]{36}\/(?:part|complete|cancel))?)$/.test(action))
    if (!allowed) throw new HttpError(404, 'Operação desconhecida.')
    const authorized = signedIn || Boolean(token && machine.devices.has(digest(token)))
    // Boards belong to the GitHub account, so the relay answers them itself, whichever PC is selected and even when it is offline.
    // Issues carry a project and still go to the PC that owns the repository folders.
    if (github && authorized && action === 'v1/github' && body?.project === undefined) return reply(await github(object(body)))
    if (Date.now() - machine.seen > timing.online) throw new HttpError(503, 'PC offline.')
    if (!authorized && action !== 'v1/pair') throw new HttpError(401, 'Dispositivo não pareado.')
    const elevatedUntil = signedIn ? elevated.get(digest(token)) ?? 0 : 0
    const isElevated = () => signedIn && (elevated.get(digest(token)) ?? 0) > Date.now()
    if (action === 'v1/events') {
      const allowed = () => isSignedIn(token) || machine.devices.has(digest(token))
      let counted = false
      const change = () => {
        machine.watchers += counted ? -1 : 1
        counted = true
        // Tell the PC right away that someone is watching, instead of on its next poll.
        if (machine.watchers === 1) machine.waiting?.()
      }
      return eventStream(machine.hub, request.query, allowed, change, item => !item.type.startsWith('terminal') || isElevated() || machine.terminals.has(digest(token)))
    }
    if (elevatedUntil > Date.now() && action === 'v1/terminal') elevated.set(digest(token), Date.now() + ELEVATED_MS)
    if (action === 'v1/pair') {
      if (typeof body?.code !== 'string' || !/^[0-9a-f]{12}$/i.test(body.code)) throw new HttpError(400, 'Código de pareamento inválido.')
      const minute = Math.floor(Date.now() / 60_000)
      if (minute !== machine.pairingMinute) {
        machine.pairingMinute = minute
        machine.pairingAttempts = 0
      }
      if (++machine.pairingAttempts > 20) throw new HttpError(429, 'Muitas tentativas de pareamento. Aguarde um minuto.')
    }
    if (machine.jobs.size >= 24) throw new HttpError(429, 'PC ocupado. Tente novamente.')
    return new Promise<Reply>(resolve => {
      const jobId = randomUUID()
      const timer = setTimeout(() => finish(reply({ error: 'O PC não confirmou a operação.' }, 504)), timing.job)
      function finish(response: Reply) {
        clearTimeout(timer)
        machine.jobs.delete(jobId)
        const index = machine.queued.findIndex(job => job.id === jobId)
        if (index >= 0) machine.queued.splice(index, 1)
        resolve(response)
      }
      const job = { id: jobId, request: { method, body, query: request.query, elevated: isElevated(), requestId: request.requestId, path: '/' + action, webLogin:signedIn, token:signedIn ? digest(route[2]+':'+token) : token }, finish }
      machine.jobs.set(jobId, job)
      if (machine.waiting) machine.waiting(job)
      else machine.queued.push(job)
    })
  }
  return Object.assign(handler, { bodyLimit })
}

export async function connectRelay(
  base: string,
  hostId: string,
  hostToken: string,
  handler: (request: Request) => Promise<Reply>,
  deviceHashes: () => string[],
  signal: AbortSignal,
  live?: { hub: EventHub; watch: (value: boolean) => void; terminals: () => string[] },
) {
  async function post(action: string, data: object): Promise<Data> {
    const response = await fetch(`${base}/host/${hostId}/${action}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + hostToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.any([signal, AbortSignal.timeout(18_000)]),
    })
    if (!response.ok) throw new HttpError(response.status, 'Intermediador recusou a conexão.')
    return object(await response.json())
  }

  // Events go up in small batches. The relay answers with the last number it has, so a lost batch is sent again.
  let confirmed = live?.hub.seq ?? 0
  let sending = false
  let failures = 0
  async function pushEvents() {
    if (!live || sending || signal.aborted) return
    sending = true
    try {
      while (!signal.aborted && confirmed < live.hub.seq) {
        const items = live.hub.since(confirmed, 300) ?? []
        if (!items.length) { confirmed = live.hub.seq; break }
        const answer = await post('events', { epoch: live.hub.epoch, items })
        confirmed = items.at(-1)!.seq
        failures = 0
        live.watch(answer.live === true)
      }
    } catch (error) {
      // An older relay has no event route; the clients keep polling.
      failures = error instanceof HttpError && error.status === 404 ? 20 : failures + 1
    } finally { sending = false }
    if (confirmed < live.hub.seq) schedule(Math.min(15_000, 200 * 2 ** failures))
  }
  let timer: NodeJS.Timeout | undefined
  function schedule(ms = 25) {
    timer ??= setTimeout(() => { timer = undefined; void pushEvents() }, ms)
    timer.unref()
  }
  const unsubscribe = live?.hub.subscribe(() => schedule())

  let delay = 500
  let connected = false
  const { setTimeout: wait } = await import('node:timers/promises')
  const instance = randomUUID()
  const received: string[] = []

  async function answer(jobId: string, result: Reply) {
    for (let attempt = 0; attempt < 5 && !signal.aborted; attempt++) {
      try {
        await post('result', { id: jobId, result })
        return
      } catch (error) {
        if (error instanceof HttpError && error.status === 413) {
          result = reply({ error: 'A resposta do PC ficou grande demais para o intermediador.' }, 502)
          continue
        }
        if (error instanceof HttpError && error.status < 500 && error.status !== 429) return
        await wait(400 * 2 ** attempt, undefined, { signal }).catch(() => {})
      }
    }
  }

  while (!signal.aborted) {
    try {
      const polled = await post('poll', { devices: deviceHashes(), instance, received, terminals: live?.terminals() ?? [] })
      const { job } = polled
      if (typeof polled.live === 'boolean') live?.watch(polled.live)
      if (!connected) {
        console.log('PC conectado ao intermediador.')
        if (live) await post('events', { epoch: live.hub.epoch, seq: live.hub.seq, items: [] }).catch(() => {})
      }
      connected = true
      delay = 500
      if (job && !received.includes(job.id)) {
        received.push(job.id)
        if (received.length > 64) received.shift()
        // Answer jobs concurrently: a slow operation must not stall inventory or messages from other devices.
        void handler(job.request)
          .then(result => answer(job.id, result))
          .catch(() => {})
      }
    } catch (error) {
      if (signal.aborted) break
      if (connected || delay === 500) console.error('Intermediador indisponível:', error instanceof HttpError ? error.status : 'conexão')
      connected = false
      await wait(delay + Math.random() * delay / 2, undefined, { signal }).catch(() => {})
      delay = Math.min(12_000, delay * 2)
    }
  }  unsubscribe?.()
  clearTimeout(timer)
}
