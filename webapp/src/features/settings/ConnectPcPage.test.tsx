import { screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { liveFor } from '@/features/auth/access'
import { createStore } from '@/lib/store'
import { enter, leave, online, pc, touchScreen } from '@/test/app'
import { listMachines, machine, stopped } from '@/test/machines'
import { mount } from '@/test/render'
import { ConnectPc } from './ConnectPcPage'

beforeEach(() => {
  touchScreen(); enter(pc('casa')); online()
  vi.mocked(liveFor).mockImplementation(id => ({ device: pc(id), skew: 0, status: createStore({ link: 'offline', lastSync: 0 }), on: () => () => {}, fetchInventory: async () => { throw new Error('Máquina sem conexão.') } }) as never)
})
afterEach(() => { leave(); vi.restoreAllMocks() })
const open = (state: 'waiting' | 'offline') => mount(<ConnectPc pc="casa" />, '/', queries => listMachines(queries, [machine({ state })]))

it('máquina que ainda não tem o OTG só recebe o comando de instalar', () => {
  open('waiting')
  expect(screen.getByRole('button', { name: 'Gerar código seguro' })).toBeTruthy()
  expect(screen.queryByText('Ligar de novo')).toBeNull()
})
it('a que já teve o OTG mostra primeiro como ligar de novo', () => {
  open('offline')
  expect(screen.getByText('Ligar de novo')).toBeTruthy()
})
it('parada pelo provedor, a tela não manda rodar comandos nela antes de ligar', () => {
  mount(<ConnectPc pc="casa" />, '/', queries => listMachines(queries, [stopped()]))
  expect(screen.getByText('Máquina parada')).toBeTruthy()
  expect(screen.getByText('Esta máquina não está ligada agora. Os comandos abaixo só funcionam com ela ligada.')).toBeTruthy()
  expect(screen.queryByText('Sem conexão')).toBeNull()
})
