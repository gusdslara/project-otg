import { readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { digest } from './common.ts'

const SKIP = new Set(['node_modules', 'worktrees', 'vendor', 'target', 'dist', 'build', 'out', 'venv', '__pycache__'])

/** Git repositories below some folders. Worktrees and submodules (whose .git is a file) belong to another repository. */
export function findRepositories(roots: string[], depth = 5, limit = 500): { id: string; name: string; cwd: string }[] {
  const found = new Set<string>()
  const visit = (folder: string, left: number) => {
    if (found.size >= limit) return
    let entries
    try { entries = readdirSync(folder, { withFileTypes: true }) } catch { return }
    if (entries.some(entry => entry.name === '.git' && entry.isDirectory())) found.add(folder)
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

export const isFolder = (path: string) => { try { return statSync(path).isDirectory() } catch { return false } }
