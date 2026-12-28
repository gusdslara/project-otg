import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as auth from '@/features/auth/access'
import * as api from '@/lib/api'
import { createStore } from '@/lib/store'
import type { Inventory } from '@/lib/types'
import { pcFilter } from '@/live/hooks'
import { GONE, keys } from '@/live/live'
import { listMachines, machine, stopped } from '@/test/machines'
import SettingsPage from './SettingsPage'

const { access } = auth

vi.mock('./DevicesSection', () => ({ DevicesSection: () => null }))
const ready = { ready: true, reason: null }
const inventory = (id: string, name: string, settings: Inventory['settings']): Inventory =>
  ({ machine: { id, name }, projects: [], sessions: [], pending: [], settings, capabilities: { command: ready, transcription: ready, terminal: ready, images: ready } })
function open(casa: Inventory['settings'] = {}, route = '/ajustes/maquinas', seed?: (queries: QueryClient) => void) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchInterval: false } } })
  queries.setQueryData(keys.inventory('casa'), inventory('casa', 'Desktop de casa', { transcription: 'gemini', voiceKind: 'gemini', voiceModel: 'gemini-flash-latest', configured: ['geminiKey'], ...casa }))
  queries.setQueryData(keys.inventory('notebook'), inventory('notebook', 'Notebook', { transcription: 'off', voiceKind: 'gemini', configured: ['openaiKey'] }))
  queries.setQueryData(['me', 'casa'], null)
  seed?.(queries)
  return render(<QueryClientProvider client={queries}><MemoryRouter initialEntries={[route]}><Routes><Route path="/ajustes/:secao?" element={<SettingsPage />} /></Routes></MemoryRouter></QueryClientProvider>)
}
beforeEach(() => { access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }, { id: 'notebook', name: 'Notebook', prefix: '/pc/notebook', token: 't' }] })) })
afterEach(() => { access.set(current => ({ ...current, devices: [] })); pcFilter.set(''); vi.restoreAllMocks() })

it('escolher a máquina em Ajustes troca só as seções da tela: o filtro do menu, que esconde pedidos, não muda', async () => {
  open()
  expect(screen.getByText('As chaves ficam guardadas em Desktop de casa e nunca voltam para o navegador.')).toBeVisible()
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /^Ajustes da máquina/ }), 'notebook')
  expect(screen.getByText('As chaves ficam guardadas em Notebook e nunca voltam para o navegador.')).toBeVisible()
  expect(pcFilter.get()).toBe('')
})
it('sem o direito de mexer nos ajustes da máquina, as chaves e o comportamento dela não aparecem', () => {
  open({}, '/ajustes/maquinas', queries => listMachines(queries, [machine({ can: ['machines.view'] }), machine({ id: 'notebook', name: 'Notebook' })]))
  expect(screen.queryByText(/^As chaves ficam guardadas em/)).toBeNull()
  expect(screen.getByRole('combobox', { name: /^Ajustes da máquina/ })).toBeVisible()
})
it('os ajustes de voz mostram quem responde de verdade: Claude desta máquina sem chave, e ditado automático em vez de Desligada', async () => {
  open()
  expect(screen.getByRole('combobox', { name: /^IA do comando rápido/ })).toHaveValue('gemini')
  expect(screen.getByRole('combobox', { name: /^Transcrição e ditado por voz/ })).toHaveValue('gemini')
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /^Ajustes da máquina/ }), 'notebook')
  const command = screen.getByRole('combobox', { name: /^IA do comando rápido/ })
  expect(command).toHaveValue('claude')
  expect(within(command).getByRole('option', { name: 'Claude desta máquina' })).toBeDisabled()
  expect(screen.getByText('Quem interpreta os comandos agora é o Claude desta máquina. Para usar o Gemini, salve a chave dele em Integrações.')).toBeVisible()
  const dictation = screen.getByRole('combobox', { name: /^Transcrição e ditado por voz/ })
  expect(dictation).toHaveValue('auto')
  expect(within(dictation).getByRole('option', { name: 'Automática (OpenAI)' })).toBeInTheDocument()
})
it('PC que diz o que vale (effective) deixa escolher o Claude desta máquina como IA do comando rápido e salva a escolha', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ ok: true } as never)
  open({ effective: { command: 'gemini', transcription: 'gemini', dictation: 'gemini' } })
  const command = screen.getByRole('combobox', { name: /^IA do comando rápido/ })
  expect(command).toHaveValue('gemini')
  expect(within(command).getByRole('option', { name: 'Claude desta máquina' })).toBeEnabled()
  await userEvent.selectOptions(command, 'claude')
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'settings', { key: 'voiceKind', value: 'claude' })
})
it('transcrição nesta máquina: pode ser escolhida com o motor instalado, aparece desligada sem ele e some numa máquina antiga', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ ok: true } as never)
  const field = () => screen.getByRole('combobox', { name: /^Transcrição e ditado por voz/ })
  const first = open({ effective: { local: true, transcription: 'gemini', dictation: 'gemini' } })
  expect(screen.getByText(/Parakeet Ultra, da Moondream.*NVIDIA \(CC-BY-4\.0\).*sherpa-onnx \(Apache-2\.0\)/)).toBeVisible()
  await userEvent.selectOptions(field(), 'Nesta máquina, sem chave')
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'settings', { key: 'transcription', value: 'local' })
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /^Ajustes da máquina/ }), 'notebook')
  expect(within(field()).queryByRole('option', { name: /Nesta máquina/ })).toBeNull()
  first.unmount()
  open({ effective: { local: false, transcription: 'gemini', dictation: 'gemini' } })
  expect(within(field()).getByRole('option', { name: 'Nesta máquina (não instalada)' })).toBeDisabled()
  expect(screen.queryByText(/Parakeet/)).toBeNull()
})
it('Sobre leva aos avisos de licença de terceiros, que o build gera junto do console', () => {
  open({}, '/ajustes/sobre')
  expect(screen.getByRole('link', { name: 'Licenças de terceiros' })).toHaveAttribute('href', '/licencas.txt')
})
it('a máquina parada aparece como parada, sem o convite para conectar', () => {
  vi.spyOn(auth, 'liveFor').mockImplementation(id => ({ device: { id, name: id, prefix: '/pc/' + id, token: 't' }, skew: 0, status: createStore({ link: 'offline', lastSync: 1, error: GONE }), on: () => () => {}, fetchInventory: async () => { throw new Error(GONE) } }) as never)
  open({}, '/ajustes/maquinas', queries => listMachines(queries, [stopped({ name: 'vps-dev' }), machine({ id: 'notebook', name: 'Notebook', state: 'offline' })], ['casa', 'notebook']))
  const row = (name: string) => screen.getByRole('button', { name }).closest('li')!
  expect(row('vps-dev')).toHaveTextContent('parada · ')
  expect(within(row('vps-dev')).queryByRole('link')).toBeNull()
  expect(row('Notebook')).toHaveTextContent('sem conexão · ')
  expect(within(row('Notebook')).getByRole('link', { name: 'Como conectar' })).toBeVisible()
})
it('com as operações travadas na máquina, as chaves e o comportamento aparecem com o motivo e não mudam', () => {
  open({}, '/ajustes/maquinas', queries => listMachines(queries, [machine({ features: { ops: { ready: false, reason: 'Travado no host.json desta máquina.' } } as never }), machine({ id: 'notebook', name: 'Notebook' })]))
  expect(screen.getByRole('note')).toHaveTextContent('Travado no host.json desta máquina.')
  expect(screen.getByRole('combobox', { name: /^IA do comando rápido/ })).toBeDisabled()
  expect(screen.getByLabelText(/^Token GitHub/)).toBeDisabled()
})
