import { expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import * as feedback from '@/features/shell/feedback'
import * as api from '@/lib/api'
import { interrupt } from './actions'

it('interromper pede confirmação e manda o PC parar aquela conversa; desistir não para nada', async () => {
  const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
  vi.spyOn(access, 'liveFor').mockReturnValue({ device } as never)
  const request = vi.spyOn(api, 'request').mockResolvedValue({} as never)
  vi.spyOn(feedback, 'confirmDialog').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await interrupt('casa', 's1')
  expect(request).not.toHaveBeenCalled()
  await interrupt('casa', 's1')
  expect(request).toHaveBeenCalledWith(device, 'interrupt', { session: 's1' })
})
