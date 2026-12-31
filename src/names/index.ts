import { randomUUID } from 'node:crypto'
import { isIPv4 } from 'node:net'
import { LOCAL_OWNER, reaches, type Principal, type Text } from '../../shared/contract.ts'
import type { NamesPlan, NamesPlanInput, NamesReport } from '../../shared/dev.ts'
import { createHostinger } from '../cloud/hostinger.ts'
import type { HostingerCaller } from '../cloud/service.ts'
import { HttpError, object, reply, string, type Data, type Reply } from '../common.ts'
import { slugOf } from '../dev/slug.ts'
import { provision } from '../kanban/names.ts'
import { confirmedWithin, FRESH_MS, needsPassword, pairedOnly } from '../routes.ts'
import type { RelayCall, RelayModule, RelayModuleFactory } from '../relay-modules.ts'
import { createBook, fqdnOf, judge, NAME, typeOf, ZONE } from './book.ts'
import { AI_LIMITS, nameFor } from './rules.ts'
import type { AddressAnswer, AddressAsk, NamesLink } from './service.ts'
import { createNamesStore, type Note, type Owner } from './store.ts'
import { createDomains } from './talk.ts'
import { NOT_IN_ACCOUNT, refusal, say, text, whyOf } from './text.ts'

const NO_DATABASE = 'O caderno de nomes fica no Postgres. Configure o banco do painel para usar isto.'
const CHANGED = 'O DNS mudou desde a prévia. Confira a nova antes de continuar.', GONE = 'Este registro não está mais no caderno.'
const NOT_ALLOWED = 'Não autorizado. Siga sem o endereço e não peça de novo.'
const PLAN_MS = 300_000, HOUR = 3_600_000
/** Of the DNS of the machine: whoever changes one of them decides where the names, or the keys, go. */
const CREDENTIALS = ['hostingerToken', 'cloudflareToken', 'webhookUrl', 'webhookSecret']
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const forgetTiming = { againMs: 2000 }

type Draft = Omit<NamesPlan, 'id' | 'expiresAt'> & { run?: () => Promise<void> }

/** The book of names (DNS): what the OTG created, what it only found, and what an AI asks for. The key never leaves the relay. */
export const namesModule: RelayModuleFactory = (context): RelayModule => {
  const { database, secrets, services } = context, store = database && createNamesStore(database)
  let link: NamesLink = {}, using = ''
  const plans = new Map<string, { hash: string; expiresAt: number; input: NamesPlanInput; changes: string }>()

  // ---- The key: the account of the panel, one saved only for the DNS, or the one of relay.json.
  const BOUND = ['names', 'hostinger'], sealed = () => store?.setting<string>('hostinger')
  const own = (token: () => string | undefined): HostingerCaller => Object.assign(createHostinger(() => ({ token: token() ?? '' })).call, { accounts: () => [] }) as HostingerCaller
  const saved = own(() => sealed() && secrets.open('cloud', sealed()!, BOUND)), given = own(() => link.token)
  function caller(): HostingerCaller | undefined {
    const [name, found] = services.hostinger?.accounts().length ? ['account:' + services.hostinger.accounts().map(({ id }) => id).join(), services.hostinger] as const : sealed() ? ['saved', saved] as const : link.token ? ['given', given] as const : ['', undefined] as const
    if (name !== using) { using = name; book?.forget() }
    return found
  }
  const book = store && createBook(store, caller)
  const usable = () => Boolean(store?.ready() && caller())
  function need() {
    if (!store || !book) throw new HttpError(422, NO_DATABASE)
    if (!store.ready()) throw new HttpError(503, 'O banco do painel está fora do ar. Tente de novo em um minuto.')
    return { store, book }
  }

  // ---- What is known of machines and projects.
  type Board = { id: string; host: string; path: string; name: string; url: string | null }
  async function projects(): Promise<Board[]> {
    const answer = await link.kanban?.()?.handleClient({ method: 'GET', path: '/v1/kanban/projects', token: '' })
    return answer?.status === 200 ? answer.body.projects as Board[] : []
  }
  /** What a person is confirming: the name the project has now. */
  const keepLabel = async (project?: Board) => { const label = slugOf(project?.name ?? ''); if (project && label) await need().store.keepLabel(project.id, label) }
  const projectOf = async (id: string) => (await projects()).find(project => project.id === id)
  /** sure: a person confirmed it, here or by linking the machine to its provider. What a machine says of itself is only a suggestion. */
  async function addressOf(machine: string, who?: Principal): Promise<{ value?: string; sure: boolean }> {
    const linked = services.cloud?.link(machine)?.ips, kept = (await need().store.spots(machine))[0]?.address
    const value = linked?.find(isIPv4) ?? linked?.[0] ?? kept
    if (value) return { value, sure: true }
    const said = context.told(machine)?.cloud?.publicIps?.find(address => typeOf(address))
    if (said) return { value: said, sure: false }
    const answer = who && context.told(machine)?.state === 'online' ? await context.ask(machine, who, { method: 'GET', path: '/v1/dns' }).catch(() => undefined) : undefined
    const typed = answer?.status === 200 && typeOf(String(answer.body.defaultTargetIp ?? '')) ? String(answer.body.defaultTargetIp) : undefined
    return { value: typed, sure: false }
  }
  /** Where the address of a project goes: the names of dev of its machine, or its own domain. The address written in the project may be changed by whoever takes care of cards, so it is only a suggestion. */
  async function homeOf(project: { id: string; url: string | null }, machine: string): Promise<{ zone: string; prefix: string; wildcard: boolean; sure: boolean } | undefined> {
    const { store, book } = need(), [spot] = await store.spots(machine)
    if (spot?.devZone) return { zone: spot.devZone, prefix: spot.devPrefix ?? '', wildcard: spot.wildcard, sure: true }
    const zone = await store.domain(project.id)
    if (zone) return { zone, prefix: '', wildcard: false, sure: true }
    let host = ''
    try { host = new URL(project.url ?? '').hostname } catch { /* No address yet. */ }
    const found = host ? await book.split(host) : undefined
    return found && { zone: found.zone, prefix: '', wildcard: false, sure: false }
  }

  const author = ({ who }: RelayCall) => ({ kind: 'person' as const, id: who?.account?.id ?? null, name: who?.account?.name ?? null })
  /** One line for each name that changed, besides the one of the request. */
  const tell = (call: RelayCall | undefined, action: string, target: string, machine: string | null, result: 'ok' | 'denied' | 'failed' = 'ok', detail?: string) =>
    context.audit({ user: call?.who?.account ? { id: call.who.account.id, name: call.who.account.name } : null, ip: call?.ip ?? null, machine, action: 'names ' + action, target, result, ...(detail ? { detail } : {}) })
  /** As the screens show it: a machine that nobody named in the panel says its own name. */
  const nameOf = (machine: string) => context.accounts.machines({ hash: '', kind: 'web' }).find(({ id }) => id === machine)?.name || context.machines.get(machine)?.name || machine

  // ---- The preview, and what it does when it is confirmed.
  /** now: the preview looks at the DNS of this moment. When it runs, each writing looks again by itself. */
  async function draft(input: NamesPlanInput, call: RelayCall, now = true): Promise<Draft> {
    const { store, book } = need(), by = author(call)
    const creation = async (title: Text, zone: string, wanted: { name: string; type: 'A' | 'AAAA'; value: string }[], owner: Omit<Owner, 'by'>, notes: Text[], after?: () => Promise<void>): Promise<Draft> => {
      const rows = await book.read(zone, now), judged = wanted.map(one => ({ ...one, verdict: judge(rows, zone, one) })), taken = judged.find(({ verdict }) => typeof verdict === 'object')?.verdict as { taken: Text } | undefined
      const fresh = judged.filter(({ verdict }) => verdict === 'free')
      return { title, notes: fresh.length || taken ? notes : [...notes, text('O registro já está como deveria. Nada muda no DNS.')], changes: fresh.map(({ name, type, value }) => ({ do: 'create' as const, name: fqdnOf(name, zone), type, value })), ...(taken ? { blocked: taken.taken } : {}),
        async run() {
          for (const { name, type, value } of (await book.create(zone, fresh, { ...owner, by })).created) tell(call, 'create', type + ' ' + fqdnOf(name, zone) + ' ' + value, owner.machine ?? null)
          await after?.()
        } }
    }
    const blocked = (title: Text, why: Text): Draft => ({ title, changes: [], notes: [], blocked: why })
    const theMachine = (value: unknown) => { const id = string(value, 'Máquina', 128); if (!context.machines.get(id)) throw new HttpError(404, 'Máquina indisponível.'); return id }
    const theZone = async (value: unknown) => { const zone = string(value, 'Domínio', 253).trim().toLowerCase(); if (!ZONE.test(zone)) throw new HttpError(400, 'Domínio inválido.'); if (!(await book.zones()).some(({ name }) => name === zone)) throw refusal(404, NOT_IN_ACCOUNT, { zone }); return zone }
    const unsure = (machine: string) => text('O IP de {{machine}} foi dito por ela mesma. Confira antes de criar.', { machine: nameOf(machine) }), noAddress = (machine: string) => text('O painel não sabe o IP público de {{machine}}. Vincule a máquina ao provedor dela, ou informe o IP padrão na aba Rede.', { machine: nameOf(machine) })

    if (input.action === 'create') {
      const zone = await theZone(input.zone), machine = theMachine(input.machine), name = string(input.name, 'Nome', 200).trim().toLowerCase(), project = input.project === undefined ? undefined : await projectOf(string(input.project, 'Projeto', 64))
      if (!NAME.test(name)) throw new HttpError(400, 'Nome inválido.')
      if (input.project !== undefined && !project) throw new HttpError(404, 'Projeto não encontrado.')
      const title = text('Criar {{name}}', { name: fqdnOf(name, zone) }), { value, sure } = await addressOf(machine, call.principal ?? personOf(call, machine))
      if (!value) return blocked(title, noAddress(machine))
      return creation(title, zone, [{ name, type: typeOf(value)!, value }], { machine, project: project?.id }, sure ? [] : [unsure(machine)], async () => { await store.keepAddress(machine, value); if (project) { await store.keepDomain(project.id, zone); await keepLabel(project) } })
    }
    if (input.action === 'prepare') {
      const zone = await theZone(input.zone), machine = theMachine(input.machine), prefix = string(input.prefix, 'Prefixo', 63).trim().toLowerCase()
      if (prefix === '@' || !NAME.test(prefix)) throw new HttpError(400, 'Prefixo inválido.')
      const title = text('Preparar {{name}} para os servidores de dev de {{machine}}', { name: '*.' + fqdnOf(prefix, zone), machine: nameOf(machine) }), { value, sure } = await addressOf(machine, personOf(call, machine))
      if (!value) return blocked(title, noAddress(machine))
      const other = (await store.spots()).find(spot => spot.machine !== machine && spot.devZone === zone && spot.devPrefix === prefix)
      if (other) return blocked(title, text('{{name}} já é dos endereços de dev de {{machine}}. Escolha outro prefixo.', { name: fqdnOf(prefix, zone), machine: nameOf(other.machine) }))
      const type = typeOf(value)!, star = { name: '*.' + prefix, type, value }, wildcard = await book.accepts(zone, star)
      const fixed = wildcard ? [star] : [...new Set((await projects()).filter(({ host }) => host === machine).map(({ name }) => slugOf(name)).filter(Boolean))].slice(0, 20).map(slug => ({ name: slug + '.' + prefix, type, value }))
      return creation(title, zone, fixed, { machine }, [...(sure ? [] : [unsure(machine)]), ...(wildcard ? [text('Um registro só, para todos os servidores de dev desta máquina. Para desfazer, apague-o no caderno.')] : [text('A Hostinger não aceita um registro para todos. Cada projeto ganha o seu, e os próximos são criados um por um.')])],
        async () => { await store.keepAddress(machine, value); await store.keepDev(machine, { zone, prefix, wildcard }) })
    }
    if (input.action === 'approve') {
      const asked = UUID.test(String(input.request)) ? await store.asked(String(input.request)) : undefined
      if (!asked || asked.state !== 'waiting') throw new HttpError(404, 'Este pedido não existe mais.')
      const { card, project, machine, zone, name, type } = asked, title = text('Criar {{name}}', { name: fqdnOf(name, zone) }), { value = asked.value } = await addressOf(machine)
      if (typeOf(value) !== type) return blocked(title, text('O endereço da máquina mudou de tipo desde o pedido. Retome o card para a IA pedir de novo.'))
      const { sure } = await addressOf(machine), seen = await link.kanban?.()?.handleClient({ method: 'GET', path: '/v1/kanban/cards/' + card, token: '' })
      if (seen && (seen.status !== 200 || seen.body.card.archivedAt || seen.body.card.column !== 'coding')) return blocked(title, text('O card já seguiu sem este endereço.'))
      const named = await projectOf(project), slug = slugOf(named?.name ?? ''), before = await store.label(project), renamed = before && slug && before !== slug
      return creation(title, zone, [{ name, type, value }], { machine, project, card }, [...(sure ? [] : [unsure(machine)]), ...(renamed ? [text('{{machine}} mudou o nome deste projeto de {{before}} para {{now}}. Confira se o endereço é mesmo dele.', { machine: nameOf(machine), before, now: slug })] : [])], async () => {
        await store.keepAddress(machine, value)
        // Only the name that was in the request: it may have changed again since.
        if (name === slug || name.startsWith(slug + '-') || name.startsWith(slug + '.')) await keepLabel(named)
        if (!(await store.spots(machine))[0]?.devZone) await store.keepDomain(project, zone)
        await store.end(asked.id, 'done', by.id)
        // The same as answering in the conversation: the card goes on by itself.
        await link.kanban?.()?.handleClient({ method: 'POST', path: '/v1/kanban/cards/' + card + '/comment', token: '', requestId: randomUUID(), body: { text: 'Endereço aprovado: https://' + fqdnOf(name, zone) + '. Pode continuar.', toSession: true } })
      })
    }
    if (input.action === 'auto') {
      const machine = theMachine(input.machine), on = input.on === true
      return { title: on ? text('Mudar sozinho os nomes de {{machine}} quando o IP dela mudar', { machine: nameOf(machine) }) : text('Não mudar mais sozinho os nomes de {{machine}}', { machine: nameOf(machine) }), changes: [], notes: [text('Só muda o que o OTG criou e continua como ele escreveu.')], run: () => store.keepAuto(machine, on) }
    }
    if (input.action === 'follow') {
      const value = string(input.value, 'Endereço', 45).trim(), type = typeOf(value)
      if (!type) throw new HttpError(400, 'Endereço IP inválido.')
      const notes = 'machine' in input ? (await store.notes(theMachine(input.machine))).filter(note => note.type === type && note.value !== value) : [await noteOf(input.record)]
      if (notes.some(note => note.type !== type)) throw refusal(400, 'Este registro é do tipo {{type}}.', { type: notes[0].type })
      const { ready, left } = await sort(notes, now)
      const title = notes.length === 1 ? text('Mudar {{name}}', { name: fqdnOf(notes[0].name, notes[0].zone) }) : text('Mudar os nomes para {{ip}}', { ip: value })
      if (!ready.length) return blocked(title, left.length ? text('{{names}}: o valor no DNS não é mais o que o OTG escreveu. Ele não altera o que não é dele.', { names: left.map(note => fqdnOf(note.name, note.zone)).join(', ') }) : text('Não há nome no caderno para mudar.'))
      return { title, changes: ready.map(note => ({ do: 'change' as const, name: fqdnOf(note.name, note.zone), type, value, before: note.value })), notes: left.map(note => text('{{name}} fica como está: o valor de agora não é o que o OTG escreveu.', { name: fqdnOf(note.name, note.zone) })),
        async run() {
          await moveAll(ready, value, call)
          if ('machine' in input) await store.keepAddress(input.machine, value)
        } }
    }
    if (input.action === 'remove') {
      const note = await noteOf(input.record), name = fqdnOf(note.name, note.zone), { ready } = await sort([note], now)
      return { title: text('Apagar {{name}}', { name }), changes: ready.map(() => ({ do: 'remove' as const, name, type: note.type, value: note.value })), notes: [ready.length ? text('Quem usa este endereço deixa de chegar nele.') : text('O valor no DNS não é mais o que o OTG escreveu. Só a anotação é esquecida; o registro fica como está.')], ...(ready.length ? { confirm: name } : {}),
        async run() { const { removed } = await book.drop(note); if (note.name.startsWith('*.')) await store.dropDev(note.zone, note.name.slice(2)); tell(call, removed ? 'remove' : 'forget', note.type + ' ' + name + ' ' + note.value, note.machine) } }
    }
    throw new HttpError(400, 'Ação inválida.')
  }
  const personOf = (call: RelayCall, machine: string) => context.principal(call.token, machine) ?? undefined
  async function noteOf(id: unknown): Promise<Note> { const note = UUID.test(String(id)) ? await need().store.note(String(id)) : undefined; if (!note) throw new HttpError(404, GONE); return note }
  /** ready: still as written, so they may be changed. */
  async function sort(notes: Note[], now: boolean) {
    const ready: Note[] = [], left: Note[] = []
    if (now) for (const zone of new Set(notes.map(note => note.zone))) await need().book.read(zone, true)
    for (const note of notes) ((await need().book.records(note.zone, [note])).find(({ id }) => id === note.id)?.owned ? ready : left).push(note)
    return { ready, left }
  }
  async function moveAll(notes: Note[], value: string, call?: RelayCall) {
    const changed: string[] = [], left: string[] = []
    for (const zone of new Set(notes.map(note => note.zone))) {
      const done = await need().book.change(zone, notes.filter(note => note.zone === zone), value)
      for (const note of done.changed) { const name = fqdnOf(note.name, zone); changed.push(name); tell(call, 'follow', note.type + ' ' + name + ' ' + value, note.machine) }
      left.push(...done.left.map(({ note }) => fqdnOf(note.name, zone)))
    }
    return { changed, left }
  }

  async function report(zone?: string): Promise<NamesReport> {
    const { store, book } = need(), linked = (machine: string) => { const ips = services.cloud?.link(machine)?.ips ?? []; return ips.find(isIPv4) ?? ips[0] }, moved = (machine: string, address: string | null) => { const now = linked(machine); return address && now && now !== address && typeOf(now) === typeOf(address) ? { now } : {} }
    // Whoever linked a machine to its provider already confirmed its address, before any name is created.
    const spots = await store.spots(), kept = new Set(spots.map(({ machine }) => machine)), places: NamesReport['places'] = [
      ...spots.map(({ machine, address, devZone, devPrefix, wildcard, auto }) => ({ machine, ...(address ?? linked(machine) ? { address: address ?? linked(machine) } : {}), ...moved(machine, address), ...(devZone ? { dev: fqdnOf(devPrefix || '@', devZone), wildcard } : {}), auto })),
      ...context.machines.list().flatMap(({ id }) => { const address = kept.has(id) ? undefined : linked(id); return address ? [{ machine: id, address }] : [] })]
    const chosen = (await store.projects()).map(({ project, zone, byAi }) => ({ project, ...(zone ? { zone } : {}), addressByAi: byAi })), waiting: NamesReport['requests'] = []
    for (const { id, card, project, machine, zone, name, reason, at } of await store.waiting()) {
      const seen = await link.kanban?.()?.handleClient({ method: 'GET', path: '/v1/kanban/cards/' + card, token: '' })
      // Whoever let the card go on without it has already answered.
      if (!seen || (seen.status === 200 && !seen.body.card.archivedAt && seen.body.card.flag === 'needs_you')) waiting.push({ id, card, project, machine, name: fqdnOf(name, zone), reason, at })
    }
    const notes = await store.notes()
    if (!caller()) return { zones: [], records: notes.map(asRecord), requests: waiting, places, projects: chosen }
    let names: string[]
    try { names = [...new Set((await book.zones()).map(({ name }) => name))] } catch (error) {
      if (!(error instanceof HttpError)) throw error
      return { zones: [...new Set(notes.map(({ zone }) => zone))].map(name => ({ name, provider: 'hostinger', ready: false, reason: whyOf(error) })), records: notes.map(asRecord), requests: waiting, places, projects: chosen }
    }
    // The limit of the provider is of the person: only the zones in use are read, and the one that was asked for.
    const used = new Set([...(zone && names.includes(zone) ? [zone] : []), ...notes.map(({ zone }) => zone), ...(names.length <= 3 ? names : [])]), read = names.filter(name => used.has(name)).slice(0, 8), failed = new Map<string, Text>(), records: NamesReport['records'] = []
    await Promise.all(read.map(async name => { try { records.push(...await book.records(name, notes)) } catch (error) { failed.set(name, error instanceof HttpError ? whyOf(error) : text('Falha interna.')); records.push(...notes.filter(note => note.zone === name).map(asRecord)) } }))
    records.push(...notes.filter(note => !read.includes(note.zone)).map(asRecord))
    return { zones: names.map(name => ({ name, provider: 'hostinger', ready: !failed.has(name), ...(failed.has(name) ? { reason: failed.get(name)! } : {}) })), records, requests: waiting, places, projects: chosen }
  }
  /** Only from the notes, without asking the provider. */
  const asRecord = ({ id, zone, name, type, value, machine, project, card, by, at }: Note) => ({ id, zone, name, type, value, owned: true, ...(machine ? { machine } : {}), ...(project ? { project } : {}), ...(card ? { card } : {}), ...(by ? { by } : {}), at })

  // ---- What an AI asks for. The board already checked the card; everything but the label comes from the registers.
  let asking: Promise<unknown> = Promise.resolve()
  const refuse = (input: AddressAsk, why: string, target = String(input.label ?? '').slice(0, 80)): AddressAnswer => { tell(undefined, 'ask', target, input.machine, 'denied', '#' + input.card.number + ' ' + why); return { state: 'refused', why } }
  async function ask(input: AddressAsk): Promise<AddressAnswer> {
    const { machine, card, project, fence } = input, mode = await need().store.byAi(project.id)
    if (mode === 'never') return refuse(input, 'Este projeto não deixa a IA pedir endereço. Siga sem ele.')
    if (!usable()) return refuse(input, 'O painel ainda não cuida do DNS. Siga sem o endereço.')
    const { store, book } = need(), picked = nameFor(input.label, project.name, input.others)
    if ('refused' in picked) return refuse(input, picked.refused)
    const home = await homeOf(project, machine)
    if (!home) return refuse(input, 'Este projeto ainda não tem um domínio. Um administrador precisa criar o endereço dele uma vez.')
    const { zone, prefix, wildcard } = home, name = prefix ? picked.name + '.' + prefix : picked.name, fqdn = fqdnOf(name, zone), url = 'https://' + fqdn
    if (input.zone !== undefined && input.zone !== fqdn.slice(picked.name.length + 1)) return refuse(input, 'Esta máquina atende por ' + input.zone.slice(0, 253) + ', e os endereços deste projeto ficam em ' + fqdn.slice(picked.name.length + 1) + '. Um administrador precisa acertar isso na aba Rede.', fqdn)
    const { value, sure } = await addressOf(machine), type = value && typeOf(value)
    // Prepared once by a person: every name under it already answers, and nothing has to be written. A record of its own stands over it.
    if (wildcard) {
      const rows = await book.read(zone), star = rows.filter(row => row.name === '*.' + prefix && ['A', 'AAAA', 'CNAME'].includes(row.type)), own = type && judge(rows, zone, { name, type, value: value! })
      if (!star.length || star.some(row => row.disabled || row.type === 'CNAME' || (row.type === type && row.value !== value)) || !star.some(row => row.type === type)) return refuse(input, 'O registro *.' + fqdnOf(prefix, zone) + ' não aponta mais para esta máquina. Um administrador precisa preparar os endereços dela de novo na aba Rede.', fqdn)
      return typeof own === 'object' ? refuse(input, say(own.taken), fqdn) : { state: 'ready', url }
    }
    const mine = await store.ofCard(card.id), before = mine.find(item => item.name === name && item.zone === zone)
    if (before?.state === 'denied') return refuse(input, NOT_ALLOWED, fqdn)
    if (before?.state === 'waiting') {
      if (before.fence === fence) return { state: 'waiting', name: fqdn }
      await store.end(before.id, 'denied')
      return refuse(input, NOT_ALLOWED, fqdn)
    }
    if (before?.state === 'failed' && before.retryAt! > Date.now()) throw waitFor(before)
    if (!value || !type) return refuse(input, 'O painel não sabe o IP desta máquina. Siga sem o endereço.')
    const verdict = judge(await book.read(zone), zone, { name, type, value })
    if (verdict === 'ready') return { state: 'ready', url }
    if (typeof verdict === 'object') return refuse(input, say(verdict.taken), fqdn)
    const again = before?.state === 'failed' ? before.id : undefined
    if (!again && mine.length >= AI_LIMITS.card) return refuse(input, 'Este card já pediu ' + AI_LIMITS.card + ' endereços, que é o limite.', fqdn)
    if (!again && await store.today(project.id) >= AI_LIMITS.day) return refuse(input, 'Este projeto já teve ' + AI_LIMITS.day + ' pedidos de endereço hoje, que é o limite.', fqdn)
    const id = await store.ask({ card: card.id, project: project.id, machine, zone, name, type, value, reason: input.reason.slice(0, 500), fence }, again)
    // Alone, only with what a person already confirmed. The first time of a machine, of a domain or of a name of the project always waits for somebody.
    if (mode !== 'auto' || !sure || !home.sure || await store.label(project.id) !== slugOf(project.name)) { tell(undefined, 'ask', fqdn, machine, 'ok', '#' + card.number); return { state: 'waiting', name: fqdn } }
    try { await book.create(zone, [{ name, type, value }], { machine, project: project.id, card: card.id, by: { kind: 'ai' } }) } catch (error) {
      // Nobody said no: it is told as it was, and may be asked again.
      const taken = error instanceof HttpError && error.status === 409, seconds = error instanceof HttpError ? Number(error.data.retryAfter) : 0
      await store.failed(id, error instanceof Error ? error.message : 'erro desconhecido', taken ? Date.now() : Date.now() + (seconds > 0 ? seconds : 30) * 1000)
      if (taken) return refuse(input, error.message, fqdn)
      tell(undefined, 'create', type + ' ' + fqdn + ' ' + value, machine, 'failed', '#' + card.number)
      throw error
    }
    await store.end(id, 'done')
    tell(undefined, 'create', type + ' ' + fqdn + ' ' + value, machine, 'ok', '#' + card.number)
    return { state: 'ready', url, created: true }
  }

  /** Asking before the time only makes the provider refuse for longer. */
  function waitFor({ why, retryAt }: { why?: string; retryAt?: number }): HttpError {
    const seconds = Math.max(1, Math.ceil((retryAt! - Date.now()) / 1000))
    return refusal(429, 'A última tentativa falhou: {{reason}} Tente de novo em {{seconds}} s.', { reason: why ?? '', seconds }, { retryAfter: seconds })
  }

  services.names = {
    async records(machine) { return store?.ready() ? (await store.notes(machine)).map(asRecord) : [] },
    async follow(machine, address) {
      const type = typeOf(address)
      if (!store?.ready() || !type) return { changed: [], left: [] }
      const notes = (await store.notes(machine)).filter(note => note.type === type && note.value !== address)
      if (!(await store.spots(machine))[0]?.auto || !caller()) return { changed: [], left: notes.map(note => fqdnOf(note.name, note.zone)) }
      const result = await moveAll(notes, address)
      await store.keepAddress(machine, address)
      return result
    },
    connect(given) {
      link = given
      const domains = store && book && createDomains({ context, store, book, addressOf, nameOf, tell: (user, action, target, machine, result = 'ok') => context.audit({ user, ip: null, machine, action: 'names ' + action, target, result, detail: 'IA' }) })
      given.domains = async (machine, input) => {
        need()
        if (!caller()) throw new HttpError(409, 'Nenhuma conta da Hostinger está conectada ao painel. Um administrador conecta em uma máquina, Ajustes, Provedor.')
        return domains!(machine, input)
      }
      given.ask = input => { const next = asking.then(() => ask(input)); asking = next.catch(() => {}); return next }
      given.settle = async (project, mode, { token, machine }) => {
        const { store } = need()
        // From here on nobody looks at each address, so it asks for more than the other two: a person who has just typed the password.
        if (mode === 'auto') {
          const who = context.principal(token, machine)
          if (who?.paired) throw pairedOnly()
          if (!confirmedWithin(who?.confirmedAt, FRESH_MS)) throw needsPassword({ can: 'settings.manage', elevate: 'fresh' })
          await keepLabel(await projectOf(project))
        }
        await store.keepByAi(project, mode)
      }
      given.port = () => !usable() || !link.publishAddress ? undefined : {
        target: link.publishAddress,
        async lookup(domain, name) { return (await need().book.read(domain, true)).filter(row => row.name === name).map(({ type, raw, disabled }) => ({ type, value: raw, disabled })) },
        async create({ domain, name, value, ttl }) { await need().book.create(domain, [{ name, type: 'A', value, ttl }], { by: { kind: 'person' } }); tell(undefined, 'create', 'A ' + fqdnOf(name, domain) + ' ' + value, null) },
        async belongs(project, domain) { await need().store.keepDomain(project, domain); await keepLabel(await projectOf(project)) },
      }
    },
  }

  // ---- The routes of the machine that older apps use. The key is here now, so here is where their reach is decided.
  const whole = ({ who, principal }: RelayCall) => !who?.paired && (principal?.role === 'admin' || principal?.id === LOCAL_OWNER)
  /** The projects of this machine the person reaches, with the domain an administrator gave to each one. */
  async function domainsOf(call: RelayCall): Promise<Set<string>> {
    const { principal, machine, who } = call, given = who?.account && context.directory?.reach(who.account.id, machine!)?.projects, zones = new Set<string>()
    // The board knows a project by its folder, and the grant has both the folder and the id.
    const idOf = (path: string) => Array.isArray(given) ? given.find(project => project.path === path)?.id ?? null : null
    for (const project of await projects()) if (project.host === machine && reaches(principal!, { project: idOf(project.path), path: project.path })) { const zone = await need().store.domain(project.id); if (zone) zones.add(zone) }
    return zones
  }
  async function old(call: RelayCall, next: () => Promise<Reply>): Promise<Reply> {
    const body = call.body ?? {}, { principal, machine } = call, action = body.action, { store, book } = need()
    if (action !== 'provision' && body.provider !== 'hostinger') return next()
    if (!['list-domains', 'list-records', 'upsert-record', 'provision'].includes(action)) return next()
    const free = whole(call), allowed = free ? undefined : await domainsOf(call), provider = 'hostinger'
    // An empty list would only say that there is nothing.
    if (action === 'list-domains' && call.who?.paired && !allowed?.size) throw pairedOnly()
    if (action === 'list-domains') return reply({ provider, domains: (await book.zones()).filter(({ name }) => !allowed || allowed.has(name)).map(({ name, status, expiresAt }) => ({ domain: name, status, expiresAt })) })
    const domain = string(body.domain, 'Domínio', 253).trim().toLowerCase(), name = String(body.name ?? '').trim().toLowerCase() || '@', fqdn = fqdnOf(name, domain)
    if (!ZONE.test(domain)) throw new HttpError(400, 'Domínio inválido.')
    if (allowed && !allowed.has(domain) && call.who?.paired) throw pairedOnly()
    if (allowed && !allowed.has(domain)) throw new HttpError(403, 'Este domínio não é de um projeto seu nesta máquina. Peça a um administrador.', { capability: 'settings.manage' })
    if (action === 'list-records') {
      const rows = (await book.read(domain)).filter(row => (body.name === undefined || row.name === name) && (free || ['A', 'AAAA', 'CNAME'].includes(row.type))), sets = new Map<string, { name: string; type: string; ttl: number; values: string[]; disabled: string[] }>()
      for (const { name, type, ttl, raw, disabled } of rows) { const key = name + ' ' + type, set = sets.get(key) ?? { name, type, ttl, values: [], disabled: [] }; set[disabled ? 'disabled' : 'values'].push(raw); sets.set(key, set) }
      return reply({ provider, domain, records: [...sets.values()] })
    }
    if (!(free ? NAME : /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/).test(name)) throw new HttpError(400, 'Nome inválido.')
    const ttl = body.ttl === undefined || body.ttl === null || body.ttl === '' ? undefined : Number(body.ttl), { value: here, sure } = await addressOf(machine!, principal)
    if (ttl !== undefined && (!Number.isInteger(ttl) || ttl < 60 || ttl > 86_400)) throw new HttpError(400, 'TTL inválido.')
    // The IP written in the machine is changed by the same person who asks: it only counts after an administrator confirmed it.
    if (!free && !sure) throw new HttpError(409, 'O IP desta máquina ainda não foi confirmado. Peça a um administrador para criar o primeiro endereço dela, na aba Rede da máquina.', { capability: 'settings.manage' })
    const owner = { machine, by: author(call) }, noted = (type: string, value: string) => tell(call, 'create', type + ' ' + fqdn + ' ' + value, machine!)
    if (action === 'provision') {
      if (!here || !isIPv4(here)) throw new HttpError(400, 'Informe o IP padrão da VPS na aba Rede da máquina, em Credenciais DNS.')
      const made = await provision({ target: here, async lookup(zone, name) { return (await book.read(zone, true)).filter(row => row.name === name).map(({ type, raw, disabled }) => ({ type, value: raw, disabled })) },
        async create({ domain, name, value, ttl }) { await book.create(domain, [{ name, type: 'A', value, ttl }], owner); noted('A', value) } }, { domain, name, ...(ttl ? { ttl } : {}) })
      return reply(made as unknown as Data)
    }
    const type = String(body.type ?? '').toUpperCase(), value = string(body.value, 'Destino', 253).trim().replace(/\.$/, '')
    if (type === 'CNAME' ? !ZONE.test(value.toLowerCase()) : typeOf(value) !== type) throw new HttpError(400, 'Destino inválido para este tipo de registro.')
    if (!free && (type === 'CNAME' || value !== here)) throw new HttpError(403, 'Por aqui você só cria endereços que apontam para esta máquina. Peça a um administrador.', { capability: 'settings.manage' })
    const note = free ? (await store.notes()).find(note => note.zone === domain && note.name === name && note.type === type && note.value !== value) : undefined
    const done = { ok: true, provider, domain, name, fqdn, type, value, ttl: ttl ?? 300 }
    if (note) {
      const { left: [lost] } = await book.change(domain, [note], value)
      if (lost) throw refusal(409, '{{name}} não tem mais o valor que o OTG escreveu. Ajuste no painel da Hostinger.', { name: fqdn })
      tell(call, 'follow', type + ' ' + fqdn + ' ' + value, machine!)
      return reply({ ...done, previous: [note.value] })
    }
    const { created } = await book.create(domain, [{ name, type: type as Note['type'], value, ...(ttl ? { ttl } : {}) }], owner)
    if (created.length) noted(type, value)
    return reply({ ...done, previous: [], ...(created.length ? {} : { unchanged: true }) })
  }
  async function keepKey(call: RelayCall, token: string) {
    const { store, book } = need()
    if (!whole(call)) throw new HttpError(403, 'Só um administrador troca a chave do DNS.', { capability: 'machines.manage' })
    if (services.hostinger?.accounts().length) throw new HttpError(409, 'A conta da Hostinger já está conectada ao painel. Abra uma máquina e troque a chave em Ajustes, Provedor.')
    if (!/^[\x21-\x7e]{16,512}$/.test(token)) throw new HttpError(400, 'Chave da Hostinger inválida.')
    secrets.ready('cloud')
    // Tried before it is kept, as any other key.
    await createHostinger(() => ({ token })).call({ method: 'GET', path: '/api/domains/v1/portfolio' })
    await store.set('hostinger', secrets.seal('cloud', token, BOUND))
    book.forget()
    tell(call, 'key', 'hostinger', null)
  }

  // ---- Who lost the access loses what is open in the machines: they cannot know it by themselves.
  const leaving = new Map<string, Map<string, number>>(), tried = new Map<string, number>(), telling = new Set<string>()
  // A call that comes while the ones before are being told is not lost.
  let called = false, resume = () => {}, closed = false
  const wake = () => { called = true; resume() }
  const unlisten = [
    context.onAccessChange(user => { for (const { id: machine } of context.machines.list()) leaving.set(machine, (leaving.get(machine) ?? new Map()).set(user, Date.now())); wake() }),
    context.onPoll(machine => { if (leaving.has(machine) && Date.now() - (tried.get(machine) ?? 0) > forgetTiming.againMs) wake() }),
  ]
  async function forget(machine: string, users: Map<string, number>) {
    tried.set(machine, Date.now())
    for (const [user, at] of users) {
      // An entry lives for one hour at most, so an older notice says nothing any more.
      if (Date.now() - at > HOUR) { users.delete(user); continue }
      const told = context.told(machine)
      if (told?.state !== 'online' || told.protocol < 3) continue
      const answer = await context.ask(machine, context.system(machine), { method: 'POST', path: '/v1/dev', body: { action: 'forget', user } }).catch(() => undefined)
      if (answer && answer.status < 500 && users.get(user) === at) users.delete(user)
      if (answer?.status === 501) users.delete(user)
    }
    if (!users.size) leaving.delete(machine)
  }
  // Begun here, outside of any request: what is asked in it is of the OTG, and not of who caused it.
  void (async () => {
    while (!closed) {
      if (!called) await new Promise<void>(done => { resume = done })
      called = false
      // One that takes long to answer does not hold the others back.
      if (!closed) for (const [machine, users] of leaving) if (!telling.has(machine)) {
        telling.add(machine)
        void forget(machine, users).catch(error => { console.error('Nomes:', error instanceof Error ? error.name : 'erro desconhecido') }).finally(() => telling.delete(machine))
      }
    }
  })()

  return {
    routes: {
      'GET names': async ({ query }) => reply(await report(query?.zone?.toLowerCase()) as unknown as Data),
      'POST names/plan': async call => {
        const input = object(call.body) as NamesPlanInput, { run: _, ...shown } = await draft(input, call), id = randomUUID(), expiresAt = Date.now() + PLAN_MS
        for (const [key, plan] of plans) if (plan.expiresAt < Date.now() || plans.size > 200) plans.delete(key)
        if (!shown.blocked) plans.set(id, { hash: call.who?.hash ?? '', expiresAt, input, changes: JSON.stringify(shown.changes) })
        return reply({ id, expiresAt, ...shown } as unknown as Data)
      },
      'POST names/run': async call => {
        const body = object(call.body), id = string(body.plan, 'Prévia', 64), plan = plans.get(id)
        if (!plan || plan.expiresAt < Date.now() || plan.hash !== (call.who?.hash ?? '')) throw new HttpError(409, 'Esta prévia venceu. Abra de novo.', { expired: true })
        const now = await draft(plan.input, call, false)
        if (now.confirm && body.confirm !== now.confirm) throw refusal(400, 'Digite {{name}} para confirmar.', { name: now.confirm })
        plans.delete(id)
        if (now.blocked) throw refusal(409, now.blocked.text, now.blocked.params ?? {})
        if (JSON.stringify(now.changes) !== plan.changes) throw new HttpError(409, CHANGED, { expired: true })
        await now.run?.()
        return reply(await report() as unknown as Data)
      },
    },
    through: {
      'GET dns': async (_, next) => {
        const answer = await next()
        if (answer.status !== 200 || !Array.isArray(answer.body.configured)) return answer
        const here = answer.body.configured as string[], relay = usable()
        return { ...answer, body: { ...answer.body, configured: relay ? [...new Set(['hostingerToken', ...here])] : here, relay, oldKey: here.includes('hostingerToken') } }
      },
      'POST dns': async (call, next) => {
        const body = call.body ?? {}, { action, provider } = body
        // Without a database there is only the owner, as before.
        if (!store) return next()
        const reads = ['list-domains', 'list-records', 'upsert-record'].includes(action)
        if (!whole(call)) {
          if ((action === 'configure' && CREDENTIALS.some(field => body[field] !== undefined)) || (reads && !['hostinger', 'manual'].includes(provider))) {
            if (call.who?.paired) throw pairedOnly()
            throw action === 'configure' ? new HttpError(403, 'Só um administrador muda ou apaga as credenciais do DNS.', { capability: 'machines.manage' }) : new HttpError(403, 'Por este provedor só um administrador vê e cria endereços: o painel não sabe quais domínios dele são dos seus projetos.', { capability: 'settings.manage' })
          }
          // The key that was left in the machine reaches the whole account, and there nobody checks whose each name is.
          if (!usable() && (action === 'provision' || (reads && provider === 'hostinger'))) { need(); throw new HttpError(409, 'O painel ainda não tem uma conta de DNS. Peça a um administrador para abrir uma máquina e conectar a Hostinger em Ajustes, Provedor.', { setup: true }) }
        }
        if (action === 'configure' && typeof body.hostingerToken === 'string' && body.hostingerToken.trim()) {
          const { hostingerToken, ...rest } = body
          await keepKey(call, hostingerToken.trim())
          const answer = await context.ask(call.machine!, call.principal!, { method: 'POST', path: '/v1/dns', body: rest })
          return answer.status === 200 && Array.isArray(answer.body.configured) ? { ...answer, body: { ...answer.body, configured: [...new Set(['hostingerToken', ...answer.body.configured])], relay: true, oldKey: answer.body.configured.includes('hostingerToken') } } : answer
        }
        return usable() ? old(call, next) : next()
      },
    },
    async open() {
      if (!store) return
      await store.open()
    },
    close() { closed = true; for (const stop of unlisten) stop(); wake() },
  }
}

/** Goes with the modules of main.ts, after the one of the names, to tie them to the board and to relay.json. */
export const withNames = (link: NamesLink): RelayModuleFactory => ({ services }) => { services.names?.connect(link); return {} }
