import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { mount } from '@/test/render'
import * as command from './command'
import { CommandHost, openCommand } from './CommandDialog'

it('mostra o que a IA entendeu e só executa depois de confirmado; tem microfone para ditar o comando', async () => {
  const run = vi.fn(async () => {})
  const interpret = vi.spyOn(command, 'interpret').mockResolvedValue({ title: 'Iniciar uma conversa', confirm: 'Iniciar conversa', facts: [['Projeto', 'Project OTG'], ['Pedido', 'corrigir o menu']], run })
  mount(<CommandHost />)
  act(() => openCommand())
  const dialog = await screen.findByRole('dialog', { name: 'Comando rápido' })
  expect(screen.getByRole('button', { name: /^Dita/ })).toBeVisible()
  await userEvent.type(screen.getByRole('textbox', { name: 'O que você quer fazer?' }), 'iniciar no otg com: corrigir o menu')
  await userEvent.click(screen.getByRole('button', { name: 'Interpretar' }))
  expect(interpret).toHaveBeenCalledWith('iniciar no otg com: corrigir o menu', expect.any(Function))
  expect(await screen.findByRole('heading', { name: 'Iniciar uma conversa' })).toBeVisible()
  expect(dialog).toHaveTextContent('Project OTG')
  expect(dialog).toHaveTextContent('corrigir o menu')
  expect(run).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Iniciar conversa' }))
  expect(run).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('o comando pode ser ditado: a fala entra no campo e é ela que a IA interpreta', async () => {
  class FakeRecognition {
    static last: FakeRecognition
    lang = ''; continuous = false; interimResults = false
    onstart: (() => void) | null = null; onresult: ((event: unknown) => void) | null = null; onerror: ((event: { error: string }) => void) | null = null; onend: (() => void) | null = null
    start = vi.fn(() => this.onstart?.()); abort = vi.fn(); stop = vi.fn(() => this.onend?.())
    constructor() { FakeRecognition.last = this }
    say(text: string) { act(() => this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] })) }
  }
  Object.assign(window, { webkitSpeechRecognition: FakeRecognition })
  try {
    const interpret = vi.spyOn(command, 'interpret').mockResolvedValue({ title: 'Criar um card', confirm: 'Criar card', facts: [['Projeto', 'Project OTG']], run: vi.fn(async () => {}) })
    mount(<CommandHost />)
    act(() => openCommand())
    await screen.findByRole('dialog', { name: 'Comando rápido' })
    await userEvent.click(screen.getByRole('button', { name: /^Dita/ }))
    FakeRecognition.last.say('criar card no otg: exportar a conversa')
    expect(screen.getByRole('textbox', { name: 'O que você quer fazer?' })).toHaveValue('criar card no otg: exportar a conversa')
    await userEvent.click(screen.getByRole('button', { name: 'Parar o ditado' }))
    await userEvent.click(screen.getByRole('button', { name: 'Interpretar' }))
    expect(interpret).toHaveBeenCalledWith('criar card no otg: exportar a conversa', expect.any(Function))
    expect(await screen.findByRole('heading', { name: 'Criar um card' })).toBeVisible()
    // Confirmar fecha o diálogo, que é um só para a tela inteira.
    await userEvent.click(screen.getByRole('button', { name: 'Criar card' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally { Reflect.deleteProperty(window, 'webkitSpeechRecognition') }
})
it('Voltar deixa corrigir o comando; um erro aparece no diálogo e nada é fechado', async () => {
  const interpret = vi.spyOn(command, 'interpret').mockRejectedValueOnce(new Error('Não entendi o comando.')).mockResolvedValue({ title: 'Criar um card', confirm: 'Criar card', facts: [], run: async () => {} })
  mount(<CommandHost />)
  act(() => openCommand('criar card'))
  await userEvent.click(await screen.findByRole('button', { name: 'Interpretar' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Não entendi o comando.')
  await userEvent.click(screen.getByRole('button', { name: 'Interpretar' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Voltar' }))
  expect(screen.getByRole('textbox', { name: 'O que você quer fazer?' })).toHaveValue('criar card')
  expect(interpret).toHaveBeenCalledTimes(2)
})
it('os campos da proposta podem ser corrigidos antes de confirmar, e é o texto corrigido que vai', async () => {
  const run = vi.fn(async () => {})
  vi.spyOn(command, 'interpret').mockResolvedValue({ title: 'Criar um card', confirm: 'Criar card', facts: [['Projeto', 'Project OTG']], fields: [{ id: 'title', label: 'Título', value: 'Exportar a conversa', maxLength: 200 }, { id: 'spec', label: 'Descrição', value: 'Fala inteira.', multiline: true }], run })
  mount(<CommandHost />)
  act(() => openCommand('criar card: exportar a conversa'))
  await userEvent.click(await screen.findByRole('button', { name: 'Interpretar' }))
  const title = await screen.findByRole('textbox', { name: 'Título' })
  expect(title).toHaveValue('Exportar a conversa')
  expect(title).toHaveAttribute('maxlength', '200')
  expect(screen.getByRole('textbox', { name: 'Descrição' })).toHaveValue('Fala inteira.')
  await userEvent.type(title, ' em PDF')
  await userEvent.click(screen.getByRole('button', { name: 'Criar card' }))
  expect(run).toHaveBeenCalledWith({ title: 'Exportar a conversa em PDF', spec: 'Fala inteira.' })
})
