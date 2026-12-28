import { createDockview } from 'dockview-react'
import { afterEach, expect, it, vi } from 'vitest'
import { setLanguage } from '@/lib/i18n'
import { spoken } from './spoken'

// O jsdom não mede elementos; o dockview só precisa que a classe exista.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
afterEach(() => setLanguage('pt-BR', false))

it('as divisões do terminal falam o idioma da tela ao leitor, e não o inglês do dockview', async () => {
  const heard: string[] = [], root = document.body.appendChild(document.createElement('div'))
  const dock = createDockview(root, { messages: spoken, announcer: event => { heard.push(event.message) }, createComponent: () => ({ element: document.createElement('div'), init: () => {} }) })
  dock.layout(800, 600)
  dock.addPanel({ id: 'a', component: 'terminal', title: 'loja' })
  await vi.waitFor(() => expect(heard).toContain('loja: aberto'))
  await setLanguage('fr', false)
  dock.getPanel('a')!.api.close()
  await vi.waitFor(() => expect(heard).toContain('loja : fermé'))
  expect(heard.join(' ')).not.toMatch(/opened|closed/)
  dock.dispose(); root.remove()
})
it('mudar um terminal de lugar pelo teclado diz o destino e o que cada tecla faz', () => {
  expect(spoken.movePickTarget('loja', 'api', 1, 3)).toBe('Mudando loja de lugar. Destino: api, 1 de 3. Enter escolhe onde, Escape cancela.')
  expect(spoken.movePickEdge('left', 'api')).toBe('À esquerda de api. As setas mudam, Enter confirma, Escape volta.')
  expect(spoken.moveCommitted('loja', 'api', 'center')).toBe('loja: Como aba de api.')
})
