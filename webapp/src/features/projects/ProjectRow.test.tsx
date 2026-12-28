import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import type { Machine } from '@/lib/contract'
import { onOpenSheet } from '@/features/shell/sheets'
import { createStore } from '@/lib/store'
import { keys } from '@/live/live'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { json } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { ProjectRow, RowGroup, type ProjectView } from './ProjectRow'

const at = Date.now()
const project = (change: Partial<ProjectView> = {}): ProjectView => ({
  id: 'p1', name: 'Loja', machine: 'casa', repo: 'exemplo/loja', state: 'live', urls: ['https://loja.exemplo.com/'], stack: [{ id: 'nextjs', name: 'Next.js', version: '16' }],
  usage: { cpu: { value: 4, at }, ram: { value: { used: 612 * 1024 ** 2 }, at }, disk: { unknown: 'pending' }, net: { unknown: 'unsupported', why: { text: 'Este sistema não conta a rede por serviço.' } } },
  deps: { value: { vulnerable: 2, worst: 'high', outdated: 11 }, at }, canTest: false, links: [{ machine: 'dev', project: 'p-dev' }],
  units: [{ id: 'docker:web', kind: 'container', name: 'web', ports: [], urls: [], state: 'running', actions: ['logs', 'restart'] }, { id: 'docker:db', kind: 'container', name: 'db', ports: [], urls: [], state: 'running', actions: ['logs'] }], ...change,
})
beforeEach(() => { touchScreen(); enter(pc()); online() })
afterEach(() => { leave(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const Where = () => <output data-testid="where">{useLocation().search}</output>
const show = (ui: React.ReactElement, change: Partial<Machine> = {}) => mount(<>{ui}<Where /></>, '/', queries => { listMachines(queries, [machine({ role: 'deploy', name: 'vps-deploy', ...change }), machine({ id: 'dev', name: 'vps-dev' })], ['casa']); if (change.state !== 'offline') queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3 })) })
const opener = (name = 'Loja') => screen.getByRole('button', { name: 'Ver medidas e serviços de ' + name })

it('fechada: estado, endereço copiável, como roda, uso, o que está vulnerável, e o usuário e o IP da máquina', () => {
  show(<ProjectRow project={project()} />)
  expect(screen.getAllByText('no ar').length).toBeGreaterThan(0)
  expect(screen.getByText('loja.exemplo.com').closest('button')).toBeTruthy()
  expect(screen.getByText('2 contêineres')).toBeTruthy()
  expect(screen.getByText('CPU 4%')).toBeTruthy()
  expect(screen.getByText('612 MB')).toBeTruthy()
  expect(screen.getByText('2 vulneráveis')).toBeTruthy()
  expect(screen.getByText('devops')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Abrir Loja' }).getAttribute('href')).toBe('https://loja.exemplo.com/')
})
it('a seta abre no lugar: medidas com o motivo do que falta, versões, dependências e serviços; o nome abre o painel do projeto', async () => {
  show(<ProjectRow project={project()} />)
  expect(opener().getAttribute('aria-expanded')).toBe('false')
  await userEvent.click(opener())
  expect(screen.getByTestId('where').textContent).toBe('')
  const measure = (kind: string) => document.querySelector('[data-measure=' + kind + ']')!.textContent
  expect(measure('disk')).toBe('Disco–Medindo pela primeira vez.')
  expect(measure('net')).toBe('Rede–Este sistema não conta a rede por serviço.')
  expect(screen.getByText('Next.js 16')).toBeTruthy()
  expect(screen.getByText('2 vulneráveis (a pior é alta)')).toBeTruthy()
  expect(screen.getByText('11 atrasadas')).toBeTruthy()
  const services = screen.getByRole('list', { name: 'Serviços de Loja' })
  expect(within(services).getAllByRole('listitem')).toHaveLength(2)
  expect(screen.getByRole('link', { name: /Código em.*vps-dev/ })).toBeTruthy()
  const opened = vi.fn()
  onOpenSheet(opened)
  await userEvent.click(document.querySelector<HTMLElement>('[data-measure=ram]')!)
  expect(opened).toHaveBeenCalledWith('medida', 'casa/ram/p1')
  await userEvent.click(screen.getByRole('link', { name: 'Loja' }))
  expect(decodeURIComponent(screen.getByTestId('where').textContent!)).toContain('lado=projeto:casa/p1')
})
it('aberta, cada serviço mostra o uso de agora, não o de quando a lista de projetos foi lida', async () => {
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(json({ items: url.endsWith('machine/units') ? [{ ...project().units![0], cpu: 37 }] : [] }))))
  show(<ProjectRow project={project()} />)
  await userEvent.click(opener())
  expect((await screen.findByText(/CPU 37%/)).closest('[data-unit]')!.getAttribute('data-unit')).toBe('docker:web')
  expect(document.querySelectorAll('[data-unit]').length).toBe(2)
})
it('numa lista, abrir uma fecha a outra', async () => {
  show(<RowGroup><ProjectRow project={project()} /><ProjectRow project={project({ id: 'p2', name: 'API' })} /></RowGroup>)
  await userEvent.click(opener())
  await userEvent.click(opener('API'))
  expect(screen.getAllByRole('button', { name: /^Recolher/ }).map(item => item.getAttribute('aria-label'))).toEqual(['Recolher API'])
})
it('uma 0.3.1 só conta o nome e o repositório: não há seta para abrir o vazio', () => {
  show(<ProjectRow project={{ id: 'p1', name: 'Loja', machine: 'casa', repo: 'exemplo/loja' }} />)
  expect(screen.getByText('exemplo/loja')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Ver medidas/ })).toBeNull()
})
it('com a máquina fora, o endereço continua e o que ela não confirma mais sai', () => {
  vi.mocked(access.liveFor).mockReturnValue({ device: pc(), skew: 0, status: createStore({ link: 'offline', lastSync: 0 }), on: () => () => {} } as never)
  show(<ProjectRow project={project()} />, { state: 'offline' })
  expect(screen.getByText('sem conexão')).toBeTruthy()
  expect(screen.getByText('loja.exemplo.com')).toBeTruthy()
  expect(screen.queryByText('no ar')).toBeNull()
  expect(screen.queryByText('CPU 4%')).toBeNull()
  expect(screen.queryByRole('button', { name: /^Nova sessão/ })).toBeNull()
})
it('um endereço que não é http não vira link nem texto para copiar', () => {
  show(<ProjectRow project={project({ urls: ['javascript:alert(1)'] })} />)
  expect(screen.queryByRole('link', { name: 'Abrir Loja' })).toBeNull()
  expect(document.body.textContent).not.toContain('javascript:')
})
it('quem só vê o que está no ar abre a linha, mas não o histórico, os logs nem o terminal', async () => {
  show(<ProjectRow project={project()} />, { can: ['published.view'] })
  await userEvent.click(opener())
  expect(document.querySelector('button[data-measure]')).toBeNull()
  expect(screen.queryByRole('button', { name: /^(Logs|Histórico|Sessão)$/ })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Terminal aqui' })).toBeNull()
})
