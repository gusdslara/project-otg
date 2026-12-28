import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { digest } from './common.ts'
import { ignored } from './workspace.ts'

const SKIP = new Set(['node_modules', 'worktrees', 'vendor', 'target', 'dist', 'build', 'out', 'venv', '__pycache__'])

/** Git repositories below some folders, without the ones that an .otgignore leaves out. Worktrees and submodules (whose .git is a file) belong to another repository. */
export function findRepositories(roots: string[], depth = 5, limit = 500): { id: string; name: string; cwd: string }[] {
  const found = new Set<string>()
  const visit = (folder: string, left: number) => {
    if (found.size >= limit) return
    let entries
    try { entries = readdirSync(folder, { withFileTypes: true }) } catch { return }
    if (entries.some(entry => entry.name === '.git' && entry.isDirectory()) && !ignored(folder)) found.add(folder)
    if (left) for (const entry of entries) if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name)) visit(join(folder, entry.name), left - 1)
  }
  for (const root of roots) try { visit(realpathSync(root), depth) } catch { /* The folder is not there now. */ }
  return [...found].sort().map(cwd => {
    const name = basename(cwd)
    const slug = name.normalize('NFD').replace(/[^\w.-]+/g, '').replace(/^[^a-z0-9]+/i, '').slice(0, 60) || 'repo'
    // The suffix keeps the ID stable and unique, since sessions are saved with it.
    return { id: slug.toLowerCase() + '-' + digest(cwd).slice(0, 6), name, cwd }
  })
}

/** The repository a folder belongs to, whole: from a subfolder it is the root, and from a worktree the folder the worktree was made from. Without one, the folder itself. */
export function mainFolder(folder: string, home = homedir()): string {
  for (let at = folder; at !== dirname(at) && at !== home; at = dirname(at)) {
    const mark = join(at, '.git')
    try {
      if (statSync(mark).isDirectory()) return at
      // The mark of a worktree is only believed when the repository says the same of it.
      const own = realpathSync(resolve(at, /^gitdir:\s*(.+)$/m.exec(readFileSync(mark, 'utf8'))?.[1]?.trim() ?? ''))
      if (basename(dirname(own)) !== 'worktrees' || realpathSync(readFileSync(join(own, 'gitdir'), 'utf8').trim()) !== mark) return at
      const git = dirname(dirname(own))
      return basename(git) === '.git' ? dirname(git) : at
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return at }
  }
  return folder
}

/** Whether somebody works in this folder: not the home folder itself, not what programs keep for themselves, not what is temporary. */
export function isWorkFolder(folder: string, home: string, never: string[]): boolean {
  const inside = (root: string) => folder === root || folder.startsWith(root + sep)
  if (folder === home || home.startsWith(folder + sep) || folder.split(sep).length < 3 || never.some(root => inside(root) && !(home + sep).startsWith(root + sep))) return false
  if (['/tmp', '/var', '/proc', '/sys', '/dev', '/run', '/etc', '/usr', '/bin', '/sbin', '/lib', '/boot'].some(root => inside(root) && !home.startsWith(root + sep))) return false
  return !(inside(home) ? folder.slice(home.length) : folder).split(sep).some(name => name.startsWith('.') || name === 'node_modules')
}

export const isFolder = (path: string) => { try { return statSync(path).isDirectory() } catch { return false } }
