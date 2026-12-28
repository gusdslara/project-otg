import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { PowerLine } from '@/features/cloud/PowerLine'
import { ApiError } from '@/lib/api'
import { enter, leave, online, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import type { CloudPlan } from '../../../../shared/cloud'
import type { PowerView } from '../../../../shared/power'
import { PowerPreview } from './PowerPreview'

const plan = (change: Partial<CloudPlan> = {}): CloudPlan => ({ id: 'p-1', action: 'stop', machine: 'casa', expiresAt: Date.now() + 300_000, via: 'provider', target: { name: 'vps-dev', ip: '203.0.113.10', region: null, account: 'Hostinger' }, busy: [], others: 1, people: [], sites: [], names: [], notes: [], ...change })
const show = (send: (path: string, body?: object) => Promise<unknown>) => { enter(pc()); online(); mount(<PowerPreview pc="casa" action="stop" send={send as never} finish={() => {}} cancel={() => {}} />, '/', queries => { listMachines(queries, [machine()]) }) }
afterEach(leave)

it('só oferece esperar quando dá para saber o que está rodando', async () => {
  show(() => Promise.resolve(plan({ waits: false })))
  expect(await screen.findByText('vps-dev')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Esperar terminarem' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Parar' })).toBeTruthy()
})
it('não oferece esperar pelo que nunca termina, como o servidor de dev que fica sempre no ar', async () => {
  show(() => Promise.resolve(plan({ others: 0, busy: [{ kind: 'dev', what: { text: 'Servidor de dev' }, project: 'app', owner: null, holds: false }] as unknown as CloudPlan['busy'] })))
  expect(await screen.findByRole('region', { name: 'Isto para junto' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Esperar terminarem' })).toBeNull()
})
it('linhas iguais viram uma, com quantas são', async () => {
  const ssh = { kind: 'ssh', what: { text: 'SSH de {{user}}', params: { user: 'dev' } }, project: null, owner: null }
  show(() => Promise.resolve(plan({ others: 0, busy: [ssh, ssh, { ...ssh, what: { ...ssh.what, params: { user: 'ana' } } }, ssh] as unknown as CloudPlan['busy'] })))
  const stops = within(await screen.findByRole('region', { name: 'Isto para junto' }))
  expect(stops.getAllByRole('listitem').map(item => item.textContent)).toEqual(['SSH de dev (3)', 'SSH de ana'])
})
it('o que mudou desde a prévia é dito, com a prévia nova no lugar, e os nomes fora do alcance só na conta', async () => {
  const send = vi.fn((path: string) => path.endsWith('/plan') ? Promise.resolve(plan()) : Promise.reject(new ApiError('O vínculo com o provedor mudou desde a prévia. Confira de novo qual máquina é.', 409, { plan: plan({ id: 'p-2', names: ['app.exemplo.com'], otherNames: 2, target: { name: 'outra-maquina', ip: null, region: null, account: 'Hostinger' } }) })))
  show(send)
  expect(await screen.findByRole('button', { name: 'Esperar terminarem' })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Parar' }))
  expect((await screen.findByRole('alert')).textContent).toBe('O vínculo com o provedor mudou desde a prévia. Confira de novo qual máquina é.')
  expect(screen.getByText('outra-maquina')).toBeTruthy()
  expect(screen.getByRole('region', { name: 'Nomes que apontam para ela' }).textContent).toContain('app.exemplo.comOutros 2 são de projetos que você não alcança.')
})
it('ligar diz que está ligando desde o primeiro instante, sem o motivo de não dar para ligar outra vez', () => {
  const off = { ready: false, reason: null }, busy = { ready: false, reason: 'Outra ação desta máquina ainda está em curso.' }
  enter(pc())
  mount(<PowerLine machine={{ ...machine(), outdated: false, state: 'offline', power: { state: 'stopped', at: Date.now(), billing: 'partly', ip: 'unknown', can: { start: busy, stop: off, restart: off, log: off }, flow: { action: 'start', step: 'preparing', since: Date.now() } } }} />)
  expect(screen.getByRole('status').textContent).toBe('LigandoFalando com o provedor.')
  expect(screen.getByText('Etapa 1 de 3')).toBeTruthy()
})
it('parada, a cobrança é a do provedor dela; suspensa não se chama parada', () => {
  const off = { ready: false, reason: null }, power = (more: Partial<PowerView>): PowerView => ({ state: 'stopped', at: Date.now(), billing: 'partly', ip: 'unknown', can: { start: off, stop: off, restart: off, log: off }, ...more }), line = (more: Partial<PowerView>) => {
    enter(pc()); const { container, unmount } = mount(<PowerLine machine={{ ...machine(), outdated: false, state: 'offline', power: power(more) }} />), { textContent } = container
    unmount(); return textContent
  }
  expect(line({ provider: 'magalu' })).toBe('Máquina paradaVolumes extras continuam sendo cobrados.')
  expect(line({ provider: 'aws-ec2' })).toBe('Máquina paradaDiscos e IP fixo continuam sendo cobrados.')
  expect(line({ provider: 'magalu', state: 'suspended', billing: 'continues' })).toBe('SuspensaO provedor continua cobrando por ela.')
})
