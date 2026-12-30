// Contas: quem entra, o que cada papel alcança, grupos, aparelhos e registro. É daqui que o servidor tira quem pode o quê.
import { CAPABILITIES, ROLES, reaches, type Capability, type Grant, type Place, type Role, type User } from '../../../shared/contract.ts'
import { Fail, isOld, Reply, world, type Part, type Pc } from '../core'
import { PASSWORD, type Row } from '../data'
import { infoOf } from './maquina'
import { machinesFor } from './painel'

const HOUR = 3_600_000, DAY = 24 * HOUR
const grant = (machine: string, projects: Grant['projects'], extras: Capability[] = []): Grant => ({ machine, projects, folders: [], extras })
function people(now = Date.now()): User[] {
  const user = (id: string, name: string, role: Role, more: Partial<User> = {}): User => ({ id, name, email: name.split(' ')[0]!.toLowerCase() + '@exemplo.com', role, language: 'pt-BR', groups: [], grants: [], state: 'active', secondFactor: false, lastSeenAt: now - 3 * HOUR, ...more })
  return [
    user('u-ana', 'Ana Souza', 'admin', { secondFactor: true, lastSeenAt: now }),
    user('u-caio', 'Caio Reis', 'dev', { grants: [grant('casa', '*', ['terminal.open', 'tools.manage']), grant('vps', [{ id: 'p-loja', path: '/srv/lojamodelo' }])], lastSeenAt: now - 20 * 60_000 }),
    user('u-bia', 'Bia Lima', 'qa', { groups: ['g-loja'], lastSeenAt: now - DAY }),
    user('u-davi', 'Davi Melo', 'support', { groups: ['g-loja'], state: 'invited', inviteExpiresAt: now + 2 * DAY, lastSeenAt: undefined }),
    user('u-eva', 'Eva Prado', 'sales', { grants: [grant('vps', [{ id: 'p-loja', path: '/srv/lojamodelo' }])], state: 'disabled', lastSeenAt: now - 40 * DAY }),
  ]
}
const teams = () => [{ id: 'g-loja', name: 'Equipe da LojaModelo', members: ['u-bia', 'u-davi'], grants: [grant('casa', [{ id: 'p-loja', path: '/home/demo/dev/lojamodelo' }]), grant('vps', [{ id: 'p-loja', path: '/srv/lojamodelo' }])] }]
const register = (now = Date.now()): Row[] => [
  { id: 'a-4', at: now - 12 * 60_000, user: { id: 'u-ana', name: 'Ana Souza' }, ip: '203.0.113.77', machine: 'vps', action: 'ops run unit.restart', target: 'caddy', params: { unit: 'docker:caddy' }, result: 'ok' },
  { id: 'a-3', at: now - 2 * HOUR, user: { id: 'u-caio', name: 'Caio Reis' }, ip: '203.0.113.81', machine: 'casa', action: 'terminal open', result: 'ok' },
  { id: 'a-2', at: now - 5 * HOUR, user: { id: 'u-bia', name: 'Bia Lima' }, ip: '203.0.113.90', machine: 'vps', action: 'ops run unit.stop', target: 'lojamodelo-web', result: 'denied', detail: 'O papel dela não inclui parar serviços.' },
  { id: 'a-1', at: now - 26 * HOUR, user: null, ip: '203.0.113.4', machine: null, action: 'login', result: 'failed', detail: 'Senha incorreta.' },
]
export const person = (): User => world.users.find(user => user.id === world.me) as User
const grantsOf = (user: User): Grant[] => [...user.grants, ...world.groups.filter(group => group.members.includes(user.id)).flatMap(group => group.grants as Grant[])]
/** O que a pessoa pode numa máquina: o papel, mais o que um administrador somou, só onde ela tem concessão. Aparelho pareado age como administrador. */
export function capsOn(machine: string, paired = false): Capability[] {
  const user = person(), rule = ROLES[user.role]
  if (paired || user.role === 'admin') return [...CAPABILITIES]
  const mine = grantsOf(user).filter(item => item.machine === machine)
  return mine.length ? [...new Set([...rule.can, ...mine.flatMap(item => item.extras).filter(extra => rule.grantable.includes(extra))])] : []
}
/** Um item da máquina está ao alcance de quem entrou? */
export function mayReach(machine: string, place: Place): boolean {
  const user = person(), mine = grantsOf(user).filter(item => item.machine === machine)
  return reaches({ id: user.id, role: user.role, projects: mine.some(item => item.projects === '*') ? '*' : mine.flatMap(item => (item.projects as { id: string }[]).map(project => project.id)), folders: mine.flatMap(item => item.folders) }, place)
}
export const shared = (): Capability[] => ROLES[person().role].can.filter(can => /^(cards|users|audit|settings)\./.test(can))
const reply = (token: string) => { const { id, name, role, language } = person(); return { token, ...(world.oldRelay ? {} : { user: { id, name, role, language } }), machines: [...world.pcs.values()].filter(pc => world.oldRelay || capsOn(pc.id).length).map(pc => ({ id: pc.id, online: pc.online })) } }
/** sure: quem acabou de criar a senha não a confirma de novo em seguida. */
const enter = (sure = false) => { const token = crypto.randomUUID(); world.tokens.set(token, { account: true }); if (sure) world.elevated.set(token, Date.now()); return new Reply(200, reply(token), world.oldRelay ? undefined : token) }
const INVITE_DAYS = 3, WEAK = 'Use uma senha com 12 caracteres ou mais.', CODE = '123456', ACTIVATION = 'AAAAA-BBBBB-CCCCC-DDDDD'
/** Só desta parte: a organização, os convites abertos (link → pessoa) e se a primeira conta ainda falta. */
const state = { organization: 'Loja Modelo Ltda', invites: new Map<string, string>(), setup: false, ended: false }
const strong = (password: unknown) => { if (typeof password !== 'string' || password.length < 12) throw new Fail(400, WEAK) }
const newInvite = (user: User, url: URL) => { const token = 'convite-' + crypto.randomUUID().slice(0, 8); state.invites.set(token, user.id); return { inviteUrl: url.origin + '/#/convite/' + token, expiresAt: Date.now() + INVITE_DAYS * DAY } }
const wrongCode = () => new Fail(403, 'O código não confere ou já foi usado. Espere o próximo e tente de novo.')
/** Uma mudança aceita deixa a linha dela, com os nomes de campo do servidor. */
const note = (action: string, more: Row = {}) => { const { id, name } = person(); world.audit.unshift({ id: 'a-' + (world.audit.length + 1), at: Date.now(), user: { id, name }, ip: '203.0.113.77', machine: null, action, result: 'ok', ...more }) }
const grantLine = (item: Grant) => item.machine + ': ' + (item.projects === '*' ? '*' : [...item.projects.map(project => project.path), ...item.folders].join(', ')) + item.extras.map(extra => ' ' + extra).join('')
const paramsOf = (body: Row) => { const { grants, ...rest } = body; return { ...rest, ...(grants ? { grants: grants.map(grantLine) } : {}) } }
/** Os membros ficam no grupo e na pessoa: mudar um lado muda o outro. */
const joined = () => { for (const user of world.users) user.groups = world.groups.filter(group => group.members.includes(user.id)).map(group => group.id) }
const join = (user: string, groups: string[]) => { for (const group of world.groups) group.members = [...group.members.filter((id: string) => id !== user), ...groups.includes(group.id) ? [user] : []] }
const one = (list: Row[], id: string, what: string) => { const found = list.find(item => item.id === id); if (!found) throw new Fail(404, what); return found }

function devices(pc: Pc, body: Row): Row | Reply {
  // Quem entrou com a senha ganha uma credencial própria do aparelho, revogável, como na máquina de verdade.
  if (body.action === 'create') {
    const name = String(body.name ?? '').trim()
    if (!name || name.length > 100) throw new Fail(400, 'Nome do aparelho inválido.')
    const created = { id: (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', ''), name, terminal: false }
    pc.devices.push(created)
    // A credencial criada vale de verdade: o app pareado por aqui entra com ela, sem terminal liberado.
    world.tokens.set('mock-' + created.id, { account: false })
    return new Reply(201, { token: 'mock-' + created.id, id: created.id, machine: isOld(pc) ? pc.data.machine : { ...pc.data.machine, ...infoOf(pc) } })
  }
  const device = pc.devices.find(d => d.id === body.device)
  if (!device) throw new Fail(404, 'Aparelho não encontrado.')
  if (body.action === 'revoke') { pc.devices = pc.devices.filter(d => d !== device); world.tokens.delete('mock-' + device.id) }
  else if (body.action === 'approve') delete device.pending
  else device.terminal = body.allowed === true
  return { ok: true }
}

export const contas: Part = {
  relay: {
    'GET access': () => world.oldRelay ? { passwordLogin: true } : { passwordLogin: true, protocol: 3, accounts: true, ...(state.setup ? { setup: true } : {}), email: state.setup ? 'required' : 'optional' },
    'POST login': ({ body }) => {
      if (state.setup) throw new Fail(503, 'Ative a conta do administrador para começar a usar.')
      const user = body.email === undefined ? undefined : world.users.find(item => item.email === body.email && item.state === 'active')
      if (body.email !== undefined && (!user || body.password !== PASSWORD)) throw new Fail(401, 'E-mail ou senha não conferem.')
      if (body.password !== PASSWORD) throw new Fail(401, 'Senha inválida.')
      if (user?.secondFactor && body.code !== CODE) throw new Fail(401, body.code ? 'O código não confere ou já foi usado. Espere o próximo e tente de novo.' : 'Digite o código do aplicativo autenticador.', { needsCode: true })
      if (user) world.me = user.id
      return enter()
    },
    'POST logout': ({ token, kept }) => { world.tokens.delete(token); return new Reply(200, { ok: true }, kept === token ? '' : undefined) },
    'POST session': ({ kept, body }) => {
      if (!kept) return {}
      if (world.tokens.has(kept) && body.end !== true) return reply(kept)
      world.tokens.delete(kept)
      return new Reply(200, body.end === true ? {} : { expired: true }, '')
    },
    'POST device': ({ body }) => { const id = crypto.randomUUID(), token = 'mock-' + id; world.tokens.set(token, { account: true }); note('device', { target: body.name }); return new Reply(201, { token, id }) },
    'POST elevate': ({ body, token }) => { if (body.password !== PASSWORD) throw new Fail(401, 'Senha inválida.'); const now = Date.now(); world.elevated.set(token, now); return { ok: true, expiresAt: now + HOUR, ...(world.oldRelay ? {} : { freshUntil: now + 5 * 60_000 }) } },
    'POST setup': ({ body }) => {
      if (!state.setup) throw new Fail(409, 'Esta instalação já foi ativada. Entre com a sua conta.')
      if (body.code !== ACTIVATION) throw new Fail(401, 'O código não confere, venceu ou já foi usado. Gere outro no servidor.')
      strong(body.password)
      Object.assign(world.users[0]!, { name: body.name, email: body.email, language: body.language, secondFactor: false })
      state.setup = false; state.organization = body.organization; world.me = world.users[0]!.id
      return enter(true)
    },
    'POST invite': ({ body }) => {
      const guest = world.users.find(user => user.id === state.invites.get(body.token))
      if (!guest) throw new Fail(404, 'Este convite venceu, já foi usado ou não existe. Peça outro a um administrador.')
      if (!body.password) return { name: guest.name, email: guest.email }
      strong(body.password)
      state.invites.delete(body.token)
      Object.assign(guest, { state: 'active', language: body.language ?? guest.language }); delete guest.inviteExpiresAt
      if (guest.secondFactor) return { name: guest.name, email: guest.email }
      world.me = guest.id
      return enter(true)
    },
    'GET me': ({ token }) => ({ user: person(), machines: machinesFor(!world.tokens.get(token)!.account), can: shared(), organization: state.organization }),
    'PATCH me': ({ body }) => { const { organization, ...rest } = body; Object.assign(person(), rest); if (organization !== undefined) state.organization = organization; return { user: person(), organization: state.organization } },
    'POST me/password': ({ body }) => { if (body.current !== PASSWORD) throw new Fail(403, 'A senha atual não confere.'); strong(body.next); if (body.devices === true) state.ended = true; note('me/password'); return { ok: true } },
    'POST me/totp': ({ body }) => {
      if (body.step === 'begin') return { uri: 'otpauth://totp/OTG:exemplo?secret=JBSWY3DPEHPK3PXP&issuer=OTG', secret: 'JBSWY3DPEHPK3PXP' }
      if (body.code !== CODE) throw wrongCode()
      Object.assign(person(), { secondFactor: body.step === 'finish' })
      note('me/totp', { params: { step: body.step } })
      return body.step === 'finish' ? { recovery: Array.from({ length: 10 }, (_, at) => 'exemplo-' + String(at + 1).padStart(4, '0')) } : { ok: true }
    },
    'GET me/logins': () => ({ items: [{ id: 'l-1', kind: 'web', name: 'Chrome no Linux', ip: '203.0.113.77', createdAt: Date.now() - DAY, seenAt: Date.now(), current: true }, ...state.ended ? [] : [{ id: 'l-2', kind: 'device', name: 'Celular S23', createdAt: Date.now() - 9 * DAY, seenAt: Date.now() - HOUR, current: false, machine: 'casa' }]] }),
    'DELETE me/logins/:id': () => { state.ended = true; return { ok: true } },
    'POST me/request-access': ({ body }) => { note('me/request-access', { machine: body.machine, target: body.capability }); return { ok: true } },
    'GET users': () => ({ items: world.users }),
    'POST users': ({ body, url }) => {
      if (world.users.some(user => user.email === body.email)) throw new Fail(409, 'Já existe uma pessoa com este e-mail ou usuário.')
      const user = { ...body, id: 'u-' + crypto.randomUUID().slice(0, 6), language: 'pt-BR', state: 'invited', inviteExpiresAt: Date.now() + INVITE_DAYS * DAY, secondFactor: false } as User
      world.users.push(user); join(user.id, user.groups)
      note('users', { target: user.name, params: paramsOf(body) })
      return new Reply(201, { user, inviteUrl: newInvite(user, url).inviteUrl })
    },
    'PATCH users/:id': ({ id, body }) => {
      const user = one(world.users, id, 'Pessoa não encontrada.')
      if (id === world.me && (body.role !== undefined && body.role !== user.role || body.state === 'disabled')) throw new Fail(409, 'Outro administrador precisa mudar o seu papel ou desativar a sua conta.')
      Object.assign(user, body)
      if (body.groups) join(id, body.groups)
      note('PATCH users/:id', { target: user.name, params: paramsOf(body) })
      return { user }
    },
    'DELETE users/:id': ({ id }) => {
      const user = one(world.users, id, 'Pessoa não encontrada.')
      if (id === world.me) throw new Fail(409, 'Outro administrador precisa remover a sua conta.')
      world.users = world.users.filter(item => item !== user); join(id, [])
      note('DELETE users/:id', { target: user.name })
      return { ok: true }
    },
    'POST users/:id/invite': ({ id, url }) => { const user = one(world.users, id, 'Pessoa não encontrada.') as User, made = newInvite(user, url); if (user.state === 'invited') user.inviteExpiresAt = made.expiresAt; note('users/:id/invite', { target: user.name }); return made },
    'GET groups': () => ({ items: world.groups }),
    'POST groups': ({ body }) => { const group = { ...body, id: 'g-' + crypto.randomUUID().slice(0, 6) }; world.groups.push(group); joined(); note('groups', { target: body.name, params: paramsOf(body) }); return new Reply(201, { group }) },
    'PATCH groups/:id': ({ id, body }) => { const group = Object.assign(one(world.groups, id, 'Grupo não encontrado.'), body); joined(); note('PATCH groups/:id', { target: group.name, params: paramsOf(body) }); return { group } },
    'DELETE groups/:id': ({ id }) => { const group = one(world.groups, id, 'Grupo não encontrado.'); world.groups = world.groups.filter(item => item !== group); joined(); note('DELETE groups/:id', { target: group.name }); return { ok: true } },
    'GET audit': ({ url }) => {
      const found = world.audit.filter(entry => ['user', 'machine', 'result'].every(key => { const wanted = url.searchParams.get(key); return !wanted || (key === 'user' ? entry.user?.id : entry[key]) === wanted }))
      const before = url.searchParams.get('before'), rest = before ? found.slice(found.findIndex(entry => entry.id === before) + 1) : found, items = rest.slice(0, 50)
      return { items, ...(rest.length > 50 ? { next: items.at(-1)!.id } : {}) }
    },
  },
  host: {
    // Parear por código é direto com a máquina, na rede local: pelo relay não existe.
    'POST pair': () => { throw new Fail(404, 'Operação desconhecida.') },
    'GET devices': ({ pc }) => ({ items: pc.devices }),
    'POST devices': ({ pc, body }) => devices(pc, body),
  },
  control: {
    // {} esquece a senha confirmada; {minutes}: ela foi confirmada há tantos minutos.
    elevation: body => { if (body.minutes === undefined) world.elevated.clear(); else for (const token of world.tokens.keys()) world.elevated.set(token, Date.now() - body.minutes * 60_000) },
    // Todo login venceu: a próxima resposta é 401 e a tela pede a senha.
    expire: () => { world.tokens.clear() },
    // {user}: quem está na frente da tela passa a ser outra pessoa (u-ana administra, u-caio programa, u-bia testa, u-eva vende).
    me: body => { world.me = body.user },
    // {on}: instalação nova, com a primeira conta por ativar (código AAAAA-BBBBB-CCCCC-DDDDD).
    setup: body => { state.setup = body.on !== false },
    // {pc, name}: um aparelho pareou por código e espera um administrador.
    paired: (body, pc) => { pc.devices.push({ id: 'f'.repeat(64), name: body.name ?? 'Tablet da loja', terminal: false, pending: true }) },
    // {on}: age como o relay 0.3.1, sem contas nem lista de máquinas.
    old: body => { world.oldRelay = body.on !== false },
  },
  reset() {
    Object.assign(state, { organization: 'Loja Modelo Ltda', invites: new Map([['convite-de-exemplo', 'u-davi']]), setup: false, ended: false })
    world.elevated.clear(); world.me = 'u-ana'; world.users = people(); world.groups = teams(); world.audit = register(); world.oldRelay = false
  },
}
