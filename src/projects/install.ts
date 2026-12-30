import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Command } from '../system/exec.ts'

/** What each lock file asks for, in the order they win over each other in the same folder. Nothing here writes a new lock. */
const NODE: [file: string, program: string, args: string[]][] = [
  ['bun.lock', 'bun', ['install', '--frozen-lockfile']], ['bun.lockb', 'bun', ['install', '--frozen-lockfile']],
  ['pnpm-lock.yaml', 'pnpm', ['install', '--frozen-lockfile']], ['yarn.lock', 'yarn', ['install', '--frozen-lockfile']],
  ['package-lock.json', 'npm', ['ci', '--no-audit', '--no-fund']], ['npm-shrinkwrap.json', 'npm', ['ci', '--no-audit', '--no-fund']]]
const OTHERS: typeof NODE = [
  ['go.mod', 'go', ['mod', 'download']], ['Cargo.lock', 'cargo', ['fetch', '--locked']], ['uv.lock', 'uv', ['sync', '--frozen']],
  ['poetry.lock', 'poetry', ['install', '--no-interaction']], ['composer.lock', 'composer', ['install', '--no-interaction']], ['Gemfile.lock', 'bundle', ['install']]]
const SKIP = new Set(['node_modules', 'vendor', 'target', 'dist', 'build', 'out', 'venv', 'worktrees'])

export type Install = Command & { cwd: string; /** Of the project: "" is its root. */ folder: string }

/** The commands that bring the dependencies of a project just cloned: its root and the folders right below, two levels down, each with its own lock file. */
export function installsOf(root: string, has: (program: string) => unknown, depth = 2): Install[] {
  const found: Install[] = []
  const visit = (folder: string, left: number) => {
    const cwd = join(root, folder), there = (file: string) => existsSync(join(cwd, file))
    const node = NODE.find(([file]) => there(file))
    if (node) found.push({ file: node[1], args: node[2], cwd, folder })
    // Without a lock, and only at the root: below it, it may be a part that the root installs.
    else if (!folder && there('package.json')) found.push(has('bun') ? { file: 'bun', args: ['install', '--no-save'], cwd, folder } : { file: 'npm', args: ['install', '--no-package-lock', '--no-audit', '--no-fund'], cwd, folder })
    for (const [file, program, args] of OTHERS) if (there(file)) found.push({ file: program, args, cwd, folder })
    if (left) try {
      for (const entry of readdirSync(cwd, { withFileTypes: true })) if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name)) visit(join(folder, entry.name), left - 1)
    } catch { /* A folder that cannot be read has nothing to install. */ }
  }
  visit('', depth)
  return found.slice(0, 12)
}
