import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import ServersPage from '@/features/servers/ServersPage'
import * as api from '@/lib/api'
import type { Inventory } from '@/lib/types'
import { pcFilter } from '@/live/hooks'
import { keys } from '@/live/live'
import SettingsPage from './SettingsPage'

vi.mock('./DevicesSection', () => ({ DevicesSection: () => null }))
vi.mock('@/features/servers/DnsSection', () => ({ DnsSection: () => null }))
const ready = { ready: true, reason: null }
const inventory = (id: string, name: string, settings: Inventory['settings']): Inventory =>
  ({ machine: { id, name }, projects: [], sessions: [], pending: [], settings, capabilities: { command: ready, transcription: ready, terminal: ready, images: ready } })
function open(page: React.ReactElement, runtime: object = {}, casa: Inventory['settings'] = {}) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchInterval: false } } })
  queries.setQueryData(keys.inventory('casa'), inventory('casa', 'Desktop de casa', { transcription: 'gemini', voiceKind: 'gemini', voiceModel: 'gemini-flash-latest', configured: ['geminiKey'], ...casa }))
  queries.setQueryData(keys.inventory('notebook'), inventory('notebook', 'Notebook', { transcription: 'off', voiceKind: 'gemini', configured: ['openaiKey'] }))
  queries.setQueryData(['runtime', 'casa'], runtime); queries.setQueryData(['runtime', 'notebook'], {})
  return render(<QueryClientProvider client={queries}><MemoryRouter>{page}</MemoryRouter></QueryClientProvider>)
}
beforeEach(() => { access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }, { id: 'notebook', name: 'Notebook', prefix: '/pc/notebook', token: 't' }] })) })
afterEach(() => { access.set(current => ({ ...current, devices: [] })); pcFilter.set(''); vi.restoreAllMocks() })

it('escolher o PC em Ajustes troca só as seções da tela: o filtro do menu, que esconde pedidos, não muda', async () => {
  open(<SettingsPage />)
  expect(screen.getByText('As chaves ficam guardadas em Desktop de casa e nunca voltam para o navegador.')).toBeVisible()
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /Ajustes do PC/ }), 'notebook')
  expect(screen.getByText('As chaves ficam guardadas em Notebook e nunca voltam para o navegador.')).toBeVisible()
  expect(pcFilter.get()).toBe('')
})
it('escolher o PC em Servidores também não mexe no filtro do menu', async () => {
  open(<ServersPage />)
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'PC' }), 'notebook')
  expect(screen.getByRole('combobox', { name: 'PC' })).toHaveValue('notebook')
  expect(pcFilter.get()).toBe('')
})
it('os ajustes de voz mostram quem responde de verdade: Claude deste PC sem chave, e ditado automático em vez de Desligada', async () => {
  open(<SettingsPage />)
  expect(screen.getByRole('combobox', { name: /^IA do comando rápido/ })).toHaveValue('gemini')
  expect(screen.getByRole('combobox', { name: /^Transcrição e ditado por voz/ })).toHaveValue('gemini')
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /Ajustes do PC/ }), 'notebook')
  const command = screen.getByRole('combobox', { name: /^IA do comando rápido/ })
  expect(command).toHaveValue('claude')
  expect(within(command).getByRole('option', { name: 'Claude deste PC' })).toBeDisabled()
  expect(screen.getByText('Quem interpreta os comandos agora é o Claude deste PC. Para usar o Gemini, salve a chave dele em Integrações.')).toBeVisible()
  const dictation = screen.getByRole('combobox', { name: /^Transcrição e ditado por voz/ })
  expect(dictation).toHaveValue('auto')
  expect(within(dictation).getByRole('option', { name: 'Automática (OpenAI)' })).toBeInTheDocument()
})
it('PC que diz o que vale (effective) deixa escolher o Claude deste PC como IA do comando rápido e salva a escolha', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ ok: true } as never)
  open(<SettingsPage />, {}, { effective: { command: 'gemini', transcription: 'gemini', dictation: 'gemini' } })
  const command = screen.getByRole('combobox', { name: /^IA do comando rápido/ })
  expect(command).toHaveValue('gemini')
  expect(within(command).getByRole('option', { name: 'Claude deste PC' })).toBeEnabled()
  await userEvent.selectOptions(command, 'claude')
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'settings', { key: 'voiceKind', value: 'claude' })
})
it('transcrição neste PC: pode ser escolhida com o motor instalado, aparece desligada sem ele e some num PC antigo', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ ok: true } as never)
  const field = () => screen.getByRole('combobox', { name: /^Transcrição e ditado por voz/ })
  const first = open(<SettingsPage />, {}, { effective: { local: true, transcription: 'gemini', dictation: 'gemini' } })
  await userEvent.selectOptions(field(), 'Neste PC, sem chave')
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'settings', { key: 'transcription', value: 'local' })
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /Ajustes do PC/ }), 'notebook')
  expect(within(field()).queryByRole('option', { name: /Neste PC/ })).toBeNull()
  first.unmount()
  open(<SettingsPage />, {}, { effective: { local: false, transcription: 'gemini', dictation: 'gemini' } })
  expect(within(field()).getByRole('option', { name: 'Neste PC (não instalada)' })).toBeDisabled()
})
it('túnel: não há campo de destino, que vem do host.json do PC; o pedido vai sem target', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ url: 'https://p5173.dev.exemplo.com.br/' } as never)
  open(<ServersPage />, { tunnelConfigured: true })
  expect(screen.queryByLabelText(/Destino SSH/)).toBeNull()
  expect(screen.queryByText(/não tem destino de túnel/)).toBeNull()
  await userEvent.type(screen.getByLabelText(/Porta local/), '5173')
  await userEvent.click(screen.getByRole('button', { name: 'Abrir túnel' }))
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'runtime', { action: 'tunnel-open', mode: 'ssh', localPort: 5173 })
})
it('túnel em PC sem destino: a instrução aparece antes do clique e, na recusa 409, fica à vista com o texto do PC', async () => {
  const told = 'Este PC não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.'
  const request = vi.spyOn(api, 'request').mockRejectedValue(new api.ApiError(told + ' (do PC)', 409))
  open(<ServersPage />, { tunnelConfigured: false })
  expect(screen.getByRole('status')).toHaveTextContent(told)
  await userEvent.type(screen.getByLabelText(/Porta local/), '5173')
  await userEvent.click(screen.getByRole('button', { name: 'Abrir túnel' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(told + ' (do PC)')
  expect(request).toHaveBeenCalledTimes(1)
  expect(screen.queryByLabelText(/Destino SSH/)).toBeNull()
})
