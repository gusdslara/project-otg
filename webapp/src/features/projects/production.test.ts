import { describe, expect, it } from 'vitest'
import type { Card, KanbanProject } from '@/lib/types'
import { card } from '@/test/helpers'
import { productionOf, tallyOf } from './production'
import type { ProjectView } from './ProjectRow'
import type { Entry } from './useProjects'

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
    expect(tallyOf(rows)).toEqual({ production: 3, up: 1, down: 1, stopped: 0, unknown: 1, working: 1, idle: 1 })
  })
})
