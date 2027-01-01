import type { GitlabProjects } from '../../shared/contract.ts'
import { placeOf } from '../../shared/forge.ts'
import { HttpError, type Data } from '../common.ts'
import { ask, GitlabError, projectAt } from './gitlab-api.ts'
import { signedHosts } from './gitlab-hosts.ts'

export const NO_ACCOUNT = 'Esta máquina não tem conta do GitLab. Entre em Ajustes, Contas e Drive.'
/** Someone who can send code there: Developer or more. */
const DEVELOPER = 30
const MANY = 50

/** The projects the accounts of this machine take part in, the ones with recent work first. A server that does not answer does not hide the others. */
export async function gitlabProjects({ host, search, groups }: { host?: string; search?: string; groups?: boolean }): Promise<GitlabProjects> {
  const signed = signedHosts().map(item => item.host), hosts = host === undefined ? signed : signed.filter(name => name === host)
  if (!hosts.length) throw new HttpError(409, NO_ACCOUNT)
  const term = search ? '&search_namespaces=true&search=' + encodeURIComponent(search) : ''
  const lists = await Promise.allSettled(hosts.map(async name => {
    const [projects, places] = await Promise.all([
      ask(name, 'projects?membership=true&simple=true&archived=false&order_by=last_activity_at&sort=desc&per_page=' + MANY + term),
      groups ? ask(name, 'groups?min_access_level=' + DEVELOPER + '&order_by=path&per_page=100') : { data: [] },
    ])
    const items = (projects.data as Data[]).flatMap(({ path_with_namespace: path, description, last_activity_at }) => {
      const repo = name + '/' + path, at = Date.parse(last_activity_at)
      return placeOf(repo) ? [{ repo, ...(typeof description === 'string' && description.trim() ? { description: description.trim().slice(0, 300) } : {}), ...(at ? { at } : {}) }] : []
    })
    return { items, groups: (places.data as Data[]).map(group => name + '/' + group.full_path) }
  }))
  const answered = lists.flatMap(list => list.status === 'fulfilled' ? [list.value] : [])
  if (!answered.length) throw (lists[0] as PromiseRejectedResult).reason
  return {
    servers: signed, items: answered.flatMap(list => list.items).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, MANY),
    ...(groups ? { groups: answered.flatMap(list => list.groups) } : {}), ...(answered.length < hosts.length ? { missed: hosts.filter((_, at) => lists[at]!.status === 'rejected') } : {}),
  }
}

/** Creates an empty project, in a group or in the account itself. One that was left empty by an attempt that failed is used again. */
export async function createProject({ host, group, name, visibility }: { host: string; group?: string; name: string; visibility: 'private' | 'public' }): Promise<string> {
  const owner = group ?? String((await ask(host, 'user')).data.username)
  const inside = group ? { namespace_id: (await ask(host, 'groups/' + encodeURIComponent(group) + '?with_projects=false')).data.id } : {}
  let made: Data
  try { made = (await ask(host, 'projects', { method: 'POST', body: { name, path: name, visibility, ...inside } })).data } catch (error) {
    if (!(error instanceof GitlabError) || error.answer !== 400) throw error
    const there = await ask(host, projectAt(owner + '/' + name)).then(({ data }) => data as Data, () => undefined)
    if (!there) throw error
    if (there.empty_repo !== true || there.visibility !== visibility) throw new HttpError(409, 'Já existe um projeto com este nome neste lugar do GitLab.')
    made = there
  }
  const repo = host + '/' + made.path_with_namespace
  if (!placeOf(repo)) throw new HttpError(502, 'O GitLab recusou a operação.')
  return repo
}
