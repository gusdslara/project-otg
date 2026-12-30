import { randomUUID } from 'node:crypto'
import type { Data } from '../../src/common.ts'
import { until } from '../host-app.ts'

/**
 * What the app of version 0.3.1 (phone and watch) asks for, call by call, taken from its source: Api.kt, Enrollment.kt, EventStream.kt, ActionReceiver.kt,
 * Pictures.kt, WearModel.kt and Model.kt. The app on the phones is not updated together with the panel, so nothing here follows the new code:
 * calls.test.ts compares this list with the source of the tag.
 */
type Answer = { status: number; body: Data }
export type Round = Record<string, Answer>
export type Credential = { machine: string; board: string; token: string }

/** Every address asked so far, as the app wrote it after the server: calls.test.ts looks for the ones in the source of the tag here. */
export const asked = new Set<string>()

/** Api.fetch: the same headers, an "Idempotency-Key" only when something is sent, and an empty object for a POST without body. */
export async function call(url: string, token: string, body?: Data, key: string = randomUUID()): Promise<Answer> {
  asked.add(new URL(url).pathname.replace(/^\/pc\/[^/]+/, '') + new URL(url).search)
  const answer = await fetch(url, { method: body ? 'POST' : 'GET', headers: { Connection: 'close', Accept: 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': key } : {}) }, body: body && JSON.stringify(body) })
  return { status: answer.status, body: await answer.json() as Data }
}

/** EventStream.connect: reads the stream until the wanted item comes, and says everything that was read. */
export async function listen(url: string, token: string, wanted: (item: Data) => boolean, during: () => Promise<unknown> = async () => {}): Promise<Data[]> {
  asked.add(new URL(url).pathname.replace(/^\/pc\/[^/]+/, ''))
  const quit = new AbortController(), items: Data[] = [], answer = await fetch(url, { headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + token }, signal: quit.signal })
  if (!answer.ok || !answer.headers.get('content-type')?.includes('text/event-stream')) throw new Error('Eventos indisponíveis: ' + answer.status + ' ' + await answer.text())
  let failed: unknown, text = ''
  const reading = (async () => {
    for await (const piece of answer.body!.pipeThrough(new TextDecoderStream())) {
      text += piece
      for (let end = text.indexOf('\n\n'); end >= 0; end = text.indexOf('\n\n')) {
        const data = text.slice(0, end).split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        text = text.slice(end + 2)
        if (data) items.push(JSON.parse(data))
      }
    }
  })().catch(error => { if (!quit.signal.aborted) failed = error })
  try {
    await until(() => { if (failed) throw failed; return items.some(item => item.type === 'hello') })
    await during()
    await until(() => { if (failed) throw failed; return items.some(wanted) })
  } finally { quit.abort(); await reading }
  return items
}

/** Enrollment.login and complete: the password makes one credential for each machine, and the login ends. */
export async function login(address: string, password: string, terminal = true): Promise<{ round: Round; phone: Credential; hash: string }> {
  const round: Round = {}
  round.login = await call(address + '/v1/login', '', { password })
  const session = String(round.login.body.token), pc = (round.login.body.machines as Data[]).find(item => item.online)?.id ?? 'notebook'
  round.elevate = await call(address + '/v1/elevate', session, { password })
  const route = address + '/pc/' + pc + '/v1/devices', key = 'enroll-' + randomUUID()
  round.enroll = await call(route, session, { action: 'create', name: 'Celular' }, key)
  // A lost answer is asked again with the same key, and does not make two devices.
  round['enroll again'] = await call(route, session, { action: 'create', name: 'Celular' }, key)
  if (terminal) round.terminal = await call(route, session, { action: 'terminal', device: round.enroll.body.id, allowed: true })
  round.logout = await call(address + '/v1/logout', session, {})
  return { round, phone: { machine: address + '/pc/' + pc, board: address + '/v1/kanban', token: String(round.enroll.body.token) }, hash: String(round.enroll.body.id) }
}

/** Api.pair: only with the code, before having any credential. */
export async function pair(address: string, pc: string, code: string): Promise<{ answer: Answer; watch: Credential }> {
  const answer = await call(address + '/pc/' + pc + '/v1/pair', '', { code, name: 'Relógio' })
  return { answer, watch: { machine: address + '/pc/' + pc, board: address + '/v1/kanban', token: String(answer.body.token) } }
}

/** A whole day of the app over a machine and the board. Everything it asks for ends in the round, by name. */
export async function day({ machine, board, token }: Credential): Promise<Round> {
  const round: Round = {}
  const get = async (name: string, path: string) => round[name] = await call(machine + '/v1/' + path, token)
  const post = async (name: string, path: string, body: Data) => round[name] = await call(machine + '/v1/' + path, token, body)
  const kanban = async (name: string, path: string, body?: Data) => round[name] = await call(board + path, token, body)
  const row = (id: string, ready: (item: Data) => boolean) => until(async () => ((await get('inventory', 'inventory')).body.sessions as Data[])?.find(item => item.id === id && ready(item)))
  const detail = (name: string, id: string, ready: (body: Data) => boolean) => until(async () => { const { status, body } = await get(name, 'sessions/' + id + '?full=1'); return status !== 200 || ready(body) })

  await until(async () => (await get('inventory', 'inventory')).status === 200)
  // LiveService: the stream is open before anything happens, and it says what is new.
  let id = ''
  const heard = await listen(machine + '/v1/events', token, item => item.type === 'session' && item.session?.id === id && item.session.situation === 'permission', async () => {
    id = (await post('start', 'start', { project: 'otg', agent: 'antigravity', text: 'peça permissão' })).body.session.id
  })
  // The other kinds are thrown away unread (NOISE), or come and go with the clock.
  round.events = { status: 200, body: { hello: heard.find(item => item.type === 'hello'), session: heard.find(item => item.type === 'session' && item.session?.id === id && item.session.situation === 'permission') } }
  const last = heard.findLast(item => item.seq)!.seq, hello = heard.find(item => item.type === 'hello')!
  // EventStream: it comes back asking only for what it missed. With an epoch that is not the one of the machine it is told to read all again.
  const missed = await listen(machine + '/v1/events?after=' + (last - 1) + '&epoch=' + hello.epoch, token, item => item.seq === last)
  round['events after'] = { status: 200, body: { reset: missed.some(item => item.type === 'reset'), first: missed.find(item => item.seq)?.seq === last } }
  const other = await listen(machine + '/v1/events?after=1&epoch=' + randomUUID(), token, item => item.type === 'reset')
  round['events of another epoch'] = { status: 200, body: { reset: other.some(item => item.type === 'reset') } }
  // The card of the conversation is made by the machine a moment after it starts, and from then on it goes with the conversation.
  await row(id, item => Boolean(item.cardRef))
  round.expired = { status: (await fetch(machine + '/v1/events', { headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + 'x'.repeat(43) } })).status, body: {} }

  // The question of the agent, answered in the watch; the answer given twice is refused with 409.
  await detail('session waiting', id, body => (body.pending as Data[]).length === 1)
  const ask = round['session waiting']!.body.pending[0]
  await get('inventory waiting', 'inventory')
  await post('decision', 'decision', { pending: ask.id, option: (ask.options as Data[]).find(item => item.kind === 'once' || item.kind === 'allow_once')?.id ?? ask.options[0].id })
  await post('decision again', 'decision', { pending: ask.id, cancelled: true })
  await row(id, item => item.situation === 'done')
  await detail('session', id, body => !body.running && body.session.situation === 'done')
  const before = (round.session!.body.messages as Data[]).at(-1)?.sequence
  await get('older messages', 'sessions/' + id + '?full=1&before=' + before)

  // A message, another one for the queue, out of the queue, and stop.
  await post('message', 'message', { session: id, text: 'espera um pouco' })
  await row(id, item => item.situation === 'working')
  await post('message queued', 'message', { session: id, text: 'depois faça isto' })
  await detail('session with queue', id, body => (body.queue as Data[]).length === 1 && body.draft)
  await post('queue', 'queue', { session: id, action: 'remove', id: round['session with queue']!.body.queue[0].id })
  await post('interrupt', 'interrupt', { session: id })
  await row(id, item => item.situation !== 'working')

  // An image and a recording: opened, sent in parts, seen, given up.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const upload = (await post('upload', 'uploads', { name: 'foto.png', size: Buffer.from(png, 'base64').length, mime: 'image/png' })).body.id
  await post('upload part', 'uploads/' + upload + '/part', { index: 0, data: png })
  await post('upload complete', 'uploads/' + upload + '/complete', {})
  await get('picture', 'uploads/' + upload + '/content?size=thumb')
  await get('picture whole', 'uploads/' + upload + '/content?part=0')
  const voice = (await post('recording', 'uploads', { name: 'gravacao.ogg', size: 4, mime: 'audio/ogg' })).body.id
  await post('recording part', 'uploads/' + voice + '/part', { index: 0, data: Buffer.from('OggS').toString('base64') })
  await post('recording complete', 'uploads/' + voice + '/complete', {})
  await post('transcribe', 'transcribe', { upload: voice })
  await post('recording cancel', 'uploads/' + voice + '/cancel', {})
  await post('command', 'command', { text: 'abre o kanban', names: [] })

  // The board: read, card made by voice, comment for the AI, buttons of the card, pause of everything.
  // The conversation has a card of its own, made by the machine, which takes a moment to say that the owner stopped it.
  const project = await until(async () => { const { cards, projects } = (await kanban('board', '/board')).body; return (cards as Data[] | undefined)?.some(item => item.session?.id === id && item.situation === 'interrupted') && projects[0]?.id })
  let card = ''
  const told = await listen(board + '/events', token, item => item.type !== 'hello' && JSON.stringify(item).includes(card || '-'), async () => {
    card = (await kanban('card', '/cards', { title: 'Corrigir o login', spec: '', acceptance: [], project, priority: 'normal', column: 'ideas' })).body.card.id
  })
  round['board events'] = { status: 200, body: { hello: told.find(item => item.type === 'hello'), card: told.find(item => item.type !== 'hello' && JSON.stringify(item).includes(card)) } }
  await kanban('board', '/board')
  await kanban('card open', '/cards/' + card)
  await kanban('comment', '/cards/' + card + '/comment', { text: 'use o tema escuro', toSession: true })
  await kanban('pause all', '/controls', { paused: true, reason: 'Pausado pelo relógio' })
  for (const column of ['todo', 'review']) await kanban('move ' + column, '/cards/' + card + '/move', { column, version: (await kanban('card open', '/cards/' + card)).body.card.version })
  for (const action of ['start', 'pause', 'resume', 'retry', 'publish', 'take_over', 'conclude', 'reopen', 'cancel', 'archive']) await kanban('action ' + action, '/cards/' + card + '/action', { action })
  await kanban('conclude by force', '/cards/' + card + '/action', { action: 'conclude', force: true })
  await kanban('resume all', '/controls', { paused: false })
  await kanban('evidence that is not there', '/evidence/' + randomUUID() + '?size=thumb')

  const own = (round.board!.body.cards as Data[]).find(item => item.session?.id === id)!.id
  for (const action of ['conclude', 'reopen']) await kanban(action + ' the conversation', '/cards/' + own + '/action', { action })

  // OtgActivity and WearModel: leaving gives the credential back, and it opens nothing any more.
  await post('revoke', 'revoke', {})
  await until(async () => (await get('after revoke', 'inventory')).status === 401)
  return round
}

/** The console of version 0.3.1 in a browser, over the login with the password: only what it asks of the machine and the app does not. */
export async function desk(address: string, password: string): Promise<Round> {
  const round: Round = {}
  const site = async (name: string, path: string, token = '', body?: Data) => round[name] = await call(address + path, token, body)
  await site('access', '/v1/access')
  const token = String((await site('login', '/v1/login', '', { password })).body.token)
  const pc = async (name: string, path: string, body?: Data) => round[name] = await call(address + '/pc/notebook/v1/' + path, token, body)
  await until(async () => (await pc('inventory', 'inventory')).status === 200)
  await pc('devices without the password', 'devices')
  await site('elevate', '/v1/elevate', token, { password })
  await pc('devices', 'devices')
  const target = { project: 'otg' }, git = (action: string, more: Data = {}) => pc('git ' + action, 'git', { target, action, ...more }), files = (action: string, more: Data = {}) => pc('files ' + action, 'files', { target, action, ...more })
  await files('list', { path: '.' })
  const { hash } = (await files('read', { path: 'leia.md' })).body
  await files('write', { path: 'leia.md', content: 'depois\n', hash })
  await git('status')
  await git('diff', { path: 'leia.md', staged: false })
  await git('stage', { paths: ['leia.md'] })
  await git('commit', { message: 'muda o texto' })
  await git('log')
  await git('branches')
  const id = (await pc('start', 'start', { project: 'otg', agent: 'antigravity', text: 'olá' })).body.session.id
  await until(async () => ((await pc('inventory with a conversation', 'inventory')).body.sessions as Data[]).some(item => item.id === id && item.situation === 'done' && item.cardRef))
  await until(async () => ((await site('board', '/v1/kanban/board', token)).body.cards as Data[]).some(item => item.session?.id === id && ['done', 'delivered'].includes(item.situation)))
  for (const [action, more] of [['rename', { title: 'Outro nome' }], ['pin', {}], ['unpin', {}], ['archive', {}], ['unarchive', {}]] as [string, Data][]) await pc('session ' + action, 'session', { session: id, action, ...more })
  await pc('search', 'search?q=Outro')
  await pc('settings', 'settings', { key: 'autoCards', value: 'all' })
  await pc('servers', 'runtime')
  await pc('terminals', 'terminal', { action: 'list' })
  await pc('names', 'dns')
  await site('logout', '/v1/logout', token, {})
  await site('after logout', '/v1/kanban/board', token)
  return round
}
