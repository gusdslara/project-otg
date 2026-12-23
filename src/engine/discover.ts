import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Data } from '../common.ts'
import { webUrl } from '../kanban/domain.ts'
import type { Git } from './git.ts'
import type { GitHub, LocalProject } from './ports.ts'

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

/** Public address declared in the deploy manifest of the project. */
export function manifestUrl(dir: string): string | null {
  const manifest = json(join(dir, 'vps-deploy.json'))
  const domain = manifest?.domain ?? (Array.isArray(manifest?.domains) ? manifest.domains.find((item: Data) => item && !item.skip)?.domain : undefined)
  return typeof domain === 'string' && HOSTNAME.test(domain) ? 'https://' + domain.toLowerCase() + '/' : null
}

export async function describe(project: LocalProject, git: Git, github: GitHub): Promise<Data> {
  const match = REMOTE.exec(await git.originUrl(project.path) ?? '')
  const repo = project.repo ?? (match ? match[1] + '/' + match[2] : null)
  let url = manifestUrl(project.path)
  if (!url && repo) {
    const homepage = await github.homepage(repo).catch(() => null)
    try { if (homepage) url = webUrl(/^https?:/i.test(homepage) ? homepage : 'https://' + homepage) } catch { /* Free text in the repository settings. */ }
  }
  return { path: project.path, name: project.name, repo, url, testCommand: detectTest(project.path), targetBranch: await git.defaultBranch(project.path) ?? 'main' }
}
