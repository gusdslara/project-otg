import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount } from '@/test/render'
import { access, loadAccess } from './access'
import { AuthPage } from './AuthPage'
import { strength } from './NewPassword'

type Answer = { status?: number; body: object }
const PASSWORD = 'quatro palavras bem soltas', ana = { id: 'u1', name: 'Ana Souza', role: 'admin', language: 'pt-BR' }
/** Responde como o relay; o que não está na tabela fica aberto, como um fluxo de eventos. */
function relay(table: Record<string, Answer | (() => Answer)>) {
  const sent: { route: string; body: Record<string, unknown> }[] = []
  table = { 'POST session': { body: {} }, ...table }
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    const route = (init.method ?? 'GET') + ' ' + url.replace('/v1/', ''), found = table[route]
    if (!found) return new Promise(() => {})
    if (init.body && route !== 'POST session') sent.push({ route, body: JSON.parse(String(init.body)) as Record<string, unknown> })
    const { status = 200, body } = typeof found === 'function' ? found() : found
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
  }))
  return sent
}
beforeEach(() => { location.hash = '' })
afterEach(() => { act(() => { access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false }) }); location.hash = ''; vi.unstubAllGlobals() })
const open = async () => { await loadAccess(); mount(<AuthPage />) }

it('instalação nova: ativa com o código do link e, sem máquina nenhuma, espera a primeira e abre sozinho', async () => {
  let online = false
  const sent = relay({
    'GET access': { body: { passwordLogin: true, protocol: 3, accounts: true, setup: true, email: 'required' } },
    'POST setup': { body: { token: 't-1', user: ana, machines: [] } },
    'POST me/totp': { body: { uri: 'otpauth://totp/OTG:ana?secret=JBSWY3DP', secret: 'JBSWY3DP' } },
    'GET machines': () => ({ body: { items: online ? [{ id: 'casa', name: 'Casa', role: 'dev', state: 'online', seenAt: 1, can: [] }] : [] } }),
    'POST machines': { status: 201, body: { hostId: 'meu-servidor', code: 'k7-codigo-da-maquina', expiresAt: Date.now() + 600_000, ttlSeconds: 600, command: 'curl exemplo.com/instalar.sh' } },
  })
  location.hash = '#/ativar/AAAAA-BBBBB'
  await open()
  expect(screen.getByLabelText(/^Código de ativação/)).toHaveValue('AAAAA-BBBBB')
  await userEvent.type(screen.getByLabelText(/^Nome da organização/), 'Loja Modelo')
  await userEvent.type(screen.getByLabelText(/^Seu nome/), 'Ana Souza')
  await userEvent.type(screen.getByLabelText(/^E-mail ou usuário/), 'ana')
  await userEvent.type(screen.getByLabelText(/^Senha/), PASSWORD)
  await userEvent.click(screen.getByRole('button', { name: 'Ativar' }))
  expect(sent[0]).toEqual({ route: 'POST setup', body: { code: 'AAAAA-BBBBB', organization: 'Loja Modelo', name: 'Ana Souza', email: 'ana', password: PASSWORD, language: 'pt-BR' } })
  expect(await screen.findByRole('img', { name: 'QR do segundo fator' })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Agora não' }))
  await userEvent.type(await screen.findByLabelText(/^Nome da máquina/), 'Meu Servidor')
  await userEvent.click(screen.getByRole('button', { name: 'Gerar o comando' }))
  expect(await screen.findByLabelText('Comando de instalação')).toHaveTextContent('curl exemplo.com/instalar.sh')
  // O comando não traz o código, para ele não ficar no histórico do terminal: quem instala precisa vê-lo aqui.
  expect(screen.getByLabelText('Código da máquina')).toHaveTextContent('k7-codigo-da-maquina')
  expect(sent.at(-1)).toEqual({ route: 'POST machines', body: { id: 'meu-servidor', name: 'Meu Servidor', role: 'dev' } })
  expect(access.get().devices).toEqual([])
  online = true
  await waitFor(() => expect(access.get().devices).toMatchObject([{ id: 'casa', prefix: '/pc/casa', token: 't-1' }]), { timeout: 5000 })
}, 15_000)
it('quem tem segundo fator digita o código só depois da senha certa, e ele vai junto', async () => {
  let code = false
  const sent = relay({
    'GET access': { body: { passwordLogin: true, protocol: 3, accounts: true, email: 'required' } },
    'POST login': () => code ? { body: { token: 't-2', user: ana, machines: [{ id: 'casa', online: true }] } } : { status: 401, body: { error: 'Digite o código do aplicativo autenticador.', needsCode: true } },
  })
  await open()
  expect(screen.queryByLabelText(/^Código do aplicativo/)).toBeNull()
  await userEvent.type(screen.getByLabelText(/^E-mail ou usuário/), 'ana')
  await userEvent.type(screen.getByLabelText('Senha de acesso'), PASSWORD)
  await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
  const field = await screen.findByLabelText(/^Código do aplicativo/)
  expect(screen.queryByRole('alert')).toBeNull()
  code = true
  await userEvent.type(field, '123456')
  await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
  await waitFor(() => expect(access.get().devices).toHaveLength(1))
  expect(sent.at(-1)!.body).toEqual({ email: 'ana', password: PASSWORD, code: '123456' })
})
it('sozinho, o dono que veio da versão sem contas entra só com a senha', async () => {
  relay({ 'GET access': { body: { passwordLogin: true, protocol: 3, accounts: true, email: 'hidden' } } })
  await open()
  expect(screen.getByLabelText('Senha de acesso')).toBeVisible()
  expect(screen.queryByLabelText(/^E-mail ou usuário/)).toBeNull()
})
it('convite vencido diz o que fazer, e o convite aceito por quem não alcança nada explica a espera', async () => {
  let gone = true
  relay({
    'GET access': { body: { passwordLogin: true, protocol: 3, accounts: true, email: 'required' } },
    'POST invite': () => gone ? { status: 404, body: { error: 'Este convite venceu, já foi usado ou não existe. Peça outro a um administrador.' } } : { body: { name: 'Bia Lima', email: 'bia' } },
    'GET machines': { body: { items: [] } },
  })
  location.hash = '#/convite/velho'
  await open()
  expect(await screen.findByRole('alert')).toHaveTextContent('Peça outro a um administrador.')
  gone = false
  act(() => { location.hash = '#/convite/novo'; window.dispatchEvent(new HashChangeEvent('hashchange')) })
  expect(await screen.findByRole('heading', { name: 'Olá, Bia Lima' })).toBeVisible()
  act(() => { access.set(state => ({ ...state, waiting: { device: { id: '', name: '', prefix: '', token: 't-3' }, user: { name: 'Bia Lima', role: 'qa' }, devices: [], step: 'machine' } })) })
  expect(await screen.findByText(/ainda não alcança nenhuma máquina/)).toBeVisible()
  expect(screen.queryByLabelText(/^Nome da máquina/)).toBeNull()
})
it('o medidor não chama de boa uma senha curta ou repetida', () => {
  expect([strength('curta'), strength('aaaaaaaaaaaaaaaa'), strength('quatropalavras'), strength(PASSWORD)]).toEqual([0, 1, 1, 3])
})
it('atualizar a página volta de onde estava; o login que venceu diz por quê, e um convite não é aberto como outra pessoa', async () => {
  const asked: unknown[] = []
  let answer: object = { token: 't-9', user: ana, machines: [{ id: 'casa', online: true }] }
  const base = { 'GET access': { body: { passwordLogin: true, protocol: 3, accounts: true, email: 'hidden' } }, 'POST invite': { body: { name: 'Bia Lima', email: 'bia' } } }
  relay({ ...base, 'POST session': () => { asked.push(1); return { body: answer } } })
  await loadAccess()
  expect(access.get()).toMatchObject({ ready: true, user: { name: 'Ana Souza' }, devices: [{ id: 'casa', token: 't-9' }] })
  act(() => { access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false }) })
  answer = { expired: true }
  await open()
  expect(screen.getByText('Sessão expirada. Entre novamente.')).toBeVisible()
  expect(asked).toHaveLength(2)
  location.hash = '#/convite/novo'
  await act(() => loadAccess())
  expect(await screen.findByText(/Bia Lima/)).toBeVisible()
  expect(asked).toHaveLength(2)
})
it('quem saiu sem conexão é encerrado na próxima abertura, e não volta para dentro', async () => {
  localStorage.setItem('otg-left', '1')
  const bodies: unknown[] = []
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    if (url === '/v1/session') bodies.push(JSON.parse(String(init.body)))
    return Promise.resolve(Response.json(url === '/v1/session' ? {} : { passwordLogin: true, accounts: true, email: 'hidden' }))
  }))
  await open()
  expect(bodies).toEqual([{ end: true }])
  expect(localStorage.getItem('otg-left')).toBeNull()
  expect(screen.getByLabelText('Senha de acesso')).toBeVisible()
})
