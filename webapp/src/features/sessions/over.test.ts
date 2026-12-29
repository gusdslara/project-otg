import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import { queryClient } from '@/features/auth/access'
import * as board from '@/features/kanban/api'
import * as feedback from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { Card } from '@/lib/types'
import { keys } from '@/live/live'
import { finish, finishAll, goOnText } from './over'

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
  expect(asked).toHaveBeenCalledExactlyOnceWith('Já terminou mesmo?', expect.stringContaining('Falta o push.'), 'Já terminou')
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
it('o pedido de continuar leva o que ficou em aberto', () => {
  expect(goOnText(open)).toContain('Falta o push.')
  expect(goOnText(card())).toBe('Continue de onde parou.')
})
