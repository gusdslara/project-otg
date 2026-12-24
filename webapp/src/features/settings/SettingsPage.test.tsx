import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import ServersPage from '@/features/servers/ServersPage'
import type { Inventory } from '@/lib/types'
import { pcFilter } from '@/live/hooks'
import { keys } from '@/live/live'
import SettingsPage from './SettingsPage'

vi.mock('./DevicesSection', () => ({ DevicesSection: () => null }))
vi.mock('@/features/servers/DnsSection', () => ({ DnsSection: () => null }))
const ready = { ready: true, reason: null }
const inventory = (id: string, name: string, settings: Inventory['settings']): Inventory =>
  ({ machine: { id, name }, projects: [], sessions: [], pending: [], settings, capabilities: { command: ready, transcription: ready, terminal: ready, images: ready } })
function open(page: React.ReactElement) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchInterval: false } } })
  queries.setQueryData(keys.inventory('casa'), inventory('casa', 'Desktop de casa', { transcription: 'gemini', voiceKind: 'gemini', voiceModel: 'gemini-flash-latest', configured: ['geminiKey'] }))
  queries.setQueryData(keys.inventory('notebook'), inventory('notebook', 'Notebook', { transcription: 'off', voiceKind: 'gemini', configured: ['openaiKey'] }))
  queries.setQueryData(['runtime', 'casa'], {}); queries.setQueryData(['runtime', 'notebook'], {})
  return render(<QueryClientProvider client={queries}><MemoryRouter>{page}</MemoryRouter></QueryClientProvider>)
}
beforeEach(() => { access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }, { id: 'notebook', name: 'Notebook', prefix: '/pc/notebook', token: 't' }] })) })
afterEach(() => { access.set(current => ({ ...current, devices: [] })); pcFilter.set('') })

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
