import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import type { Data } from '../common.ts'
import { mask } from '../kanban/text.ts'
import type { Forge, PullRequest } from './ports.ts'

const exec = promisify(execFile)
/** The field for the site of a repository often has one of these, which is a page about it and not where it runs. */
const ABOUT = /(^|\.)(github\.com|gitlab\.com|discord\.(gg|com)|t\.me|youtube\.com|youtu\.be|twitter\.com|x\.com|reddit\.com|medium\.com|patreon\.com|ko-fi\.com|play\.google\.com|apps\.apple\.com|npmjs\.com|crates\.io|pypi\.org|itch\.io|f-droid\.org)$/i
/** Where the repository says it runs. A copy brings the field of the original with it, and that is the site of somebody else. */
export function siteSaid(homepage: unknown, original?: unknown): string | null {
  if (typeof homepage !== 'string' || !homepage.trim() || homepage === original) return null
  try {
    const url = new URL(/^https?:/i.test(homepage) ? homepage.trim() : 'https://' + homepage.trim())
    return url.hostname.includes('.') && !ABOUT.test(url.hostname) ? url.href : null
  } catch { return null /* Free text in the repository settings. */ }
}
const FIELDS = 'number,url,state,headRefOid,mergeable,mergeCommit,statusCheckRollup'

export function parsePr(row: Data): PullRequest {
  const checks = (row.statusCheckRollup ?? []) as Data[]
  const results = checks.map(check => {
    // Commit statuses carry "state"; check runs carry "status" and, once completed, "conclusion".
    const value = String(check.state ?? (check.status === 'COMPLETED' ? check.conclusion : 'PENDING')).toUpperCase()
    return { name: String(check.name ?? check.context ?? 'check'), state: ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(value) ? 'passed' : ['PENDING', 'EXPECTED', ''].includes(value) ? 'pending' : 'failed' }
  })
  const failed = results.filter(check => check.state === 'failed').map(check => check.name)
  return {
    number: row.number, url: row.url, state: row.state === 'MERGED' ? 'merged' : row.state === 'CLOSED' ? 'closed' : 'open', headSha: row.headRefOid,
    mergeable: row.mergeable === 'MERGEABLE' ? 'yes' : row.mergeable === 'CONFLICTING' ? 'no' : 'unknown', mergeSha: row.mergeCommit?.oid ?? null,
    checks: { failed, state: failed.length ? 'failed' : results.some(check => check.state === 'pending') ? 'pending' : results.length ? 'passed' : 'none' },
  }
}

/** GitHub through the gh CLI logged in on this machine. */
export function createGithubCli(options: { token?: () => string | undefined; env?: NodeJS.ProcessEnv; run?: (args: string[]) => Promise<string> } = {}): Forge {
  const gh = options.run ?? (async (args: string[]) => {
    const token = options.token?.()
    try {
      // The folder is neutral on purpose: a repository's own configuration must not influence these calls.
      return (await exec('gh', args, { cwd: tmpdir(), timeout: 30_000, maxBuffer: 16 * 1024 * 1024,
        env: { ...(options.env ?? process.env), GH_PROMPT_DISABLED: '1', GH_HOST: 'github.com', ...(token ? { GH_TOKEN: token } : {}) } })).stdout.trim()
    } catch (error) {
      throw new Error('GitHub: ' + mask(String((error as Data).stderr || (error as Error).message)).trim().slice(0, 400))
    }
  })
  const get = async (repo: string, number: number) => parsePr(JSON.parse(await gh(['pr', 'view', String(number), '--repo', repo, '--json', FIELDS])))
  return {
    get,
    async find(repo, branch) {
      const rows = (JSON.parse(await gh(['pr', 'list', '--repo', repo, '--head', branch, '--state', 'all', '--limit', '20', '--json', FIELDS + ',isCrossRepository'])) as Data[])
        .filter(row => !row.isCrossRepository).map(parsePr)
      return rows.find(pr => pr.state === 'open') ?? null
    },
    async create(repo, { branch, base, title, body }) {
      const url = (await gh(['pr', 'create', '--repo', repo, '--head', branch, '--base', base, '--title', title, '--body', body])).split('\n').at(-1)!
      return get(repo, Number(/\/pull\/(\d+)/.exec(url)?.[1]))
    },
    async merge(repo, number, sha) {
      const args = ['pr', 'merge', String(number), '--repo', repo, '--match-head-commit', sha]
      try { await gh([...args, '--merge']) } catch (error) {
        if (!/merge commits are not allowed|merge method/i.test((error as Error).message)) throw error
        await gh([...args, '--squash'])
      }
    },
    async comment(repo, number, marker, body) {
      const note = '<!-- otg:' + marker + ' -->'
      const found = await gh(['api', '--paginate', 'repos/' + repo + '/issues/' + number + '/comments?per_page=100', '--jq', '.[].body'])
      if (!found.includes(note)) await gh(['pr', 'comment', String(number), '--repo', repo, '--body', body + '\n\n' + note])
    },
    async homepage(repo) {
      const { homepage, fork, parent, permissions } = JSON.parse(await gh(['api', 'repos/' + repo, '--jq', '{homepage, fork, parent: {homepage: .parent.homepage}, permissions}'])) as Data
      // What this account cannot write in is of somebody else, and so is its site.
      return permissions?.push ? siteSaid(homepage, fork ? parent?.homepage : undefined) : null
    },
  }
}
