import { randomUUID, randomBytes, timingSafeEqual, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
const deriveKey = promisify(scrypt)
import { EventHub, eventStream, type Item } from './events.ts'
import type { Kanban } from './kanban/index.ts'
import { kanbanRequest } from './kanban-routes.ts'
import { scopeKanban } from './kanban-scope.ts'
import { SITUATIONS, type Situation } from './contract.ts'
import type { Push } from './push.ts'
import { brief } from './situation.ts'
import { digest, errorReply, HttpError, id, object, reply, secret, tokenMatches, type Data, type Reply, type Request } from './common.ts'

type Job = { id: string; request: Request; delivered?: boolean; finish: (result: Reply) => void }
/** What the relay keeps about a PC between runs, to say since when it is away and to ring only once about it. */
export type MachineRecord = { name: string; seen: number; away: boolean }
/** Logins kept between runs, always as hashes: until when each one is valid, and the devices the owner created with the password. */
export type AccessRecord = { password?: string; sessions?: Record<string, number>; elevated?: Record<string, number>; owners?: string[] }
type Machine = {
  hash: string
  name: string
  seen: number
  /** The connection of the PC closed at this time and none took its place yet. */
  lost?: number
  away: boolean
  jobs: Map<string, Job>
  waiting?: (job?: Job) => void
  waitingInstance?: string
  queued: Job[]
  devices: Set<string>
  /** The list of devices is known, from the PC or from the last run. */
  listed: boolean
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
  timing: { poll: number; job: number; online: number; grace?: number; away?: number } = { poll: 12_000, job: 22_000, online: 28_000 },
  webPassword?: { salt: string; hash: string },
  github?: (data: Data) => Promise<Data>,
  onHostHashUpdated?: (hostId: string, hash: string) => boolean | Promise<boolean>,
  { push, kanban, devices, onDevices, records, onRecords, access, onAccess }: {
    push?: Push
    /** As a function when the database may come later; it throws while the board is out. */
    kanban?: Kanban | (() => Kanban | undefined)
    /** Paired devices of each PC as of the last run, so they are recognized while that PC is off. */
    devices?: Record<string, string[]>
    onDevices?: (devices: Record<string, string[]>) => void
    records?: Record<string, MachineRecord>
    onRecords?: (records: Record<string, MachineRecord>) => void
    access?: AccessRecord
    onAccess?: (access: AccessRecord) => void
  } = {},
) {
  const HASH = /^[a-f0-9]{64}$/
  // Another password throws every login away, as a restart did before they were kept.
  const password = webPassword && digest(webPassword.salt + ':' + webPassword.hash)
  const kept = password && access?.password === password ? access : undefined
  const saved = (list: Record<string, number> | undefined) => new Map(Object.entries(list ?? {}).filter(([hash, until]) => HASH.test(hash) && Number.isFinite(until)))
  const sessions = saved(kept?.sessions)
  // A recent password check opens the terminal and the device list; it slides while in use.
  const elevated = saved(kept?.elevated)
  // Devices created with the password are the owner's: they see the board of every PC. One paired with a code sees that PC only.
  const owners = new Set((Array.isArray(access?.owners) ? access.owners : []).filter(hash => HASH.test(String(hash))))
  const ELEVATED_MS = 3_600_000
  /** How long an expired login is remembered, to say that it expired instead of that it never existed. */
  const REMEMBER_MS = 7 * 86_400_000
  function saveAccess() {
    const now = Date.now()
    for (const [key, until] of sessions) if (until + REMEMBER_MS < now) sessions.delete(key)
    for (const [key, until] of elevated) if (until < now) elevated.delete(key)
    onAccess?.({ password, sessions: Object.fromEntries(sessions), elevated: Object.fromEntries(elevated), owners: [...owners] })
  }
  function elevate(hash: string) {
    const until = Date.now() + ELEVATED_MS, before = elevated.get(hash) ?? 0
    elevated.set(hash, until)
    // It slides at every key typed; a file a few minutes behind is enough.
    if (until - before > 300_000) saveAccess()
    return until
  }
  let windowStart = Date.now()
  let attempts = new Map<string, number>()
  let totalAttempts = 0
  const machines = new Map<string, Machine>()
  const grace = timing.grace ?? 3000
  const awayAfter = timing.away ?? 300_000
  const board = () => typeof kanban === 'function' ? kanban() : kanban
  const hasBoard = () => { try { return Boolean(board()) } catch { return false } }
  const booted = Date.now()
  for (const [key, hash] of Object.entries(credentials)) {
    // One bad entry leaves only that PC out.
    if (!/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(key) || !/^[a-f0-9]{64}$/.test(hash)) {
      console.error(`PC “${key.slice(0, 60)}” ignorado: o nome ou o hash em "hosts" é inválido.`)
      continue
    }
    const record = records?.[key]
    machines.set(key, {
      hash,
      name: typeof record?.name === 'string' && record.name ? record.name : key,
      seen: Number(record?.seen) || 0,
      away: record?.away === true,
      jobs: new Map(),
      queued: [],
      devices: new Set((Array.isArray(devices?.[key]) ? devices[key] : []).filter(hash => HASH.test(String(hash)))),
      listed: Array.isArray(devices?.[key]),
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

  // Only a complete picture says that a device was removed from every PC.
  if ([...machines.values()].every(item => item.listed)) for (const hash of owners) if (![...machines.values()].some(item => item.devices.has(hash))) owners.delete(hash)

  function deliver(job: Job): Reply {
    job.delivered = true
    return reply({ job: { id: job.id, request: job.request } })
  }

  const isOnline = (machine: Machine, now = Date.now()) => now - machine.seen <= timing.online && !(machine.lost && now - machine.lost > grace)
  const offline = (machine: Machine) => new HttpError(503, 'PC offline.', { offline: true, since: machine.seen || null })

  function saveDevices() {
    onDevices?.(Object.fromEntries([...machines].map(([key, item]) => [key, [...item.devices]])))
  }

  function saveRecords() {
    onRecords?.(Object.fromEntries([...machines].map(([key, { name, seen, away }]) => [key, { name, seen, away }])))
  }

  /** The PC dropped its connection. If it does not come back soon, nobody keeps waiting for it. */
  function lose(machine: Machine) {
    const at = Date.now()
    machine.lost = at
    setTimeout(() => {
      if (machine.lost !== at) return
      const error = errorReply(offline(machine))
      for (const job of [...machine.jobs.values()]) if (!job.delivered) job.finish(error)
    }, grace + 1).unref()
  }

  const called = (name: string) => /^pc\b/i.test(name) ? name : 'PC ' + name

  // Rings once when a PC stays away, and takes the notice back when it returns.
  function watchMachines() {
    const now = Date.now()
    for (const [key, machine] of machines) {
      // After a restart of the relay every PC gets the full time to come back.
      if (!machine.seen || machine.away || isOnline(machine, now) || now - Math.max(machine.seen, booted) < awayAfter) continue
      machine.away = true
      push?.notify({ title: called(machine.name) + ' saiu do ar', body: 'Sem contato há mais de ' + Math.max(1, Math.round(awayAfter / 60_000)) + ' minutos.', tag: 'host:' + key, hash: '#/' }, 'away:' + machine.seen)
      saveRecords()
    }
  }
  setInterval(watchMachines, Math.min(30_000, awayAfter)).unref()
  // So "since" survives a restart of the relay; a minute of precision is enough.
  setInterval(() => { if ([...machines.values()].some(machine => isOnline(machine))) saveRecords() }, 60_000).unref()

  function arrived(key: string, machine: Machine, name: unknown) {
    const next = typeof name === 'string' && name.trim() ? brief(name, 60) : machine.name
    const changed = !machine.seen || machine.away || next !== machine.name
    if (machine.away) push?.notify({ title: called(next) + ' voltou', body: 'O PC está conectado de novo.', tag: 'host:' + key, hash: '#/', clear: true, silent: true }, 'back:' + Date.now())
    Object.assign(machine, { name: next, seen: Date.now(), lost: undefined, away: false })
    if (changed) saveRecords()
  }

  /**
   * Rings when a session enters a state the owner should know about. One tag per session. A session that belongs to a card
   * rings here only while it has an open request; everything else about it is told by the card.
   */
  function sessionNotice(hostId: string, machine: Machine, session: Data) {
    const situation = SITUATIONS[session.situation as Situation]
    if (!push || !situation || typeof session.id !== 'string') return
    const tag = `session:${hostId}:${session.id}`, key = session.situation + ':' + (session.situationAt ?? 0)
    if (push.last(tag) === key) return
    const asks = ['question', 'permission'].includes(session.situation)
    const carded = Boolean(session.card || session.cardRef) && hasBoard()
    const worth = (situation.needsYou || session.situation === 'done' || (session.situation === 'interrupted' && session.stoppedBy !== 'user')) && (asks || !carded)
    // Old states come back when a list is refreshed or a PC reconnects; they are not news.
    const old = Date.now() - Number(session.situationAt ?? 0) > (situation.needsYou ? 12 : 1) * 3_600_000
    if (!worth || old) return push.seen(tag, key)
    // The first words of a conversation are its content, so only a title given by somebody goes in the notice.
    const given = [session, session.cardRef].find(item => item?.title && item.titleBy && item.titleBy !== 'auto')
    const title = given?.title ?? (session.cardRef?.number ? 'Card #' + session.cardRef.number : '')
    push.notify({ title: situation.label, body: [title && brief(title, 80), 'em ' + machine.name].filter(Boolean).join(' '),
      tag, hash: `#/s/${encodeURIComponent(session.id)}?pc=${encodeURIComponent(hostId)}` }, key)
  }

  async function poll(machine: Machine, body: Data, signal?: AbortSignal): Promise<Reply> {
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
      const gone = () => { if (machine.waiting === finish) lose(machine); finish() }
      function finish(job?: Job) {
        clearTimeout(timer)
        signal?.removeEventListener('abort', gone)
        if (machine.waiting === finish) machine.waiting = undefined
        resolve(job)
      }
      machine.waiting = finish
      machine.waitingInstance = instance
      if (signal?.aborted) gone()
      else signal?.addEventListener('abort', gone, { once: true })
    })
    return next ? deliver(next) : reply({ live: machine.watchers > 0 })
  }

  const isSignedIn = (token: string) => Boolean(token && (sessions.get(digest(token)) || 0) > Date.now())
  const hostsOf = (token: string) => { const hash = digest(token); return [...machines].filter(([, item]) => item.devices.has(hash)).map(([key]) => key) }
  const hasAccess = (token: string) => Boolean(token) && (isSignedIn(token) || hostsOf(token).length > 0)
  const isElevated = (token: string) => isSignedIn(token) && (elevated.get(digest(token)) ?? 0) > Date.now()
  /** The same answer for a wrong credential, a PC that does not exist and a PC that is off: a stranger learns nothing. */
  const denied = (token: string) => new HttpError(401, sessions.has(digest(token)) ? 'Sessão expirada. Entre de novo.' : 'Dispositivo não pareado.')

  const signIn = (token: string, message = 'Entre com a senha do console.') => sessions.has(digest(token)) ? denied(token) : new HttpError(401, message)

  /** What this credential may do on the board: a device paired with a code stays inside its own PCs. */
  function scopeOf(token: string) {
    const hash = digest(token), owner = owners.has(hash)
    const released = (host: string) => machines.get(host)?.terminals.has(hash) === true
    if (isSignedIn(token)) return { commands: () => isElevated(token) }
    return { hosts: owner ? undefined : new Set(hostsOf(token)), commands: (host: string) => owner ? [...machines.keys()].some(released) : released(host) }
  }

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
    const machine = method === 'POST' ? machines.get(/^\/host\/([a-z0-9._-]+)\/(?:result|events|kanban\/[a-z-]+)$/i.exec(path)?.[1] ?? '') : undefined
    if (machine && tokenMatches(token, machine.hash)) return 8 * 1024 * 1024
    const upload = /^\/pc\/([a-z0-9._-]+)\/v1\/uploads\/[a-f0-9-]{36}\/part$/i.exec(path)
    const target = upload && machines.get(upload[1])
    if (target && (isSignedIn(token) || target.devices.has(digest(token)))) return 2 * 1024 * 1024
    // An image of up to 1.5 MB as base64, sent by the owner to a card.
    return method === 'POST' && /^\/v1\/kanban\/cards\/[a-f0-9-]{36}\/evidence$/i.test(path) && hasAccess(token) ? 2.5 * 1024 * 1024 : undefined
  }

  const handler = async (request: Request): Promise<Reply> => {
    const { method, path, token, body } = request
    if (method === 'GET' && path === '/health') return reply({ ok: true })
    const now = Date.now()
    const signedIn = isSignedIn(token)
    if (method === 'GET' && path === '/v1/access') return reply({passwordLogin:Boolean(webPassword)})
    if (method === 'POST' && path === '/v1/login' && webPassword) {
      await checkPassword(body?.password, request.ip, now)
      const credential = randomBytes(32).toString('base64url')
      sessions.set(digest(credential),now+8*3600000)
      saveAccess()
      return reply({token:credential,machines:[...machines].map(([id,m])=>({id,online:isOnline(m,now),...(m.name!==id?{name:m.name}:{}),...(m.seen&&!isOnline(m,now)?{since:m.seen}:{})}))})
    }
    if (method === 'POST' && path === '/v1/logout') {
      sessions.delete(digest(token))
      elevated.delete(digest(token))
      saveAccess()
      return reply({ok:true})
    }
    if (method === 'POST' && path === '/v1/elevate') {
      if (!signedIn) throw signIn(token)
      await checkPassword(body?.password, request.ip, now)
      return reply({ ok: true, expiresAt: elevate(digest(token)) })
    }
    if (path === '/v1/push') {
      if (!signedIn) throw signIn(token)
      if (!push) throw new HttpError(503, 'Avisos no navegador não estão configurados.')
      return push.handle(request)
    }
    if (path.startsWith('/v1/kanban/')) {
      if (!hasAccess(token)) throw signIn(token)
      const cards = board()
      return kanbanRequest(cards && scopeKanban(cards, scopeOf(token)), request, () => hasAccess(token))
    }
    const enrollAdmin = /^\/v1\/hosts\/([a-z0-9._-]+)\/enrollment$/i.exec(path)
    if (enrollAdmin) {
      if (!signedIn) throw signIn(token, 'Entre com a senha do console para gerar um código de ativação.')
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
    if (!route) throw new HttpError(404, 'Operação desconhecida.')
    const [, surface, hostId, action] = route
    if (!found) {
      // Told only to who may see the list of PCs. A stranger gets the answer of a PC that exists.
      if (surface === 'pc' && hasAccess(token)) throw new HttpError(404, 'Máquina indisponível.')
      if (surface === 'pc' && action === 'v1/pair') throw new HttpError(503, 'PC offline.', { offline: true })
      throw surface === 'pc' ? denied(token) : new HttpError(401, action === 'enroll' ? 'Código de ativação inválido ou expirado.' : 'Credencial de máquina inválida.')
    }
    const machine: Machine = found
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
        const cards = board()
        if (!cards) throw new HttpError(503, 'O Kanban ainda não foi configurado no intermediador.')
        return cards.handleHost(hostId, request)
      }
      if (action === 'poll') {
        const devices = body?.devices
        if (!Array.isArray(devices) || devices.length > 512 || devices.some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) {
          throw new HttpError(400, 'Lista de dispositivos inválida.')
        }
        const changed = devices.length !== machine.devices.size || devices.some((hash: string) => !machine.devices.has(hash))
        const first = !machine.listed
        machine.devices = new Set(devices)
        machine.listed = true
        if (changed || first) saveDevices()
        machine.terminals = new Set((Array.isArray(body?.terminals) ? body.terminals : []).filter((hash: unknown) => typeof hash === 'string' && machine.devices.has(hash)))
        arrived(hostId, machine, body?.name)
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
          // A batch sent again rings nothing: only new items count.
          if (!hub.accept(item)) continue
          if (item.type === 'session' && item.session) sessionNotice(hostId, machine, item.session)
          else if (item.type === 'session.removed') push?.cancel(`session:${hostId}:${item.id}`)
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
          const { path, token, webLogin, elevated } = job.request, size = machine.devices.size
          if (['/v1/pair', '/v1/devices'].includes(path) && typeof content.token === 'string') {
            const hash = digest(content.token)
            machine.devices.add(hash)
            if (path === '/v1/devices' && webLogin && elevated) { owners.add(hash); saveAccess() }
          }
          if (path === '/v1/devices' && job.request.body?.action === 'revoke') machine.devices.delete(String(job.request.body.device))
          if (path === '/v1/revoke') machine.devices.delete(digest(token))
          // Kept at once: the next poll brings the same list and would not look like news.
          if (machine.devices.size !== size) saveDevices()
        }
        job?.finish(reply(content, result.status))
        return reply({ ok: true })
      }
      throw new HttpError(404, 'Operação desconhecida.')
    }
    const allowed = (method === 'GET' && /^v1\/(inventory|runtime|dns|search|devices|events|uploads\/[a-f0-9-]{36}(?:\/content)?|sessions\/[a-z0-9._-]+(?:\/before\/\d{1,10})?)$/i.test(action))
      || (method === 'POST' && /^v1\/(pair|start|resume|message|decision|interrupt|settings|github|command|transcribe|revoke|runtime|dns|queue|session|git|files|terminal|devices|uploads(?:\/[a-f0-9-]{36}\/(?:part|complete|cancel))?)$/.test(action))
    if (!allowed) throw new HttpError(404, 'Operação desconhecida.')
    const authorized = signedIn || Boolean(token && machine.devices.has(digest(token)))
    // Boards belong to the GitHub account, so the relay answers them itself, whichever PC is selected and even when it is offline.
    // Issues carry a project and still go to the PC that owns the repository folders.
    if (github && authorized && action === 'v1/github' && body?.project === undefined) return reply(await github(object(body)))
    if (!authorized) {
      // Without the list of a PC that never called, nobody can say that this device was removed: the apps would forget the PC.
      const unknown = action === 'v1/pair' || (token && !sessions.has(digest(token)) && !machine.listed)
      if (!unknown) throw denied(token)
      if (!isOnline(machine)) throw new HttpError(503, 'PC offline.', { offline: true })
    }
    if (!isOnline(machine)) throw offline(machine)
    if (action === 'v1/events') {
      const allowed = () => isSignedIn(token) || machine.devices.has(digest(token))
      let counted = false
      const change = () => {
        machine.watchers += counted ? -1 : 1
        counted = true
        // Tell the PC right away that someone is watching, instead of on its next poll.
        if (machine.watchers === 1) machine.waiting?.()
      }
      return eventStream(machine.hub, request.query, allowed, change, item => !item.type.startsWith('terminal') || isElevated(token) || machine.terminals.has(digest(token)))
    }
    if (action === 'v1/terminal' && isElevated(token)) elevate(digest(token))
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
      const job = { id: jobId, request: { method, body, query: request.query, elevated: isElevated(token), requestId: request.requestId, path: '/' + action, webLogin:signedIn, token:signedIn ? digest(route[2]+':'+token) : token }, finish }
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
  live?: { hub: EventHub; watch: (value: boolean) => void; terminals: () => string[]; name?: string; resync?: () => void },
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
  // What happened before the first connection, such as a turn cut by a restart, goes up too.
  let confirmed = 0
  let sending = false
  let failures = 0
  async function pushEvents() {
    if (!live || sending || signal.aborted) return
    sending = true
    try {
      while (!signal.aborted && confirmed < live.hub.seq) {
        const items = live.hub.since(confirmed, 300)
        if (!items?.length) {
          // The history no longer reaches the last confirmed event: skip it and tell the current state again.
          confirmed = live.hub.seq
          await post('events', { epoch: live.hub.epoch, seq: confirmed, items: [] })
          live.resync?.()
          continue
        }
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
      const polled = await post('poll', { name: live?.name, devices: deviceHashes(), instance, received, terminals: live?.terminals() ?? [] })
      const { job } = polled
      if (typeof polled.live === 'boolean') live?.watch(polled.live)
      if (!connected) {
        console.log('PC conectado ao intermediador.')
        if (live && confirmed < live.hub.seq) schedule()
        else if (live) await post('events', { epoch: live.hub.epoch, seq: live.hub.seq, items: [] }).catch(() => {})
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
  }
  unsubscribe?.()
  clearTimeout(timer)
}
