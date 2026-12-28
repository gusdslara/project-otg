import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const made = new Set<string>()
const sweep = () => { for (const path of made) try { rmSync(path, { recursive: true, force: true }) } catch { /* Somebody else is still writing there. */ } }
process.on('exit', sweep)

/** A folder of a test that is gone when its process ends, even if the test failed or a program it started wrote there after being ended. */
export function temporaryFolder(prefix: string): string {
  const path = mkdtempSync(join(tmpdir(), prefix))
  made.add(path)
  return path
}
