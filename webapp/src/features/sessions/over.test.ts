import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import { queryClient } from '@/features/auth/access'
import * as board from '@/features/kanban/api'
import * as feedback from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { Card } from '@/lib/types'
import { keys } from '@/live/live'
import { bring, finish, finishAll, goOnText } from './over'

const card = (extra: object = {}) => ({ id: 'c1', origin: 'session', column: 'coding', session: { host: 'casa', id: 's1' }, signal: { situation: 'error' }, ...extra }) as unknown as Card
const open = card({ check: { state: 'pending', items: ['Falta o push.'], at: 1 } })
const refusal = () => new api.ApiError('Falta o push.', 409, { force: true })
let told: unknown[], sent: unknown[]
beforeEach(() => {
  told = []; sent = []
  vi.spyOn(access, 'liveFor').mockReturnValue({ device: { id: 'casa' } } as never)
  vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => { told.push((body as { action: string }).action); return {} as never })
  // O quadro da tela ainda não sabe: a máquina achou algo em aberto há um instante.
  vi.spyOn(board, 'kanban').mockImplementation(async (_path: string, body?: unknown) => {
    if (!body) return { card: open } as never
    sent.push(body)
    if (!(body as { force?: boolean }).force) throw refusal()
    return {} as never
  })
  queryClient.setQueryData(keys.board, { cards: [card()] })
})
afterEach(() => { vi.restoreAllMocks(); queryClient.clear() })

it('o que a conferência achou depois da tela é mostrado antes de concluir; quem desiste não perde o aviso', async () => {
  const asked = vi.spyOn(feedback, 'confirmDialog').mockResolvedValue(false)
  await finish('casa', 's1')
  expect(asked).toHaveBeenCalledExactlyOnceWith('Concluir mesmo assim?', expect.stringContaining('Falta o push.'), 'Concluir')
  expect(sent).toEqual([{ action: 'conclude' }])
  expect(told).toEqual(['dismiss', 'restore'])
})
it('ao encerrar várias, a que tem algo em aberto fica de fora e continua avisando', async () => {
  vi.spyOn(feedback, 'confirmDialog').mockResolvedValue(true)
  const said = vi.spyOn(feedback, 'toast')
  await finishAll([{ pc: 'casa', id: 's1' }])
  expect(sent).toEqual([{ action: 'conclude' }])
  expect(told).toEqual(['dismiss', 'restore'])
  expect(said).toHaveBeenCalledExactlyOnceWith('1 ficou de fora, porque ainda há algo em aberto nela.', 'info')
})
it('a máquina sem conexão, ou uma conversa que não existe mais, não impede de concluir o card', async () => {
  vi.spyOn(feedback, 'confirmDialog').mockResolvedValue(true)
  const said = vi.spyOn(feedback, 'toast')
  vi.spyOn(access, 'liveFor').mockReturnValue(undefined as never)
  await finish('casa', 's1')
  vi.spyOn(access, 'liveFor').mockReturnValue({ device: { id: 'casa' } } as never)
  vi.spyOn(api, 'request').mockRejectedValue(new api.ApiError('Sessão não encontrada.', 404, {}))
  await finish('casa', 's1')
  expect(sent).toEqual([{ action: 'conclude' }, { action: 'conclude', force: true }, { action: 'conclude' }, { action: 'conclude', force: true }])
  expect(said.mock.calls.map(call => call[1])).toEqual(['info', 'info'])
})
it('com a IA trabalhando, encerrar pergunta antes, e só com o sim interrompe', async () => {
  vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => { told.push(body); if (!(body as { interrupt?: boolean }).interrupt) throw new api.ApiError('A IA ainda trabalha nesta conversa.', 409, { force: true }); return {} as never })
  const asked = vi.spyOn(feedback, 'confirmDialog').mockResolvedValue(false)
  await finish('casa', 's1')
  expect(sent).toEqual([])
  asked.mockResolvedValue(true)
  await finish('casa', 's1')
  expect(told).toEqual([{ session: 's1', action: 'dismiss' }, { session: 's1', action: 'dismiss' }, { session: 's1', action: 'dismiss', interrupt: true }])
  expect(sent).toHaveLength(2)
})
it('continuar traz a conversa que está aberta em outro programa, e só corta o trabalho de lá com o sim', async () => {
  const send = vi.fn(async (extra: { interrupt?: true }) => { if (!extra.interrupt) throw new api.ApiError('A IA ainda trabalha lá.', 409, { force: true }); return 'veio' })
  const asked = vi.spyOn(feedback, 'confirmDialog').mockResolvedValue(false)
  await expect(bring(send)).rejects.toThrow('Envio cancelado.')
  asked.mockResolvedValue(true)
  await expect(bring(send)).resolves.toBe('veio')
  expect(send.mock.calls.map(([extra]) => extra)).toEqual([{}, {}, { interrupt: true }])
})
it('o pedido de continuar leva o que ficou em aberto', () => {
  expect(goOnText(open)).toContain('Falta o push.')
  expect(goOnText(card())).toBe('Continue de onde parou.')
})
