import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isServer, placeOf } from '../../shared/forge.ts'

export const GITLAB = 'gitlab.com'
/** signed: glab has an account there. ssh: the name its addresses of ssh use, when it is another one. keyring: the token is not in the file, so it may be gone. */
export interface GitlabHost { host: string; signed: boolean; ssh: string; keyring?: true }

const files = (env: NodeJS.ProcessEnv) => [
  ...(env.GLAB_CONFIG_DIR ? [env.GLAB_CONFIG_DIR] : [join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'glab-cli'), join(homedir(), 'Library/Application Support/glab-cli')]),
].map(folder => join(folder, 'config.yml'))
const value = (text: string) => text.trim().replace(/^(["'])(.*)\1$/, '$2')

/** Only which servers there are and whether each one has an account. The token that may be in the file is never taken from it. */
export function hostsIn(text: string): GitlabHost[] {
  const found: GitlabHost[] = [], lines = text.split(/\r?\n/), from = lines.findIndex(line => /^hosts:\s*$/.test(line))
  let indent = -1, now: GitlabHost | undefined
  for (const line of from < 0 ? [] : lines.slice(from + 1)) {
    if (!line.trim() || /^\s*#/.test(line)) continue
    const [, space, rest] = /^(\s*)(.*)$/.exec(line)!
    if (!space) break
    if (indent < 0) indent = space.length
    if (space.length === indent) {
      const host = value(rest!.replace(/:\s*$/, '')).toLowerCase()
      now = isServer(host) && host !== 'github.com' ? { host, signed: false, ssh: host.split(':')[0]! } : undefined
      if (now) found.push(now)
      continue
    }
    const [, name, raw] = /^([a-z_]+):\s*(.*)$/.exec(rest!) ?? [], said = value(raw ?? '')
    if (!now || !said) continue
    if (name === 'token') { now.signed = true; delete now.keyring }
    if (name === 'use_keyring' && said === 'true' && !now.signed) { now.signed = true; now.keyring = true }
    if (name === 'ssh_host' && isServer(said)) now.ssh = said.toLowerCase()
  }
  return found
}

let kept: { mark: string; hosts: GitlabHost[] } | undefined
/** The servers glab knows, read again only when its file changes. gitlab.com is always one of them. */
export function gitlabHosts(env: NodeJS.ProcessEnv = process.env): GitlabHost[] {
  for (const file of files(env)) {
    try {
      const { mtimeMs, size, ino } = statSync(file), mark = [file, mtimeMs, size, ino].join(':')
      if (kept?.mark !== mark) {
        const hosts = hostsIn(readFileSync(file, 'utf8'))
        kept = { mark, hosts: hosts.some(item => item.host === GITLAB) ? hosts : [{ host: GITLAB, signed: false, ssh: GITLAB }, ...hosts] }
      }
      return kept.hosts
    } catch { /* No such file here. */ }
  }
  return [{ host: GITLAB, signed: false, ssh: GITLAB }]
}
export const signedHosts = (env?: NodeJS.ProcessEnv) => gitlabHosts(env).filter(item => item.signed)

/** "gitlab.com/group/name" when this address is of a GitLab. One that nobody signed in to is only known by its name, "gitlab.…". */
export function gitlabRepo(url: string, hosts = gitlabHosts()): string | undefined {
  const web = /^https:\/\/(?:[^@/\s]+@)?([^/\s]+)\/(\S+)$/i.exec(url), ssh = web ? null : /^(?:ssh:\/\/(?:[\w.-]+@)?([^/:\s]+)(?::\d+)?\/|(?:[\w.-]+@)([^/:\s]+):)(\S+)$/i.exec(url)
  const said = (web?.[1] ?? ssh?.[1] ?? ssh?.[2])?.toLowerCase().replace(/^altssh\.gitlab\.com$/, GITLAB).replace(/:443$/, ''), path = (web?.[2] ?? ssh?.[3])?.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '')
  if (!said || !path) return
  const host = hosts.find(item => web ? item.host === said : item.ssh === said || item.host.split(':')[0] === said)?.host ?? (/^gitlab\./.test(said) ? said : undefined)
  const repo = host && host + '/' + path
  return placeOf(repo)?.provider === 'gitlab' ? repo : undefined
}
