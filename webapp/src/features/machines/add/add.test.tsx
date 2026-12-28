import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import { onboardingCommands } from '@/features/settings/onboarding'
import { mount } from '@/test/render'
import AddMachineSheet from './AddMachineSheet'
import { installCommand, slug, withOptions } from './install'

const runOp = vi.hoisted(() => vi.fn())
vi.mock('@/features/ops/run', () => ({ runOp }))
const GOOD = 'SHA256:' + 'a'.repeat(43), ADMIN = ['machines.view', 'machines.manage']
let sent: { route: string; body: Record<string, unknown> }[], probe: Record<string, unknown>
beforeEach(() => {
  sent = []; runOp.mockReset()
  probe = { target: { id: '', name: 'x', user: 'ubuntu', address: '203.0.113.20', port: 22, fingerprint: GOOD }, os: { id: 'debian', name: 'Debian 13', arch: 'x86_64' }, cores: 2, ram: 4 * 1024 ** 3, supported: true, hasOtg: false, root: true }
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    const path = url.replace(/^.*\/v1\//, ''), route = (init.method ?? 'GET') + ' ' + path, body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
    if (init.method && init.method !== 'GET') sent.push({ route, body })
    const answer = route === 'GET machines' ? { items: [{ id: 'vps-dev', name: 'vps-dev', role: 'dev', state: 'online', protocol: 3, seenAt: 1, can: ADMIN }] }
      : route === 'POST machines' ? { hostId: body.id, code: 'codigo-de-teste-123', expiresAt: Date.now() + 600_000, ttlSeconds: 600, command: 'curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host ' + String(body.id) }
        : route === 'POST ssh' ? body.action === 'probe' ? probe : { items: [{ ...(probe.target as object), id: 'ssh-0123456789' }] }
          : route.startsWith('DELETE machines') ? { ok: true } : undefined
    return answer ? Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } })) : new Promise(() => {})
  }))
  act(() => { access.set({ ready: true, passwordLogin: true, devices: [{ id: 'vps-dev', name: 'vps-dev', prefix: '/pc/vps-dev', token: 't' }], adding: false, locked: false }) })
})
afterEach(() => { act(() => { access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false }) }); vi.unstubAllGlobals() })
const type = (label: RegExp | string, value: string) => userEvent.type(screen.getByLabelText(label), value)

it('cada tipo tem o comando dele, e nenhum leva o código', () => {
  const base = installCommand('https://otg.exemplo.com', 'celular')
  expect(base).toBe('curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host celular')
  expect(withOptions(base, { phone: true })).toBe('pkg install -y curl && ' + base)
  expect(withOptions(base, { login: 'projectotg', agents: ['claude', 'codex'] })).toBe(base + ' --login projectotg --agents claude,codex')
  expect(onboardingCommands('https://otg.exemplo.com', 'celular', 'termux').update).toBe('pkg install -y curl && curl -fsSL https://otg.exemplo.com/instalar.sh | sh')
  expect(slug('Servidor da Ágata #2')).toBe('servidor-da-agata-2')
})

it('celular: cadastra com o papel certo e mostra o comando do Termux separado do código', async () => {
  mount(<AddMachineSheet />)
  await userEvent.click(screen.getByRole('radio', { name: /^Celular com Termux/ }))
  expect(screen.queryByRole('checkbox', { name: 'Codex' })).toBeNull()
  await type(/^Nome/, 'Celular da Ana')
  await userEvent.click(screen.getByRole('button', { name: 'Gerar o comando' }))
  expect(await screen.findByText(/pkg install -y curl && curl/)).not.toHaveTextContent('codigo-de-teste')
  expect(screen.getByLabelText('Código da máquina')).toHaveTextContent('codigo-de-teste-123')
  expect(sent.at(-1)).toEqual({ route: 'POST machines', body: { id: 'celular-da-ana', name: 'Celular da Ana', role: 'phone' } })
})

it('VPS de deploy: usuário Linux próprio sugerido, e os agentes escolhidos entram no comando', async () => {
  mount(<AddMachineSheet />)
  await type(/^Nome/, 'vps-deploy')
  await userEvent.selectOptions(screen.getByLabelText('Papel'), 'deploy')
  expect(screen.getByLabelText(/^Usuário Linux só para o OTG/)).toHaveValue('projectotg')
  await userEvent.click(screen.getByRole('checkbox', { name: 'Codex' }))
  await userEvent.click(screen.getByRole('button', { name: 'Gerar o comando' }))
  expect(await screen.findByText(/--host vps-deploy --login projectotg --agents claude,codex$/)).toBeVisible()
})

it('por ssh: só segue com a impressão digital conferida, as permissões vêm desligadas, e desistir tira o cadastro', async () => {
  mount(<AddMachineSheet />)
  await userEvent.click(await screen.findByRole('tab', { name: 'Por ssh' }))
  await type(/^Nome/, 'vps-nova')
  await type('Endereço', '203.0.113.20'); await type('Usuário do ssh', 'ubuntu')
  await userEvent.click(screen.getByRole('button', { name: 'Testar conexão' }))
  expect(await screen.findByText(GOOD)).toBeVisible()
  const go = screen.getByRole('button', { name: 'Ver o que será feito' })
  expect(go).toBeDisabled()
  const [read, full] = [screen.getByRole('switch', { name: 'Ver contêineres, sites e logs' }), screen.getByRole('switch', { name: 'Mudar a máquina pelo painel' })]
  expect(read).not.toBeChecked(); expect(full).not.toBeChecked(); expect(full).toBeDisabled()
  await userEvent.click(screen.getByRole('switch', { name: 'É a mesma impressão digital' }))
  await userEvent.click(read)
  await userEvent.click(go)
  await waitFor(() => expect(runOp).toHaveBeenCalledWith({ id: 'vps-dev' }, 'remote.install', { target: 'ssh-0123456789', machine: 'vps-nova', agents: ['claude'], helper: 'read', code: 'codigo-de-teste-123' }))
  expect(sent.find(item => item.body.action === 'save')!.body.fingerprint).toBe(GOOD)
  await waitFor(() => expect(sent.at(-1)!.route).toBe('DELETE machines/vps-nova'))
  // Outro endereço é outra máquina: precisa testar e conferir de novo.
  await type('Endereço', '1')
  expect(screen.queryByText(GOOD)).toBeNull()
  expect(go).toBeDisabled()
})
