import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as auth from '@/features/auth/access'
import { Dialogs } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import { createStore } from '@/lib/store'
import { setLanguage } from '@/lib/i18n'
import type { Inventory, SessionDetail } from '@/lib/types'
import { keys, type PcStatus } from '@/live/live'
import { reduceSession } from '@/live/reduce'
import { detail, session } from '@/test/helpers'
import { mount } from '@/test/render'
import { ChatView } from './ChatView'

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  auth.access.set(current => ({ ...current, devices: [device] }))
  vi.spyOn(auth, 'liveFor').mockReturnValue({ device, skew: 0, status: createStore<PcStatus>({ link: 'live', lastSync: 1 }) } as never)
})
afterEach(() => { vi.unstubAllGlobals(); auth.queryClient.clear(); auth.access.set(current => ({ ...current, devices: [] })) })

function open(change: Partial<SessionDetail>) {
  const data = detail({ running: false, ...change }), request = vi.spyOn(api, 'request').mockResolvedValue({} as never)
  const inventory: Inventory = { machine: { id: 'casa', name: 'Casa' }, projects: [{ id: 'p2', name: 'Site' }, { id: 'p1', name: 'Loja' }, { id: 'p3', name: 'Sumido', available: false }], pending: [], sessions: [data.session] }
  auth.queryClient.setQueryData(keys.inventory('casa'), inventory)
  mount(<><ChatView pc="casa" id="s1" several={false} onClose={() => {}} onReplaced={() => {}} /><Dialogs /></>, '/s/casa/s1', queries => {
    queries.setQueryData(keys.inventory('casa'), inventory)
    queries.setQueryData(keys.session('casa', 's1'), data)
  })
  return request
}
const waiting = { cause: 'restart', at: Date.now() + 60_000, offline: true }

it('sem internet na máquina: diz o que espera, e dá para seguir agora ou desistir, sem perguntar de novo', async () => {
  const request = open({ session: session({ situation: 'queued', situationText: 'Esperando a internet para continuar.', retry: waiting }) })
  const notice = within(screen.getByRole('region', { name: 'Esperando a internet' }))
  expect(notice.getByText(/segue de onde parou assim que ele responder/)).toBeVisible()
  await userEvent.click(notice.getByRole('button', { name: 'Continuar agora' }))
  expect(request).toHaveBeenCalledWith(device, 'session', { session: 's1', action: 'continue' })
  await waitFor(() => expect(notice.getByRole('button', { name: 'Não continuar' })).toBeEnabled())
  await userEvent.click(notice.getByRole('button', { name: 'Não continuar' }))
  expect(request).toHaveBeenCalledWith(device, 'interrupt', { session: 's1' })
})
it('limite de uso que volta sozinho: a hora fica no aviso, e não há um segundo aviso de parada', () => {
  open({ session: session({ status: 'erro', situation: 'blocked', situationText: 'Limite de uso do Claude atingido. A conversa continua sozinha às 18:00.', retry: { cause: 'limit', at: Date.now() + 3_600_000, offline: false } }) })
  expect(screen.getByRole('region', { name: 'Continua sozinha' })).toHaveTextContent('continua sozinha às 18:00')
  expect(screen.queryByRole('button', { name: 'Tentar de novo' })).toBeNull()
})
it('turno sem sinal: conta os minutos e oferece Retomar, sem encerrar nada sozinho', async () => {
  const request = open({ running: true, session: session({ situation: 'working', silentSince: Date.now() - 12 * 60_000 - 5000 }) })
  const notice = within(screen.getByRole('region', { name: 'Sem sinal há 12 min' }))
  expect(request).not.toHaveBeenCalled()
  await userEvent.click(notice.getByRole('button', { name: 'Retomar' }))
  expect(request).toHaveBeenCalledWith(device, 'session', { session: 's1', action: 'continue' })
})
it('pasta que sumiu: diz qual, segura o envio e leva a conversa para outro projeto', async () => {
  const request = open({ cwd: '/home/demo/loja', folderProblem: 'A pasta /home/demo/loja não existe mais nesta máquina.' })
  expect(screen.getByRole('region', { name: 'Pasta não encontrada' })).toHaveTextContent('A pasta /home/demo/loja não existe mais nesta máquina.')
  await userEvent.type(screen.getByRole('textbox', { name: 'Mensagem' }), 'Siga')
  expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Continuar em outra pasta' }))
  const choose = within(await screen.findByRole('dialog', { name: 'Em qual projeto a conversa continua?' }))
  expect(choose.queryByRole('button', { name: 'Sumido' })).toBeNull()
  await userEvent.click(choose.getByRole('button', { name: 'Site' }))
  await waitFor(() => expect(request).toHaveBeenCalledWith(device, 'session', { session: 's1', action: 'folder', project: 'p2' }))
})
it('a pasta de um card quem refaz é o card', () => {
  open({ folderProblem: 'A pasta /cards/7 não existe mais nesta máquina.', session: session({ card: 'c7' }) })
  expect(screen.getByRole('region', { name: 'Pasta não encontrada' })).toHaveTextContent('Retome o card')
  expect(screen.queryByRole('button', { name: 'Continuar em outra pasta' })).toBeNull()
})
it('ter continuado depois de uma queda é um registro, não uma falha', () => {
  open({ messages: [{ sequence: 1, role: 'system', text: 'O serviço do OTG reiniciou no meio do trabalho. A IA continuou de onde parou.', at: 1, resumed: true }, { sequence: 2, role: 'system', text: 'Falhou.', at: 2 }] })
  expect(screen.getByText(/A IA continuou de onde parou/).closest('p')).not.toHaveClass('bg-danger-soft')
  expect(screen.getByText('Falhou.').closest('p')).toHaveClass('bg-danger-soft')
})
it('a linha nova diz quando a espera acabou, e enquanto espera ninguém trabalha nela', () => {
  const line = (change: object) => ({ type: 'session' as const, seq: 1, session: session({ status: 'em execução', ...change }) })
  const held = reduceSession(detail(), line({ situation: 'queued', retry: waiting, silentSince: null }))
  expect(held).toMatchObject({ running: false, session: { retry: waiting } })
  expect(reduceSession(held as SessionDetail, line({ situation: 'working', retry: null, silentSince: null }))).toMatchObject({ running: true, session: { retry: null } })
})

it('a mensagem que interrompeu um pedido diz que a IA volta a ele, e a entrega cobrada é um registro no idioma da tela', async () => {
  open({ messages: [{ sequence: 1, role: 'user', text: 'primeiro', at: 1 }, { sequence: 2, role: 'user', text: 'urgente', at: 2, over: 1 },
    { sequence: 3, role: 'system', text: 'O trabalho parou antes do fim da entrega, e a IA voltou para terminar. Commits fora da main em loja: 2.', at: 3, resumed: true }] })
  expect(screen.getAllByText('Depois volta ao pedido anterior')).toHaveLength(1)
  expect(screen.getByText(/a IA voltou para terminar/).closest('p')).not.toHaveClass('bg-danger-soft')
  try {
    await setLanguage('en', false)
    expect(await screen.findByText('The work stopped before the end of the delivery, and the AI went back to finish. Commits outside main in loja: 2.')).toBeVisible()
  } finally { await setLanguage('pt-BR', false) }
})
