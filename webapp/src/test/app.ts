import { vi } from 'vitest'
import * as access from '@/features/auth/access'
import { createStore } from '@/lib/store'
import type { Device, Inventory, SessionDetail } from '@/lib/types'

export const pc = (id = 'casa', name = 'Casa'): Device => ({ id, name, prefix: '/pc/' + id, token: 't' })
export const inventory = (change: Partial<Inventory> = {}, { id, name }: Pick<Device, 'id' | 'name'> = pc()): Inventory => ({ machine: { id, name }, projects: [{ id: 'p1', name: 'Loja' }], sessions: [], pending: [], ...change })

/** Entra no console com estas máquinas, sem abrir conexão com nenhum. */
export function enter(...devices: Device[]) { access.access.set({ ready: true, passwordLogin: true, devices, adding: false, locked: false }) }
export function leave() { access.access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false }) }

/** As máquinas respondem e estão ligadas; read é o que a releitura de uma conversa traz. */
export function online(read?: () => SessionDetail) {
  return vi.spyOn(access, 'liveFor').mockImplementation(id => {
    const device = access.access.get().devices.find(item => item.id === id)
    return device && { device, skew: 0, status: createStore({ link: 'live', lastSync: 0 }), on: () => () => {}, fetchSession: async () => read?.(), fetchInventory: async () => inventory({}, device) } as never
  })
}

/** O que a WebView do celular tem e o jsdom não: medidas, rolagem e as perguntas sobre a tela (de toque). */
export function touchScreen() {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }))
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.scrollTo = () => {}
}
