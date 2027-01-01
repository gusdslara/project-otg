import type { ProjectKind } from '../../shared/published.ts'
import { run, which } from '../system/exec.ts'
import { ask, Unreached } from './answers.ts'

/** Where projects are published, asked to who publishes: GitHub, by the account of this machine, and the places apps take their updates from. */

type Data = Record<string, any>
export interface Release { tag: string; at: number; url: string; assets: string[] }
/** mine: the account of this machine writes in it. */
export interface Repository { repo: string; mine: boolean; fork: boolean; of?: string; private: boolean; homepage?: string; /** The one of the original, which comes along in a copy. */ ofHomepage?: string; topics: string[]; release?: Release; pages?: { url: string; at: number } }

const NAME = /^[\w.-]+\/[\w.-]+$/, AT_ONCE = 30
const FIELDS = `nameWithOwner isFork isPrivate homepageUrl viewerPermission parent { nameWithOwner homepageUrl } repositoryTopics(first: 15) { nodes { topic { name } } }
  latestRelease { ...R } releases(first: 5, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { ...R } }
  deployments(first: 1, environments: ["github-pages"], orderBy: { field: CREATED_AT, direction: DESC }) { nodes { createdAt latestStatus { state environmentUrl } } }`
const RELEASE = 'fragment R on Release { tagName isDraft publishedAt url releaseAssets(first: 40) { nodes { name } } }'

export function repositoryOf(row: Data): Repository {
  const release = [row.latestRelease, ...row.releases?.nodes ?? []].find(item => item && !item.isDraft && item.publishedAt), pages = row.deployments?.nodes?.[0]
  return {
    repo: String(row.nameWithOwner), mine: ['ADMIN', 'MAINTAIN', 'WRITE'].includes(row.viewerPermission), fork: row.isFork === true, private: row.isPrivate === true,
    ...(row.parent?.nameWithOwner ? { of: String(row.parent.nameWithOwner) } : {}), ...(row.parent?.homepageUrl ? { ofHomepage: String(row.parent.homepageUrl) } : {}), ...(row.homepageUrl ? { homepage: String(row.homepageUrl) } : {}),
    topics: (row.repositoryTopics?.nodes ?? []).map((item: Data) => String(item.topic?.name)),
    ...(release ? { release: { tag: String(release.tagName), at: Date.parse(release.publishedAt), url: String(release.url), assets: (release.releaseAssets?.nodes ?? []).map((item: Data) => String(item.name)) } } : {}),
    ...(pages?.latestStatus?.environmentUrl && ['SUCCESS', 'INACTIVE'].includes(pages.latestStatus.state) ? { pages: { url: String(pages.latestStatus.environmentUrl), at: Date.parse(pages.createdAt) } } : {}),
  }
}
/** Many repositories in one question. Undefined when nobody answered. */
export async function askGithub(repos: string[], token?: string): Promise<Map<string, Repository> | undefined> {
  if (!which('gh')) return
  const found = new Map<string, Repository>(), list = [...new Set(repos.filter(repo => NAME.test(repo)))]
  let heard = !list.length
  for (let from = 0; from < list.length; from += AT_ONCE) {
    const query = 'query {' + list.slice(from, from + AT_ONCE).map((repo, at) => { const [owner, name] = repo.split('/'); return `r${at}: repository(owner: "${owner}", name: "${name}") { ${FIELDS} }` }).join('\n') + '}\n' + RELEASE
    // With one that it does not see, gh ends with an error and still writes the others.
    const { out } = await run('gh', ['api', 'graphql', '-f', 'query=' + query], { timeout: 30_000, env: { GH_PROMPT_DISABLED: '1', GH_HOST: 'github.com', ...(token ? { GH_TOKEN: token } : {}) } })
    let data: Data | undefined
    try { data = JSON.parse(out).data } catch { /* Without an account, or without internet. */ }
    if (!data) continue
    heard = true
    // By the name that was asked: a repository that changed name answers with the new one. What the account does not see is of somebody else, as far as it knows.
    for (const [at, repo] of list.slice(from, from + AT_ONCE).entries()) { const row = data['r' + at]; if (row !== undefined) found.set(repo.toLowerCase(), row ? repositoryOf(row) : { repo, mine: false, fork: false, private: true, topics: [] }) }
  }
  return heard ? found : undefined
}

/** For what each file of a release is, by its name. */
export function kindsIn(assets: string[]): ProjectKind[] {
  const found = new Set<ProjectKind>()
  for (const name of assets.map(item => item.toLowerCase())) {
    if (/\.(sha256|sig|asc|txt|json|idsig)$/.test(name)) continue
    if (/\.(apk|aab)$/.test(name)) found.add(/(?<!companion.*)(wear|watch|relogio)(?!.*companion)/.test(name) ? 'watch' : /(^|[-_.])(tv|androidtv)([-_.]|$)/.test(name) ? 'tv' : 'phone')
    else if (/\.ipa$/.test(name)) found.add('phone')
    else if (/\.(appimage|exe|msi|deb|rpm|dmg|flatpak|snap|pkg)$/.test(name) || (/\.(zip|7z|tar\.\w+|tgz)$/.test(name) && /(windows|win(32|64)|linux|macos|darwin|x86_64|amd64)/.test(name) && !/source|src/.test(name))) found.add('desktop')
  }
  return [...found]
}

// ---------- hubs ----------

/**
 * A hub is a site where apps take their updates from: BASE/v1/index.json has the ones anybody sees, and BASE/v1/APP/CHANNEL.json has each one.
 * An app that is not in the list, or that asks for a password, is told as such.
 */
export const CHANNELS: Record<string, ProjectKind> = { android: 'phone', wearos: 'watch', androidtv: 'tv', tauri: 'desktop', desktop: 'desktop', ios: 'phone' }
export interface Outlet { channel: string; version?: string; at?: number; locked?: true; unlisted?: true }
/** The hub and the name of the app in it, from the address where the app looks for updates. */
export const hubOf = (address: string): { base: string; app: string } | undefined => { const [, base, app] = /^(https:\/\/[^/]+)\/v1\/([\w.-]+)\/(?:tauri|desktop|android|wearos|androidtv|ios)\.json$/.exec(address) ?? []; return base ? { base: base.toLowerCase(), app: app! } : undefined }

const json = (body: string): Data | undefined => { try { const value = JSON.parse(body); return value && typeof value === 'object' ? value : undefined } catch { return undefined } }
const outlet = (channel: string, said: Data): Outlet => { const at = Date.parse(said.date ?? said.pub_date ?? ''), version = said.versionName ?? said.version; return { channel, ...(typeof version === 'string' ? { version: version.slice(0, 60) } : {}), ...(Number.isFinite(at) ? { at } : {}) } }

/** What everybody sees in a hub. Undefined when it does not answer as one. */
export async function listHub(base: string): Promise<Map<string, Outlet[]> | undefined> {
  try {
    const { status, body } = await ask(base + '/v1/index.json', { read: 2 * 1024 * 1024 }), apps = status === 200 ? json(body)?.apps : undefined
    if (!Array.isArray(apps)) return
    return new Map(apps.slice(0, 2000).map((app: Data) => [String(app.id), Object.entries((app.channels ?? {}) as Data).filter(([name]) => Object.hasOwn(CHANNELS, name)).map(([name, said]) => outlet(name, said ?? {}))]))
  } catch { return }
}
/** An app that is not in the list, one channel at a time. Undefined when the hub did not answer, which is not the same as not being there. */
export async function findInHub(base: string, app: string): Promise<Outlet[] | undefined> {
  const found: Outlet[] = []
  for (const channel of Object.keys(CHANNELS)) {
    try {
      const { status, body } = await ask(base + '/v1/' + encodeURIComponent(app) + '/' + channel + '.json', { read: 256 * 1024 })
      if (status === 401 || status === 403) { found.push({ channel, locked: true, unlisted: true }); continue }
      const said = status === 200 ? json(body) : undefined
      if (!said || (said.appId !== undefined && said.appId !== app)) continue
      // The file itself may ask for the password, even when what is said about it does not.
      const file = [said.url, said.apks?.[0]?.url, ...Object.values((said.files ?? said.platforms ?? {}) as Data).map(item => item?.url)].find(url => typeof url === 'string' && url.startsWith(base + '/')), got = file ? await ask(file) : undefined
      found.push({ ...outlet(channel, said), ...(got && got.status >= 300 && got.status < 500 && got.status !== 404 ? { locked: true as const } : {}), unlisted: true })
    } catch (error) { if (error instanceof Unreached) return; throw error }
  }
  // Where everything is closed, a name that does not exist answers the same as one that does: then it is one line, and not one for each device.
  return found.length && found.every(item => item.locked && !item.version) ? found.slice(0, 1).map(({ locked, unlisted }) => ({ channel: '', locked, unlisted })) : found
}
