import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Data } from '../common.ts'
import { webUrl } from '../kanban/domain.ts'
import type { Git } from './git.ts'
import { gitlabRepo } from '../forge/gitlab-hosts.ts'
import type { Forge, LocalProject } from './ports.ts'

const REMOTE = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/
const HOSTNAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i

const json = (file: string): Data | undefined => {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined }
}

/** Test command of a folder when the project has none configured. */
export function detectTest(dir: string): string | null {
  const has = (name: string) => existsSync(join(dir, name))
  const scripts = json(join(dir, 'package.json'))?.scripts ?? {}
  const script = ['test', 'check'].find(name => typeof scripts[name] === 'string' && !/no test specified/.test(scripts[name]))
  if (script) {
    const runner = has('bun.lock') || has('bun.lockb') ? 'bun' : has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm'
    return runner + ' run ' + script
  }
  if (has('gradlew')) return './gradlew test'
  if (has('mvnw')) return './mvnw -q verify'
  if (has('go.mod')) return 'go test ./...'
  if (has('Cargo.toml')) return 'cargo test'
  return null
}

/** What the manifest of a folder says: the address, null when it is not a host name, undefined without a manifest. */
function manifestIn(dir: string): string | null | undefined {
  const manifest = json(join(dir, 'vps-deploy.json'))
  if (!manifest) return undefined
  const domain = manifest.domain ?? (Array.isArray(manifest.domains) ? manifest.domains.find((item: Data) => item && !item.skip)?.domain : undefined)
  return typeof domain === 'string' && HOSTNAME.test(domain) ? 'https://' + domain.toLowerCase() + '/' : null
}
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'target', 'vendor'])
/**
 * Public address declared in the deploy manifest of the project. A manifest at the root decides. Without one, the part that is
 * published may be a folder of the project, such as api/ or server/: it counts when all the manifests found there say the same address.
 */
export function manifestUrl(dir: string): string | null {
  const own = manifestIn(dir)
  if (own !== undefined) return own
  let folders: string[] = []
  try { folders = readdirSync(dir, { withFileTypes: true }).filter(item => item.isDirectory() && !item.name.startsWith('.') && !SKIPPED.has(item.name)).slice(0, 80).map(item => join(dir, item.name)) } catch { /* A folder that cannot be read has no manifest to show. */ }
  const found = new Set(folders.map(manifestIn).filter(url => url !== undefined))
  return found.size === 1 ? [...found][0]! : null
}

export async function describe(project: LocalProject, git: Git, forge: Forge): Promise<Data> {
  const origin = await git.originUrl(project.path) ?? '', match = REMOTE.exec(origin)
  const repo = project.repo ?? (match ? match[1] + '/' + match[2] : gitlabRepo(origin) ?? null)
  let url = manifestUrl(project.path)
  if (!url && repo) {
    const homepage = await forge.homepage(repo).catch(() => null)
    try { if (homepage) url = webUrl(/^https?:/i.test(homepage) ? homepage : 'https://' + homepage) } catch { /* Free text in the repository settings. */ }
  }
  return { path: project.path, name: project.name, repo, url, testCommand: detectTest(project.path), targetBranch: await git.defaultBranch(project.path) ?? 'main' }
}
