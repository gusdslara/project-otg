import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveFor } from '@/features/auth/access'
import { Dialogs } from '@/features/shell/feedback'
import { onOpenSheet } from '@/features/shell/sheets'
import * as sessions from '@/features/sessions/NewSession'
import type { Machine, ProjectDetail, ProjectInfo } from '@/lib/contract'
import type { PublishedPlace } from '../../../../shared/published'
import { createStore } from '@/lib/store'
import type { Inventory } from '@/lib/types'
import { keys } from '@/live/live'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { card, json } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { fixedIn, fixRequest, workPlace } from './actions'
import ProjectSheet from './ProjectSheet'
import ProjectsPage from './ProjectsPage'
import { joined, projectsOf } from './useProjects'

const at = Date.now(), MB = 1024 ** 2
const info = (change: Partial<ProjectInfo> = {}): ProjectInfo => ({
  id: 'p1', name: 'Loja', machine: 'casa', path: '/home/devops/loja', repo: 'exemplo/loja', state: 'running', urls: [], stack: [{ id: 'nextdotjs', name: 'Next.js', version: '16' }],
  usage: { cpu: { value: 4, at }, ram: { value: { used: 100 * MB }, at }, disk: { value: { total: 900 * MB, redo: 0 }, at }, net: { unknown: 'unsupported' } },
  deps: { value: { vulnerable: 0, outdated: 0 }, at }, units: [], canTest: true, links: [], ...change,
})
const listed = (...projects: { id: string; name: string; repos?: string[]; root?: boolean }[]) => inventory({ protocol: 3, projects } as Partial<Inventory>)

describe('o mesmo projeto em duas máquinas', () => {
  const inventories = new Map([['casa', listed({ id: 'p1', name: 'Loja', repos: ['exemplo/loja'] }, { id: 'p2', name: 'API', repos: ['exemplo/api'] })], ['vps', listed({ id: 'p9', name: 'loja-web', repos: ['Exemplo/Loja'] }, { id: 'p3', name: 'pasta', repos: ['exemplo/api', 'exemplo/outro'] })]])
  const all = (casa = [info()], vps = [info({ id: 'p9', name: 'loja-web', state: 'live', links: [] })]) => [...projectsOf('casa', inventories.get('casa')!.projects, casa, inventories), ...projectsOf('vps', inventories.get('vps')!.projects, vps, inventories)]
  it('o repositório junta, com o que está no ar na frente; uma pasta com vários repositórios não é o projeto de nenhum', () => {
    const entries = joined(all())
    expect(entries.map(entry => entry.places.map(place => place.machine + '/' + place.id))).toEqual([['vps/p9', 'casa/p1'], ['casa/p2'], ['vps/p3']])
    expect(entries[0]!.name).toBe('loja')
  })
  it('duas cópias na mesma máquina são um projeto só, com o nome do repositório; pastas sem repositório se juntam pelo nome, e a que guarda projetos fica à parte', () => {
    const machines = new Map([
      ['casa', listed({ id: 'a', name: 'dev/loja', repos: ['exemplo/loja'] }, { id: 'b', name: 'loja (teste)', repos: ['exemplo/loja'] }, { id: 'c', name: 'notas' }, { id: 'd', name: 'dev', repos: ['exemplo/loja'], root: true })],
      ['vps', listed({ id: 'e', name: 'loja', repos: ['exemplo/loja'] }, { id: 'f', name: 'Notas' }, { id: 'g', name: 'dev', root: true })]])
    const entries = joined([...machines].flatMap(([pc, { projects }]) => projectsOf(pc, projects, undefined, machines)))
    expect(entries.map(entry => [entry.name, entry.places.map(place => place.id).sort().join(), Boolean(entry.root)]).sort()).toEqual([['dev', 'd,g', true], ['loja', 'a,b,e', false], ['notas', 'c,f', false]])
    // Sem outra máquina que ligue uma à outra, as duas cópias continuam sendo uma linha.
    const alone = new Map([['casa', machines.get('casa')!]])
    expect(joined(projectsOf('casa', alone.get('casa')!.projects, undefined, alone)).find(entry => entry.name === 'loja')!.places).toHaveLength(2)
  })
  it('a pasta com vários repositórios não aparece com o nome de um deles', () => {
    const [folder] = projectsOf('vps', [{ id: 'p3', name: 'pasta', repos: ['exemplo/api', 'exemplo/outro'] }], [info({ id: 'p3', name: 'pasta', repo: undefined })], new Map())
    expect(folder!.repo).toBeUndefined()
  })
  it('o vínculo feito à mão junta mesmo sem repositório, e basta um dos lados contar', () => {
    const entries = joined(all([info(), info({ id: 'p2', name: 'API', repo: undefined, links: [{ machine: 'vps', project: 'p3', manual: true }] })]))
    expect(entries.find(entry => entry.places.some(place => place.id === 'p3'))!.places.map(place => place.id).sort()).toEqual(['p2', 'p3'])
  })
  it('a chave não muda quando um lugar para: a linha aberta continua aberta', () => {
    const before = joined(all())[0]!.key
    expect(joined(all([info()], [info({ id: 'p9', name: 'loja-web', state: 'stopped' })])).find(entry => entry.places.length === 2)!.key).toBe(before)
  })
})

describe('pedir a correção', () => {
  const issue = (id: string, fixed?: string) => ({ id, severity: 'high' as const, ...(fixed ? { fixedIn: fixed } : {}) })
  it('leva a lista inteira, com a versão que corrige todas as falhas de cada uma', () => {
    const items = [{ name: 'a', ecosystem: 'npm', current: '1.9.0', issues: [issue('X-1', '1.9.2'), issue('X-2', '1.10.0')] }, { name: 'b', ecosystem: 'npm', current: '2.0.0', issues: [issue('X-3', '2.0.1'), issue('X-4')] }, { name: 'c', ecosystem: 'npm', current: '1.0.0', latest: '2.0.0', jump: 'major' as const }]
    expect(items.map(fixedIn)).toEqual(['1.10.0', undefined, undefined])
    const text = fixRequest(items)
    expect(text).toContain('- a 1.9.0 (npm): corrigida na 1.10.0, X-1 alta, X-2 alta')
    expect(text).toContain('- b 2.0.0 (npm): sem versão que corrija tudo')
    expect(text).not.toContain('- c ')
  })
  it('vai para a máquina em que se programa, não para a que serve o site', () => {
    const vps = { ...machine({ id: 'vps', role: 'deploy' }), outdated: false }, casa = { ...machine(), outdated: false }, project = { id: 'p9', name: 'Loja', machine: 'vps', links: [{ machine: 'casa', project: 'p1' }] }
    expect(workPlace(project, [vps, casa], true)).toEqual({ machine: 'casa', project: 'p1' })
    expect(workPlace(project, [vps, { ...casa, state: 'offline' }], true)).toEqual({ machine: 'vps', project: 'p9' })
    expect(workPlace(project, [vps, { ...casa, can: [] }], false)).toBeUndefined()
  })
})

describe('telas', () => {
  const sent: { path: string; body?: unknown }[] = []
  let answers: Record<string, unknown>
  beforeEach(() => {
    sent.length = 0; answers = {}
    touchScreen(); enter(pc(), pc('vps', 'VPS')); online()
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      const path = url.replace(/^.*\/v1\//, ''), key = /\/pc\/([^/]+)/.exec(url)?.[1] + ' ' + path
      if (options?.method === 'POST') sent.push({ path: key, body: JSON.parse(String(options.body)) })
      return Promise.resolve(json(answers[(options?.method === 'POST' ? 'POST ' : '') + key] ?? { items: [] }))
    }))
  })
  afterEach(() => { leave(); onOpenSheet(undefined); vi.restoreAllMocks(); vi.unstubAllGlobals() })
  const seed = (ui: React.ReactElement, casa: ProjectInfo[], vps: ProjectInfo[], route = '/projetos', change: Partial<Machine> = {}) => mount(<>{ui}<Dialogs /></>, route, queries => {
    listMachines(queries, [machine({ name: 'vps-dev', ...change }), machine({ id: 'vps', name: 'vps-deploy', role: 'deploy', ...change })], ['casa', 'vps'])
    for (const [id, items] of [['casa', casa], ['vps', vps]] as const) {
      const known = listed(...items.map(item => ({ id: item.id, name: item.name, repos: item.repo ? [item.repo] : [] })))
      queries.setQueryData(keys.inventory(id), known); queries.setQueryData(keys.machine(id, 'projects'), { items })
      Object.assign(answers, { [id + ' inventory']: known, [id + ' projects']: { items } })
    }
  })
  const names = () => screen.getAllByRole('rowheader').flatMap(cell => within(cell).queryAllByRole('link').map(link => link.textContent))

  it('um projeto em duas máquinas é uma linha com dois lugares; os parados ficam recolhidos', async () => {
    seed(<ProjectsPage />, [info(), info({ id: 'p2', name: 'Velho', repo: 'exemplo/velho', state: 'stopped' })], [info({ id: 'p9', state: 'live', machine: 'vps', urls: ['https://loja.exemplo.com'] })])
    expect(names()).toEqual(['loja'])
    expect(screen.getByText('2 projetos em 2 máquinas')).toBeTruthy()
    const row = document.querySelector<HTMLElement>('[data-project]')!
    expect(within(row).getAllByText('No ar em').length).toBeGreaterThan(0)
    expect(within(row).getAllByText('Código em').length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: /^Parados/ }))
    expect(names()).toEqual(['loja', 'velho'])
  })
  it('sem nada rodando, os parados já aparecem abertos', () => {
    seed(<ProjectsPage />, [info({ state: 'stopped' })], [])
    expect(names()).toEqual(['loja'])
  })
  it('o projeto com endereço de produção no quadro aparece em "Em produção" mesmo parado na máquina, com o endereço e o que se sabe dele', async () => {
    const published = { state: 'published', url: 'https://velho.exemplo.com/', healthy: false, checkedAt: Date.now() - 60_000 }
    const view = seed(<ProjectsPage />, [info(), info({ id: 'p2', name: 'Velho', repo: 'exemplo/velho', state: 'stopped' }), info({ id: 'p3', name: 'Blog', repo: 'exemplo/blog', state: 'stopped' })], [])
    view.queries.setQueryData(keys.board, { controls: { paused: false }, cards: [card({ project: { id: 'k2', name: 'Velho' }, deployment: published })],
      projects: [{ id: 'k2', name: 'Velho', repo: 'exemplo/velho', host: 'casa', url: 'https://velho.exemplo.com/' }, { id: 'k3', name: 'Blog', repo: 'exemplo/blog', host: 'casa', url: 'https://blog.exemplo.com/', urlDetected: true }] })
    const group = await waitFor(() => { const found = document.querySelector<HTMLElement>('[data-group=air]'); expect(found).toBeTruthy(); return found! })
    expect(within(group).getByRole('button', { name: /^Em produção ?2$/ })).toBeTruthy()
    expect(group.querySelector('[data-summary]')!.textContent).toBe('1 fora do ar1 sem conferência')
    const rows = [...group.querySelectorAll<HTMLElement>('[data-project]')], [blog, old] = ['blog', 'velho'].map(name => rows.find(row => within(row).queryByRole('link', { name }))!)
    expect(within(old!).getByText('fora do ar')).toBeTruthy()
    expect(within(old!).getByText('velho.exemplo.com')).toBeTruthy()
    expect(within(old!).getAllByText('não respondeu depois da última publicação').length).toBeGreaterThan(0)
    expect(within(old!).getByRole('link', { name: 'Abrir velho' })).toHaveAttribute('href', 'https://velho.exemplo.com/')
    expect(within(blog!).getByText('sem conferência')).toBeTruthy()
    expect(within(blog!).getByText('ninguém conferiu se responde')).toBeTruthy()
    // O que só roda em desenvolvimento continua fora dali.
    expect(within(group).queryByRole('link', { name: 'loja' })).toBeNull()
  })
  const SITE = (name: string, ok: boolean): PublishedPlace => ({ kind: 'site', name, url: 'https://' + name + '/', check: { ok, at: Date.now() - 60_000, ...(ok ? { status: 401 } : { why: { text: 'O certificado HTTPS venceu.' } }) } })
  const mixed = () => [
    info({ published: { owner: 'own', kinds: ['web'], places: [SITE('loja.exemplo.com', true)] } }),
    info({ id: 'p2', name: 'Toca', repo: 'exemplo/toca', state: 'stopped', published: { owner: 'own', kinds: ['phone', 'watch', 'game'], version: '2.1.0', places: [{ kind: 'release', name: 'exemplo/toca', url: 'https://github.com/exemplo/toca/releases/tag/v2.0.0', for: ['phone', 'watch'], version: '2.0.0', behind: '2.1.0', at: Date.now() - 86_400_000 }, { kind: 'hub', name: 'apps.exemplo.com', url: 'https://apps.exemplo.com/#toca', for: ['phone'], version: '2.1.0', locked: true, unlisted: true }, { kind: 'store', name: 'Google Play', url: 'https://play.google.com/store/apps/details?id=com.exemplo.toca' }] } }),
    info({ id: 'p3', name: 'Emulador', repo: 'outro/emulador', state: 'stopped', published: { owner: 'third', of: 'outro/emulador', kinds: ['desktop'], places: [] } }),
    info({ id: 'p4', name: 'Painel', repo: 'exemplo/painel', state: 'stopped', published: { owner: 'own', kinds: ['web'], places: [SITE('painel.exemplo.com', false)] } }),
  ]
  it('separa o que está na web, o que só se baixa e o que é de terceiros, e a aba do tipo mostra só os dele', async () => {
    seed(<ProjectsPage />, mixed(), [])
    const inside = (group: string) => [...document.querySelectorAll(`[data-group=${group}] [data-project]`)].map(row => within(row as HTMLElement).getAllByRole('link')[0]!.textContent)
    expect([inside('air').sort(), inside('out'), inside('third')]).toEqual([['loja', 'painel'], ['toca'], []])
    expect(document.querySelector('[data-summary]')!.textContent).toBe('1 fora do ar1 no ar')
    expect(screen.getByText(/^O certificado HTTPS venceu\. Conferido /)).toBeTruthy()
    const toca = within(document.querySelector<HTMLElement>('[data-group=out] [data-project]')!)
    expect(toca.getByRole('img', { name: 'Celular, Relógio, Jogo' })).toBeTruthy()
    for (const text of ['GitHub Releases', '2.0.0', 'atrasado', 'com senha', 'Google Play']) expect(toca.getByText(text), text).toBeTruthy()
    // O de outra pessoa fica recolhido, com a conta à vista, e não entra em produção.
    await userEvent.click(screen.getByRole('button', { name: /^De terceiros ?1$/ }))
    expect(inside('third')).toEqual(['emulador'])
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Todos4', 'Web2', 'Celular1', 'Relógio1', 'Computador1', 'Jogo1'])
    await userEvent.click(screen.getByRole('tab', { name: /^Relógio/ }))
    expect(names()).toEqual(['toca'])
    await userEvent.click(screen.getByRole('tab', { name: /^Computador/ }))
    expect(names()).toEqual(['emulador'])
  })
  it('sem nenhuma máquina que conte o tipo, não há abas', () => {
    seed(<ProjectsPage />, [info()], [])
    expect(screen.queryByRole('tablist', { name: 'Tipo de projeto' })).toBeNull()
  })
  it('o painel do projeto lista todos os lugares, com versão, atraso, senha e a conferência, e confere de novo a pedido', async () => {
    seed(<ProjectSheet pc="casa" item="p2" onClose={() => {}} />, mixed(), [])
    const list = within(await screen.findByRole('region', { name: 'Onde está publicado' }))
    expect(list.getAllByRole('listitem')).toHaveLength(3)
    for (const text of ['código na versão 2.1.0', 'Atrasado: o código está na 2.1.0', 'Só com senha ou conta', 'Fora da lista pública', 'Google Play']) expect(list.getByText(text), text).toBeTruthy()
    expect(list.getByRole('link', { name: 'Abrir exemplo/toca' })).toHaveAttribute('href', 'https://github.com/exemplo/toca/releases/tag/v2.0.0')
    await userEvent.click(list.getByRole('button', { name: 'Conferir agora' }))
    await waitFor(() => expect(sent).toEqual([{ path: 'casa projects', body: { action: 'refresh', project: 'p2', what: 'published' } }]))
  })
  it('no painel, o de outra pessoa diz de quem é', async () => {
    seed(<ProjectSheet pc="casa" item="p3" onClose={() => {}} />, mixed(), [])
    const part = within(await screen.findByRole('region', { name: 'Onde está publicado' }))
    expect(part.getByText(/^É de outra pessoa/)).toBeTruthy()
    expect(part.getByRole('link', { name: 'outro/emulador' })).toHaveAttribute('href', 'https://github.com/outro/emulador')
  })
  it('filtra pelo que tem aviso e pela linguagem, e o que o filtro acha nunca fica escondido', async () => {
    seed(<ProjectsPage />, [info(), info({ id: 'p2', name: 'API', repo: 'exemplo/api', state: 'stopped', stack: [{ id: 'go', name: 'Go' }], deps: { value: { vulnerable: 1, worst: 'low', outdated: 0 }, at } })], [])
    await userEvent.click(screen.getByRole('button', { name: 'Só com aviso' }))
    expect(names()).toEqual(['api'])
    await userEvent.click(screen.getByRole('button', { name: 'Só com aviso' }))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Linguagem ou framework' }), 'nextdotjs')
    expect(names()).toEqual(['loja'])
  })
  it('ordena por memória e, pelo cabeçalho, pelo que se pedir', async () => {
    const using = (used: number, cpu: number) => ({ ...info().usage, ram: { value: { used: used * MB }, at }, cpu: { value: cpu, at } })
    seed(<ProjectsPage />, [info({ usage: using(100, 9) }), info({ id: 'p2', name: 'API', repo: 'exemplo/api', usage: using(300, 1) })], [])
    expect(names()).toEqual(['api', 'loja'])
    await userEvent.click(screen.getByRole('button', { name: 'CPU' }))
    expect(names()).toEqual(['loja', 'api'])
    expect(screen.getByRole('button', { name: 'CPU' }).closest('th')!.getAttribute('aria-sort')).toBe('descending')
  })
  it('sem projeto, oferece clonar ou usar uma pasta; a pasta vira projeto na máquina escolhida', async () => {
    seed(<ProjectsPage />, [], [])
    const opened = vi.fn(); onOpenSheet(opened)
    answers['POST casa projects'] = { project: info({ id: 'p5', name: 'nova' }) }
    await userEvent.click(await screen.findByRole('button', { name: 'Usar uma pasta' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Pôr um projeto no painel' }))
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Pôr no painel' }).disabled).toBe(true)
    await userEvent.type(dialog.getByRole('textbox', { name: /^Caminho completo/ }), '/home/devops/nova')
    await userEvent.click(dialog.getByRole('button', { name: 'Pôr no painel' }))
    await waitFor(() => expect(opened).toHaveBeenCalledWith('projeto', 'casa/p5'))
    expect(sent).toEqual([{ path: 'casa projects', body: { action: 'add', path: '/home/devops/nova' } }])
  })
  it('com as operações travadas no host.json, clonar diz o motivo e não envia', async () => {
    seed(<ProjectsPage />, [], [], '/projetos', { features: { ops: { ready: false, reason: 'Travado no host.json.' } } as never })
    await userEvent.click(await screen.findByRole('button', { name: 'Clonar um repositório' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.type(dialog.getByRole('textbox', { name: /^Repositório/ }), 'exemplo/loja')
    expect(dialog.getByRole('alert').textContent).toBe('Travado no host.json.')
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Clonar' }).disabled).toBe(true)
    expect(sent).toEqual([])
    // A janela é de um estado global: aberta, ela esconderia a tela dos testes seguintes.
    await userEvent.click(dialog.getByRole('button', { name: 'Cancelar' }))
  })
  const signed = { features: { ops: { ready: true }, gitlab: { ready: true } } as never }
  it('com conta do GitLab, o que se escreve filtra os projetos dela, e um toque preenche o que clonar', async () => {
    seed(<ProjectsPage />, [], [], '/projetos', signed)
    answers['POST casa projects'] = { gitlab: { servers: ['gitlab.com'], items: [{ repo: 'gitlab.com/time/web/site' }], missed: ['git.exemplo.com'] } }
    await userEvent.click(await screen.findByRole('button', { name: 'Clonar um repositório' }))
    const dialog = within(screen.getByRole('dialog')), field = dialog.getByRole('textbox', { name: /^Repositório/ })
    await userEvent.type(field, 'sit')
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ action: 'gitlab', search: 'sit' }))
    expect(dialog.getByText('Sem resposta de git.exemplo.com.')).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: /^site/ }))
    expect(field).toHaveValue('gitlab.com/time/web/site')
    onOpenSheet(vi.fn())
    await userEvent.click(dialog.getByRole('button', { name: 'Clonar' }))
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ action: 'clone', repo: 'gitlab.com/time/web/site' }))
  })
  it('sem conta do GitLab, ou numa máquina de versão anterior, a tela não pergunta nada', async () => {
    seed(<ProjectsPage />, [], [])
    await userEvent.click(await screen.findByRole('button', { name: 'Clonar um repositório' }))
    expect(screen.queryByText('Seus projetos no GitLab')).toBeNull()
    expect(sent).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  })
  it('uma pasta sem repositório se publica no GitLab, privada, no grupo escolhido', async () => {
    seed(<ProjectsPage />, [info({ name: 'Minha Página', repo: undefined })], [], '/projetos', signed)
    answers['POST casa projects'] = { gitlab: { servers: ['gitlab.com', 'git.exemplo.com'], items: [], groups: ['gitlab.com/time/web', 'git.exemplo.com/casa'] } }
    await userEvent.click(screen.getByRole('button', { name: /^Ações de / }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Publicar no GitLab' }))
    const dialog = within(await screen.findByRole('dialog'))
    await waitFor(() => expect(dialog.getByRole('option', { name: 'time/web' })).toBeInTheDocument())
    expect(dialog.queryByRole('option', { name: 'casa' })).toBeNull()
    expect(dialog.getByRole('textbox', { name: /^Nome/ })).toHaveValue('minha-pagina')
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: 'Onde' }), 'time/web')
    const opened = vi.fn(); onOpenSheet(opened)
    answers['POST casa projects'] = { task: { id: 't1' } }
    await userEvent.click(dialog.getByRole('button', { name: 'Publicar' }))
    await waitFor(() => expect(opened).toHaveBeenCalledWith('tarefa', 'casa/t1'))
    expect(sent.at(-1)!.body).toEqual({ action: 'publish', project: 'p1', host: 'gitlab.com', name: 'minha-pagina', visibility: 'private', group: 'time/web' })
  })
  it('o projeto do GitLab abre no GitLab, e não se publica de novo', async () => {
    seed(<ProjectsPage />, [info({ repo: 'gitlab.com/time/web/site' })], [], '/projetos', signed)
    await userEvent.click(screen.getByRole('button', { name: /^Ações de / }))
    expect(screen.getByRole('menuitem', { name: 'Abrir no GitLab' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Publicar no GitLab' })).toBeNull()
  })
  it('quem não administra projetos não vê como pôr nem tirar', async () => {
    seed(<ProjectsPage />, [info()], [], '/projetos', { can: ['published.view', 'machines.view'] })
    expect(screen.queryByRole('button', { name: 'Adicionar projeto' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Ações de loja' }))
    expect(screen.queryByRole('menuitem', { name: 'Tirar do painel' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Rodar os testes' })).toBeNull()
  })

  const detail = (change: Partial<ProjectDetail> = {}): ProjectDetail => ({
    ...info(), deps: { value: { vulnerable: 1, worst: 'high', outdated: 1 }, at }, languages: [{ id: 'typescript', percent: 82 }, { id: 'shell', percent: 18 }],
    dependencies: { value: [{ name: 'exemplo-http', ecosystem: 'npm', current: '4.1.0', issues: [{ id: 'GHSA-x', severity: 'high', fixedIn: '4.1.2', url: 'https://exemplo.com/a' }] }, { name: 'exemplo-ui', ecosystem: 'npm', current: '18.0.0', latest: '19.0.0', jump: 'major' }], at },
    checks: { from: ['package.json'], locked: false, total: 40, withheld: 3, busy: [] }, ...change,
  })
  const sheet = (change: Partial<ProjectDetail> = {}) => {
    const project = detail(change)
    answers['casa projects/p1'] = { project }
    return seed(<ProjectSheet pc="casa" item="p1" onClose={() => {}} />, [project], [])
  }
  it('as dependências dizem quando e de onde, o que não foi consultado e levam a lista para a sessão', async () => {
    const start = vi.spyOn(sessions, 'newSession').mockImplementation(() => {})
    sheet()
    await userEvent.click(screen.getByRole('tab', { name: 'Dependências 1' }))
    const weak = within(await screen.findByRole('region', { name: 'Vulneráveis' }))
    expect(weak.getByText('exemplo-http')).toBeTruthy()
    expect(weak.getByRole('link', { name: 'GHSA-x' }).getAttribute('href')).toBe('https://exemplo.com/a')
    expect(within(screen.getByRole('region', { name: 'Atrasadas: Mudança grande' })).getByText('exemplo-ui')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/^Conferidas hoje às .*40 pacotes lidos, de package\.json\.$/)
    expect(screen.getByText(/não tem arquivo de trava/)).toBeTruthy()
    expect(screen.getByText('3 pacotes não foram consultados porque podem ser privados.')).toBeTruthy()
    await userEvent.click(weak.getByRole('button', { name: 'Pedir a correção' }))
    await waitFor(() => expect(start).toHaveBeenCalled())
    expect(start.mock.calls[0]![0]).toMatchObject({ pc: 'casa', project: 'p1' })
    expect(start.mock.calls[0]![0]!.text).toContain('- exemplo-http 4.1.0 (npm): corrigida na 4.1.2, GHSA-x alta')
  })
  it('com o servidor de dev ligado e nenhum serviço ainda na lista, não diz que nada está rodando', async () => {
    const nothing = /^Nada deste projeto está rodando/, server = { id: 'dev-1', project: 'p1', name: 'web', policy: 'manual', wanted: true, state: 'running', port: 24001, access: 'team', cwd: '/x', command: ['bun', 'run', 'dev'] }
    answers['casa dev'] = { items: [] }
    const off = sheet({ units: [] })
    await userEvent.click(screen.getByRole('tab', { name: 'Serviços' }))
    expect(await screen.findByText(nothing)).toBeTruthy()
    off.unmount()
    answers['casa dev'] = { items: [server] }
    sheet({ units: [] })
    await userEvent.click(screen.getByRole('tab', { name: 'Serviços' }))
    await waitFor(() => expect(screen.queryByText(nothing)).toBeNull())
    expect(screen.getByRole('region', { name: 'Servidor de dev' })).toBeTruthy()
  })
  it('a conferência que falhou não esconde o que a anterior achou, e diz por quê', async () => {
    sheet({ checks: { from: ['bun.lock'], locked: true, total: 40, withheld: 0, error: { text: 'O verificador de dependências não conseguiu consultar a base de falhas. Confira a internet desta máquina.' }, busy: [] } })
    await userEvent.click(screen.getByRole('tab', { name: 'Dependências 1' }))
    expect(within(await screen.findByRole('region', { name: 'Vulneráveis' })).getByText('exemplo-http')).toBeTruthy()
    expect(screen.getByText(/^A última conferência falhou, e o que aparece é de antes dela\. O verificador de dependências não conseguiu/)).toBeTruthy()
  })
  it('nunca conferidas: nada sai da máquina antes do pedido, e a tela diz o que sai', async () => {
    sheet({ dependencies: { unknown: 'pending', why: { text: 'Ainda não conferidas.' } }, deps: { unknown: 'pending' }, checks: { from: [], locked: false, total: 40, withheld: 0, busy: [] } })
    await userEvent.click(screen.getByRole('tab', { name: 'Dependências' }))
    expect((await screen.findByRole('status')).textContent).toBe('Ainda não conferidas.')
    expect(screen.getByText(/envia o nome e a versão dos pacotes públicos/)).toBeTruthy()
    expect(sent).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Conferir agora' }))
    await waitFor(() => expect(sent).toEqual([{ path: 'casa projects', body: { action: 'refresh', project: 'p1', what: 'dependencies' } }]))
  })
  it('sem linguagem conhecida, diz isso; a que não tem marca aparece com o nome escrito', async () => {
    sheet({ stack: [] })
    expect(screen.getByText('Linguagem não reconhecida')).toBeTruthy()
    expect(await screen.findByText('Shell 18%')).toBeTruthy()
  })
  it('sem máquina conectada, a lista vazia diz isso, e não que falta alguém para pôr um projeto', async () => {
    vi.mocked(liveFor).mockImplementation(id => ({ device: pc(id), skew: 0, status: createStore({ link: 'offline', lastSync: 0 }), on: () => () => {}, fetchInventory: async () => { throw new Error('Máquina sem conexão.') } }) as never)
    mount(<ProjectsPage />, '/', queries => listMachines(queries, [machine({ id: 'casa', state: 'waiting' }), machine({ id: 'vps', state: 'offline' })]))
    expect(await screen.findByText('Nenhuma máquina conectada')).toBeTruthy()
  })
  it('tirar do painel pergunta antes, diz que nada é apagado, e só então envia', async () => {
    sheet()
    await userEvent.click(screen.getByRole('button', { name: 'Ações de loja' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tirar do painel' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Tirar loja do painel?' }))
    expect(dialog.getByText(/Nenhum arquivo é apagado/)).toBeTruthy()
    expect(sent).toEqual([])
    await userEvent.click(dialog.getByRole('button', { name: 'Tirar do painel' }))
    await waitFor(() => expect(sent).toEqual([{ path: 'casa projects', body: { action: 'remove', project: 'p1' } }]))
  })
})
