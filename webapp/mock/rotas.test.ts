// Toda rota do contrato responde no simulador: uma rota nova sem parte aqui derruba este teste.
// Roda com o Vitest; as respostas em si são comparadas com o servidor de verdade em contract.test.ts.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOST_ROUTES, KANBAN_ROUTES, RELAY_ROUTES } from '../../shared/contract.ts'
import { FINANCE_ROUTES } from '../../shared/finance.ts'
import { GITHUB_ROUTES } from '../../shared/github.ts'
import { GUIDE_ROUTES } from '../../shared/guide.ts'
import { POWER_ROUTES } from '../../shared/power.ts'
import { SHARE_ROUTES } from '../../shared/share.ts'
import { STORAGE_ROUTES } from '../../shared/storage.ts'

const parts = join(import.meta.dirname, 'parts')
const source = readdirSync(parts).map(name => readFileSync(join(parts, name), 'utf8')).join('\n')
/** As chaves dos mapas de rotas, como estão escritas nas partes: 'POST uploads/:id/part'. */
const written = new Set([...source.matchAll(/(?:^ {4}|\{ )'((?:GET|POST|PATCH|DELETE) [^']+)':/gm)].map(match => match[1]))

describe('rotas do simulador', () => {
  it('tem todas as da máquina e do relay', () => {
    // Os eventos são um fluxo aberto, não uma resposta: quem os serve é o próprio server.ts.
    const wanted = [...Object.keys(HOST_ROUTES), ...Object.keys(RELAY_ROUTES), ...Object.keys(FINANCE_ROUTES), ...Object.keys(POWER_ROUTES), ...Object.keys(SHARE_ROUTES), ...Object.keys(STORAGE_ROUTES), ...Object.keys(GITHUB_ROUTES), ...Object.keys(GUIDE_ROUTES)].filter(key => key !== 'GET events')
    expect(wanted.filter(key => !written.has(key))).toEqual([])
  })
  it('não inventa rota que o contrato não tem', () => {
    const known = new Set([...Object.keys(HOST_ROUTES), ...Object.keys(RELAY_ROUTES), ...Object.keys(FINANCE_ROUTES), ...Object.keys(POWER_ROUTES), ...Object.keys(SHARE_ROUTES), ...Object.keys(STORAGE_ROUTES), ...Object.keys(GITHUB_ROUTES), ...Object.keys(GUIDE_ROUTES)])
    expect([...written].filter(key => !known.has(key!))).toEqual([])
  })
  it('o quadro responde por todas as rotas do Kanban', () => {
    const board = readFileSync(join(parts, 'kanban.ts'), 'utf8')
    const words = [...new Set(Object.keys(KANBAN_ROUTES).flatMap(key => key.split(' ')[1]!.split('/')).filter(word => !word.startsWith(':') && word !== 'events'))]
    expect(words.filter(word => !board.includes(word))).toEqual([])
  })
})
