import { render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { setLanguage } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import Dock from './Dock'
import type { Term } from './model'

vi.mock('./Screen', () => ({ Screen: () => null }))
// O jsdom não mede elementos; o dockview só precisa que a classe exista.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
afterEach(() => setLanguage('pt-BR', false))

it('a tela de terminais fala o idioma dela ao leitor de tela quando um terminal abre e quando fecha', async () => {
  await setLanguage('es', false)
  const terms = new Map([['t1', { id: 't1', name: 'loja' } as unknown as Term]]), nothing = () => {}
  const dock = (terminals: string[]) => <Dock area={{ id: 'a', name: 'Loja', terminals, grid: undefined }} pc="casa" device={{} as Device} machine="Casa" terms={terms} deploy={new Set()} onOpen={nothing} onClose={nothing} onRename={nothing} onShortcut={nothing} onChange={nothing} />
  const heard: string[] = [], watch = new MutationObserver(() => { for (const live of document.querySelectorAll('[aria-live]')) if (live.textContent) heard.push(live.textContent) })
  watch.observe(document.body, { childList: true, subtree: true, characterData: true })
  const view = render(dock(['t1']))
  await waitFor(() => expect(heard).toContain('loja: abierto'))
  view.rerender(dock([]))
  await waitFor(() => expect(heard).toContain('loja: cerrado'))
  expect(heard.join(' ')).not.toMatch(/opened|closed/)
  watch.disconnect()
})
