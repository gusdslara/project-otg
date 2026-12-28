import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialogs } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import { CAPABILITIES, type Capability, type ProjectInfo, type PublicPort, type Unit } from '@/lib/contract'
import { enter, leave, online, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { PortsSection, urlsOf, wayOf } from './NetworkPorts'
import { NetworkRuntime } from './NetworkRuntime'

vi.mock('./NetworkDns', () => ({ DnsSection: () => <p>DNS</p> }))
beforeEach(() => { enter(pc()); online() })
afterEach(() => { leave(); vi.restoreAllMocks() })
const open = (runtime: object, props: { can?: readonly Capability[]; lock?: string; containers?: boolean } = {}) => mount(<><NetworkRuntime device={pc()} projects={[{ id: 'p1', name: 'Loja' }]} can={CAPABILITIES} {...props} /><Dialogs /></>, '/', queries => { queries.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } }); queries.setQueryData(['runtime', 'casa'], runtime) })

describe('túnel', () => {
  it('não há campo de destino, que vem do host.json da máquina; o pedido vai sem target', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValue({ url: 'https://p5173.dev.exemplo.com.br/' } as never)
    open({ tunnelConfigured: true, servers: [{ port: 5173, kind: 'frontend', address: '127.0.0.1', process: 'node', command: 'vite' }] })
    expect(screen.queryByLabelText(/Destino SSH/)).toBeNull()
    expect(screen.queryByText(/não tem destino de túnel/)).toBeNull()
    await userEvent.type(screen.getByLabelText(/Porta local/), '5173')
    await userEvent.click(screen.getByRole('button', { name: 'Abrir túnel' }))
    // Ninguém põe uma porta na internet sem ler qual é, de qual programa, e quem passa a alcançá-la.
    const ask = await screen.findByRole('dialog', { name: 'Abrir a porta 5173 para fora?' })
    expect(ask).toHaveTextContent(/A porta fica pública.*Porta5173Programanode/)
    expect(within(ask).queryByRole('alert')).toBeNull()
    expect(request).not.toHaveBeenCalled()
    await userEvent.click(within(ask).getByRole('button', { name: 'Abrir para fora' }))
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'runtime', { action: 'tunnel-open', mode: 'ssh', localPort: 5173 })
  })
  it('um banco de dados tem aviso forte, também atrás de um contêiner; cancelar não abre nada', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValue({} as never)
    open({ tunnelConfigured: true, servers: [{ port: 5433, kind: 'service', address: '0.0.0.0', process: 'docker-proxy', command: '' }], containers: [{ id: 'c1', name: 'loja-db', image: 'postgres:18', ports: '0.0.0.0:5433->5432/tcp' }] })
    await userEvent.click(screen.getByRole('button', { name: 'Túnel' }))
    const ask = await screen.findByRole('dialog', { name: 'Abrir a porta 5433 para fora?' })
    expect(within(ask).getByRole('alert')).toHaveTextContent('Aqui atende um banco de dados (PostgreSQL).')
    expect(ask).toHaveTextContent('loja-db')
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancelar' }))
    expect(request).not.toHaveBeenCalled()
  })
  it('em máquina sem destino os botões do túnel nem ligam e dizem por quê; o dev-proxy, que não usa o túnel, continua', async () => {
    const told = 'Esta máquina não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.'
    open({ tunnelConfigured: false, devProxy: { available: true }, servers: [{ port: 5173, kind: 'frontend', address: '127.0.0.1', process: 'node', command: 'vite' }] })
    expect(screen.getByRole('status')).toHaveTextContent(told)
    for (const name of ['Túnel', 'Abrir túnel']) { expect(screen.getByRole('button', { name })).toBeDisabled(); expect(screen.getByRole('button', { name })).toHaveAttribute('title', told) }
    expect(screen.getByRole('button', { name: 'dev-proxy' })).toBeEnabled()
  })
  it('uma 0.3.1 não diz antes que falta o destino: a recusa 409 fica à vista com o texto dela', async () => {
    const told = 'Esta máquina não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.'
    const request = vi.spyOn(api, 'request').mockRejectedValue(new api.ApiError(told + ' (da máquina)', 409))
    open({})
    await userEvent.type(screen.getByLabelText(/Porta local/), '5173')
    await userEvent.click(screen.getByRole('button', { name: 'Abrir túnel' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Abrir para fora' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(told + ' (da máquina)')
    expect(request).toHaveBeenCalledTimes(1)
  })
})
describe('quem vê e quem mexe', () => {
  const runtime = { servers: [{ port: 5173, kind: 'frontend', address: '127.0.0.1', process: 'node', command: 'vite', projectId: 'p1', projectName: 'Loja', pid: 9 }], containers: [{ id: 'c1', name: 'web', image: 'nginx', state: 'running' }] }
  it('só com leitura: a porta aparece, sem subir dev, túnel, parar nem DNS', () => {
    open(runtime, { can: ['machines.view'], containers: true })
    expect(screen.getByText(':5173')).toBeInTheDocument()
    for (const name of ['Subir dev', 'Túnel', 'Parar', 'Abrir túnel', 'Domínio local', 'Reiniciar']) expect(screen.queryByRole('button', { name })).toBeNull()
    expect(screen.queryByText('DNS')).toBeNull()
  })
  it('travada na máquina: os botões ficam, desligados e com o motivo', () => {
    open(runtime, { lock: 'Travado no host.json.' })
    for (const name of ['Subir dev', 'Túnel', 'Parar', 'Abrir túnel']) { expect(screen.getByRole('button', { name })).toBeDisabled(); expect(screen.getByRole('button', { name })).toHaveAttribute('title', 'Travado no host.json.') }
  })
  it('os contêineres só ficam aqui numa máquina que não os mostra na Visão geral', () => {
    const { unmount } = open(runtime)
    expect(screen.queryByRole('region', { name: 'Contêineres' })).toBeNull()
    unmount()
    open(runtime, { containers: true })
    expect(within(screen.getByRole('region', { name: 'Contêineres' })).getByText('web')).toBeInTheDocument()
  })
})
it('a porta que o Docker abre por fora do firewall se separa das outras; sem ler as regras, nenhuma é chamada de aberta nem de fechada', () => {
  const port = (change: Partial<PublicPort>): PublicPort => ({ port: '5432/tcp', process: 'postgres', allowed: false, ...change })
  expect([wayOf(port({ docker: true, port: '8080/tcp', process: 'web' }), false), wayOf(port({ docker: true, allowed: true, port: '443/tcp', process: 'caddy' }), false), wayOf(port({ allowed: true, port: '22/tcp', process: 'sshd' }), false), wayOf(port({}), false)]).toEqual(['around', 'docker', 'open', 'closed'])
  // Um banco aberto para fora é grave com o firewall ligado ou não.
  expect([wayOf(port({ docker: true }), false), wayOf(port({ allowed: true }), false)]).toEqual(['database', 'database'])
  // Sem as regras, o que o Docker publica continua certo; do resto só se sabe que escuta.
  expect([wayOf(port({ docker: true }), true), wayOf(port({ docker: true, port: '8080/tcp', process: 'web' }), true), wayOf(port({ port: '22/tcp', process: 'sshd' }), true), wayOf(port({}), true)]).toEqual(['database', 'docker', 'blind', 'listening'])
})
it('banco fora da porta de costume e o controle do Docker se reconhecem pelo programa, pela imagem ou pela porta', () => {
  const way = (change: Partial<PublicPort>, image?: string) => wayOf({ port: '5433/tcp', process: 'loja-db', allowed: false, docker: true, ...change }, false, image)
  expect([way({}), way({}, 'postgres:18-alpine'), way({}, 'registry.exemplo.com:5000/bitnami/postgresql@sha256:abc'), way({}, 'prometheuscommunity/postgres-exporter:v0.18')]).toEqual(['around', 'database', 'database', 'around'])
  expect([way({ docker: undefined, allowed: true, process: 'redis-server' }), way({ docker: undefined, allowed: true, process: 'dockerd', port: '2375/tcp' }), way({ docker: undefined, process: 'dockerd', port: '2375/tcp' })]).toEqual(['database', 'control', 'closed'])
})
it('firewall ligado com as regras fechadas e um banco no Docker: só ele fica em destaque, e nenhuma porta é chamada de barrada', async () => {
  const reading = { checkedAt: 1, ports: [{ port: '22/tcp', process: 'sshd', allowed: false }, { port: '5433/tcp', process: 'loja-db', unit: 'docker:loja-db', docker: true, allowed: false }, { port: '8080/tcp', process: 'node', allowed: false }],
    checks: [{ id: 'firewall', state: 'unknown', what: { text: 'O firewall está ligado, mas as regras só aparecem com a leitura com root liberada.' } }, { id: 'ports', state: 'danger', what: { text: 'PostgreSQL responde para a internet.' } }] }
  vi.spyOn(api, 'request').mockImplementation(async (_device, path) => (path === 'machine/security' ? reading : { items: [{ id: 'docker:loja-db', kind: 'container', name: 'loja-db', image: 'postgres:18', ports: [], urls: [], state: 'running', actions: [] }] }) as never)
  const view = { ...machine(), outdated: false }
  mount(<PortsSection machine={view} />, '/', queries => listMachines(queries, [view]))
  const region = await screen.findByRole('region', { name: /^Portas que escutam fora da máquina/ })
  expect(await within(region).findByText('banco de dados aberto para fora')).toBeInTheDocument()
  expect(within(region).getAllByText('escuta fora da máquina')).toHaveLength(2)
  expect(within(region).queryByText('barrada pelo firewall')).toBeNull()
  expect(region).toHaveTextContent(/^Portas que escutam fora da máquina\D*3\D/)
  expect(within(region).getByText(/^Sem ler as regras do firewall/)).toBeInTheDocument()
})
it('sem o programa que lista as portas, a tela diz que não deu para conferir, e nunca que não há nenhuma', async () => {
  const none = /Nenhuma porta/, reading = (ports: PublicPort[]) => ({ checkedAt: 1, unread: true, ports, checks: [{ id: 'ports', state: 'unknown', what: { text: 'Não deu para conferir as portas.' } }] })
  const view = { ...machine(), outdated: false }, show = (ports: PublicPort[]) => {
    vi.spyOn(api, 'request').mockImplementation(async (_device, path) => (path === 'machine/security' ? reading(ports) : { items: [] }) as never)
    return mount(<PortsSection machine={view} />, '/', queries => listMachines(queries, [view]))
  }
  const first = show([])
  expect(await screen.findByText(/^Não deu para conferir as portas em uso/)).toBeInTheDocument()
  expect(screen.queryByText(none)).toBeNull()
  first.unmount()
  const second = show([{ port: '443/tcp', process: 'caddy', docker: true, allowed: false }])
  expect(await screen.findByText(/Abaixo está só o que o Docker publica\.$/)).toBeInTheDocument()
  expect(screen.getByText('443/tcp')).toBeInTheDocument()
  second.unmount()
  open({ servers: [], unread: true })
  expect(within(screen.getByRole('region', { name: /^Escutando nesta máquina/ })).getByText(/^Não deu para conferir as portas em uso/)).toBeInTheDocument()
  expect(screen.queryByText(none)).toBeNull()
})
it('cada endereço aparece uma vez, com o projeto; o que não é http não vira link', () => {
  const unit = (name: string, urls: string[]): Unit => ({ id: name, kind: 'container', name, ports: [], urls, state: 'running', actions: [] })
  const projects = [{ name: 'Loja', urls: ['https://loja.exemplo.com'] }] as ProjectInfo[]
  expect(urlsOf([unit('web', ['https://loja.exemplo.com/', 'javascript:alert(1)']), unit('api', ['https://api.exemplo.com'])], projects)).toEqual([{ url: 'https://api.exemplo.com/', names: ['api'] }, { url: 'https://loja.exemplo.com/', names: ['Loja'] }])
})
it('o servidor de dev que alguém parou aparece parado; o que caiu sozinho mostra o código', () => {
  open({ managed: [{ id: 'a', projectName: 'Loja', running: false, command: 'vite' }, { id: 'b', projectName: 'Site', running: false, exitCode: 1, command: 'vite' }] })
  expect(screen.getByText('parado')).toBeTruthy()
  expect(screen.getByText('saiu (1)')).toBeTruthy()
})
