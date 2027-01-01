import { placeOf } from '../../shared/forge.ts'
import type { Data } from '../common.ts'
import type { Forge, PullRequest } from '../engine/ports.ts'
import { ask, askAll, projectAt } from './gitlab-api.ts'

/** Why GitLab holds a merge that no amount of waiting solves: somebody has to do something there. */
const HELD: Record<string, string> = {
  not_approved: 'O MR precisa de aprovação no GitLab. Aprove e retome.',
  requested_changes: 'Alguém pediu mudanças no MR no GitLab. Resolva lá e retome.',
  draft_status: 'O MR está como rascunho no GitLab. Marque como pronto e retome.',
  discussions_not_resolved: 'Há conversas abertas no MR no GitLab. Resolva lá e retome.',
}
const OTHERS = new Set(['blocked_status', 'merge_request_blocked', 'jira_association_missing', 'title_regex', 'policies_denied', 'security_policy_violations', 'locked_paths', 'locked_lfs_files', 'status_checks_must_pass'])
const ACTIVE = ['created', 'waiting_for_resource', 'preparing', 'waiting_for_callback', 'pending', 'running', 'scheduled', 'canceling']

function mergeable(row: Data): Pick<PullRequest, 'mergeable' | 'blocked'> {
  const status = String(row.detailed_merge_status ?? '')
  // Before version 15.6 there is only the short answer.
  if (!status) return { mergeable: row.merge_status === 'can_be_merged' ? 'yes' : row.merge_status === 'cannot_be_merged' ? 'no' : 'unknown' }
  const blocked = HELD[status] ?? (OTHERS.has(status) ? 'O GitLab não libera o merge deste MR (' + status + '). Resolva lá e retome.' : undefined)
  return { mergeable: status === 'mergeable' ? 'yes' : ['conflict', 'need_rebase'].includes(status) ? 'no' : 'unknown', ...(blocked ? { blocked } : {}) }
}

/** A line that begins with "/" is an order to GitLab, such as /merge, with the power of this account. What an AI wrote never gives one. */
export const withoutOrders = (text: string) => text.replaceAll('@<!-- -->', '@\u200b').replace(/^([ \t>]*)\/(?=[a-z])/gim, '$1\u200b/')

/** GitLab through its REST API, with the account glab has in the server of each repository. */
export function createGitlab(): Forge {
  const at = (repo: string) => { const { host, path } = placeOf(repo)!; return { host, project: projectAt(path) } }

  /** The pipeline of exactly this commit. The one of a merge request may run on a commit that joins it with the target. */
  async function pipelineOf(host: string, project: string, row: Data): Promise<Data | undefined> {
    const head = row.head_pipeline as Data | null
    if (head?.sha === row.sha) return head!
    if (head) {
      const parents = await ask(host, project + '/repository/commits/' + encodeURIComponent(head.sha)).then(({ data }) => (data.parent_ids ?? []) as string[], () => [] as string[])
      if (parents.includes(row.sha)) return head
    }
    return (await ask(host, project + '/pipelines?sha=' + encodeURIComponent(row.sha) + '&order_by=id&sort=desc&per_page=1')).data[0]
  }
  /** What the pipeline says, in the words of the engine. */
  async function checksOf(host: string, project: string, row: Data): Promise<PullRequest['checks']> {
    const pipeline = row.sha ? await pipelineOf(host, project, row) : undefined, status = String(pipeline?.status ?? '')
    if (!pipeline) return { state: 'none', failed: [] }
    if (['success', 'skipped'].includes(status)) return { state: 'passed', failed: [] }
    if (status === 'manual') return { state: 'manual', failed: [] }
    if (ACTIVE.includes(status)) return { state: 'pending', failed: [] }
    const jobs = await askAll(host, project + '/pipelines/' + pipeline.id + '/jobs?scope[]=failed', 2).catch(() => [])
    const failed = jobs.filter(job => job.allow_failure !== true).map(job => String(job.name))
    return { state: 'failed', failed: failed.length ? failed : ['pipeline ' + pipeline.id + ' (' + status + ')'] }
  }
  async function get(repo: string, number: number): Promise<PullRequest> {
    const { host, project } = at(repo), row = (await ask(host, project + '/merge_requests/' + number)).data as Data
    // "locked" is the instant in which GitLab is merging.
    const state = row.state === 'merged' ? 'merged' : row.state === 'closed' ? 'closed' : 'open'
    const checks: PullRequest['checks'] = state === 'open' ? await checksOf(host, project, row) : { state: 'none', failed: [] }
    const can = row.state === 'locked' ? { mergeable: 'unknown' as const } : mergeable(row)
    // Only the pipeline is in the way, and it already said how it ended.
    if (row.detailed_merge_status === 'ci_must_pass' && ['failed', 'manual'].includes(checks.state)) Object.assign(can, { mergeable: 'yes' }, checks.state === 'manual' ? { blocked: 'A pipeline do MR espera um passo manual, e este projeto só aceita o merge com ela completa. Rode o passo no GitLab e retome.' } : {})
    return {
      number: row.iid, url: row.web_url, state, headSha: row.sha ?? '', ...can, checks,
      mergeSha: state === 'merged' ? row.merge_commit_sha ?? row.squash_commit_sha ?? row.sha ?? null : null,
    }
  }
  return {
    get,
    async find(repo, branch) {
      const { host, project } = at(repo)
      const rows = (await ask(host, project + '/merge_requests?state=opened&per_page=20&source_branch=' + encodeURIComponent(branch))).data as Data[]
      // A branch with the same name in somebody else's copy is not the one of the card.
      const mine = rows.find(row => row.source_project_id === row.target_project_id)
      return mine ? get(repo, mine.iid) : null
    },
    async create(repo, { branch, base, title, body }) {
      const { host, project } = at(repo)
      const { data } = await ask(host, project + '/merge_requests', { method: 'POST', body: { source_branch: branch, target_branch: base, title, description: withoutOrders(body), remove_source_branch: false } })
      return get(repo, data.iid)
    },
    async merge(repo, number, sha) {
      const { host, project } = at(repo)
      // With "sha", GitLab answers 409 when the branch is no longer at this commit.
      await ask(host, project + '/merge_requests/' + number + '/merge', { method: 'PUT', body: { sha, should_remove_source_branch: false } })
    },
    async comment(repo, number, marker, body) {
      const { host, project } = at(repo), notes = project + '/merge_requests/' + number + '/notes', note = '<!-- otg:' + marker + ' -->'
      if ((await askAll(host, notes + '?sort=desc&order_by=created_at')).some(item => String(item.body).includes(note))) return
      await ask(host, notes, { method: 'POST', body: { body: withoutOrders(body) + '\n\n' + note } })
    },
    // A project of GitLab has no field for the address of its site.
    async homepage() { return null },
  }
}
