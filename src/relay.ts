import { randomUUID, randomBytes, timingSafeEqual, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
const deriveKey = promisify(scrypt)
import { digest, HttpError, id, object, reply, secret, tokenMatches, type Data, type Reply, type Request } from './common.ts'

type Job = { id: string; request: Request; finish: (result: Reply) => void }
type Machine = {
  hash: string
  seen: number
  jobs: Map<string, Job>
  waiting?: (job?: Job) => void
  queued: Job[]
  devices: Set<string>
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
) {
  const sessions = new Map<string, number>()
  let windowStart = Date.now()
  let attempts = 0
  const machines = new Map<string, Machine>()
  for (const [key, hash] of Object.entries(credentials)) {
    id(key, 'Máquina')
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Credencial de máquina inválida.')
    machines.set(key, {
      hash,
      seen: 0,
      jobs: new Map(),
      queued: [],
      devices: new Set(),
      pairingMinute: 0,
      pairingAttempts: 0,
      enrollIssueMinute: 0,
      enrollIssueAttempts: 0,
      enrollRedeemMinute: 0,
      enrollRedeemAttempts: 0,
    })
  }

  async function poll(machine: Machine): Promise<Reply> {
    machine.seen = Date.now()
    const queued = machine.queued.shift()
    if (queued) return reply({ job: { id: queued.id, request: queued.request } })
    if (machine.waiting) throw new HttpError(409, 'Já existe uma conexão para esta máquina.')
    const next = await new Promise<Job | undefined>(resolve => {
      const timer = setTimeout(() => finish(), timing.poll)
      function finish(job?: Job) {
        clearTimeout(timer)
        machine.waiting = undefined
        resolve(job)
      }
      machine.waiting = finish
    })
    return reply(next ? { job: { id: next.id, request: next.request } } : {})
  }

  return async (request: Request): Promise<Reply> => {
    const { method, path, token, body } = request
    if (method === 'GET' && path === '/health') return reply({ ok: true })
    const now = Date.now()
    const signedIn = Boolean(token && (sessions.get(digest(token)) || 0) > now)
    if (method === 'GET' && path === '/v1/access') return reply({passwordLogin:Boolean(webPassword)})
    if (method === 'POST' && path === '/v1/login' && webPassword) {
      if (now - windowStart >= 60000) { attempts=0; windowStart=now }
      if (++attempts > 15) throw new HttpError(429,'Aguarde um minuto antes de tentar novamente.')
      if (typeof body?.password !== 'string' || body.password.length > 256) throw new HttpError(401,'Senha inválida.')
      const hash = await deriveKey(body.password, webPassword.salt, 32) as Buffer
      if (!timingSafeEqual(hash,Buffer.from(webPassword.hash,'hex'))) throw new HttpError(401,'Senha inválida.')
      for (const [key,expiry] of sessions) if (expiry <= now) sessions.delete(key)
      const credential = randomBytes(32).toString('base64url')
      sessions.set(digest(credential),now+8*3600000)
      return reply({token:credential,machines:[...machines].map(([id,m])=>({id,online:now-m.seen<=timing.online}))})
    }
    if (method === 'POST' && path === '/v1/logout') {
      sessions.delete(digest(token))
      return reply({ok:true})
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
    const machine = route && machines.get(route[2])
    if (!route || !machine) throw new HttpError(404, 'Máquina indisponível.')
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
      if (action === 'poll') {
        const devices = body?.devices
        if (!Array.isArray(devices) || devices.length > 512 || devices.some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) {
          throw new HttpError(400, 'Lista de dispositivos inválida.')
        }
        machine.devices = new Set(devices)
        return poll(machine)
      }
      if (action === 'result') {
        const data = object(body)
        const result = object(data.result)
        const allowed = Number.isInteger(result.status) && result.status >= 200 && result.status <= 599
        if (!allowed) throw new HttpError(400, 'Resposta inválida.')
        const job = machine.jobs.get(id(data.id))
        const content = object(result.body)
        if (job && result.status >= 200 && result.status < 300) {
          if (job.request.path === '/v1/pair' && typeof content.token === 'string') machine.devices.add(digest(content.token))
          if (job.request.path === '/v1/revoke') machine.devices.delete(digest(job.request.token))
        }
        job?.finish(reply(content, result.status))
        return reply({ ok: true })
      }
      throw new HttpError(404, 'Operação desconhecida.')
    }
    const allowed = (method === 'GET' && /^v1\/(inventory|runtime|dns|sessions\/[a-z0-9._-]+(?:\/before\/\d{1,10})?)$/i.test(action))
      || (method === 'POST' && /^v1\/(pair|start|resume|message|decision|interrupt|settings|github|command|revoke|runtime|dns)$/.test(action))
    if (!allowed) throw new HttpError(404, 'Operação desconhecida.')
    const authorized = signedIn || Boolean(token && machine.devices.has(digest(token)))
    // Boards belong to the GitHub account, so the relay answers them itself, whichever PC is selected and even when it is offline.
    // Issues carry a project and still go to the PC that owns the repository folders.
    if (github && authorized && action === 'v1/github' && body?.project === undefined) return reply(await github(object(body)))
    if (Date.now() - machine.seen > timing.online) throw new HttpError(503, 'PC offline.')
    if (!authorized && action !== 'v1/pair') throw new HttpError(401, 'Dispositivo não pareado.')
    if (action === 'v1/pair') {
      if (typeof body?.code !== 'string' || !/^[0-9a-f]{12}$/i.test(body.code)) throw new HttpError(400, 'Código de pareamento inválido.')
      const minute = Math.floor(Date.now() / 60_000)
      if (minute !== machine.pairingMinute) {
        machine.pairingMinute = minute
        machine.pairingAttempts = 0
      }
      if (++machine.pairingAttempts > 20) throw new HttpError(429, 'Muitas tentativas de pareamento. Aguarde um minuto.')
    }
    if (machine.jobs.size >= 12) throw new HttpError(429, 'PC ocupado. Tente novamente.')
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
      const job = { id: jobId, request: { ...request, path: '/' + action, webLogin:signedIn, token:signedIn ? digest(route[2]+':'+token) : token }, finish }
      machine.jobs.set(jobId, job)
      if (machine.waiting) machine.waiting(job)
      else machine.queued.push(job)
    })
  }
}

export async function connectRelay(
  base: string,
  hostId: string,
  hostToken: string,
  handler: (request: Request) => Promise<Reply>,
  deviceHashes: () => string[],
  signal: AbortSignal,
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

  let delay = 500
  let connected = false
  const { setTimeout: wait } = await import('node:timers/promises')
  while (!signal.aborted) {
    try {
      const { job } = await post('poll', { devices: deviceHashes() })
      if (!connected) console.log('PC conectado ao intermediador.')
      connected = true
      delay = 500
      if (job) {
        // Answer jobs concurrently: a slow operation must not stall inventory or messages from other devices.
        void handler(job.request)
          .then(result => post('result', { id: job.id, result }))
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
}
