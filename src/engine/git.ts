import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { digest } from '../common.ts'
import { mask } from '../kanban/text.ts'
import { agentEnv, inside, type Changed } from './guard.ts'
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

/** Whether some git of this person works in the folder now. Undefined where the system does not show the processes. */
function gitAlive(dir: string, own: string): boolean | undefined {
  let pids: string[]
  try { pids = readdirSync('/proc').filter(name => /^\d+$/.test(name)) } catch { return undefined }
  if (!pids.length) return undefined
  return pids.some(pid => {
    try {
      const command = readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0')
      if (!/^git(-|$)/.test(basename(command[0] ?? '')) || statSync('/proc/' + pid).uid !== process.getuid?.()) return false
      let cwd: string
      // One that cannot be looked at may be the one that holds the lock.
      try { cwd = readlinkSync('/proc/' + pid + '/cwd') } catch { return true }
      return [dir, own].some(path => cwd === path || inside(path, cwd)) || command.some(part => part.includes(dir) || part.includes(own))
    } catch { return false }
  })
}

/** Real git. Only network operations receive the environment with credentials. "cards" is where the worktrees of the cards live, the only place where a lock left behind is removed. */
export function createGit(options: { env?: NodeJS.ProcessEnv; localEnv?: Record<string, string>; timeoutMs?: number; cards?: string; lockMs?: number } = {}) {
  const remoteEnv = { ...(options.env ?? process.env), GIT_TERMINAL_PROMPT: '0' }
  const localEnv = options.localEnv ?? agentEnv()

  /** The private git folder of a worktree. Undefined for anything else. The agent can write in the folder, so what it points to has to point back. */
  function adminDir(path: string): string | undefined {
    try {
      const dir = realpathSync(path)
      const own = realpathSync(resolve(dir, /^gitdir: (.+)$/m.exec(readFileSync(join(dir, '.git'), 'utf8'))![1]!.trim()))
      return basename(dirname(own)) === 'worktrees' && realpathSync(dirname(resolve(own, readFileSync(join(own, 'gitdir'), 'utf8').trim()))) === dir ? own : undefined
    } catch { return }
  }
  const ofCards = (path: string) => { try { return options.cards !== undefined && inside(realpathSync(options.cards), realpathSync(path)) } catch { return false } }
  /** The same, only for the worktree of a card: above all, never of the checkout of the person. */
  const privateDir = (path: string) => ofCards(path) ? adminDir(path) : undefined
  /** Whether everything came out: git only writes the index of a new worktree after its last file. */
  const whole = (path: string) => { const own = adminDir(path); return own !== undefined && existsSync(join(own, 'index')) }
  /** Removes the lock that a git killed in the middle left in the worktree of a card. True when the way is free because of that. */
  async function unlock(path: string): Promise<boolean> {
    const own = privateDir(path)
    if (!own) return false
    const dir = realpathSync(path)
    let freed = false
    for (const name of ['index.lock', 'HEAD.lock']) {
      // Without an index the lock is of a checkout that did not end, and what is in the folder is only a part of the project.
      if (name === 'index.lock' && !whole(path)) continue
      const lock = join(own, name)
      const born = () => { try { return statSync(lock).mtimeMs } catch { return undefined } }
      for (let at = born(); at !== undefined; at = born()) {
        const alive = gitAlive(dir, own)
        if (alive) break
        // Where the processes cannot be seen, only time tells.
        const age = alive === undefined ? 10 * 60_000 : options.lockMs ?? 3000, left = at + age - Date.now()
        if (left > 5000) break
        if (left > 0) { await wait(Math.min(left, 250)); continue }
        rmSync(lock, { force: true })
        freed = true
        break
      }
    }
    return freed
  }

  async function run(cwd: string, args: string[], network = false, extra: Record<string, string> = {}): Promise<string> {
    try { return await launch(cwd, args, network, extra) } catch (error) {
      if (!(error instanceof GitError) || !/\.lock['’"]?: |another git process/i.test(error.output) || !await unlock(cwd)) throw error
      return launch(cwd, args, network, extra)
    }
  }
  async function launch(cwd: string, args: string[], network: boolean, extra: Record<string, string>): Promise<string> {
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
    // What git suggests for a folder that is gone and still registered; twice when the creation of it was cut in the middle.
    const force = /-f -f/.test(error.output) ? ['-f', '-f'] : /already registered|add -f/.test(error.output) ? ['-f'] : undefined
    if (!force) throw error
    return run(dir, ['worktree', 'add', ...force, ...args])
  })
  const clean = async (dir: string) => !(await run(dir, ['status', '--porcelain', '-z', ...WORK])).length
  const remoteRef = (branch: string) => 'refs/remotes/origin/' + branch

  return {
    unlock, whole,
    /** Removes a worktree made by the engine with everything in it. The git that a fall left behind may still be writing there: it ends first. */
    async discard(dir: string, path: string) {
      if (options.cards && !ofCards(path)) throw new Error('Pasta de worktree inválida.')
      const own = adminDir(path) ?? path
      for (const until = Date.now() + (options.timeoutMs ?? 180_000); gitAlive(path, own); await wait(100)) if (Date.now() > until) throw new Error('Um git ainda trabalha em ' + path + '.')
      if (!await test(dir, ['worktree', 'remove', '--force', '--force', path])) rmSync(path, { recursive: true, force: true })
    },
    /** The files of the commit as they are in it. What is not of the commit stays. */
    restore: (dir: string) => run(dir, ['reset', '--hard', '--quiet']),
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
      // Without the index every file that is not in the folder would be taken as removed from the project.
      if (!existsSync(resolve(dir, await line(dir, ['rev-parse', '--git-path', 'index']))) && await test(dir, ['rev-parse', '-q', '--verify', 'HEAD'])) throw new Error('A pasta ' + dir + ' está incompleta: falta o índice do git, e um commit apagaria arquivos do projeto.')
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
