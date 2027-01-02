// Onde cada projeto está publicado: os casos que a conferência de endereços e de lojas produz. Entram só com POST /__mock/publicados, para não mudar a conta das outras telas.
import type { ProjectInfo } from '../../../shared/contract.ts'
import type { Published, PublishedPlace, SiteCheck } from '../../../shared/published.ts'
import { type Part, type Pc, sleep, STEP, world } from '../core'
import type { Row } from '../data'

const MIN = 60_000, DAY = 86_400_000
const site = (name: string, check: Omit<SiteCheck, 'at'>, more: Partial<PublishedPlace> = {}): PublishedPlace => ({ kind: 'site', name, url: 'https://' + name + '/', check: { at: Date.now() - 3 * MIN, ...check }, ...more })
const release = (repo: string, version: string, more: Partial<PublishedPlace>): PublishedPlace => ({ kind: 'release', name: repo, url: `https://github.com/${repo}/releases/tag/v${version}`, version, at: Date.now() - 12 * DAY, ...more })
const hub = (app: string, version: string, more: Partial<PublishedPlace>): PublishedPlace => ({ kind: 'hub', name: 'apps.exemplo.com', url: 'https://apps.exemplo.com/#' + app, version, at: Date.now() - 2 * DAY, ...more })
const nothing = { unknown: 'unsupported' as const }

function put(pc: Pc, id: string, name: string, repo: string, stack: ProjectInfo['stack'], published: Published) {
  const row: Partial<ProjectInfo> = { id, name, path: '/home/demo/dev/' + id.slice(2), repo, state: 'stopped', urls: [], stack, usage: { cpu: nothing, ram: nothing, disk: { value: { total: 320 * 1024 ** 2, redo: 0 }, at: Date.now() }, net: nothing }, deps: { value: { vulnerable: 0, outdated: 0 }, at: Date.now() }, canTest: false, links: [], published }
  pc.data.infos.push(row)
  pc.data.projects.push({ id, name, repos: [repo], available: true, reason: null })
}
export const publicados: Part = {
  control: {
    publicados() {
      const casa = world.pcs.get('casa')!, kotlin = [{ id: 'kotlin', name: 'Kotlin', version: '2.4' }]
      // No ar sem nenhuma publicação pelo Kanban; com senha; e fora do ar, com o motivo.
      put(casa, 'p-blog', 'blog', 'exemplo/blog', [{ id: 'astro', name: 'Astro', version: '6' }], { owner: 'own', kinds: ['web'], version: '1.3.0', places: [site('blog.exemplo.com', { ok: true, status: 200 }), { kind: 'pages', name: 'exemplo.github.io', url: 'https://exemplo.github.io/blog/', at: Date.now() - 90 * DAY, check: { ok: false, at: Date.now() - MIN, status: 503, why: { text: 'O servidor respondeu com o erro {{status}}.', params: { status: 503 } } } }] })
      put(casa, 'p-painel', 'painel-interno', 'exemplo/painel-interno', [{ id: 'svelte', name: 'Svelte', version: '5' }], { owner: 'own', kinds: ['web'], places: [site('painel.exemplo.com', { ok: true, status: 401 })] })
      put(casa, 'p-agenda', 'agenda', 'exemplo/agenda', [{ id: 'nextdotjs', name: 'Next.js', version: '16' }], { owner: 'own', kinds: ['web'], places: [site('agenda.exemplo.com', { ok: false, why: { text: 'O certificado HTTPS venceu.' } })] })
      // Um jogo de celular e relógio em vários lugares, com um deles para trás.
      put(casa, 'p-corrida', 'corrida-neon', 'exemplo/corrida-neon', kotlin, { owner: 'own', kinds: ['phone', 'watch', 'game'], version: '2.1.0', places: [release('exemplo/corrida-neon', '2.1.0', { for: ['phone', 'watch'] }), hub('corrida', '2.1.0', { for: ['phone'] }), hub('corrida', '1.9.0', { for: ['watch'], behind: '2.1.0' }), { kind: 'store', name: 'Google Play', url: 'https://play.google.com/store/apps/details?id=com.exemplo.corrida', for: ['phone'] }] })
      // Particular: só quem cuida da máquina o vê assim.
      put(casa, 'p-cofre', 'cofre', 'exemplo/cofre', [{ id: 'tauri', name: 'Tauri', version: '2' }], { owner: 'own', kinds: ['desktop'], version: '0.4.0', places: [release('exemplo/cofre', '0.4.0', { for: ['desktop'], locked: true }), hub('cofre', '0.3.2', { for: ['desktop'], behind: '0.4.0', locked: true, unlisted: true })] })
      // De outra pessoa, e a cópia de um.
      put(casa, 'p-emulador', 'emulador', 'outro/emulador', [{ id: 'cplusplus', name: 'C++' }], { owner: 'third', of: 'outro/emulador', kinds: ['desktop', 'game'], places: [] })
      put(casa, 'p-tv', 'tv-simples', 'exemplo/tv-simples', kotlin, { owner: 'fork', of: 'outro/tv-simples', kinds: ['tv'], version: '0.9.1', places: [release('exemplo/tv-simples', '0.9.1', { for: ['tv'] })] })
      casa.hub.publish('projects', {})
    },
  },
}
/** Conferir de novo: o que estava fora volta, e a hora muda. */
export async function checkAgain(pc: Pc, id: string): Promise<void> {
  await sleep(STEP * 10)
  const own = pc.data.infos.find((info: Row) => info.id === id) as ProjectInfo | undefined
  for (const place of own?.published?.places ?? []) if (place.check) place.check = { ok: true, status: 200, at: Date.now() }
  pc.hub.publish('projects', {})
}
