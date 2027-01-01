import { join } from 'node:path'

const KEEP = /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z]+|TZ|TERM|COLORTERM|TMPDIR|JAVA_HOME|ANDROID_HOME|ANDROID_SDK_ROOT|GOPATH|GOROOT|CARGO_HOME|RUSTUP_HOME|BUN_INSTALL|NVM_DIR|PNPM_HOME|CHROME_PATH|PLAYWRIGHT_BROWSERS_PATH)$/

/**
 * Environment for the agents and for the tests they wrote. Nothing from GitHub, GitLab, deploy, DNS or the database goes in, and
 * the usual tools are told not to look for a saved login. Files readable by the same system user remain readable: see docs/kanban.md.
 */
export function agentEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(source)) if (value !== undefined && KEEP.test(name)) env[name] = value
  return {
    ...env, OTG_CARD: '1', CI: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false', SSH_ASKPASS: '/bin/false', GIT_SSH_COMMAND: '/bin/false',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '',
    GH_CONFIG_DIR: '/var/empty/otg-card', GH_PROMPT_DISABLED: '1', GLAB_CONFIG_DIR: '/var/empty/otg-card', GLAB_NO_PROMPT: 'true', DOCKER_CONFIG: '/var/empty/otg-card',
  }
}

/** Values that must never show up in a log or comment, taken from the environment of the host. */
export function secretValues(source: NodeJS.ProcessEnv = process.env): string[] {
  return Object.entries(source).filter(([name, value]) => value && value.length >= 8 && /TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE|CREDENTIAL/i.test(name)).map(([, value]) => value!)
}

const PROTECTED = [
  /(^|\/)\.(github|gitlab|circleci|husky|githooks|claude|agents|gemini|codex|cursor)\//, /(^|\/)(hooks|git-hooks)\//,
  /(^|\/)\.(gitlab-ci\.yml|gitmodules|gitattributes|mcp\.json|npmrc|pre-commit-config\.ya?ml)$/, /(^|\/)bunfig\.toml$/, /(^|\/)lefthook\.ya?ml$/, /(^|\/)Jenkinsfile$/,
  /(^|\/)(CLAUDE|AGENTS|GEMINI)(\.local)?\.md$/i,
  /(^|\/)(vps-deploy\.json|Caddyfile[^/]*|Procfile|fly\.toml|vercel\.json|netlify\.toml|wrangler\.(toml|jsonc?))$/,
  /(^|\/)(Dockerfile[^/]*|[^/]+\.Dockerfile|(docker-)?compose[^/]*\.ya?ml)$/i, /(^|\/)(deploy|\.kamal|k8s|terraform)\//, /(^|\/)config\/deploy[^/]*\.yml$/, /\.service$/,
  /(^|\/)\.env[^/]*$/, /(^|\/)\.envrc$/,
]
const MIGRATION = /(^|\/)(migrations?|db\/migrate)\/.+/i

export type Changed = { status: string; path: string }

/** Files whose change needs a person before the merge. A new migration is fine; touching one that exists is not. */
export function protectedFiles(changes: Changed[]): string[] {
  return changes.filter(({ status, path }) => PROTECTED.some(rule => rule.test(path)) || (status !== 'A' && MIGRATION.test(path))).map(({ path }) => path)
}

/** Scripts that decide what "the tests passed" means, or that run by themselves on install. */
export function scriptsChanged(before: string | null, after: string | null): boolean {
  const pick = (text: string | null) => {
    try {
      const scripts = JSON.parse(text ?? '{}').scripts ?? {}
      return Object.entries(scripts).filter(([name]) => /^(pre|post)?(test|check|install|prepare)(:|$)/.test(name)).map(([name, value]) => name + '=' + value).sort().join('\n')
    } catch { return 'inválido' }
  }
  // A project without tests gaining its first script is what the card should do.
  const old = pick(before)
  const next = pick(after)
  if (old === next) return false
  const kept = new Set(next.split('\n'))
  return old.split('\n').some(line => line && !kept.has(line)) || next.split('\n').some(line => /^(pre|post)?(install|prepare)/.test(line) && !old.split('\n').includes(line))
}

/** Files that usually are a credential by themselves. */
export const secretFile = (path: string) =>
  (/(^|\/)\.env(\.[^/]+)?$/.test(path) && !/\.(example|sample|template|dist)$/.test(path))
  || /\.(pem|p12|pfx|jks|keystore|kdbx)$/i.test(path) || /(^|\/)(id_(rsa|ed25519|ecdsa)|\.netrc|\.npmrc|credentials\.json)$/.test(path)

export const inside = (folder: string, path: string) => path === folder || path.startsWith(join(folder, '/'))
