import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import '@/features/auth/elevate'
import { Dialogs, Toasts } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import { keys } from '@/live/live'
import { useKanban } from './api'
import { card, json } from '@/test/helpers'

const site = { id: 'site', name: 'Site', prefix: '', token: 't' }
const signedIn = { ready: true, passwordLogin: true, devices: [site], adding: false, locked: false }
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false }) })

function kanban(seed?: (queries: QueryClient) => void) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seed?.(queries)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>
  render(<><Dialogs /><Toasts /></>)
  return renderHook(() => useKanban(), { wrapper }).result.current
}
/** O relay de mentira: recusa com elevate até a senha ser confirmada. A senha é pedida em lib/api, então aqui só a rede é trocada. */
function relay({ error = 'Confirme a senha do console para continuar.', status = 403, body = { elevate: true } as object } = {}) {
  let elevated = false
  const calls: [string, unknown][] = []
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
    calls.push([url.replace('/v1/', ''), JSON.parse(String(init.body))])
    if (url === '/v1/elevate') { elevated = true; return Promise.resolve(json({ ok: true })) }
    return Promise.resolve(elevated ? json({ project: {} }) : json({ error, ...body }, status))
  }))
  return calls
}

it('salvar o comando de teste recusado com elevate pede a senha do site e salva de novo', async () => {
  access.set(signedIn)
  const calls = relay()
  const saving = kanban().project('p1', { testCommand: 'bun test' })
  const dialog = await screen.findByRole('dialog', { name: 'Confirme a sua senha' })
  expect(dialog).toHaveTextContent('Os comandos de teste e de publicação rodam na máquina, como o terminal.')
  await userEvent.type(screen.getByLabelText(/Senha do site/), 'senha-do-site')
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
  await saving
  expect(calls).toEqual([
    ['kanban/projects/p1', { testCommand: 'bun test' }],
    ['elevate', { password: 'senha-do-site' }],
    ['kanban/projects/p1', { testCommand: 'bun test' }],
  ])
})
it('levar o card para o fim da coluna diz isso ao relay: sem before ele não muda a ordem', async () => {
  access.set(signedIn)
  const request = vi.spyOn(api, 'rootRequest').mockResolvedValue({} as never)
  const { move } = kanban()
  move(card({ id: 'c1', column: 'todo', version: 3 }), 'todo')
  await waitFor(() => expect(request).toHaveBeenCalledWith(site, 'kanban/cards/c1/move', { column: 'todo', before: null, version: 3 }, {}))
})
it('mover para A fazer com a automação desligada diz que espera e liga ali mesmo', async () => {
  access.set(signedIn)
  const moved = card({ id: 'c1', number: 7, column: 'todo', project: { id: 'p1', name: 'Loja' } }), request = vi.spyOn(api, 'rootRequest').mockResolvedValue({ card: moved } as never)
  const board = { cards: [], controls: { paused: false }, projects: [{ id: 'p1', name: 'Loja', enabled: false }] }
  const { move } = kanban(queries => queries.setQueryData(keys.board, board))
  move({ ...moved, column: 'ideas' }, 'todo')
  expect(await screen.findByText('#7 foi para A fazer e espera: a automação de Loja está desligada.')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Ligar automação' }))
  await waitFor(() => expect(request).toHaveBeenCalledWith(site, 'kanban/projects/p1', { enabled: true }, expect.objectContaining({ method: 'PATCH' })))
})
it('sem a senha nada é salvo, e a tela diz por quê', async () => {
  access.set(signedIn)
  const calls = relay()
  const saving = kanban().project('p1', { deployCommand: 'deployer up' })
  const failed = expect(saving).rejects.toThrow('Sem a senha não dá para continuar.')
  await userEvent.click(await screen.findByRole('button', { name: 'Cancelar' }))
  await failed
  expect(calls).toHaveLength(1)
})
it('um 403 que não é falta de senha aparece como veio, sem pedir senha', async () => {
  access.set(signedIn)
  relay({ error: 'Este projeto é de outra máquina.', body: {} })
  await expect(kanban().project('p1', { testCommand: 'bun test' })).rejects.toThrow('Este projeto é de outra máquina.')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})
const noDns = () => new api.ApiError('O DNS de projetos novos não está configurado.', 503, { setup: true })
it('sem credencial de DNS no relay, o PC cria o endereço e o projeto fica com ele', async () => {
  access.set(signedIn)
  const root = vi.spyOn(api, 'rootRequest').mockImplementation(async (_device, path) => { if (path.endsWith('/domain')) throw noDns(); return { project: { url: 'https://app.exemplo.com.br/' } } as never })
  const pc = vi.spyOn(api, 'request').mockResolvedValue({ fqdn: 'app.exemplo.com.br', ttl: 60, created: true } as never)
  const ask = { domain: 'exemplo.com.br', name: 'app', ttl: 60 }
  const result = await kanban().domain('p1', ask, site)
  expect(pc.mock.calls.map(call => [call[1], call[2]])).toEqual([['dns', { action: 'provision', ...ask }]])
  expect(root.mock.calls.map(call => [call[1], call[2]])).toEqual([['kanban/projects/p1/domain', ask], ['kanban/projects/p1', { url: 'https://app.exemplo.com.br/' }]])
  expect(result).toMatchObject({ created: true, project: { url: 'https://app.exemplo.com.br/' } })
})
it('endereço ocupado não é tentado de novo pelo PC', async () => {
  access.set(signedIn)
  vi.spyOn(api, 'rootRequest').mockRejectedValue(new api.ApiError('app.exemplo.com.br já está em uso.', 409))
  const pc = vi.spyOn(api, 'request').mockResolvedValue({} as never)
  await expect(kanban().domain('p1', { domain: 'exemplo.com.br', name: 'app' }, site)).rejects.toThrow('já está em uso')
  expect(pc).not.toHaveBeenCalled()
})
it('criar manda o card inteiro ao relay; editar manda só a mudança, com a versão que a tela tinha', async () => {
  access.set(signedIn)
  const request = vi.spyOn(api, 'rootRequest').mockResolvedValue({ card: card({ id: 'c9' }) } as never)
  const { create, update } = kanban()
  await create({ title: 'Exportar a conversa', project: 'p1', column: 'ideas', priority: 'high' })
  expect(request).toHaveBeenLastCalledWith(site, 'kanban/cards', { title: 'Exportar a conversa', project: 'p1', column: 'ideas', priority: 'high' }, {})
  await update(card({ id: 'c9', version: 4 }), { title: 'Exportar em PDF', priority: 'low' })
  expect(request).toHaveBeenLastCalledWith(site, 'kanban/cards/c9', { version: 4, title: 'Exportar em PDF', priority: 'low' }, { method: 'PATCH' })
})
