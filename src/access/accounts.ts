import { randomBytes } from 'node:crypto'
import { isAbsolute, normalize } from 'node:path'
import { CAPABILITIES, ROLES, type Capability, type Grant, type Language, type Role } from '../../shared/contract.ts'
import { digest, HttpError, secret, type Data } from '../common.ts'
import type { Account, Directory, Query } from './directory.ts'
import { hashPassword, requireStrong } from './passwords.ts'

const DAY = 86_400_000
export const INVITE_MS = 3 * DAY
const ACTIVATION_MS = DAY
const LANGUAGES: readonly string[] = ['pt-BR', 'es', 'en', 'fr'] satisfies Language[]
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** Letters and numbers nobody mixes up when typing what is on another screen. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export const nameOf = (value: unknown, what = 'Nome'): string => {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (!text || text.length > 100) throw new HttpError(400, what === 'Nome' ? 'Informe um nome com até 100 letras.' : 'Informe o nome da organização, com até 100 letras.')
  return text
}
/** What somebody types to enter: an e-mail or a user name. */
export function signInName(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!(text.includes('@') ? text.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(text) : /^[a-z0-9][a-z0-9._-]{1,63}$/i.test(text))) throw new HttpError(400, 'Informe um e-mail ou um nome de usuário, com letras, números, ponto e traço.')
  return text
}
export const languageOf = (value: unknown): Language => {
  if (!LANGUAGES.includes(String(value))) throw new HttpError(400, 'Idioma desconhecido.')
  return value as Language
}
export const roleOf = (value: unknown): Role => {
  if (typeof value !== 'string' || !Object.hasOwn(ROLES, value)) throw new HttpError(400, 'Papel desconhecido.')
  return value as Role
}

/** Grants as a screen sends them. `role` is only known for a person; a group may have people of several, and each one gets what the own role admits. */
export function grantsOf(value: unknown, knows: (machine: string) => boolean, role?: Role): Grant[] {
  if (!Array.isArray(value) || value.length > 200) throw new HttpError(400, 'Lista de acessos inválida.')
  const admitted: readonly Capability[] = role ? ROLES[role].grantable : [...new Set(Object.values(ROLES).flatMap(rule => rule.grantable))]
  const seen = new Set<string>()
  return value.map((item: Data) => {
    const { machine, projects, folders = [], extras = [] } = item ?? {}
    if (typeof machine !== 'string' || !knows(machine)) throw new HttpError(400, 'Um dos acessos é de uma máquina que não existe mais.')
    if (seen.has(machine)) throw new HttpError(400, 'Cada máquina entra uma vez só na lista de acessos.')
    seen.add(machine)
    const whole = projects === '*'
    if (!whole && (!Array.isArray(projects) || projects.length > 1000 || projects.some(project => typeof project?.id !== 'string' || !project.id || project.id.length > 128 || !folder(project.path)))) throw new HttpError(400, 'Lista de projetos inválida.')
    if (!Array.isArray(folders) || folders.length > 100 || !folders.every(folder)) throw new HttpError(400, 'Escreva a pasta com o caminho inteiro, como /home/ana/loja.')
    if (!Array.isArray(extras) || extras.some(extra => !CAPABILITIES.includes(extra))) throw new HttpError(400, 'Permissão desconhecida.')
    if (extras.some(extra => !admitted.includes(extra))) throw new HttpError(400, 'Este papel não aceita uma das permissões extras.')
    return { machine, projects: whole ? '*' : projects.map(({ id, path }: Data) => ({ id, path: tidy(path) })), folders: [...new Set(folders.map(tidy))], extras: [...new Set(extras as Capability[])] }
  })
}
/** The whole disk is "all the projects", said by its name. */
const folder = (path: unknown): path is string => typeof path === 'string' && path.length <= 4096 && isAbsolute(path) && !path.includes('\0') && normalize(path) !== '/' && !path.split('/').includes('..')
const tidy = (path: string) => normalize(path).replace(/\/$/, '')

export async function writeGrants(query: Query, owner: { user: string } | { group: string }, grants: Grant[]) {
  const column = 'user' in owner ? 'user_id' : 'group_id', id = 'user' in owner ? owner.user : owner.group
  await query(`delete from access.grants where tenant_id = $1 and ${column} = $2`, [id])
  for (const { machine, projects, folders, extras } of grants) {
    await query(`insert into access.grants (tenant_id, ${column}, machine, projects, folders, extras) values ($1, $2, $3, $4, $5, $6)`, [id, machine, JSON.stringify(projects), folders, extras])
  }
}
/** The groups of a person, or the people of a group. All of them must exist. */
export async function writeMembers(query: Query, owner: { user: string } | { group: string }, others: unknown) {
  if (!Array.isArray(others) || others.length > 1000 || others.some(id => !UUID.test(String(id)))) throw new HttpError(400, 'Lista de grupos ou pessoas inválida.')
  const ids = [...new Set(others as string[])], mine = 'user' in owner ? 'user_id' : 'group_id', theirs = 'user' in owner ? 'group_id' : 'user_id', id = 'user' in owner ? owner.user : owner.group
  const found = await query(`select id from access.${'user' in owner ? 'groups' : 'users'} where tenant_id = $1 and id = any($2::uuid[])`, [ids])
  if (found.length !== ids.length) throw new HttpError(400, 'Um dos grupos ou pessoas não existe mais.')
  await query(`delete from access.group_members where tenant_id = $1 and ${mine} = $2`, [id])
  if (ids.length) await query(`insert into access.group_members (tenant_id, ${mine}, ${theirs}) select $1, $2, unnest($3::uuid[])`, [id, ids])
}
/** A name or an e-mail that is taken, said as such. */
export async function unique<T>(work: () => Promise<T>, taken: string): Promise<T> {
  try { return await work() } catch (error) { if ((error as Data)?.code === '23505') throw new HttpError(409, taken); throw error }
}
export const TAKEN = 'Já existe uma pessoa com este e-mail ou usuário.'
export const validId = (id: string) => { if (!UUID.test(id)) throw new HttpError(404, 'Não encontrado.'); return id }

/** A link that lets somebody choose a password: the first one, or another in place of a lost one. The one sent before stops working. */
export async function newInvite(query: Query, user: string, token = secret(), ttl = INVITE_MS): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = Date.now() + ttl
  await query('delete from access.invites where tenant_id = $1 and (user_id = $2 or expires_at < now())', [user])
  await query('insert into access.invites (tenant_id, hash, user_id, expires_at) values ($1, $2, $3, $4)', [digest(token), user, new Date(expiresAt)])
  return { token, expiresAt }
}
/** Whoever this link is for, while it is worth. */
export async function invited(query: Query, token: unknown): Promise<string | undefined> {
  if (typeof token !== 'string' || !token || token.length > 200) return
  const [row] = await query("select i.user_id as id from access.invites i join access.users u on u.tenant_id = i.tenant_id and u.id = i.user_id where i.tenant_id = $1 and i.hash = $2 and i.expires_at > now() and u.state <> 'disabled'", [digest(token)])
  return row?.id
}
/** Uses the link up. Of two people with the same link at the same time, one gets nothing. */
export async function useInvite(query: Query, token: unknown): Promise<string | undefined> {
  const user = await invited(query, token)
  return user && (await query('delete from access.invites where tenant_id = $1 and hash = $2 returning user_id', [digest(String(token))])).length ? user : undefined
}

export const writeOrganization = (query: Query, name: string) =>
  query('insert into access.organization (tenant_id, name) values ($1, $2) on conflict (tenant_id) do update set name = excluded.name, updated_at = now()', [name])

// ---------- the first account ----------

/** An activation code never works as an invite, nor the other way around. */
const activation = (code: unknown) => 'ativar:' + String(code ?? '').slice(0, 100).toUpperCase().replace(/[^A-Z0-9]/g, '')
const pendingAdmin = (directory: Directory): Account | undefined => directory.pending() ? directory.users().find(user => user.legacy && user.state === 'invited') : undefined
const ALREADY = 'Esta instalação já foi ativada. Entre com a sua conta.'

/** The code that activates the administrator in the browser: one use, one day. It is shown once, to whoever installs, and never goes to a log. */
export async function issueActivation(directory: Directory): Promise<{ code: string; expiresAt: number }> {
  await directory.refresh()
  const admin = pendingAdmin(directory)
  if (!admin) throw new HttpError(409, ALREADY)
  const code = [...randomBytes(20)].map(byte => LETTERS[byte % LETTERS.length]).join('').replace(/(.{5})(?=.)/g, '$1-')
  const { expiresAt } = await directory.change(query => newInvite(query, admin.id, activation(code), ACTIVATION_MS))
  return { code, expiresAt }
}
export type FirstAccount = { organization: string; name: string; email: string; password: string; language?: Language }
/** Activates the administrator the migration left waiting. `code` is asked of who comes by the network; the installer, already inside the machine, has none. */
export async function activate(directory: Directory, input: FirstAccount | Data, code?: { typed: unknown; right?: () => void }): Promise<Account> {
  const admin = pendingAdmin(directory)
  if (!admin) throw new HttpError(409, ALREADY)
  const refused = () => new HttpError(401, 'O código não confere, venceu ou já foi usado. Gere outro no servidor.')
  if (code && await directory.transaction(query => invited(query, activation(code.typed))) !== admin.id) throw refused()
  // A field to correct is not a wrong guess of the code.
  code?.right?.()
  const organization = nameOf(input.organization, 'Organização'), name = nameOf(input.name), email = signInName(input.email), language = languageOf(input.language ?? 'pt-BR')
  const password = await hashPassword(requireStrong(input.password, [organization, name, email]))
  await directory.change(async query => {
    if (code && await useInvite(query, activation(code.typed)) !== admin.id) throw refused()
    const done = await query("update access.users set state = 'active', name = $3, email = $4, password = $5, language = $6 where tenant_id = $1 and id = $2 and state = 'invited' returning id", [admin.id, name, email, JSON.stringify(password), language])
    if (!done.length) throw new HttpError(409, ALREADY)
    await query('delete from access.invites where tenant_id = $1 and user_id = $2', [admin.id])
    await writeOrganization(query, organization)
  })
  return directory.user(admin.id)!
}
