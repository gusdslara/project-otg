import { existsSync } from 'node:fs'
import { join, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ProjectKind, Published, PublishedPlace } from '../../shared/published.ts'
import { isNewer } from '../../shared/version.ts'
import type { Data } from '../common.ts'
import { siteSaid } from '../engine/github.ts'
import type { ProjectPlace } from '../modules.ts'
import { answering, createAnswers, isOutside } from './answers.ts'
import type { Clues } from './clues.ts'
import { repoOf } from './files.ts'
import { askGithub, CHANNELS, findInHub, hubOf, kindsIn, listHub, type Outlet, type Repository } from './outlets.ts'

/**
 * What each project is, whose it is and where it is published. No list of names is written here: it comes from the files of the project, from
 * GitHub, from the hubs its apps take updates from and from what this machine serves. Nobody waits for any of it.
 *
 * host.json may complete it: "published": { "domains": ["exemplo.com"], "owners": ["time"], "hubs": ["https://apps.exemplo.com"] }, or false to ask nothing outside.
 */

const BEAT_MS = 60_000, FIRST_MS = 8000, CLUES_MS = 10 * 60_000, OUTLETS_MS = 30 * 60_000, NAMES_MS = 30 * 60_000, /** Somebody pressing the button many times. */ AGAIN_MS = 20_000
const GAMES = ['game', 'games', 'jogo', 'jogos', 'videogame', 'video-game', 'recompilation', 'decompilation', 'gamedev']
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
const hostOf = (url: string) => { try { return new URL(url).hostname.toLowerCase() } catch { return '' } }
const numberIn = (text: string) => /\d+(?:\.\d+)+(?:-[\w.]+)?/.exec(text)?.[0]
const newest = (list: (string | undefined)[]) => list.reduce((best, item) => best === undefined || isNewer(item, best) ? item ?? best : best, undefined)

/** "loja-web" is the one of "loja.exemplo.com": the first part of the address that says something is in the name of the project. */
export function sameName(host: string, name: string): boolean {
  const parts = host.split('.').slice(0, -1), word = plain(parts.find(part => !/^(www|app|api|web|site|painel)$/.test(part)) ?? '')
  return word.length >= 4 && plain(name).includes(word)
}

interface Options {
  db: DatabaseSync; config: Data; projects(): ProjectPlace[]; clues(path: string): Promise<Clues>
  /** The IPs of this machine. */ addresses(): string[]
  watched(): boolean; changed(): void; now?: () => number
}
interface Outside { at: number; repos: [string, Repository][]; lists: [string, [string, Outlet[]][]][]; apart: [string, Outlet[]][] }

export function createPublished({ db, config, projects, clues: read, addresses, watched, changed, now = Date.now }: Options) {
  const own = (config.published && typeof config.published === 'object' ? config.published : {}) as Data, online = config.published !== false
  const words = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').map(item => item.toLowerCase().replace(/\/$/, '')) : []
  const domains = words(own.domains), owners = words(own.owners), bases = words(own.hubs).filter(item => item.startsWith('https://'))
  const clues = new Map<string, { at: number; repo?: string; said: Clues }>(), live = new Map<string, string[]>(), names = new Map<string, { at: number; list: string[] }>()
  const answers = createAnswers(changed, now)
  let repos = new Map<string, Repository>(), lists = new Map<string, Map<string, Outlet[]>>(), apart = new Map<string, Outlet[]>(), outsideAt = -Infinity, shown = new Map<string, Published>(), ended = false, told = ''

  try {
    const saved = JSON.parse(String(db.prepare("SELECT data FROM project_facts WHERE project = '' AND what = 'outside'").get()?.data ?? 'null')) as Outside | null
    if (saved && online) { repos = new Map(saved.repos); lists = new Map(saved.lists.map(([base, list]) => [base, new Map(list)])); apart = new Map(saved.apart); outsideAt = saved.at }
  } catch { /* It is asked again. */ }

  // ---------- what the folders say ----------

  /** A folder that only keeps projects is not one. */
  const real = (place: ProjectPlace) => existsSync(join(place.path, '.git')) || !projects().some(other => other.path.startsWith(place.path.replace(/\/$/, '') + sep))
  async function readClues(all: ProjectPlace[], force = false) {
    for (const place of all) {
      if (ended) return
      const before = clues.get(place.id)
      if (!force && before && now() - before.at < CLUES_MS) continue
      if (!real(place)) { clues.delete(place.id); continue }
      // What is too heavy to read keeps what was known of it.
      try { const repo = repoOf(place.path); clues.set(place.id, { at: now(), said: await read(place.path), ...(repo ? { repo } : {}) }) } catch { if (before) before.at = now() }
    }
  }

  // ---------- what is outside ----------

  const token = () => (db.prepare("SELECT value FROM settings WHERE name = 'githubToken'").get() as { value: string } | undefined)?.value
  const ofGithub = (repo: string | undefined) => repo !== undefined && repo.split('/').length === 2
  /** Each app with the hubs where it may be. An app that does not say where is looked for in the ones the others use. */
  function wantedIn(said: Clues, all: string[]): { base: string; app: string }[] {
    const found = said.updates.flatMap(address => hubOf(address) ?? [])
    for (const { hub, base } of said.apps) if (hub) for (const at of base ? [base.toLowerCase().replace(/\/$/, '')] : all) found.push({ base: at, app: hub })
    return [...new Map(found.map(item => [item.base + ' ' + item.app, item])).values()]
  }
  const mine = () => [...clues].filter(([id]) => ownerOf(id).owner !== 'third')
  const hubs = () => [...new Set([...bases, ...mine().flatMap(([, { said }]) => [...said.updates.flatMap(address => hubOf(address)?.base ?? []), ...said.apps.flatMap(app => app.base ? [app.base.toLowerCase().replace(/\/$/, '')] : [])])])].slice(0, 10)
  async function readOutside() {
    const asked = [...clues.values()].flatMap(({ repo }) => ofGithub(repo) ? [repo!.toLowerCase()] : []), got = await askGithub(asked, token())
    // Who did not answer keeps the last answer. A repository that left the account is forgotten only when GitHub was heard.
    if (got) repos = got
    const all = hubs(), nextLists = new Map<string, Map<string, Outlet[]>>(), nextApart = new Map<string, Outlet[]>()
    for (const base of all) { const list = await listHub(base) ?? lists.get(base); if (list) nextLists.set(base, list) }
    for (const [, { said }] of mine()) for (const { base, app } of wantedIn(said, all)) {
      const key = base + ' ' + app
      if (!nextLists.has(base) || nextLists.get(base)!.has(app) || nextApart.has(key)) continue
      const found = await findInHub(base, app) ?? apart.get(key)
      if (found) nextApart.set(key, found)
    }
    if (ended) return
    lists = nextLists; apart = nextApart; outsideAt = now()
    const saved: Outside = { at: outsideAt, repos: [...repos], lists: [...lists].map(([base, list]) => [base, [...list]]), apart: [...apart] }
    db.prepare("INSERT OR REPLACE INTO project_facts VALUES ('', 'outside', ?, ?)").run(JSON.stringify(saved), outsideAt)
  }

  async function resolve(hosts: string[]) {
    const line = [...new Set(hosts)].filter(host => { const known = names.get(host); return !known || now() - known.at > NAMES_MS })
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let host = line.shift(); host && !ended; host = line.shift()) {
        const list = await Promise.race([answering.resolve(host).catch(() => undefined), sleep(answering.ms, undefined, { ref: false })])
        names.set(host, { at: now(), list: list?.map(item => item.address) ?? names.get(host)?.list ?? [] })
      }
    }))
  }
  const panel = () => hostOf(String(config.relay?.url ?? ''))
  /** The IPs where the projects of this person run: of this machine, of the panel and of the domains their own projects declare. */
  const ground = () => new Set([...addresses(), ...[panel(), ...mine().flatMap(([, { said }]) => said.domains)].flatMap(host => names.get(host)?.list ?? [])].filter(isOutside))
  const ours = (host: string, all: Set<string>) => domains.some(domain => host === domain || host.endsWith('.' + domain)) || (names.get(host)?.list.some(ip => all.has(ip)) ?? false)

  // ---------- one project ----------

  function ownerOf(id: string): Pick<Published, 'owner' | 'of'> {
    const { repo } = clues.get(id) ?? {}, known = repo ? repos.get(repo.toLowerCase()) : undefined, owner = repo?.toLowerCase().split('/').slice(0, -1).join('/')
    const learned = new Set([...owners, ...[...repos.values()].filter(item => item.mine).map(item => item.repo.toLowerCase().split('/')[0]!)])
    if (known?.fork && (known.mine || learned.has(owner!))) return { owner: 'fork', ...(known.of ? { of: known.of } : {}) }
    if (known?.mine || (owner && learned.has(owner))) return { owner: 'own' }
    if (known) return { owner: 'third', of: repo! }
    const path = projects().find(item => item.id === id)?.path ?? ''
    // Cloned inside of another project, and of somebody else: it is there as a part or as an example.
    const around = projects().find(item => item.id !== id && path.startsWith(item.path + sep) && clues.get(item.id)?.said.git)
    if (repo && around && clues.get(around.id)?.repo?.toLowerCase().split('/').slice(0, -1).join('/') !== owner) return { owner: 'third', of: repo }
    return repo ? {} : { owner: 'own' }
  }

  function build(id: string, all: Set<string>, claimed: Set<string>): Published | undefined {
    const at = clues.get(id)
    if (!at) return
    const { said, repo } = at, whose = ownerOf(id), known = repo ? repos.get(repo.toLowerCase()) : undefined, kinds = new Set(said.kinds), places: PublishedPlace[] = []
    const name = repo?.split('/').at(-1) ?? said.names[0] ?? '', version = said.version ?? said.desktop ?? newest(said.apps.map(app => app.version))
    if (name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z0-9]+/).some(word => GAMES.includes(word)) || /recomp(?!os|il)/i.test(name) || known?.topics.some(topic => GAMES.includes(topic))) kinds.add('game')
    const put = (place: PublishedPlace) => { if (!places.some(item => item.kind === place.kind && item.name === place.name && item.version === place.version && item.locked === place.locked && String(item.for) === String(place.for))) places.push(place) }
    const done = (): Published => ({ ...whose, kinds: [...kinds], ...(version ? { version } : {}), places })
    // What is of somebody else is shown as such, and where they publish it says nothing of this person.
    if (whose.owner === 'third') return done()
    const behind = (kindsOf: ProjectKind[], published: string | undefined, app?: string) => {
      const parts = said.apps.filter(item => kindsOf.includes(item.for) && (app ? item.hub === app : item.hub || said.apps.every(one => !one.hub))), code = kindsOf.length ? newest([...parts.map(item => item.version), ...(kindsOf.includes('desktop') ? [said.desktop] : [])]) : said.version
      return published && isNewer(code, published) ? { behind: code! } : {}
    }

    const sites = new Map<string, PublishedPlace>(), all_ = hubs().map(hostOf)
    const site = (url: string, kind: 'site' | 'pages' = 'site', more: Partial<PublishedPlace> = {}) => { const host = hostOf(url); if (host && (kind === 'pages' || !sites.has(host))) sites.set(host, { kind, name: host, url, ...more }) }
    for (const host of said.domains) site('https://' + host + '/')
    for (const { host, strong } of said.links) if ((strong || (sameName(host, name) && !all_.includes(host))) && ours(host, all)) site('https://' + host + '/')
    // The panel is the OTG, for who takes care of its code.
    if (whose.owner === 'own' && said.names.includes('project-otg') && panel() && isOurCopy(known)) site(String(config.relay.url))
    if (known?.pages) site(known.pages.url, 'pages', { at: known.pages.at })
    const home = siteSaid(known?.homepage, known?.ofHomepage)
    if (home) { const host = hostOf(home); site(home, host.endsWith('.github.io') ? 'pages' : 'site', sites.get(host)) }
    for (const host of sites.keys()) if (host.startsWith('www.') && sites.has(host.slice(4))) sites.delete(host)
    if (sites.size) kinds.add('web')
    places.push(...sites.values())

    if (known?.release && (known.mine || whose.owner === 'own')) {
      const { tag, at, url, assets } = known.release, made = kindsIn(assets), number = numberIn(tag)
      for (const kind of made) kinds.add(kind)
      places.push({ kind: 'release', name: known.repo, url, ...(made.length ? { for: made } : {}), version: number ?? tag, at, ...(known.private ? { locked: true as const } : {}), ...(known.fork ? {} : behind(made, number)) })
    }

    const inHubs = wantedIn(said, hubs())
    // An app that nobody claims and whose name is in the name of this project.
    for (const [base, list] of lists) for (const app of list.keys()) if (!claimed.has(base + ' ' + app) && plain(app).length >= 6 && plain(name).includes(plain(app))) inHubs.push({ base, app })
    for (const { base, app } of inHubs) for (const { channel, ...item } of lists.get(base)?.get(app) ?? apart.get(base + ' ' + app) ?? []) {
      const made = CHANNELS[channel] ? [CHANNELS[channel]] : [...new Set(said.apps.filter(one => one.hub === app).map(one => one.for))]
      for (const kind of made) kinds.add(kind)
      // The app of the phone and the one that only goes with the watch are the same line when they say the same.
      put({ kind: 'hub', name: hostOf(base), url: base + '/#' + encodeURIComponent(app), for: made, ...item, ...behind(made, item.version, said.apps.some(one => one.hub === app && made.includes(one.for)) ? app : undefined) })
    }
    for (const store of said.stores) places.push({ kind: 'store', ...store })
    return done()
  }
  const isOurCopy = (known: Repository | undefined) => known?.mine === true && !known.fork

  function rebuild() {
    const all = ground(), known = hubs(), claimed = new Set(mine().flatMap(([, { said }]) => wantedIn(said, known).map(({ base, app }) => base + ' ' + app)))
    shown = new Map([...clues.keys()].flatMap(id => { const one = build(id, all, claimed); return one ? [[id, one] as const] : [] }))
    answers.want(new Set([...[...shown.values()].flatMap(({ places }) => places.filter(isSite).map(place => place.url)), ...[...live.values()].flat()]))
    const next = JSON.stringify([...shown])
    if (told && told !== next) changed()
    told = next
  }
  const isSite = (place: PublishedPlace) => place.kind === 'site' || place.kind === 'pages'

  let working: Promise<void> | undefined, timer: NodeJS.Timeout | undefined, first: NodeJS.Timeout | undefined
  async function look(only?: ProjectPlace) {
    const all = projects()
    for (const id of clues.keys()) if (!all.some(item => item.id === id)) { clues.delete(id); live.delete(id) }
    await readClues(only ? [only] : all, Boolean(only))
    if (online && !ended) {
      if (now() - outsideAt > (only ? AGAIN_MS : OUTLETS_MS) || [...clues.values()].some(({ repo, at }) => ofGithub(repo) && !repos.has(repo!.toLowerCase()) && at > outsideAt)) await readOutside()
      await resolve([panel(), ...mine().flatMap(([, { said }]) => [...said.domains, ...said.links.map(link => link.host)])].filter(Boolean))
    }
    if (ended) return
    rebuild()
  }
  /** One look at a time, and then the addresses, which may take as long as they want. */
  const turn = (only?: ProjectPlace) => {
    const before = working ?? Promise.resolve(), mineNow = before.then(() => look(only)).catch(error => { if (!ended) console.error('Publicações:', error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida') }).finally(() => { if (working === mineNow) working = undefined })
    working = mineNow
    return mineNow
  }
  const beat = async () => { if (working) return; await turn(); if (online && !ended) await answers.beat() }

  return {
    /** urls: what this machine itself serves of it now. whole: this person sees everything of the machine; the others do not learn of what is closed or hidden. */
    of(id: string, urls: string[], whole: boolean): Published | undefined {
      live.set(id, urls)
      const known = shown.get(id)
      if (!known) return
      const here = urls.filter(url => !known.places.some(place => isSite(place) && hostOf(place.url) === hostOf(url))).map((url): PublishedPlace => ({ kind: 'site', name: hostOf(url), url }))
      const places = [...known.places, ...here].filter(place => whole || !(place.locked || place.unlisted)).map(place => { const check = isSite(place) ? answers.of(place.url) : undefined; return check ? { ...place, check } : place })
      return { ...known, kinds: here.length && !known.kinds.includes('web') ? [...known.kinds, 'web'] : known.kinds, places }
    },
    /** Everything of one project again, because somebody asked. */
    async refresh(place: ProjectPlace) {
      await turn(place)
      if (online && !ended) await answers.now([...(shown.get(place.id)?.places ?? []).filter(isSite).map(item => item.url), ...live.get(place.id) ?? []])
      changed()
    },
    beat,
    start() { first = setTimeout(() => void beat(), FIRST_MS).unref(); timer = setInterval(() => { if (watched() || now() % (5 * BEAT_MS) < BEAT_MS) void beat() }, BEAT_MS).unref() },
    close() { ended = true; clearTimeout(first); clearInterval(timer); answers.close() },
  }
}
