import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import { useMachine } from '@/live/machines'
import { enter, leave, online, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { sentences } from '@/test/sentences'
import type { CloudFound, CloudReport } from '../../../../shared/cloud'
import type { PowerView } from '../../../../shared/power'
import CloudSheet from './CloudSheet'
import { ProviderSection } from './ProviderSection'

const shut = { ready: false, reason: null }, power: PowerView = { state: 'stopped', at: 1, provider: 'aws-ec2', billing: 'stops', ip: 'keeps', can: { start: shut, stop: shut, restart: shut, log: shut } }
const base: CloudReport = { power, rule: null, busy: [], actions: [], production: false, panel: { here: false, needed: false, asked: false, moved: false, where: [], needs: [] } }
const link: CloudReport['link'] = { provider: 'aws-ec2', name: 'dev-1', region: 'sa-east-1', ip: '203.0.113.10', ref: 'r', uid: 'u-1', account: 'c1', accountName: 'Conta de teste', accountState: 'ok', expiresAt: null, confirmed: true, startedAt: null, snapshots: 'none', console: 'kept' }
const Part = () => <ProviderSection machine={useMachine('casa')!} />
const answers = (report: CloudReport, items: CloudFound[] = []) => vi.spyOn(api, 'rootRequest').mockImplementation(((_pc: unknown, path: string) => Promise.resolve(path.endsWith('/instances') ? { items, failed: [] } : path === 'cloud/accounts' ? { items: [{ id: 'c1', provider: 'aws-ec2', name: 'Conta de teste', tail: '', state: 'ok', expiresAt: null, savedAt: 1, machines: ['segundo'], can: [] }] } : report)) as never)
beforeEach(() => { enter(pc()); online(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))) })
afterEach(() => { leave(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const show = (node: React.ReactElement, can: string[]) => mount(node, '/', queries => { queries.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } }); listMachines(queries, [machine({ power, can: can as never }), machine({ id: 'segundo', name: 'Outro OTG', power })], ['casa']) })

it('quem só vê a máquina lê o provedor e o estado, e por que o resto não aparece', async () => {
  answers({ ...base, link: { provider: 'aws-ec2' } })
  show(<Part />, ['machines.view'])
  expect(await screen.findByText(/Amazon EC2/)).toBeVisible()
  expect(screen.getByText('A conta e os detalhes no provedor aparecem para quem pode ligar e parar esta máquina.')).toBeVisible()
  expect(screen.queryByText('Onde o painel roda')).toBeNull()
})
it('um OTG que diz ser da mesma máquina aparece para quem administra, com o que fazer', async () => {
  answers({ ...base, link, claims: ['segundo'] })
  show(<Part />, ['machines.view', 'machines.power', 'machines.manage'])
  expect(await screen.findByRole('alert')).toHaveTextContent('Outro OTG diz rodar nesta mesma máquina, e ninguém confirmou.')
  expect(screen.getByText('Conta de teste')).toBeVisible()
})
it('a máquina do provedor de outro OTG só pode ser escolhida quando este diz rodar nela', async () => {
  const item = { ref: 'r', uid: 'u-1', name: 'dev-1', region: 'sa-east-1', state: 'running', publicIps: ['203.0.113.10'], machine: 'segundo' } as unknown as CloudFound
  answers(base, [{ ...item, claims: ['casa'] }, { ...item, uid: 'u-2', name: 'dev-2' }])
  show(<CloudSheet pc="casa" item="" onClose={() => {}} />, ['machines.view', 'machines.manage'])
  await userEvent.click(await screen.findByRole('button', { name: 'Continuar' }))
  expect(await screen.findByRole('radio', { name: /dev-1/ })).toBeEnabled()
  expect(screen.getByText('É Outro OTG no painel. Escolha só se este OTG roda mesmo nela.')).toBeVisible()
  expect(screen.getByRole('radio', { name: /dev-2/ })).toBeDisabled()
})
it('o servidor manda conectar a Hostinger onde a tela tem mesmo o botão', () => {
  const texts = ['book.ts', 'index.ts', 'text.ts'].flatMap(name => sentences(readFileSync(join(import.meta.dirname, '../../../../src/names', name), 'utf8'))).filter(text => text.includes('Hostinger') && text.includes('Ajustes'))
  expect(texts).toHaveLength(4)
  for (const text of texts) expect(text).toMatch(/abr\w+ uma máquina .*em Ajustes, Provedor\./i)
  mount(<Part />, '/', queries => listMachines(queries, [machine({ power: { ...power, provider: undefined } as unknown as PowerView, can: ['machines.view', 'machines.manage'] as never })]))
  const place = screen.getByRole('heading', { name: 'Provedor' }).closest('section')!
  expect(within(place).getByRole('button', { name: 'Conectar provedor' })).toBeVisible()
})
