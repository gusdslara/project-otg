import { expect, it } from 'vitest'
import { commonNames } from './sameProject'

const at = (...projects: [id: string, name: string, repo?: string, root?: boolean][]) => ({ projects: projects.map(([id, name, repo, root]) => ({ id, name, repos: repo ? [repo] : [], root })) })
it('o nome que alguém escreveu vale em todas as máquinas, e não o da pasta', () => {
  expect(commonNames([['dev', at(['otg', 'Project OTG', 'exemplo/project-otg'])], ['prod', at(['otg-1', 'project-otg', 'Exemplo/project-otg'])]])).toEqual({ 'prod|otg-1': 'Project OTG' })
})
it('pasta raiz, projeto sem repositório e duas cópias na mesma máquina ficam com o próprio nome', () => {
  expect(commonNames([['dev', at(['a', 'Raiz', 'exemplo/a', true], ['b', 'Solto'], ['c', 'Loja', 'exemplo/loja'], ['d', 'loja-2', 'exemplo/loja'])], ['prod', at(['a', 'a', 'exemplo/a'], ['b', 'solto'], ['c', 'loja', 'exemplo/loja'])]])).toEqual({})
})
