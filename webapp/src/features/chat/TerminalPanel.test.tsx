import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import { Dialogs } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import { createStore } from '@/lib/store'
import type { Device } from '@/lib/types'
import { enter, leave, pc, touchScreen } from '@/test/app'
import { listMachines, machine as listed } from '@/test/machines'
import { mount } from '@/test/render'
import TerminalPanel from './TerminalPanel'

/** O xterm desenha num canvas, que o jsdom não tem: aqui ele só guarda o que mostrou e devolve o que foi digitado. */
const term = vi.hoisted(() => ({ text: '', type: (_data: string) => {}, ignored: [] as (number | string)[], pasted: [] as string[], application: false, size: '' }))
vi.mock('@xterm/xterm', () => ({ Terminal: class {
  cols = 80; rows = 24; options = { fontSize: 13 }
  parser = {
    registerOscHandler: (code: number, handler: (data: string) => boolean) => { if (handler(code > 2 && code < 13 ? '1;?' : '')) term.ignored.push(code); return { dispose() {} } },
    registerCsiHandler: (code: { prefix?: string; intermediates?: string; final: string }, handler: () => boolean) => { if (handler()) term.ignored.push((code.prefix ?? '') + (code.intermediates ?? '') + code.final); return { dispose() {} } },
    registerDcsHandler: () => ({ dispose() {} }),
  }
  get modes() { return { applicationCursorKeysMode: term.application } }
  resize(cols: number, rows: number) { this.cols = cols; this.rows = rows; term.size = cols + 'x' + rows }
  loadAddon() {} open() {} focus() {} dispose() {} attachCustomKeyEventHandler() {}
  reset() { term.text = '' }
  write(data: string | Uint8Array) { term.text += typeof data === 'string' ? data : new TextDecoder().decode(data) }
  onData(listener: (data: string) => void) { term.type = listener; return { dispose() {} } }
  paste(text: string) { term.pasted.push(text); term.type(text) }
} }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }))
vi.mock('@xterm/addon-search', () => ({ SearchAddon: class { findNext() {} findPrevious() {} } }))
const elevate = vi.hoisted(() => ({ asked: 0 }))
vi.mock('@/features/auth/elevate', () => ({ elevate: async () => { elevate.asked++; return true } }))

const target = { session: 's1' }
let tell: (event: object) => void = () => {}
let status = createStore<{ link: string; lastSync: number }>({ link: 'live', lastSync: 0 })
/** A máquina de mentira: um terminal, com o que lhe mandaram. refuse faz a senha ter vencido. */
const machine = { opened: false, refuse: false as boolean | 'rede', screen: 'ana@casa:~/loja$ ', more: {} as object }
const sent = (request: { mock: { calls: unknown[][] } }) => request.mock.calls.map(call => call[2] as { action: string; data?: string } | undefined).filter(body => body?.action === 'input').map(body => atob(body!.data!))
function serve() {
  return vi.spyOn(api, 'request').mockImplementation(async (_device, path, body) => {
    if (path === 'ssh') return { items: [] } as never
    const { action } = body as { action: string }
    if (machine.refuse === 'rede' && action !== 'list') throw new api.ApiError('Sem conexão com o OTG.', 0)
    if (machine.refuse && action !== 'list') throw new api.ApiError('Confirme a senha.', 403, { elevate: true })
    if (action === 'open') { machine.opened = true; return { id: 'otg-000000000001' } as never }
    if (action === 'list') return { items: machine.opened ? [{ id: 'otg-000000000001', cwd: '/home/ana/loja', target, owner: null, name: null }, { id: 'otg-000000000002', cwd: '/home/ana', target: { machine: true }, owner: null, name: 'da máquina' }] : [] } as never
    return (action === 'snapshot' ? { data: btoa(machine.screen), offset: machine.screen.length, ...machine.more } : {}) as never
  })
}
beforeEach(() => {
  touchScreen(); enter(pc()); vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  Object.assign(machine, { opened: false, refuse: false, screen: 'ana@casa:~/loja$ ', more: {} }); Object.assign(term, { text: '', ignored: [], pasted: [], application: false, size: '' })
  status = createStore<{ link: string; lastSync: number }>({ link: 'live', lastSync: 0 })
  vi.spyOn(access, 'liveFor').mockImplementation(() => ({ device: pc(), skew: 0, status, on: (listener: (event: object) => void) => { tell = listener; return () => {} } }) as never)
})
afterEach(() => { leave(); vi.unstubAllGlobals() })
const opened = async () => {
  const request = serve()
  mount(<><TerminalPanel pc="casa" device={pc()} target={target} /><Dialogs /></>)
  await userEvent.click(await screen.findByRole('button', { name: 'Abrir terminal' }))
  await waitFor(() => expect(term.text).toBe('ana@casa:~/loja$ '))
  return request
}
const output = (data: string, offset: number, more: object = {}) => act(async () => { tell({ type: 'terminal', id: 'otg-000000000001', offset, data: btoa(data), ...more }) })

it('abre o terminal na pasta da conversa, só com os terminais dela, e leva o que foi digitado em um envio só', async () => {
  const request = await opened()
  expect(request).toHaveBeenCalledWith(pc(), 'terminal', { action: 'open', target, cols: 80, rows: 24 }, expect.anything())
  // O terminal aberto na pasta inicial da máquina é da página de terminais, não desta conversa.
  expect(screen.getByRole('group', { name: 'Terminais' }).textContent).toBe('loja')
  await act(async () => { term.type('git'); term.type(' status'); term.type('\r') })
  await waitFor(() => expect(sent(request)).toEqual(['git status\r']))
})

it('as teclas do celular: Ctrl preso vale para a tecla seguinte, e só para ela', async () => {
  const request = await opened()
  const keys = within(screen.getByRole('toolbar', { name: 'Teclas do terminal' }))
  await userEvent.click(keys.getByRole('button', { name: 'Ctrl+C' }))
  await waitFor(() => expect(sent(request)).toEqual(['\x03']))
  await userEvent.click(keys.getByRole('button', { name: 'Ctrl' }))
  expect(keys.getByRole('button', { name: 'Ctrl' }).getAttribute('aria-pressed')).toBe('true')
  await act(async () => { term.type('d') })
  await waitFor(() => expect(sent(request)).toEqual(['\x03', '\x04']))
  expect(keys.getByRole('button', { name: 'Ctrl' }).getAttribute('aria-pressed')).toBe('false')
  await userEvent.click(keys.getByRole('button', { name: 'Alt' }))
  await userEvent.click(keys.getByRole('button', { name: 'Seta para cima' }))
  await waitFor(() => expect(sent(request)).toHaveLength(3))
  await act(async () => { term.type('d') })
  await waitFor(() => expect(sent(request)).toEqual(['\x03', '\x04', '\x1b[1;3A', 'd']))
  for (const key of keys.getAllByRole('button')) expect(key.className).toContain('pointer-coarse:min-h-11')
})

it('a tela que a máquina manda no lugar do que se perdeu substitui tudo, e o que vem depois continua dela', async () => {
  await opened()
  await output('ls\r\n', 17)
  expect(term.text).toBe('ana@casa:~/loja$ ls\r\n')
  await output('...fim\r\nana@casa:~/loja$ ', 900_001, { snapshot: true })
  expect(term.text).toBe('...fim\r\nana@casa:~/loja$ ')
  await output('pwd', 900_001 + 25)
  expect(term.text).toBe('...fim\r\nana@casa:~/loja$ pwd')
  // Um programa da máquina não escreve na área de transferência nem troca o título de quem olha.
  for (const code of [0, 1, 2, 52]) expect(term.ignored).toContain(code)
  // Nem recebe duas respostas do que perguntou ao terminal: quem responde é o tmux.
  for (const code of [4, 10, 11, 12, 'c', '>c', 'n', '?n', '$p', '?$p']) expect(term.ignored).toContain(code)
})

it('colar mais de uma linha mostra o texto e a máquina, e só cola depois do sim', async () => {
  const request = await opened()
  const paste = (text: string) => fireEvent.paste(screen.getByRole('group', { name: 'Terminal' }), { clipboardData: { getData: () => text } })
  expect(paste('ls -la')).toBe(true)
  expect(paste('rm -rf build\nbun install\nbun test\n')).toBe(false)
  const ask = await screen.findByRole('dialog', { name: 'Colar 3 linhas em Casa?' })
  expect(ask.textContent).toContain('rm -rf build')
  await userEvent.click(within(ask).getByRole('button', { name: 'Cancelar' }))
  expect(term.pasted).toEqual([])
  paste('rm -rf build\nbun install\n')
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Colar 2 linhas em Casa?' })).getByRole('button', { name: 'Colar' }))
  expect(term.pasted).toEqual(['rm -rf build\nbun install\n'])
  await waitFor(() => expect(sent(request)).toEqual(['rm -rf build\nbun install\n']))
})

it('senha vencida: o terminal para sem abrir janela a cada tecla, e volta ao mesmo ponto depois dela', async () => {
  const request = await opened()
  machine.refuse = true
  await act(async () => { term.type('a'); })
  const stop = await screen.findByRole('alert')
  expect(stop.textContent).toContain('O acesso ao terminal venceu')
  expect(elevate.asked).toBe(0)
  Object.assign(machine, { refuse: false, screen: 'ana@casa:~/loja$ make\r\npronto\r\nana@casa:~/loja$ ' })
  await userEvent.click(within(stop).getByRole('button', { name: 'Confirmar senha' }))
  await waitFor(() => expect(term.text).toBe(machine.screen))
  expect([elevate.asked, screen.queryByRole('alert')]).toEqual([1, null])
  await act(async () => { term.type('b') })
  await waitFor(() => expect(sent(request).at(-1)).toBe('b'))
})

it('o OTG da máquina reiniciou com a tela aberta: a contagem é outra, e ela relê em vez de descartar o que chega', async () => {
  machine.more = { epoch: 'e1' }
  const request = await opened(), reads = () => request.mock.calls.filter(call => (call[2] as { action: string } | undefined)?.action === 'snapshot').length
  await output('ls\r\n', 17, { epoch: 'e1' })
  expect([term.text, reads()]).toEqual(['ana@casa:~/loja$ ls\r\n', 1])
  Object.assign(machine, { screen: 'ana@casa:~/loja$ DEPOIS-42\r\n', more: { epoch: 'e2' } })
  // O terminal está parado: o aviso vem sem texto nenhum.
  await output('', 0, { epoch: 'e2' })
  await waitFor(() => expect(term.text).toBe(machine.screen))
  await output('$ ', machine.screen.length, { epoch: 'e2' })
  expect([term.text, reads()]).toEqual([machine.screen + '$ ', 2])
})

it('na 0.3.1, que não conta a época, a posição que volta para trás também faz reler; o repetido, não', async () => {
  const request = await opened(), reads = () => request.mock.calls.filter(call => (call[2] as { action: string } | undefined)?.action === 'snapshot').length
  await output('ls\r\n', 17)
  await output('ls\r\n', 17)
  expect([term.text, reads()]).toEqual(['ana@casa:~/loja$ ls\r\n', 1])
  machine.screen = 'nova$ '
  await output('x', 0)
  await waitFor(() => expect(term.text).toBe('nova$ '))
})

it('sem rede na leitura da tela: avisa, não manda o que se digita às cegas e volta sozinha', async () => {
  const request = serve()
  Object.assign(machine, { opened: true, refuse: 'rede' })
  mount(<><TerminalPanel pc="casa" device={pc()} target={target} /><Dialogs /></>)
  expect((await screen.findByRole('alert')).textContent).toContain('Reconectando…')
  await act(async () => { term.type('rm -rf build\r') })
  machine.refuse = false
  // O aviso de que a máquina voltou vale mais que a espera.
  act(() => { status.set({ link: 'reconnecting', lastSync: 0 }); status.set({ link: 'live', lastSync: 1 }) })
  await waitFor(() => expect(term.text).toBe(machine.screen))
  expect(screen.queryByRole('alert')).toBeNull()
  await act(async () => { term.type('ls\r') })
  await waitFor(() => expect(sent(request)).toEqual(['ls\r']))
  machine.refuse = 'rede'
  act(() => { status.set({ link: 'offline', lastSync: 1 }); status.set({ link: 'live', lastSync: 2 }) })
  await screen.findByRole('alert')
  machine.refuse = false
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull(), { timeout: 3000 })
})

it('sair logo depois de digitar não perde o fim, e o terminal reaberto não passa na frente', async () => {
  let free: () => void = () => {}
  const request = await opened(), slow = request.getMockImplementation()!
  request.mockImplementation(async (...args) => { if ((args[2] as { action: string } | undefined)?.action === 'input') await new Promise<void>(resolve => { free = resolve }); return slow(...args) })
  await act(async () => { term.type('echo PEDIDO') })
  await waitFor(() => expect(sent(request)).toEqual(['echo PEDIDO']))
  await act(async () => { term.type('-INTEIRO\r') })
  leave(); enter(pc())
  mount(<TerminalPanel pc="casa" device={pc()} target={target} />)
  await screen.findByRole('toolbar', { name: 'Teclas do terminal' })
  await act(async () => { term.type('ls\r') })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)) })
  expect(sent(request)).toEqual(['echo PEDIDO'])
  await act(async () => { free() })
  await waitFor(() => expect(sent(request).join('')).toBe('echo PEDIDO-INTEIRO\rls\r'))
  free()
})

it('as setas da barra seguem o modo que o programa pediu', async () => {
  const request = await opened(), up = within(screen.getByRole('toolbar', { name: 'Teclas do terminal' })).getByRole('button', { name: 'Seta para cima' })
  await userEvent.click(up)
  await waitFor(() => expect(sent(request)).toEqual(['\x1b[A']))
  term.application = true
  await userEvent.click(up)
  await waitFor(() => expect(sent(request)).toEqual(['\x1b[A', '\x1bOA']))
})

it('duas telas no mesmo terminal: esta desenha no tamanho da outra, diz por quê e toma o dela de volta ao digitar', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800); vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  machine.more = { epoch: 'e1', cols: 80, rows: 24, turn: 0 }
  const request = await opened(), asked = () => request.mock.calls.map(call => call[2] as { action: string; cols?: number; screen?: string; leave?: boolean } | undefined).filter(body => body?.action === 'resize')
  await waitFor(() => expect(asked()).toEqual([{ action: 'resize', id: 'otg-000000000001', cols: 80, rows: 24, screen: expect.any(String) }]))
  await output('', 17, { epoch: 'e1', turn: 2, cols: 47, rows: 33, screen: 'celular' })
  expect(term.size).toBe('47x33')
  expect(screen.getByRole('status').textContent).toContain('No tamanho de outra tela: 47 × 33')
  expect(asked()).toHaveLength(1)
  await act(async () => { term.type('l') })
  expect(screen.queryByText(/No tamanho de outra tela/)).toBeNull()
  await waitFor(() => expect(asked()).toHaveLength(2))
  // A outra tomou de novo e saiu: o tamanho volta para esta sem ninguém tocar nela.
  await output('', 17, { epoch: 'e1', turn: 4, cols: 47, rows: 33, screen: 'celular' })
  await output('', 17, { epoch: 'e1', turn: 5, free: true })
  await waitFor(() => expect(asked()).toHaveLength(3))
  expect(screen.queryByText(/No tamanho de outra tela/)).toBeNull()
})

it('pedido por um botão, o terminal já abre, uma vez só; só passar pela aba não abre nada', async () => {
  const request = serve(), done = vi.fn(), opens = () => request.mock.calls.filter(call => (call[2] as { action: string } | undefined)?.action === 'open').length
  const panel = mount(<TerminalPanel pc="casa" device={pc()} target={target} />)
  await screen.findByRole('button', { name: 'Abrir terminal' })
  expect(opens()).toBe(0)
  panel.unmount()
  mount(<><TerminalPanel pc="casa" device={pc()} target={target} direct onDirect={done} /><Dialogs /></>)
  await waitFor(() => expect(term.text).toBe('ana@casa:~/loja$ '))
  expect([opens(), done.mock.calls.length]).toEqual([1, 1])
})

it('pedido por um botão com um terminal já aberto na conversa, mostra esse em vez de abrir outro', async () => {
  machine.opened = true
  const request = serve()
  mount(<><TerminalPanel pc="casa" device={pc()} target={target} direct onDirect={() => {}} /><Dialogs /></>)
  await waitFor(() => expect(term.text).toBe('ana@casa:~/loja$ '))
  await act(async () => { await new Promise(done => setTimeout(done, 50)) })
  expect(request.mock.calls.some(call => (call[2] as { action: string } | undefined)?.action === 'open')).toBe(false)
})

describe('acesso por ssh', () => {
  const prod = { id: 'vps', name: 'VPS', user: 'projectotg', address: '10.0.0.7', sshPort: 22 }
  const target = { id: 'ssh-1', name: 'VPS', user: 'ubuntu', address: '203.0.113.10', port: 22, fingerprint: 'SHA256:x', machine: 'vps' }
  /** Duas máquinas: "vps", a da conversa, e "casa", que tem a chave. */
  function two(targets: object[]) {
    localStorage.clear(); touchScreen()
    enter(pc('vps', 'VPS'), pc())
    machine.opened = false
    const opened: [string, object][] = [], posted: object[] = [], read: string[] = []
    let saved = targets
    vi.spyOn(api, 'request').mockImplementation(async (who, path, body) => {
      const device = who as Device, data = body as { action?: string; target?: object } | undefined
      if (path === 'ssh') {
        if (data) posted.push(data)
        if (data?.action === 'probe') return { target: { ...target, id: '' }, os: { id: 'ubuntu', name: 'Ubuntu', arch: 'x86_64' }, supported: true, hasOtg: true, root: true } as never
        if (data?.action === 'save') saved = [target]
        return { items: device.id === 'casa' ? saved : [] } as never
      }
      if (data?.action === 'open') { opened.push([device.id, data.target!]); return { id: 'otg-00000000000' + opened.length } as never }
      if (data?.action === 'list') return { items: opened.flatMap(([id, target], index) => id === device.id ? [{ id: 'otg-00000000000' + (index + 1), cwd: '/home', target, owner: null, name: null }] : []) } as never
      if (data?.action === 'snapshot') read.push(device.id)
      return (data?.action === 'snapshot' ? { data: btoa('$ '), offset: 2 } : {}) as never
    })
    const { queries } = mount(<><TerminalPanel pc="vps" device={pc('vps', 'VPS')} target={{ session: 's1' }} direct onDirect={() => {}} /><Dialogs /></>, '/', queries => listMachines(queries, [listed(prod), listed({ id: 'casa', name: 'Casa', address: '203.0.113.20' })]))
    return { opened, posted, read, queries }
  }

  it('com um acesso cadastrado para a máquina, um toque entra por ele, a partir de quem tem a chave; a pasta da conversa continua à mão', async () => {
    const { opened } = two([target, { ...target, id: 'ssh-2', address: '203.0.113.99', user: 'outra', machine: 'casa' }])
    await waitFor(() => expect(opened).toEqual([['casa', { ssh: 'ssh-1' }]]))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Com qual conta entrar: ubuntu' }))
    expect(screen.getAllByRole('menuitemcheckbox')).toHaveLength(2)
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Na pasta da conversa/ }))
    await waitFor(() => expect(opened.at(-1)).toEqual(['vps', { session: 's1' }]))
    await screen.findByRole('button', { name: 'Com qual conta entrar: projectotg' })
    await screen.findByRole('group', { name: 'Terminal' })
    expect(opened).toHaveLength(2)
  })

  it('a máquina da chave cai e volta com o terminal aberto: ele fica na tela, na mesma conta, sem abrir outro', async () => {
    const { opened, queries } = two([target])
    const screened = await screen.findByRole('group', { name: 'Terminal' })
    const list = (state: 'online' | 'offline') => act(async () => { listMachines(queries, [listed(prod), listed({ id: 'casa', name: 'Casa', address: '203.0.113.20', state })], ['vps', 'casa']) })
    await list('offline')
    expect(screen.getByRole('group', { name: 'Terminal' })).toBe(screened)
    await list('online')
    expect(screen.getByRole('group', { name: 'Terminal' })).toBe(screened)
    expect(opened).toEqual([['casa', { ssh: 'ssh-1' }]])
  })

  it('sem nenhum, cadastra ali mesmo depois de conferir a impressão digital, e já entra', async () => {
    const { opened, posted, read } = two([])
    await waitFor(() => expect(opened).toEqual([['vps', { session: 's1' }]]))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Com qual conta entrar: projectotg' }))
    await user.click(screen.getByRole('menuitem', { name: 'Entrar por ssh com outra conta' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Entrar em VPS por ssh' }))
    expect([(dialog.getByLabelText('Endereço') as HTMLInputElement).value, (dialog.getByRole('combobox') as HTMLSelectElement).value]).toEqual(['10.0.0.7', 'casa'])
    // O endereço que a máquina informa é o da rede interna: a pessoa troca pelo que a outra alcança.
    await user.clear(dialog.getByLabelText('Endereço')); await user.type(dialog.getByLabelText('Endereço'), '203.0.113.10')
    await user.type(dialog.getByLabelText('Usuário do ssh'), 'ubuntu')
    await user.click(dialog.getByRole('button', { name: 'Testar conexão' }))
    expect(await dialog.findByText('Esta conta usa o sudo sem senha.')).toBeTruthy()
    const save = dialog.getByRole('button', { name: 'Salvar e entrar' })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    await user.click(dialog.getByRole('switch', { name: /É a mesma impressão digital/ }))
    await user.click(save)
    await waitFor(() => expect(opened.at(-1)).toEqual(['casa', { ssh: 'ssh-1' }]))
    await waitFor(() => expect(read).toContain('casa'))
    expect(posted.at(-1)).toMatchObject({ action: 'save', user: 'ubuntu', address: '203.0.113.10', fingerprint: 'SHA256:x', machine: 'vps' })
    await screen.findByRole('button', { name: 'Com qual conta entrar: ubuntu' })
    await screen.findByRole('group', { name: 'Terminal' })
  })
})
