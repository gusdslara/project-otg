import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { digest } from '../common.ts'
import { mask } from '../kanban/text.ts'
import { agentEnv, type Changed } from './guard.ts'
import { PRINTS } from './prints.ts'

const exec = promisify(execFile)
export type Git = ReturnType<typeof createGit>

// The repository configuration is writable by the agent, so nothing it could plant there may run with the engine's credentials.
const SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgSign=false', '-c', 'protocol.ext.allow=never', '-c', 'gc.auto=0']
const RISKY = '^(core\\.(hookspath|fsmonitor|sshcommand|gitproxy|askpass|editor|pager|worktree|attributesfile)|filter\\.|diff\\.|merge\\..*\\.driver|credential\\.|url\\.|remote\\.|include\\.|includeif\\.|gpg\\.|protocol\\.|http\\.|extensions\\.)'

// The pictures of the card are not part of the work: never committed, and never a reason to keep a folder.
const WORK = ['--', ':(top)', ':(top,exclude)' + PRINTS]

export class GitError extends Error {
  output: string
  constructor(action: string, output: string) {
    super('git ' + action + ' falhou: ' + mask(output).trim().slice(-600))
    this.output = output
  }
}

/** Real git. Only network operations receive the environment with credentials. */
export function createGit(options: { env?: NodeJS.ProcessEnv; localEnv?: Record<string, string>; timeoutMs?: number } = {}) {
  const remoteEnv = { ...(options.env ?? process.env), GIT_TERMINAL_PROMPT: '0' }
  const localEnv = options.localEnv ?? agentEnv()

  async function run(cwd: string, args: string[], network = false, extra: Record<string, string> = {}): Promise<string> {
    try {
      return (await exec('git', [...SAFE, ...args], { cwd, env: { ...(network ? remoteEnv : localEnv), ...extra }, timeout: options.timeoutMs ?? 180_000, maxBuffer: 64 * 1024 * 1024 })).stdout
    } catch (error) {
      const failed = error as { stderr?: string; stdout?: string; message: string }
      throw new GitError(args[0], [failed.stderr, failed.stdout].filter(Boolean).join('\n') || failed.message)
    }
  }
  const test = (cwd: string, args: string[]) => run(cwd, args).then(() => true, () => false)
  const line = async (cwd: string, args: string[]) => (await run(cwd, args)).trim()
  const paths = (text: string) => text.split('\0').filter(Boolean)
  // "git worktree prune" would also forget worktrees of the user that are on a disk not mounted now.
  const add = (dir: string, args: string[]) => run(dir, ['worktree', 'add', ...args]).catch(error => {
    if (!/already registered/.test(error.output)) throw error
    return run(dir, ['worktree', 'add', '-f', ...args])
  })
  const clean = async (dir: string) => !(await run(dir, ['status', '--porcelain', '-z', ...WORK])).length
  const remoteRef = (branch: string) => 'refs/remotes/origin/' + branch

  return {
    head: (dir: string) => line(dir, ['rev-parse', 'HEAD']),
    resolve: (dir: string, ref: string) => line(dir, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']),
    tree: (dir: string, ref: string) => line(dir, ['rev-parse', '--verify', '--end-of-options', ref + '^{tree}']),
    branch: (dir: string) => line(dir, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => null),
    clean,
    /** Tree with everything in the folder, committed or not, without touching the index of the agent. */
    async snapshot(dir: string): Promise<string> {
      const folder = mkdtempSync(join(tmpdir(), 'otg-index-'))
      try {
        const index = resolve(dir, await line(dir, ['rev-parse', '--git-path', 'index'])), env = { GIT_INDEX_FILE: join(folder, 'index') }
        // The copy keeps what git already knows about unchanged files, so large folders are not read again.
        if (existsSync(index)) copyFileSync(index, env.GIT_INDEX_FILE)
        await run(dir, ['add', '-A', ...WORK], false, env)
        return (await run(dir, ['write-tree'], false, env)).trim()
      } finally { rmSync(folder, { recursive: true, force: true }) }
    },
    commonDir: async (dir: string) => realpathSync(resolve(dir, await line(dir, ['rev-parse', '--git-common-dir']))),
    isAncestor: (dir: string, older: string, newer: string) => test(dir, ['merge-base', '--is-ancestor', older, newer]),
    hasBranch: (dir: string, branch: string) => test(dir, ['show-ref', '--verify', '--quiet', 'refs/heads/' + branch]),
    target: (branch: string) => remoteRef(branch),

    async originUrl(dir: string) { return line(dir, ['remote', 'get-url', 'origin']).catch(() => null) },
    async defaultBranch(dir: string) {
      const ref = await line(dir, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD']).catch(() => '')
      return ref.startsWith('origin/') ? ref.slice(7) : null
    },

    /** Updates only the remote-tracking reference; the user's branches and files stay as they are. */
    async fetch(dir: string, branch: string) {
      await run(dir, ['fetch', '--no-tags', '--no-write-fetch-head', 'origin', '+refs/heads/' + branch + ':' + remoteRef(branch)], true)
    },
    async remoteHead(dir: string, branch: string): Promise<string | null> {
      return (await run(dir, ['ls-remote', '--heads', 'origin', 'refs/heads/' + branch], true)).split(/\s/)[0] || null
    },

    addWorktree: (dir: string, path: string, branch: string, from: string | null) =>
      add(dir, from ? ['--no-track', '-b', branch, path, from] : [path, branch]),
    addDetached: (dir: string, path: string, sha: string) => add(dir, ['--detach', path, sha]),
    /** Without --force: git itself refuses when there is something not committed. */
    async removeWorktree(dir: string, path: string) {
      if (await clean(path).catch(() => false)) rmSync(join(path, PRINTS), { recursive: true, force: true })
      return test(dir, ['worktree', 'remove', path])
    },

    /** Everything the agent left, including the end of a merge. Returns the resulting commit. */
    async commitAll(dir: string, message: string): Promise<string> {
      await run(dir, ['add', '-A', ...WORK])
      // The agent may have added its pictures by itself.
      await run(dir, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ':(top)' + PRINTS])
      const merging = await test(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])
      const changed = !await test(dir, ['diff', '--cached', '--quiet', '--no-ext-diff'])
      if (merging || changed) await run(dir, ['commit', '--no-verify', '-m', message])
      return line(dir, ['rev-parse', 'HEAD'])
    },
    async merge(dir: string, ref: string, message: string): Promise<{ conflicts: string[] }> {
      try {
        await run(dir, ['merge', '--no-ff', '--no-verify', '-m', message, ref])
        return { conflicts: [] }
      } catch (error) {
        const conflicts = paths(await run(dir, ['diff', '--name-only', '--diff-filter=U', '-z']))
        if (!conflicts.length) throw error
        return { conflicts }
      }
    },
    async fastForward(dir: string, ref: string) { await run(dir, ['merge', '--ff-only', ref]) },
    /** Conflict markers left in the files that had conflicts. */
    markers: (dir: string, files: string[]) => files.length
      ? test(dir, ['grep', '-q', '--untracked', '-E', '^(<<<<<<<|>>>>>>>) ', '--', ...files.map(file => ':(literal)' + file)])
      : Promise.resolve(false),

    /** Never forced and never to another branch than the card's own. */
    async push(dir: string, branch: string) {
      if (!branch.startsWith('feature/')) throw new Error('O motor só envia branches de cards.')
      await run(dir, ['push', '--no-verify', 'origin', 'HEAD:refs/heads/' + branch], true)
    },

    async changes(dir: string, base: string, head: string): Promise<Changed[]> {
      const parts = paths(await run(dir, ['diff', '--no-ext-diff', '--no-renames', '--name-status', '-z', base + '...' + head]))
      return parts.flatMap((status, i) => i % 2 ? [] : [{ status: status[0], path: parts[i + 1] }])
    },
    patch: (dir: string, base: string, head: string, files: string[] = []) => run(dir, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '-U0', base + '...' + head,
      ...(files.length ? ['--', ...files.map(file => ':(literal)' + file)] : [])]),
    show: (dir: string, ref: string, file: string) => run(dir, ['show', '--no-textconv', ref + ':' + file]).catch(() => null),
    /** Changes when a setting that can run a program or redirect the remote changes. */
    async configKey(dir: string) {
      const read = (scope: string) => run(dir, ['config', scope, '--includes', '-z', '--get-regexp', RISKY]).catch(() => '')
      return digest(await read('--local') + '\n' + await read('--global')).slice(0, 24)
    },
  }
}
