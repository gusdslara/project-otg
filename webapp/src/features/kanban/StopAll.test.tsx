import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { Dialogs } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import { mount } from '@/test/render'
import { StopAll } from './StopAll'

it('parada geral pede confirmação e para a automação inteira; retomar vale na hora', async () => {
  const request = vi.spyOn(api, 'rootRequest').mockResolvedValue({} as never)
  const first = mount(<><StopAll controls={{ paused: false }} /><Dialogs /></>)
  await userEvent.click(screen.getByRole('button', { name: 'Parada geral' }))
  const confirm = await screen.findByRole('dialog', { name: 'Parar toda a automação?' })
  expect(request).not.toHaveBeenCalled()
  // Enter logo depois de abrir não pode parar tudo.
  await waitFor(() => expect(within(confirm).getByRole('button', { name: 'Cancelar' })).toHaveFocus())
  await userEvent.click(within(confirm).getByRole('button', { name: 'Parar tudo' }))
  await waitFor(() => expect(request).toHaveBeenCalledWith(undefined, 'kanban/controls', { paused: true }, {}))
  first.unmount()
  mount(<StopAll controls={{ paused: true }} />)
  await userEvent.click(screen.getByRole('button', { name: 'Retomar automação' }))
  await waitFor(() => expect(request).toHaveBeenLastCalledWith(undefined, 'kanban/controls', { paused: false }, {}))
})
