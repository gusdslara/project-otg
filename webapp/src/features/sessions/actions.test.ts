import { expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import { queryClient } from '@/features/auth/access'
import * as confirm from '@/features/ops/confirm'
import * as api from '@/lib/api'
import { keys } from '@/live/live'
import { sharedToChat } from '@/features/shell/share'
import { askForDocs, interrupt } from './actions'

it('interromper pede confirmação e manda o PC parar aquela conversa; desistir não para nada', async () => {
  const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
  vi.spyOn(access, 'liveFor').mockReturnValue({ device } as never)
  const request = vi.spyOn(api, 'request').mockResolvedValue({} as never)
  const asked = vi.spyOn(confirm, 'confirmLight').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  queryClient.setQueryData(keys.inventory('casa'), { sessions: [{ id: 's1', title: 'Migrar o cadastro' }] })
  await interrupt('casa', 's1')
  expect(asked).toHaveBeenCalledWith(expect.objectContaining({ title: 'Interromper Migrar o cadastro?', verb: 'Interromper', pc: 'casa' }))
  expect(request).not.toHaveBeenCalled()
  await interrupt('casa', 's1')
  expect(request).toHaveBeenCalledWith(device, 'interrupt', { session: 's1' })
  queryClient.clear()
})
it('pedir documentação leva à conversa com o texto pronto no campo, e nada é enviado', () => {
  const request = vi.spyOn(api, 'request')
  askForDocs('casa', 's 1')
  expect(location.hash).toBe('#/s/casa/s%201')
  expect(sharedToChat.get()).toMatchObject({ files: [], pc: 'casa', session: 's 1', text: expect.stringMatching(/^Documente o que foi feito[\s\S]*Não escreva senha/) })
  expect(request).not.toHaveBeenCalled()
  sharedToChat.set(null); location.hash = ''
})
