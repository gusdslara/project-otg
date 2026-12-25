import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import { enter, leave, online, pc, touchScreen } from '@/test/app'
import { mount } from '@/test/render'
import TerminalPanel from './TerminalPanel'

/** O xterm desenha num canvas, que o jsdom não tem: aqui ele só guarda o que mostrou e devolve o que foi digitado. */
const screenOf = vi.hoisted(() => ({ text: '', type: (_data: string) => {} }))
vi.mock('@xterm/xterm', () => ({ Terminal: class {
  cols = 80; rows = 24
  loadAddon() {} open() {} focus() {} dispose() {} attachCustomKeyEventHandler() {}
  reset() { screenOf.text = '' }
  write(data: string | Uint8Array) { screenOf.text += typeof data === 'string' ? data : new TextDecoder().decode(data) }
  onData(listener: (data: string) => void) { screenOf.type = listener; return { dispose() {} } }
} }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }))
beforeEach(() => { touchScreen(); enter(pc()); online(); vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null) })
afterEach(() => { leave(); vi.unstubAllGlobals() })

it('abre o terminal na pasta da conversa, mostra o que o PC mandou e leva o que foi digitado, também pelas teclas do celular', async () => {
  const target = { session: 's1' }
  let opened = false
  const request = vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => {
    const { action } = body as { action: string }
    if (action === 'open') { opened = true; return { id: 't1' } as never }
    if (action === 'list') return { items: opened ? [{ id: 't1', cwd: '/home/ana/loja' }] : [] } as never
    return (action === 'snapshot' ? { data: btoa('ana@casa:~/loja$ '), offset: 17 } : {}) as never
  })
  const sent = () => request.mock.calls.map(call => call[2] as { action: string; data?: string }).filter(body => body.action === 'input').map(body => atob(body.data!))
  mount(<TerminalPanel pc="casa" device={pc()} target={target} />)
  await waitFor(() => expect(request).toHaveBeenCalled())
  await userEvent.click(await screen.findByRole('button', { name: 'Abrir terminal' }))
  expect(request).toHaveBeenCalledWith(pc(), 'terminal', { action: 'open', target, cols: 80, rows: 24 })
  await waitFor(() => expect(screenOf.text).toBe('ana@casa:~/loja$ '))
  await act(async () => { screenOf.type('git status\r') })
  await userEvent.click(screen.getByRole('button', { name: 'Ctrl+C' }))
  expect(sent()).toEqual(['git status\r', '\x03'])
})
