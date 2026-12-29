import { useQueryClient } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NeedCard } from '@/features/home/NeedCard'
import { PendingCard } from '@/features/inbox/PendingCard'
import { CardItem } from '@/features/kanban/CardItem'
import { CardTile } from '@/features/kanban/CardTile'
import { MachineHead } from '@/features/machines/MachineBlock'
import { UnitRow } from '@/features/machines/UnitRow'
import { NetworkRuntime } from '@/features/machines/tabs/NetworkRuntime'
import { ProjectRow } from '@/features/projects/ProjectRow'
import { SessionCard } from '@/features/sessions/SessionCard'
import { sessionView } from '@/features/sessions/view'
import { Sheet, SheetFrame } from '@/features/shell/Sheet'
import { CAPABILITIES, type Capability, type Machine, type Unit } from '@/lib/contract'
import { setPref } from '@/lib/prefs'
import type { Card, Pending } from '@/lib/types'
import type { Row } from '@/live/hooks'
import { useMachine } from '@/live/machines'
import { enter, leave, online, pc, touchScreen } from '@/test/app'
import { card, session } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { Origin, shortAddress } from './Origin'

const row: Row = { ...session({ title: 'Corrigir o frete' }), pc: 'casa', pcName: 'Notebook de casa' }
const pending: Pending = { id: 'pd-1', session: 's1', kind: 'permission', summary: 'bun run migrate', options: [{ id: 'allow', label: 'Permitir', kind: 'once' }] }
const running: Card = card({ session: { host: 'casa', id: 's1' }, situation: 'review' })
const waiting: Card = card({ project: { id: 'p1', name: 'Loja', host: 'casa' } })
const unit: Unit = { id: 'container:web', kind: 'container', name: 'web', ports: [], urls: [], state: 'running', actions: [] }
const listening = { port: 5173, kind: 'frontend', address: '127.0.0.1', process: 'node', command: 'vite' }
const managed = { id: 'm1', projectName: 'Loja', running: true, command: 'bun run dev' }
const tunnel = { id: 't1', status: 'active', localPort: 5173, target: 'exemplo.com', remotePort: 8080 }
/** A aba Rede com um item só: é a única lista de servidores de uma máquina 0.3.1. */
function Net({ runtime = {}, dns = {} }: { runtime?: object; dns?: object }) {
  const queries = useQueryClient()
  useState(() => { queries.setQueryData(['runtime', 'casa'], runtime); queries.setQueryData(['dns', 'casa'], dns) })
  return <NetworkRuntime device={pc('casa', 'Notebook de casa')} projects={[]} can={CAPABILITIES} containers />
}
const Head = () => <MachineHead machine={useMachine('casa')} />
/** Todo tipo de cartão do console. Um tipo novo entra aqui. */
const kinds: Record<string, ReactElement> = {
  'sessão': <SessionCard row={row} />,
  'pedido no Painel': <NeedCard item={{ kind: 'pending', key: 'p', situation: 'permission', at: 1, pending: { ...pending, pc: 'casa', row } }} />,
  'sessão que falhou, no Painel': <NeedCard item={{ kind: 'session', key: 's', situation: 'error', at: 1, row, view: sessionView(row, {}) }} />,
  'card que espera, no Painel': <NeedCard item={{ kind: 'card', key: 'c', situation: 'review', at: 1, card: running }} />,
  'pedido em Sessões': <PendingCard item={pending} pc="casa" caption={{ title: 'Corrigir o frete', where: 'Loja' }} />,
  'card nas listas': <CardItem card={running} situation="review" />,
  'card no quadro, com conversa': <CardTile card={running} onOpen={() => {}} onMove={() => {}} />,
  'card no quadro, ainda sem conversa': <CardTile card={waiting} onOpen={() => {}} onMove={() => {}} />,
  'projeto': <ProjectRow project={{ id: 'p1', name: 'Loja', machine: 'casa' }} />,
  'servidor': <ul><UnitRow unit={unit} pc="casa" /></ul>,
  'porta em escuta, na aba Rede': <Net runtime={{ servers: [listening] }} />,
  'servidor de dev, na aba Rede': <Net runtime={{ managed: [managed] }} />,
  'túnel, na aba Rede': <Net runtime={{ tunnels: [tunnel] }} />,
  'contêiner, na aba Rede': <Net runtime={{ containers: [{ id: 'c1', name: 'web', image: 'nginx', state: 'running' }] }} />,
  'domínio local, na aba Rede': <Net dns={{ localRoutes: [{ slug: 'loja', port: 5173 }] }} />,
  'máquina': <Head />,
  'painel lateral': <SheetFrame value={{ close() {}, full: false, titleId: 't' }}><Sheet title="Memória" pc="casa">…</Sheet></SheetFrame>,
}
/** Este já tem "Copiar SSH" no pé: o endereço fica só para ler, para não haver dois "copiar". */
const still = 'card no quadro, com conversa', copies = Object.entries(kinds).filter(([kind]) => kind !== still)
const show = (item: ReactElement, change: Partial<Machine> = {}) => mount(item, '/', queries => listMachines(queries, [machine(change)]))
beforeEach(() => { touchScreen(); enter(pc('casa', 'Notebook de casa')); online(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))) })
afterEach(() => { setPref('hideAddresses', false); leave(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('todo cartão diz de onde é', () => {
  it.each(Object.entries(kinds))('%s: nome da máquina, usuário e IP', (kind, item) => {
    show(item)
    expect(document.body).toHaveTextContent('Notebook de casa')
    expect(document.body).toHaveTextContent('devops@203.0.113.20')
    expect(screen.queryAllByRole('button', { name: 'Copiar devops@203.0.113.20' }).length > 0).toBe(kind !== still)
  })
  const less = machine().can.filter(item => item !== 'machines.view') as Capability[]
  it.each(Object.entries(kinds))('%s: quem não vê máquinas recebe só o nome', (_kind, item) => {
    show(item, { can: less })
    expect(document.body).toHaveTextContent('Notebook de casa')
    expect(document.body.textContent).not.toMatch(/devops|203\.0\.113/)
  })
  it('o endereço só para ler também some com "Ocultar endereços"', () => {
    setPref('hideAddresses', true)
    show(kinds[still]!)
    expect(document.body.innerHTML).not.toContain('203.0.113.20')
    expect(document.body).toHaveTextContent('devops@•••')
  })
  it.each(copies)('%s: com "Ocultar endereços" o IP some da tela e a cópia leva o endereço inteiro', async (_kind, item) => {
    const user = userEvent.setup(), copied = vi.spyOn(navigator.clipboard, 'writeText')
    setPref('hideAddresses', true)
    show(item)
    expect(document.body.textContent).not.toContain('203.0.113.20')
    expect(document.body.innerHTML.replace(/data-copy="[^"]*"/g, '')).not.toContain('203.0.113.20')
    await user.click(screen.getAllByRole('button', { name: 'Copiar o endereço de Notebook de casa' })[0]!)
    expect(copied).toHaveBeenCalledWith('devops@203.0.113.20')
  })
})
it('projeto sem tecnologia conhecida: o ícone se chama Projeto, não o id interno', () => {
  show(kinds.projeto!)
  expect(screen.getByRole('img', { name: 'Projeto' })).toBeInTheDocument()
  expect(screen.queryByRole('img', { name: 'folder' })).toBeNull()
})
it('máquina sem conexão ou que ainda não informou o endereço diz isso no selo', () => {
  const { unmount } = show(<Origin machine={{ ...machine(), state: 'offline' }} />)
  expect(document.querySelector('[data-origin]')).toHaveTextContent('Notebook de casasem conexãodevops@203.0.113.20')
  unmount()
  show(<Origin machine={machine({ address: undefined })} />)
  expect(document.querySelector('[data-origin]')).toHaveTextContent('endereço não informado')
})
it('IPv6 aparece curto, e a cópia leva inteiro', () => {
  expect(shortAddress('2001:db8:0:1::20')).toBe('2001:db8:…:20')
  show(<Origin machine={machine({ address: '2001:db8:0:1::20' })} />)
  expect(document.querySelector('[data-copy]')).toHaveAttribute('data-copy', 'devops@2001:db8:0:1::20')
  expect(document.body).toHaveTextContent('devops@2001:db8:…:20')
})
