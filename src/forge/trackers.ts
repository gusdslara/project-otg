import { placeOf } from '../../shared/forge.ts'
import type { Data } from '../common.ts'
import { ask, projectAt } from './gitlab-api.ts'

/** The issues of a repository, the same for whoever keeps it. */
export interface Tracker {
  issues(repo: string, limit: number): Promise<Data[]>
  create(repo: string, title: string, body: string): Promise<string>
  rename(repo: string, number: number, title: string): Promise<string>
}
type Gh = (args: string[]) => Promise<string>
export const githubTracker = (gh: Gh): Tracker => ({
  issues: async (repo, limit) => JSON.parse(await gh(['issue', 'list', '--repo', repo, '--limit', String(limit), '--json', 'number,title,url,labels,state,updatedAt'])),
  create: (repo, title, body) => gh(['issue', 'create', '--repo', repo, '--title', title, '--body', body]),
  rename: (repo, number, title) => gh(['issue', 'edit', String(number), '--repo', repo, '--title', title]),
})
const at = (repo: string) => { const { host, path } = placeOf(repo)!; return [host, projectAt(path) + '/issues'] as const }
export const gitlabTracker: Tracker = {
  async issues(repo, limit) {
    const [host, path] = at(repo), { data } = await ask(host, path + '?state=opened&order_by=created_at&sort=desc&per_page=' + Math.min(limit, 100))
    return (data as Data[]).map(issue => ({ number: issue.iid, title: issue.title, url: issue.web_url, labels: (issue.labels as string[] ?? []).map(name => ({ name })), state: 'OPEN', updatedAt: issue.updated_at }))
  },
  async create(repo, title, description) { const [host, path] = at(repo); return (await ask(host, path, { method: 'POST', body: { title, description } })).data.web_url },
  async rename(repo, number, title) { const [host, path] = at(repo); return (await ask(host, path + '/' + number, { method: 'PUT', body: { title } })).data.web_url },
}
