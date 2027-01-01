import { describe, expect, it } from 'vitest'
import type { Card, KanbanProject } from '@/lib/types'
import { card } from '@/test/helpers'
import { productionOf, tallyOf } from './production'
import { publicationOf } from './published'
import type { ProjectView } from './ProjectRow'
import type { Entry } from './useProjects'
import type { Published, PublishedPlace, SiteCheck } from '../../../../shared/published'

const place = (change: Partial<ProjectView> = {}): ProjectView => ({ id: 'p1', name: 'loja', machine: 'casa', repo: 'exemplo/loja', state: 'stopped', urls: [], units: [], ...change })
const entry = (...places: ProjectView[]): Entry => ({ key: places[0]!.machine + '/' + places[0]!.id, name: places[0]!.name, places })
const machines = [{ id: 'casa', role: 'dev' as const, state: 'online' as const }, { id: 'vps', role: 'deploy' as const, state: 'online' as const }]
const onBoard = (change: Partial<KanbanProject> = {}): KanbanProject => ({ id: 'k1', name: 'loja', repo: 'Exemplo/Loja', host: 'casa', path: '/home/devops/loja', url: 'https://loja.exemplo.com/', ...change })
const published = (healthy: boolean | null, checkedAt: number | null, change: Partial<Card> = {}): Card => card({ project: { id: 'k1', name: 'loja' }, deployment: { state: 'published', url: 'https://loja.exemplo.com/', healthy, checkedAt }, ...change })
const board = (projects: KanbanProject[], cards: Card[] = []) => ({ projects, cards })

describe('o que se sabe da publicação de um projeto', () => {
  it('parado na máquina de desenvolvimento e com endereço de produção no quadro: está em produção, e ninguém conferiu', () => {
    expect(productionOf(entry(place()), board([onBoard()]), machines)).toEqual({ air: 'unknown', by: null, url: 'https://loja.exemplo.com/' })
  })
  it('sem endereço, sem publicação e sem nada servido, não está em produção', () => {
    expect(productionOf(entry(place({ state: 'running' })), board([onBoard({ url: null })]), machines)).toBeUndefined()
    expect(productionOf(entry(place()), undefined, machines)).toBeUndefined()
  })
  it('a conferência da última publicação diz se respondeu, e a de dev não conta', () => {
    const cards = [published(true, 100), published(false, 300), published(true, 900, { environment: 'dev' }), published(null, null)]
    expect(productionOf(entry(place()), board([onBoard()], cards), machines)).toEqual({ air: 'down', by: 'check', at: 300, url: 'https://loja.exemplo.com/' })
    expect(productionOf(entry(place()), board([onBoard()], [published(true, 100)]), machines)).toMatchObject({ air: 'up', by: 'check', at: 100 })
    // Publicado pelo quadro, mesmo sem endereço escrito no projeto.
    expect(productionOf(entry(place()), board([onBoard({ url: null })], [published(true, 100)]), machines)).toMatchObject({ air: 'up', url: 'https://loja.exemplo.com/' })
  })
  it('a máquina que serve vale mais que a conferência: no ar, caiu ou parado, com o endereço que ela conta', () => {
    const live = place({ id: 'p9', machine: 'vps', state: 'live', urls: ['https://www.exemplo.com'] })
    expect(productionOf(entry(live, place()), board([onBoard()], [published(false, 300)]), machines)).toEqual({ air: 'up', by: 'machine', machine: 'vps', url: 'https://www.exemplo.com/' })
    expect(productionOf(entry(place({ id: 'p9', machine: 'vps', state: 'failed' })), undefined, machines)).toEqual({ air: 'down', by: 'machine', machine: 'vps' })
    const unit = { id: 'docker:loja', kind: 'container' as const, name: 'loja', ports: [], urls: [], state: 'stopped' as const, actions: [] }
    expect(productionOf(entry(place({ id: 'p9', machine: 'vps', units: [unit] })), undefined, machines)).toMatchObject({ air: 'stopped', by: 'machine' })
    // Um serviço que caiu na máquina de desenvolvimento não é produção.
    expect(productionOf(entry(place({ state: 'failed' })), undefined, machines)).toBeUndefined()
  })
  it('com a máquina que serve fora, o que ela disse não vale: fica o endereço, sem estado', () => {
    const off = [machines[0]!, { ...machines[1]!, state: 'offline' as const }]
    expect(productionOf(entry(place({ id: 'p9', machine: 'vps', state: 'live', urls: ['https://loja.exemplo.com'] })), undefined, off)).toEqual({ air: 'unknown', by: null, machine: 'vps', url: 'https://loja.exemplo.com/' })
  })
  it('sem repositório, o projeto do quadro é o da mesma pasta na mesma máquina; um endereço que não é http não entra', () => {
    const folder = place({ repo: undefined, path: '/home/devops/loja' })
    expect(productionOf(entry(folder), board([onBoard({ repo: undefined })]), machines)).toMatchObject({ url: 'https://loja.exemplo.com/' })
    expect(productionOf(entry(folder), board([onBoard({ repo: undefined, host: 'vps' })]), machines)).toBeUndefined()
    expect(productionOf(entry(place()), board([onBoard({ url: 'javascript:alert(1)' })]), machines)).toBeUndefined()
  })
  it('uma pasta que guarda projetos não está em produção', () => {
    expect(productionOf({ ...entry(place({ root: true })), root: true }, board([onBoard()]), machines)).toBeUndefined()
  })
  it('a conta: em produção por estado, rodando só em desenvolvimento e parados', () => {
    const rows = [
      { entry: entry(place()), production: { air: 'up' as const, by: 'check' as const } }, { entry: entry(place()), production: { air: 'down' as const, by: 'machine' as const } },
      { entry: entry(place()), production: { air: 'unknown' as const, by: null } }, { entry: entry(place({ state: 'running' })) }, { entry: entry(place()) }, { entry: { ...entry(place()), root: true } },
    ]
    expect(tallyOf(rows)).toEqual({ production: 3, up: 1, down: 1, stopped: 0, unknown: 1, published: 0, third: 0, working: 1, idle: 1 })
  })
})

const at = 1_800_000_000_000, MINUTE = 60_000
const site = (name: string, check?: SiteCheck, more: Partial<PublishedPlace> = {}): PublishedPlace => ({ kind: 'site', name, url: 'https://' + name + '/', ...(check ? { check } : {}), ...more })
const said = (change: Partial<Published> = {}): Published => ({ owner: 'own', kinds: [], places: [], ...change })
const ok = (when = at): SiteCheck => ({ ok: true, at: when, status: 200 }), bad = (when = at): SiteCheck => ({ ok: false, at: when, why: { text: 'O domínio não existe no DNS.' } })

describe('a conferência do próprio endereço', () => {
  it('no ar sem publicação nenhuma pelo Kanban, pelo que a máquina conta ou pelo que o painel conferiu', () => {
    const own = entry(place({ published: said({ places: [site('loja.exemplo.com', { ok: true, at, status: 401 })] }) }))
    expect(productionOf(own, undefined, machines)).toEqual({ air: 'up', by: 'site', at, url: 'https://loja.exemplo.com/' })
    expect(productionOf(entry(place()), board([onBoard({ check: ok() })]), machines)).toMatchObject({ air: 'up', by: 'site', at })
  })
  it('fora do ar diz por quê, e vale mais que a máquina e que a publicação antiga', () => {
    const live = place({ id: 'p9', machine: 'vps', state: 'live', urls: ['https://loja.exemplo.com'], published: said({ places: [site('loja.exemplo.com', bad())] }) })
    expect(productionOf(entry(live), board([onBoard()], [published(true, 100)]), machines)).toEqual({ air: 'down', by: 'site', at, why: { text: 'O domínio não existe no DNS.' }, url: 'https://loja.exemplo.com/' })
  })
  it('o que não deu para conferir não derruba nem levanta ninguém', () => {
    const unsure: SiteCheck = { ok: null, at, why: { text: 'Esta máquina não conseguiu sair para a internet.' } }
    expect(productionOf(entry(place({ published: said({ places: [site('loja.exemplo.com', unsure)] }) })), undefined, machines)).toEqual({ air: 'unknown', by: null, why: unsure.why, url: 'https://loja.exemplo.com/' })
    expect(productionOf(entry(place({ published: said({ places: [site('loja.exemplo.com', unsure)] }) })), board([onBoard()], [published(true, 100)]), machines)).toMatchObject({ air: 'up', by: 'check' })
  })
  it('duas máquinas conferem: no mesmo momento basta uma ter chegado lá; depois, vale a mais nova', () => {
    const two = (a: SiteCheck, b: SiteCheck) => productionOf(entry(place({ published: said({ places: [site('loja.exemplo.com', a)] }) }), place({ id: 'p9', machine: 'vps', published: said({ places: [site('loja.exemplo.com', b)] }) })), undefined, machines)?.air
    expect(two(bad(at), ok(at - MINUTE))).toBe('up')
    expect(two(bad(at), ok(at - 60 * MINUTE))).toBe('down')
  })
})

describe('de quem é o projeto', () => {
  const found = onBoard({ urlDetected: true, url: 'https://original.exemplo.com/', check: ok() })
  it('o de outra pessoa e a cópia não ganham o endereço do original, e um endereço escrito à mão conta', () => {
    for (const owner of ['third', 'fork'] as const) {
      const one = entry(place({ published: said({ owner, of: 'outro/original' }) }))
      expect(productionOf(one, board([found]), machines), owner).toBeUndefined()
      expect(productionOf(one, board([{ ...found, urlDetected: false }]), machines), owner).toMatchObject({ air: 'up' })
    }
    // Uma máquina com um OTG antigo não diz de quem é: fica como sempre foi.
    expect(productionOf(entry(place()), board([found]), machines)).toMatchObject({ air: 'up' })
  })
  it('o de outra pessoa que uma máquina daqui serve está em produção', () => {
    expect(productionOf(entry(place({ id: 'p9', machine: 'vps', state: 'live', urls: ['https://painel.exemplo.com'], published: said({ owner: 'third', places: [site('painel.exemplo.com')] }) })), undefined, machines)).toMatchObject({ air: 'up', by: 'machine' })
  })
  it('a máquina que sabe mais decide: a que não tem a conta do dono vê o projeto como de outra pessoa', () => {
    const both = publicationOf(entry(place({ published: said({ owner: 'third', of: 'exemplo/loja' }) }), place({ id: 'p9', machine: 'vps', published: said({ kinds: ['phone'], places: [{ kind: 'release', name: 'exemplo/loja', url: 'https://github.com/exemplo/loja/releases' }] }) })), [])
    expect([both.owner, both.of, both.places.length]).toEqual(['own', undefined, 1])
  })
})

describe('todos os lugares de um projeto', () => {
  const hub = (version: string, more: Partial<PublishedPlace> = {}): PublishedPlace => ({ kind: 'hub', name: 'apps.exemplo.com', url: 'https://apps.exemplo.com/#loja', for: ['phone'], version, ...more })
  it('o mesmo lugar contado por duas máquinas é um só, com a versão mais nova, e quem diz o atraso é a cópia mais nova do código', () => {
    const one = publicationOf(entry(place({ published: said({ kinds: ['phone'], version: '1.1.0', places: [hub('1.0.0', { behind: '1.1.0' })] }) }), place({ id: 'p9', machine: 'vps', published: said({ kinds: ['phone', 'watch'], version: '1.2.0', places: [hub('1.0.0', { behind: '1.2.0' }), hub('0.9.0', { for: ['watch'] })] }) })), [])
    expect([one.version, one.kinds, one.places.map(item => [item.for?.join(), item.version, item.behind])]).toEqual(['1.2.0', ['phone', 'watch'], [['phone', '1.0.0', '1.2.0'], ['watch', '0.9.0', undefined]]])
    // Uma máquina leu antes de a versão nova sair.
    expect(publicationOf(entry(place({ published: said({ places: [hub('1.0.0', { behind: '1.1.0' })] }) }), place({ id: 'p9', machine: 'vps', published: said({ places: [hub('1.1.0')] }) })), []).places).toEqual([hub('1.1.0')])
  })
  it('um endereço que não é http não entra, e o que só se baixa não conta como produção na web', () => {
    const app = entry(place({ published: said({ kinds: ['phone'], places: [hub('1.0.0'), { ...hub('1.0.0'), url: 'javascript:alert(1)' }] }) })), publication = publicationOf(app, [])
    expect(publication.places).toHaveLength(1)
    expect(productionOf(app, undefined, machines)).toBeUndefined()
    const third = entry(place({ published: said({ owner: 'third' }) }))
    expect(tallyOf([{ entry: app, publication }, { entry: third, publication: publicationOf(third, []) }])).toMatchObject({ production: 0, published: 1, third: 1, idle: 0 })
  })
})
