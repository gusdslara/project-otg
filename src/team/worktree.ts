import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { git } from '../workspace.ts'

/** A hook of the repository would run with what the OTG has. */
const QUIET = ['-c', 'core.hooksPath=/dev/null']
const line = async (cwd: string, args: string[]) => (await git(cwd, args)).trim()
const has = (cwd: string, commit: string) => line(cwd, ['rev-parse', '--verify', '-q', commit + '^{commit}']).catch(() => '')

export const slugOf = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'frente'

/** From where a front begins. Any of them may be unknown to this machine. */
export interface Base { commit?: string; /** Of the front it waited for. */ branch?: string }
export interface Placed { cwd: string; branch: string; /** What it began from, as the person says it, and the commit. */ from: string; at: string; missing: boolean }

/**
 * A folder and a branch only for this front. Undefined where there is no repository with a commit: then it works in the folder of the project.
 * Called again with the same run it gives the same folder, because the service may have fallen in the middle.
 */
export async function placeFront({ folder, run, title, base, root, fetch }: { folder: string; run: string; title: string; base: Base; root: string; fetch: boolean }): Promise<Placed | undefined> {
  const top = await line(folder, ['rev-parse', '--show-toplevel']).catch(() => '')
  if (!top || !await has(top, 'HEAD')) return
  const [id, attempt = '1'] = run.split('.'), name = slugOf(title) + '-' + id!.replace(/-/g, '').slice(0, 6) + (attempt === '1' ? '' : '-' + attempt), branch = 'otg/' + name
  const inner = relative(realpathSync(top), realpathSync(folder)), wanted = join(root, basename(top) + '-' + name), within = (path: string) => inner && existsSync(join(path, inner)) ? join(path, inner) : path
  if (existsSync(wanted) && await line(wanted, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '') === branch) return { cwd: within(wanted), branch, from: '', at: '', missing: false }
  const remote = await line(top, ['remote']).catch(() => '')
  const known = async (): Promise<[string, string] | undefined> => {
    const branch = base.branch && (await has(top, 'refs/heads/' + base.branch) || await has(top, 'refs/remotes/origin/' + base.branch))
    if (branch) return [branch, base.branch!]
    const commit = base.commit && await has(top, base.commit)
    return commit ? [commit, commit.slice(0, 8)] : undefined
  }
  let from = fetch ? undefined : await known()
  if (remote && (!from || (base.branch && from[1] !== base.branch))) { await git(top, [...QUIET, 'fetch', '--quiet', 'origin'], { timeout: 90_000 }).catch(() => ''); from = await known() }
  const missing = base.branch ? from?.[1] !== base.branch : Boolean(base.commit) && !from
  if (!from) {
    const head = fetch ? (await line(top, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')) || (await has(top, 'origin/main') && 'origin/main') || (await has(top, 'origin/master') && 'origin/master') || '' : ''
    const at = head || await line(top, ['rev-parse', 'HEAD'])
    from = [at, head || at.slice(0, 8)]
  }
  mkdirSync(root, { recursive: true, mode: 0o700 })
  // A branch left by a fall, without its folder.
  const left = await has(top, 'refs/heads/' + branch)
  if (left) await git(top, ['worktree', 'prune']).catch(() => '')
  await git(top, [...QUIET, 'worktree', 'add', '--quiet', ...(left ? [wanted, branch] : ['--no-track', '-b', branch, wanted, from[0]])], { timeout: 120_000 })
  return { cwd: within(wanted), branch, from: from[1], at: await has(top, from[0]), missing }
}

export interface Left { /** Files changed without a commit. */ files: string[]; /** Commits that are in no remote. */ commits: number }
/** What of a folder another machine does not see. */
export async function leftHere(cwd: string): Promise<Left & { head?: string; repository: boolean }> {
  try {
    const head = await line(cwd, ['rev-parse', 'HEAD'])
    const [status, count] = await Promise.all([git(cwd, ['status', '--porcelain', '-z']), line(cwd, ['rev-list', '--count', 'HEAD', '--not', '--remotes'])])
    return { repository: true, head, files: status.split('\0').filter(item => /^.. /.test(item)).map(item => item.slice(3)), commits: Number(count) || 0 }
  } catch { return { repository: false, files: [], commits: 0 } }
}

/** What a front left in its branch. */
export async function deliveredIn(cwd: string): Promise<{ branch: string | null; commit: string | null; pushed: boolean; dirty: number }> {
  const branch = await line(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => ''), left = await leftHere(cwd)
  return { branch: branch || null, commit: left.head ?? null, pushed: left.repository && left.commits === 0, dirty: left.files.length }
}
