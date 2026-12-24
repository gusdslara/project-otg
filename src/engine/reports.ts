import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SKIP = new Set(['node_modules', '.git', '.gradle', 'src', 'dist'])

/** JUnit files written by this run of Gradle or Maven, which print no count when everything passes. */
export function junitFiles(dir: string, since: number): string[] {
  const found: string[] = []
  const walk = (folder: string, depth: number) => {
    let entries
    try { entries = readdirSync(folder, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (found.length >= 2000) return
      const path = join(folder, entry.name)
      if (entry.isDirectory()) { if (depth < 8 && !SKIP.has(entry.name)) walk(path, depth + 1); continue }
      if (!entry.isFile() || !/^TEST-.*\.xml$/.test(entry.name) || !/[\\/](test-results|surefire-reports|failsafe-reports)[\\/]/.test(path)) continue
      const { mtimeMs, size } = statSync(path)
      // File systems keep whole seconds in some places, so a second of slack avoids losing a report of this run.
      if (mtimeMs >= since - 1000 && size <= 5 * 1024 * 1024) found.push(readFileSync(path, 'utf8'))
    }
  }
  walk(dir, 0)
  return found
}
