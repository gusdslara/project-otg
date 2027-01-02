// Projetos: o que cada máquina conta deles, e o GitHub.
import { Fail, type Part, type Pc, sleep, STEP, world } from '../core'
import { type Row } from '../data'
import { mayReach } from './contas'
import { startTask, unitsOf } from './maquina'
import { checkAgain } from './publicados'
import { begin } from './sessoes'

export function githubCall(data: Row): Row {
  switch (data.action) {
    case 'issues': return { items: world.github.issues, repos: ['exemplo/project-otg'], repo: 'exemplo/project-otg' }
    case 'create': world.github.issues.unshift({ number: 13, title: data.title, url: 'https://github.com/exemplo/project-otg/issues/13', repo: data.repo, labels: [] }); return { ok: true }
    case 'update': world.github.issues.find((i: Row) => i.number === data.number).title = data.title; return { ok: true }
    case 'boards': return { items: world.github.boards }
    case 'cards': return { items: world.github.cards, statuses: world.github.statuses }
    case 'draft': world.github.cards.push({ id: crypto.randomUUID(), title: data.title, status: 'A fazer' }); return { ok: true }
    case 'move': world.github.cards.find((c: Row) => c.id === data.item).status = world.github.statuses.find((s: Row) => s.id === data.status).name; return { ok: true }
    default: throw new Fail(400, 'Ação GitHub inválida.')
  }
}

const known = <T>(value: T) => ({ value, at: Date.now() })
/** O projeto como a máquina o conta agora: as unidades vêm da lista dela, para parar uma mudar os dois lugares. */
const now = (pc: Pc, info: Row): Row => { const units = unitsOf(pc).filter(unit => unit.project === info.id); return { ...info, machine: pc.id, units, state: units.some(unit => unit.state === 'failed') ? 'failed' : info.state } }
const infos = (pc: Pc): Row[] => (pc.data.infos ?? []).filter((info: Row) => mayReach(pc.id, { project: info.id, path: info.path })).map((info: Row) => now(pc, info))
const one = (pc: Pc, id: string) => { const found = infos(pc).find(info => info.id === id); if (!found) throw new Fail(404, 'Projeto não encontrado nesta máquina.'); return found }
/** As dependências uma a uma, tantas quantas a lista conta. Os nomes são inventados. */
function packages({ vulnerable, outdated }: { vulnerable: number; outdated: number }): Row[] {
  const jumps = [['19.1.0', 'major'], ['18.4.0', 'minor'], ['18.3.4', 'patch']]
  return [
    ...Array.from({ length: vulnerable }, (_, n) => ({ name: 'exemplo-http' + (n || ''), ecosystem: 'npm', current: '4.1.0', latest: '4.1.3', jump: 'patch', issues: [{ id: 'GHSA-exemplo-000' + (n + 1), severity: n ? 'medium' : 'high', fixedIn: '4.1.' + (2 + n), url: 'https://exemplo.com/avisos/' + (n + 1) }] })),
    ...Array.from({ length: Math.max(0, outdated - vulnerable) }, (_, n) => ({ name: 'exemplo-ui-' + (n + 1), ecosystem: 'npm', current: '18.3.1', latest: jumps[n % 3]![0], jump: jumps[n % 3]![1] })),
  ]
}
/** O que a máquina está medindo agora, por projeto. */
const busyOf = (pc: Pc, id: string): string[] => ((pc.data.measuring ??= {})[id] ??= [])
function detail(pc: Pc, id: string): Row {
  const info = one(pc, id), deps = info.deps.value
  return { ...info, languages: info.stack.length ? [{ id: 'typescript', percent: 82 }, { id: 'css', percent: 18 }] : [], dependencies: deps ? { value: packages(deps), at: info.deps.at } : info.deps,
    checks: { from: deps ? ['bun.lock'] : [], locked: Boolean(deps), total: info.deps.unknown === 'unsupported' ? 0 : 214, withheld: deps ? 3 : 0, busy: [...busyOf(pc, id)] } }
}
/** Medir leva um tempo na máquina de verdade: a resposta sai antes, e o evento avisa quando acabou. */
async function measure(pc: Pc, id: string, what: string) {
  const list = busyOf(pc, id), own = pc.data.infos.find((info: Row) => info.id === id)
  if (what === 'stack' || list.includes(what)) return
  list.push(what)
  pc.hub.publish('projects', {})
  await sleep(STEP * 30)
  list.splice(list.indexOf(what), 1)
  if (what === 'dependencies') own.deps = known(own.deps.value ?? { vulnerable: 1, worst: 'high', outdated: 4 })
  else own.usage = { ...own.usage, disk: known({ total: own.usage.disk.value?.total ?? 900 * 1024 ** 2, redo: own.usage.disk.value?.redo ?? 300 * 1024 ** 2 }) }
  pc.hub.publish('projects', {})
}
export const projetos: Part = {
  host: {
    'GET projects': ({ pc }) => ({ items: infos(pc) }),
    'GET projects/:id': ({ pc, id }) => ({ project: detail(pc, id) }),
    'POST projects': async ({ pc, body }) => {
      if (body.action === 'gitlab') {
        const all = [['gitlab.com/exemplo/web/vitrine', 'Site da vitrine', 1], ['gitlab.com/exemplo/web/painel', 'Painel interno', 3], ['gitlab.com/ana.exemplo/anotacoes', '', 12], ['git.exemplo.com/time/estoque', 'Controle de estoque', 20]] as const
        const items = all.filter(([repo]) => (!body.host || repo.startsWith(body.host + '/')) && repo.includes(String(body.search ?? '').toLowerCase())).map(([repo, description, days]) => ({ repo, ...(description ? { description } : {}), at: Date.now() - days * 86_400_000 }))
        return { gitlab: { servers: ['gitlab.com', 'git.exemplo.com'], items, ...(body.groups ? { groups: ['gitlab.com/exemplo', 'gitlab.com/exemplo/web', 'git.exemplo.com/time'] } : {}) } }
      }
      if (body.action === 'clone' && body.start) {
        const name = String(body.repo).split('/').pop()!
        return { task: startTask(pc, 'project.clone', { text: 'Preparar {{name}} e começar', params: { name } }, [{ text: 'Baixar o repositório' }, { text: 'Colocar no painel' }, { text: 'Instalar as dependências' }, { text: 'Começar a conversa' }], item => {
          const id = 'p-' + crypto.randomUUID().slice(0, 6)
          pc.data.projects.push({ id, name, repos: [body.repo], available: true, reason: null })
          pc.hub.publish('projects', {})
          item.session = begin(pc, { ...body.start, project: id }).body.session.id
        }) }
      }
      if (body.action === 'clone') return { task: startTask(pc, 'project.clone', { text: 'Clonar {{name}}', params: { name: body.repo } }, [{ text: 'Baixar o repositório' }, { text: 'Colocar no painel' }]) }
      if (body.action === 'publish') return { task: startTask(pc, 'project.publish', { text: 'Publicar {{name}} no GitLab', params: { name: one(pc, body.project).name } }, [{ text: 'Criar o projeto no GitLab' }, { text: 'Enviar a branch {{branch}}', params: { branch: 'main' } }]) }
      if (body.action === 'test') return { task: startTask(pc, 'project.test', { text: 'Rodar os testes de {{name}}', params: { name: one(pc, body.project).name } }, [{ text: 'Rodar os testes' }]) }
      if (body.action === 'add') {
        const id = 'p-' + crypto.randomUUID().slice(0, 6), name = body.name ?? String(body.path).split('/').pop()
        pc.data.projects.push({ id, name, repos: [], available: true, reason: null })
        const project = { id, name, path: body.path, state: 'stopped', urls: [], stack: [], usage: { cpu: { unknown: 'pending' }, ram: { unknown: 'pending' }, disk: { unknown: 'pending' }, net: { unknown: 'pending' } }, deps: { unknown: 'pending' }, canTest: false, links: [] };
        (pc.data.infos ??= []).push(project)
        pc.hub.publish('projects', {})
        return { project: now(pc, project) }
      }
      const project = one(pc, body.project)
      if (body.action === 'refresh' && body.what === 'published') await checkAgain(pc, project.id)
      else if (body.action === 'refresh') void measure(pc, project.id, body.what)
      if (body.action === 'remove') { pc.data.infos = pc.data.infos.filter((info: Row) => info.id !== project.id); pc.data.projects = pc.data.projects.filter((item: Row) => item.id !== project.id); pc.hub.publish('projects', {}); return {} }
      if (body.action === 'link') { const own = pc.data.infos.find((info: Row) => info.id === project.id); own.links = body.other === null ? own.links.filter((item: Row) => item.machine !== body.machine) : [...own.links, { machine: body.machine, project: body.other, manual: true }]; pc.hub.publish('projects', {}) }
      return { project: one(pc, project.id) }
    },
    'POST github': ({ body }) => githubCall(body),
  },
  reset() {
    world.github = {
      issues: [{ number: 12, title: 'Terminal some ao girar o celular', url: 'https://github.com/exemplo/project-otg/issues/12', repo: 'exemplo/project-otg', labels: [{ name: 'bug' }] }],
      boards: [{ number: 1, owner: 'exemplo', title: 'Roteiro' }], statuses: [{ id: 'st1', name: 'A fazer' }, { id: 'st2', name: 'Feito' }],
      cards: [{ id: 'g1', title: 'Publicar no hub de apps', status: 'A fazer', content: { url: 'https://github.com/exemplo/project-otg/issues/9', repository: 'exemplo/project-otg', number: 9 } }, { id: 'g2', title: 'Ícone novo', status: 'Feito' }],
    }
  },
}
