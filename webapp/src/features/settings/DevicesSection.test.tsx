import { screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import * as api from '@/lib/api'
import { mount } from '@/test/render'
import { DevicesSection } from './DevicesSection'

const casa = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
const told = 'Um aparelho pareado tem acesso total aos projetos deste PC. Para ver o quadro de todos os PCs, o aparelho entra com a senha do site.'
afterEach(() => { vi.restoreAllMocks(); access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false }) })

it('a lista de aparelhos diz o que um aparelho pareado alcança', async () => {
  access.set({ ready: true, passwordLogin: true, devices: [casa], adding: false, locked: false })
  vi.spyOn(api, 'request').mockResolvedValue({ items: [{ id: 'd1', name: 'Pixel', terminal: false }] } as never)
  mount(<DevicesSection device={casa} />)
  expect(await screen.findByText('Pixel')).toBeVisible()
  expect(screen.getByText(told)).toBeVisible()
})
it('o aviso aparece também para o aparelho pareado, que não pode ver a lista', () => {
  access.set({ ready: true, passwordLogin: false, devices: [casa], adding: false, locked: false })
  mount(<DevicesSection device={casa} />)
  expect(screen.getByText(told)).toBeVisible()
  expect(screen.getByText(/entre no console pelo navegador com a senha do site/)).toBeVisible()
})
