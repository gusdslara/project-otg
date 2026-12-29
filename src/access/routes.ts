import type { AuditEntry, Capability, Group, NewMachine, RelayInput, Role, SignIn as Login, User } from '../../shared/contract.ts'
import { CAPABILITIES } from '../../shared/contract.ts'
import { digest, HttpError, object, reply, type Data, type Reply } from '../common.ts'
import type { RelayCall, RelayContext, RelayModule } from '../relay-modules.ts'
import { leavingDeploy, needsPassword } from '../routes.ts'
import {
  activate, grantsOf, invited, languageOf, nameOf, newInvite, roleOf, signInName, TAKEN, unique, useInvite, validId, writeGrants, writeMembers, writeOrganization,
} from './accounts.ts'
import type { Account, Directory } from './directory.ts'
import { hashPassword, requireStrong } from './passwords.ts'
import type { Identity } from './principal.ts'
import { counterOf, newRecoveryCodes, newSecret, recoveryHash, typedCode } from './totp.ts'

export type SetupInput = RelayInput['POST setup']
export type MeInput = RelayInput['PATCH me']

const PAGE = 50
const BEGIN_MS = 10 * 60_000, ASK_AGAIN_MS = 10 * 60_000
const NO_ACCOUNTS = 'As contas ficam no Postgres. Configure o banco do intermediador para usar isto.'
const RESULTS: readonly unknown[] = ['ok', 'denied', 'failed', 'started'] satisfies AuditEntry['result'][]

/** Accounts, people, groups, machines and the log. Who may call each route was already checked against the table. */
export function accountsModule({ directory: accounts, accounts: relay, credentials, machines, audit, tellAdmins }: RelayContext): RelayModule {
  /** A secret waiting for the first right code. It only lives here, so an abandoned one is nothing. */
  const started = new Map<string, { secret: string; until: number }>()
  const asked = new Map<string, number>()

  const people = (): Directory => {
    if (!accounts) throw new HttpError(422, NO_ACCOUNTS)
    return accounts
  }
  const mine = (who?: Identity): Account => { people(); if (!who?.account) throw new HttpError(503, 'As contas não puderam ser lidas. Tente de novo em um minuto.'); return people().user(who.account.id) ?? who.account }
  const userOf = (id: string): Account => { const found = people().user(validId(id)); if (!found) throw new HttpError(404, 'Pessoa não encontrada.'); return found }
  const linkTo = (origin: string | undefined, token: string) => (origin ?? '') + '/#/convite/' + token

  function view(account: Account): User {
    const uses = credentials.list().flatMap(([, item]) => item.user === account.id ? [item.seenAt] : []), seen = Math.max(account.seenAt ?? 0, ...uses)
    return { ...relay.view(account), ...(seen ? { lastSeenAt: seen } : {}), ...(account.state === 'invited' && account.inviteUntil ? { inviteExpiresAt: account.inviteUntil } : {}) }
  }
  const group = (id: string): Group => {
    const found = people().groups().find(item => item.id === validId(id))
    if (!found) throw new HttpError(404, 'Grupo não encontrado.')
    return { ...found, grants: people().grantsOf(id) }
  }
  /** Ends what the person has open in browsers, and with `devices` also in every paired one. `but` is the login that asked for the change. */
  function endLogins(user: string, { but, devices = false }: { but?: string; devices?: boolean } = {}) {
    for (const [hash, item] of credentials.list()) if (item.user === user && hash !== but && (item.kind === 'web' || devices)) relay.end(hash)
    relay.dropNotices(user)
  }
  /** Whoever has just chosen the password does not type it again for the second factor or the first machine. */
  function enterConfirmed(account: Account, call: RelayCall): Reply {
    const answer = relay.enter(account, call)
    credentials.confirm(digest(answer.body.token))
    return answer
  }
  const knows = (machine: string) => Boolean(machines.get(machine))

  const routes: Record<string, (call: RelayCall) => Reply | Promise<Reply>> = {
    async 'POST setup'(call) {
      const tries = relay.attempt('ativar', call.ip, true)
      const account = await activate(people(), object(call.body), { typed: call.body?.code, right: tries.right })
      return enterConfirmed(account, call)
    },
    async 'POST invite'(call) {
      const { token, password, language } = object(call.body), directory = people()
      const tries = relay.attempt('convite', call.ip, true), gone = new HttpError(404, 'Este convite venceu, já foi usado ou não existe. Peça outro a um administrador.')
      // Only this person is read: the link may have been made by another process, and whoever has one may ask as many times as they want.
      const account = await directory.transaction(async query => { const found = await invited(query, token); return found ? (await query('select id, name, email, language from access.users where tenant_id = $1 and id = $2', [found]))[0] : undefined })
      if (!account) throw gone
      tries.right()
      const id: string = account.id
      if (password === undefined) return reply({ name: account.name, email: account.email })
      const saved = await hashPassword(requireStrong(password, [account.name, account.email, directory.organization()])), chosen = language === undefined ? account.language : languageOf(language)
      await directory.change(async query => {
        if (await useInvite(query, token) !== id) throw gone
        await query("update access.users set password = $3, language = $4, state = 'active' where tenant_id = $1 and id = $2", [id, JSON.stringify(saved), chosen])
      })
      // Whoever takes an account back wants nobody else in it, whatever they entered with.
      endLogins(id, { devices: true })
      const now = directory.user(id)!
      // Whoever got hold of the link still lacks the second factor.
      return now.totp ? reply({ name: now.name, email: now.email }) : enterConfirmed(now, call)
    },

    async 'PATCH me'({ who, body }) {
      const account = mine(who), data = object(body) as MeInput
      const next = { name: data.name === undefined ? null : nameOf(data.name), language: data.language === undefined ? null : languageOf(data.language), email: data.email === undefined ? null : signInName(data.email) }
      const renamed = next.email !== null && next.email !== account.email
      if (renamed && !credentials.confirmation(who!.hash).hour) throw needsPassword({ can: null, elevate: 'hour' })
      const organization = data.organization === undefined ? undefined : nameOf(data.organization, 'Organização')
      if (organization !== undefined && account.role !== 'admin') throw new HttpError(403, 'Só um administrador muda o nome da organização.')
      await unique(() => people().change(async query => {
        await query('update access.users set name = coalesce($3, name), language = coalesce($4, language), email = coalesce($5, email) where tenant_id = $1 and id = $2', [account.id, next.name, next.language, next.email])
        if (organization !== undefined) await writeOrganization(query, organization)
      }), TAKEN)
      const now = people().user(account.id)!
      if (organization !== undefined || renamed) audit({ user: { id: now.id, name: now.name }, ip: who!.ip ?? null, machine: null, action: 'PATCH me', target: now.email ?? undefined, result: 'ok', ...(organization === undefined ? {} : { params: { organization } }) })
      return reply({ user: view(now), organization: people().organization() })
    },
    async 'POST me/password'({ who, body }) {
      const account = mine(who), { current, next, devices } = object(body) as RelayInput['POST me/password'] & Data
      await relay.signIn.confirm(who!, current, 'A senha atual não confere.', 403)
      if (next === current) throw new HttpError(400, 'A senha nova é igual à atual.')
      const saved = await hashPassword(requireStrong(next, [account.name, account.email, people().organization()]))
      await people().change(query => query('update access.users set password = $3 where tenant_id = $1 and id = $2', [account.id, JSON.stringify(saved)]))
      endLogins(account.id, { but: who!.hash, devices: devices === true })
      return reply({ ok: true })
    },
    async 'POST me/totp'({ who, body, ip }) {
      const account = mine(who), { step, code } = object(body)
      if (step === 'begin') {
        if (account.totp) throw new HttpError(409, 'O segundo fator já está ligado.')
        // From then on the password alone does not open, so there must be something to type with it.
        if (!account.email) throw new HttpError(409, 'Antes, escolha o e-mail ou o usuário com que você entra.')
        relay.cipher.ready()
        const fresh = await newSecret(account.email)
        started.set(account.id, { secret: fresh.secret, until: Date.now() + BEGIN_MS })
        return reply(fresh)
      }
      const tries = relay.attempt('codigo ' + account.id, ip, true), wrong = () => new HttpError(403, 'O código não confere ou já foi usado. Espere o próximo e tente de novo.')
      if (step === 'finish') {
        const waiting = started.get(account.id)
        if (!waiting || waiting.until < Date.now()) { started.delete(account.id); throw new HttpError(409, 'Passou do tempo. Comece de novo e leia o QR novo.') }
        const counter = await counterOf(waiting.secret, typedCode(code))
        if (counter === undefined) throw wrong()
        tries.right()
        const recovery = newRecoveryCodes(), sealed = relay.cipher.seal(waiting.secret, account.id)
        await people().change(async query => {
          await query('update access.users set totp = $3, totp_counter = $4 where tenant_id = $1 and id = $2', [account.id, sealed, counter])
          await query('delete from access.recovery_codes where tenant_id = $1 and user_id = $2', [account.id])
          await query('insert into access.recovery_codes (tenant_id, user_id, hash) select $1, $2, unnest($3::text[])', [account.id, recovery.map(recoveryHash)])
        })
        started.delete(account.id)
        endLogins(account.id, { but: who!.hash })
        return reply({ recovery })
      }
      if (step !== 'remove') throw new HttpError(400, 'Passo desconhecido.')
      if (!account.totp) throw new HttpError(409, 'O segundo fator já está desligado.')
      if (!await relay.signIn.useCode(account, code)) throw wrong()
      tries.right()
      await people().change(async query => {
        await query('update access.users set totp = null, totp_counter = null where tenant_id = $1 and id = $2', [account.id])
        await query('delete from access.recovery_codes where tenant_id = $1 and user_id = $2', [account.id])
      })
      return reply({ ok: true })
    },
    'GET me/logins': ({ who }) => {
      const id = who!.account?.id ?? null
      const items: Login[] = credentials.list().filter(([hash, item]) => item.user === id && !credentials.expired(item) && !credentials.gone(hash, item)).map(([hash, { kind, name, ip, createdAt, seenAt, machine }]) =>
        ({ id: hash, kind, name, ...(ip ? { ip } : {}), createdAt, seenAt, current: hash === who!.hash, ...(machine ? { machine } : {}) }))
      return reply({ items: items.sort((a, b) => Number(b.current) - Number(a.current) || b.seenAt - a.seenAt) })
    },
    async 'DELETE me/logins/:id'({ who, params }) {
      const record = credentials.get(params.id)
      if (!record || record.user !== (who!.account?.id ?? null)) throw new HttpError(404, 'Este acesso já terminou.')
      await relay.endDevice(params.id)
      return reply({ ok: true })
    },
    'POST me/request-access': ({ who, body }) => {
      const account = mine(who), { machine, capability, note } = object(body), about = typeof note === 'string' ? note.trim().slice(0, 200) : ''
      if (!CAPABILITIES.includes(capability as Capability)) throw new HttpError(400, 'Permissão desconhecida.')
      const place = relay.machines(who!).find(item => item.id === machine)
      if (!place) throw new HttpError(404, 'Máquina indisponível.')
      const key = [account.id, machine, capability].join(' '), now = Date.now()
      for (const [old, at] of asked) if (now - at > ASK_AGAIN_MS) asked.delete(old)
      // Asking twice rings once.
      if (!asked.has(key)) {
        asked.set(key, now)
        audit({ user: { id: account.id, name: account.name }, ip: who!.ip ?? null, machine: place.id, action: 'me/request-access', target: capability, result: 'ok', params: { capability, ...(about ? { note: about } : {}) } })
        tellAdmins({ title: { text: 'Pedido de acesso' }, body: { text: '{{name}} pede mais acesso em {{machine}}.', params: { name: account.name, machine: place.name } }, hash: '#/ajustes/usuarios?lado=usuario:' + account.id })
      }
      return reply({ ok: true })
    },

    async 'POST machines'(call) {
      const { id, name, role, parent } = object(call.body) as NewMachine
      // Left by a machine with this code that was removed while the database was out.
      if (accounts?.granted(id) && !machines.get(id)) await accounts.change(query => query('delete from access.grants where tenant_id = $1 and machine = $2', [id]))
      machines.add({ id, name, role, ...(parent ? { parent } : {}) })
      return reply(relay.enrollment(id, call), 201)
    },
    'PATCH machines/:id': ({ params, body, who }) => {
      const data = object(body), here = () => relay.machines(who!).find(item => item.id === params.id), now = here()
      if (now) leavingDeploy(now, data, () => credentials.confirmation(who!.hash).fresh)
      machines.update(params.id, { name: data.name, role: data.role, icon: data.icon })
      return reply({ machine: here() })
    },
    async 'DELETE machines/:id'({ params }) {
      const child = machines.list().find(entry => entry.parent === params.id)
      if (child) throw new HttpError(409, 'Remova antes a máquina ' + (child.name ?? child.id) + ', que é um usuário Linux desta.')
      machines.remove(params.id)
      // Another machine with the same code must not be born with these grants. Left behind while the database is out, they go when it is added.
      if (accounts?.writable()) await accounts.change(query => query('delete from access.grants where tenant_id = $1 and machine = $2', [params.id]))
      return reply({ ok: true })
    },

    'GET users': () => reply({ items: people().users().map(view) }),
    async 'POST users'({ body, origin }) {
      const data = object(body), name = nameOf(data.name), email = signInName(data.email), role = roleOf(data.role), grants = role === 'admin' ? [] : grantsOf(data.grants ?? [], knows, role)
      const made = await unique(() => people().change(async query => {
        const [{ id }] = await query("insert into access.users (tenant_id, name, email, role, state, language) values ($1, $2, $3, $4, 'invited', $5) returning id", [name, email, role, data.language === undefined ? 'pt-BR' : languageOf(data.language)])
        await writeMembers(query, { user: id }, data.groups ?? [])
        await writeGrants(query, { user: id }, grants)
        return { id: id as string, ...await newInvite(query, id) }
      }), TAKEN)
      return reply({ user: view(userOf(made.id)), inviteUrl: linkTo(origin, made.token) }, 201)
    },
    async 'PATCH users/:id'({ who, params, body }) {
      const { id } = userOf(params.id), data = object(body), self = id === who!.account?.id
      const name = data.name === undefined ? null : nameOf(data.name), email = data.email === undefined ? null : signInName(data.email), asked = data.role === undefined ? undefined : roleOf(data.role)
      if (data.state !== undefined && !['active', 'disabled'].includes(data.state)) throw new HttpError(400, 'Estado desconhecido.')
      const state = await unique(() => people().change(async query => {
        // Read inside the change: somebody else, or the person with the invite, may have changed it a moment ago, and only what was asked may differ.
        const [now] = await query('select role, state, password is not null as chosen from access.users where tenant_id = $1 and id = $2', [id])
        if (!now) throw new HttpError(404, 'Pessoa não encontrada.')
        // Whoever never chose a password goes back to waiting for it.
        const role: Role = asked ?? now.role, state = data.state === 'active' ? now.chosen ? 'active' : 'invited' : data.state ?? now.state
        if (self && (role !== now.role || state !== now.state)) throw new HttpError(409, 'Outro administrador precisa mudar o seu papel ou desativar a sua conta.')
        const grants = data.grants === undefined ? undefined : role === 'admin' ? [] : grantsOf(data.grants, knows, role)
        await query('update access.users set name = coalesce($3, name), email = coalesce($4, email), role = $5, state = $6 where tenant_id = $1 and id = $2', [id, name, email, role, state])
        if (data.groups !== undefined) await writeMembers(query, { user: id }, data.groups)
        if (grants) await writeGrants(query, { user: id }, grants)
        if (state === 'disabled') await query('delete from access.invites where tenant_id = $1 and user_id = $2', [id])
        return state
      }), TAKEN)
      if (state === 'disabled') endLogins(id, { devices: true })
      return reply({ user: view(userOf(id)) })
    },
    async 'DELETE users/:id'({ who, params }) {
      const user = userOf(params.id)
      if (user.id === who!.account?.id) throw new HttpError(409, 'Outro administrador precisa remover a sua conta.')
      await people().change(query => query('delete from access.users where tenant_id = $1 and id = $2', [user.id]))
      endLogins(user.id, { devices: true })
      return reply({ ok: true })
    },
    async 'POST users/:id/invite'({ params, origin }) {
      const user = userOf(params.id)
      if (!user.email) throw new HttpError(409, 'Esta pessoa ainda não tem e-mail nem usuário para entrar.')
      const { token, expiresAt } = await people().change(async query => {
        if ((await query('select state from access.users where tenant_id = $1 and id = $2', [user.id]))[0]?.state === 'disabled') throw new HttpError(409, 'Esta conta está desativada. Ative antes de mandar um convite.')
        return newInvite(query, user.id)
      })
      return reply({ inviteUrl: linkTo(origin, token), expiresAt })
    },

    'GET groups': () => reply({ items: people().groups().map(({ id }) => group(id)) }),
    async 'POST groups'({ body }) {
      const data = object(body), name = nameOf(data.name), grants = grantsOf(data.grants ?? [], knows)
      const id = await unique(() => people().change(async query => {
        const [{ id }] = await query('insert into access.groups (tenant_id, name) values ($1, $2) returning id', [name])
        await writeMembers(query, { group: id }, data.members ?? [])
        await writeGrants(query, { group: id }, grants)
        return id as string
      }), 'Já existe um grupo com este nome.')
      return reply({ group: group(id) }, 201)
    },
    async 'PATCH groups/:id'({ params, body }) {
      const before = group(params.id), data = object(body), name = data.name === undefined ? null : nameOf(data.name), grants = data.grants === undefined ? undefined : grantsOf(data.grants, knows)
      await unique(() => people().change(async query => {
        await query('update access.groups set name = coalesce($3, name) where tenant_id = $1 and id = $2', [before.id, name])
        if (data.members !== undefined) await writeMembers(query, { group: before.id }, data.members)
        if (grants) await writeGrants(query, { group: before.id }, grants)
      }), 'Já existe um grupo com este nome.')
      return reply({ group: group(before.id) })
    },
    async 'DELETE groups/:id'({ params }) {
      const { id } = group(params.id)
      await people().change(query => query('delete from access.groups where tenant_id = $1 and id = $2', [id]))
      return reply({ ok: true })
    },

    async 'GET audit'({ query: asked = {} }) {
      const { before, user, machine, result } = asked, where: string[] = [], values: unknown[] = []
      const add = (text: string, value: unknown) => { values.push(value); where.push(text.replace('?', '$' + (values.length + 1))) }
      if (before) { if (!/^\d{1,18}$/.test(before)) throw new HttpError(400, 'Página inválida.'); add('id < ?', before) }
      if (user) add('user_id = ?', validId(user))
      if (machine) add('machine = ?', machine)
      if (result) { if (!RESULTS.includes(result)) throw new HttpError(400, 'Resultado desconhecido.'); add('result = ?', result) }
      const rows = await people().transaction(query => query(`select * from access.audit where tenant_id = $1${where.map(part => ' and ' + part).join('')} order by id desc limit ${PAGE + 1}`, values))
      const items = rows.slice(0, PAGE).map((row): AuditEntry => ({ id: String(row.id), at: row.at.getTime(), user: row.user_name === null ? null : { id: row.user_id ?? 'local', name: row.user_name }, ip: row.ip, machine: row.machine, action: row.action,
        ...(row.target === null ? {} : { target: row.target }), ...(row.params === null ? {} : { params: row.params }), result: row.result, ...(row.detail === null ? {} : { detail: row.detail }) }))
      return reply({ items, ...(rows.length > PAGE ? { next: items.at(-1)!.id } : {}) })
    },
  }
  return { routes }
}
