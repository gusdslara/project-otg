import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import * as feedback from '@/features/shell/feedback'
import * as api from '@/lib/api'
import { enter, leave, pc } from '@/test/app'
import { mount } from '@/test/render'
import { StopAll } from './StopAll'

afterEach(leave)

it('a parada geral para a automação depois de confirmada, e o mesmo botão retoma', async () => {
  enter(pc())
  const request = vi.spyOn(api, 'rootRequest').mockResolvedValue({} as never)
  vi.spyOn(feedback, 'confirmDialog').mockResolvedValueOnce(false).mockResolvedValue(true)
  const running = mount(<StopAll controls={{ paused: false }} compact />)
  await userEvent.click(screen.getByRole('button', { name: 'Parada geral' }))
  expect(request).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Parada geral' }))
  expect(request).toHaveBeenLastCalledWith(pc(), 'kanban/controls', { paused: true }, {})
  running.unmount()
  mount(<StopAll controls={{ paused: true }} compact />)
  await userEvent.click(screen.getByRole('button', { name: 'Retomar automação' }))
  expect(request).toHaveBeenLastCalledWith(pc(), 'kanban/controls', { paused: false }, {})
})
