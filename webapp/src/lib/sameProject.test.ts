import { expect, it } from 'vitest'
import { boardOnce, commonNames, onlyOnce, repoOf } from './sameProject'
import type { KanbanProject } from './types'

const at = (...projects: [id: string, name: string, repo?: string, root?: boolean][]) => ({ projects: projects.map(([id, name, repo, root]) => ({ id, name, repos: repo ? [repo] : [], root })) })
it('o projeto tem o nome do repositório em todas as máquinas, e não o que alguém escreveu nem o da pasta', () => {
  expect(commonNames([['dev', at(['otg', 'Project OTG', 'exemplo/project-otg'], ['loja', 'dev/loja', 'exemplo/loja'])], ['prod', at(['otg-1', 'project-otg', 'Exemplo/project-otg'])]])).toEqual({ 'dev|otg': 'project-otg', 'dev|loja': 'loja' })
})
it('pasta raiz e projeto sem repositório ficam com o próprio nome; a segunda cópia na mesma máquina diz a pasta dela', () => {
  expect(commonNames([['dev', at(['a', 'Raiz', 'exemplo/a', true], ['b', 'Solto'], ['c', 'Loja nova', 'exemplo/loja'], ['d', 'loja', 'exemplo/loja'], ['e', 'loja (teste)', 'exemplo/loja'])]])).toEqual({ 'dev|c': 'loja (Loja nova)' })
})
it('dois donos com um repositório de mesmo nome aparecem com o dono', () => {
  expect(commonNames([['dev', at(['a', 'site', 'ana/site'])], ['prod', at(['b', 'site', 'bia/site'])]])).toEqual({ 'dev|a': 'ana/site', 'prod|b': 'bia/site' })
})

const once = (...projects: [pc: string, id: string, name: string, repo?: string, root?: boolean, available?: boolean][]) => onlyOnce(projects.map(([pc, id, name, repo, root, available]) => ({ pc, id, name, repos: repo ? [repo] : [], root, available })), project => ({ ...project, key: project.pc + '|' + project.id, repo: repoOf(project) && project.repos[0] }))
  .map(({ key, name, places }) => [key, name, places.map(place => place.pc + '|' + place.id)])
it('cada repositório aparece uma vez, também com uma segunda cópia na mesma máquina, e as pastas raiz ficam no fim', () => {
  expect(once(['dev', 'raiz', 'dev', undefined, true], ['dev', 'copia', 'loja (terceiros)', 'exemplo/loja'], ['dev', 'loja', 'loja', 'exemplo/loja'], ['prod', 'l', 'loja', 'Exemplo/loja'], ['prod', 'raiz-2', 'dev', undefined, true]))
    .toEqual([['exemplo/loja', 'loja', ['dev|loja', 'prod|l', 'dev|copia']], ['dev|raiz', 'dev', ['dev|raiz', 'prod|raiz-2']]])
})
it('pastas sem repositório se juntam pelo nome entre máquinas, nunca na mesma; a que não abre fica por último', () => {
  expect(once(['dev', 'a', 'Notas', undefined, false, false], ['dev', 'b', 'Notas'], ['prod', 'c', 'notas'])).toEqual([['dev|a', 'Notas', ['prod|c', 'dev|a']], ['dev|b', 'Notas', ['dev|b']]])
})
it('no Kanban, o lugar com a automação ligada vem primeiro', () => {
  const project = (id: string, host: string, enabled: boolean) => ({ id, name: 'loja', repo: 'exemplo/loja', host, enabled }) as KanbanProject
  expect(boardOnce([project('a', 'dev', false), project('b', 'prod', true)]).map(item => [item.name, item.places.map(place => place.id)])).toEqual([['loja', ['b', 'a']]])
})
