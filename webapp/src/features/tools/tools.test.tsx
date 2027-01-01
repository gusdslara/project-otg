import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import ToolsTab from '@/features/machines/tabs/Tools'
import { runOp } from '@/features/ops/run'
import { Dialogs } from '@/features/shell/feedback'
import type { Machine, Tool } from '@/lib/contract'
import { setLanguage } from '@/lib/i18n'
import { createStore } from '@/lib/store'
import { GONE, keys } from '@/live/live'
import { useMachine } from '@/live/machines'
import { enter, inventory, leave, online, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import ToolSheet from './ToolSheet'

vi.mock('@/features/ops/run', () => ({ runOp: vi.fn(() => Promise.resolve(undefined)) }))
const tool = (id: string, name: string, more: Partial<Tool> = {}): Tool => ({ id, name, group: 'languages', installed: true, version: '1.0.0', usedBy: [], actions: ['tool.update', 'tool.remove'], ...more })
const java = tool('java', 'Java', { version: '21.0.9-tem', latest: '21.0.13-tem', from: 'SDKMAN', usedBy: ['Emissor', 'Cadastro'], actions: ['tool.install', 'tool.update', 'tool.remove', 'tool.default'], versions: [
  { version: '21.0.9-tem', active: true, from: 'SDKMAN', usedBy: ['Emissor'] }, { version: '17.0.1-tem', active: false, from: 'SDKMAN', usedBy: ['Cadastro'] }, { version: '11.0.27', active: false, from: 'apt', usedBy: [] },
] })
const codex = tool('codex', 'Codex', { group: 'agents', login: { state: 'missing', methods: ['account', 'key'] }, actions: ['tool.update', 'tool.remove', 'agent.connect'] })
const Tab = () => <><ToolsTab machine={useMachine('casa')} /><Dialogs /></>
const show = (items: Tool[], item?: string, change: Partial<Machine> = {}) => mount(item ? <ToolSheet pc="casa" item={item} onClose={() => {}} /> : <Tab />, '/', queries => { listMachines(queries, [machine(change)]); queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3 })); queries.setQueryData(keys.machine('casa', 'tools'), { items }) })
beforeEach(() => { enter(pc()); online(); vi.mocked(runOp).mockClear(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))) })
afterEach(() => { leave(); vi.unstubAllGlobals() })
const row = (id: string) => document.querySelector<HTMLElement>('[data-tool="' + id + '"]')!

describe('ferramentas', () => {
  it('mostra versão, a mais nova, de onde veio e quem usa; o que ninguém pede e não está instalado fica guardado', () => {
    show([java, tool('go', 'Go', { installed: false, version: undefined, usedBy: ['API'], actions: ['tool.install'] }), tool('rust', 'Rust', { installed: false, version: undefined, actions: ['tool.install'] })])
    expect(row('java')).toHaveTextContent(/21\.0\.9-tem.*21\.0\.13-tem · SDKMAN · 3 versões/)
    expect(row('java')).toHaveTextContent('Emissor, Cadastro')
    expect(row('go')).toHaveTextContent('falta instalar')
    expect(row('rust').closest('details')).not.toBeNull()
  })
  it('cada linha tem só o próximo passo: conectar antes de atualizar', () => {
    show([{ ...codex, latest: '2.0.0' }, java])
    expect(within(row('codex')).getByRole('link', { name: 'Conectar' })).toHaveAttribute('href', expect.stringContaining('lado=ferramenta'))
    expect(within(row('codex')).queryByRole('button', { name: 'Atualizar' })).toBeNull()
    expect(within(row('java')).getByRole('button', { name: 'Atualizar' })).toBeEnabled()
  })
  it('atualizar várias: tudo vem marcado, dá para tirar, e só o que ficou vai para a prévia', async () => {
    show([java, tool('bun', 'Bun', { latest: '1.1.0' }), tool('git', 'Git', { latest: '3', actions: [], locked: 'Veio com o sistema' })])
    await userEvent.click(screen.getByRole('button', { name: 'Atualizar 2' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Java/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    await waitFor(() => expect(runOp).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'tool.update', { tools: ['bun'] }))
  })
  it('GitLab: uma conta em cada servidor, cada uma com a própria saída, e o servidor escrito vai no pedido', async () => {
    const gitlab = tool('gitlab', 'GitLab CLI', { group: 'code', actions: ['agent.connect', 'agent.disconnect'], login: { state: 'ok', account: 'ana', methods: ['account', 'key'], servers: [{ host: 'gitlab.com', state: 'ok', account: 'ana' }, { host: 'git.exemplo.com', state: 'expired' }] } })
    show([gitlab])
    expect(row('gitlab')).toHaveTextContent('gitlab.com: ana · git.exemplo.com: a conta expirou')
    cleanup()
    show([gitlab], 'gitlab')
    await userEvent.click(screen.getByRole('button', { name: 'Sair da conta em git.exemplo.com' }))
    expect(runOp).toHaveBeenCalledWith(expect.anything(), 'agent.disconnect', { agent: 'gitlab', host: 'git.exemplo.com' })
    const server = screen.getByRole('textbox', { name: /^Servidor/ }), enter = screen.getByRole('button', { name: 'Entrar com a conta' })
    expect(server).toHaveValue('gitlab.com')
    for (const wrong of ['http://git.exemplo.com', 'git.exemplo.com/time', 'ana@git.exemplo.com', 'github.com', 'servidor']) { await userEvent.clear(server); await userEvent.type(server, wrong); expect(enter, wrong).toBeDisabled() }
    await userEvent.clear(server); await userEvent.type(server, 'https://Git.exemplo.com:8443/')
    await userEvent.click(enter)
    expect(runOp).toHaveBeenLastCalledWith(expect.anything(), 'agent.connect', { agent: 'gitlab', host: 'git.exemplo.com:8443', method: 'account' })
    await userEvent.type(screen.getByLabelText(/^Token do GitLab/), 'glpat-segredo-de-teste')
    await userEvent.click(screen.getByRole('button', { name: 'Entrar com a chave' }))
    expect(runOp).toHaveBeenLastCalledWith(expect.anything(), 'agent.connect', { agent: 'gitlab', host: 'git.exemplo.com:8443', method: 'key', key: 'glpat-segredo-de-teste' })
    expect(screen.getByLabelText(/^Token do GitLab/)).toHaveValue('')
  })
  it('sem acesso para cuidar das ferramentas a pessoa lê tudo e não vê botão nenhum, na aba e no painel', () => {
    show([java, codex], undefined, { can: ['machines.view'] })
    for (const id of ['java', 'codex']) expect(within(row(id)).queryAllByRole('button')).toEqual([])
    expect(within(row('codex')).queryByRole('link', { name: 'Conectar' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Atualizar/ })).toBeNull()
    cleanup()
    show([java], 'java', { can: ['machines.view'] })
    expect(screen.queryByRole('button', { name: /^(Instalar|Atualizar|Remover|Usar)/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Pedir acesso' })).toBeInTheDocument()
  })
  it('o motivo da máquina aparece no idioma da pessoa', async () => {
    const { features } = machine()
    await setLanguage('en', false)
    try {
      show([java], undefined, { features: { ...features!, ops: { ready: false, reason: 'Travado no host.json desta máquina.' } } })
      expect(screen.getByRole('note')).toHaveTextContent("Locked in this machine's host.json.")
    } finally { await setLanguage('pt-BR', false) }
  })
  it('com as operações travadas na máquina os botões não respondem e o motivo está escrito', () => {
    const { features } = machine()
    show([java], undefined, { features: { ...features!, ops: { ready: false, reason: 'Travado no host.json.' } } })
    expect(screen.getByRole('note')).toHaveTextContent('Travado no host.json.')
    expect(within(row('java')).getByRole('button', { name: 'Atualizar' })).toBeDisabled()
  })
})

describe('painel da ferramenta', () => {
  it('Java: cada JDK com os projetos dele; o que veio com o sistema não tem botão', async () => {
    show([java], 'java')
    const version = (name: string) => within(document.querySelector<HTMLElement>('[data-version="' + name + '"]')!)
    expect(version('17.0.1-tem').getByText('Usada por Cadastro')).toBeVisible()
    expect(version('11.0.27').queryByRole('button')).toBeNull()
    await userEvent.click(version('17.0.1-tem').getByRole('button', { name: 'Remover a 17.0.1-tem' }))
    expect(runOp).toHaveBeenLastCalledWith(expect.anything(), 'tool.remove', { tool: 'java', version: '17.0.1-tem' })
    await userEvent.click(version('17.0.1-tem').getByRole('button', { name: 'Usar a 17.0.1-tem como padrão' }))
    expect(runOp).toHaveBeenLastCalledWith(expect.anything(), 'tool.default', { tool: 'java', version: '17.0.1-tem' })
    await userEvent.type(screen.getByLabelText('Instalar outra versão'), '25{Enter}')
    expect(runOp).toHaveBeenLastCalledWith(expect.anything(), 'tool.install', { tool: 'java', version: '25' })
  })
  it('a chave digitada sai do campo no envio e não aparece em lugar nenhum da tela', async () => {
    show([codex], 'codex')
    const field = screen.getByLabelText(/^Chave de API da OpenAI/)
    expect(field).toHaveAttribute('type', 'password')
    await userEvent.type(field, 'sk-segredo-de-teste')
    await userEvent.click(screen.getByRole('button', { name: 'Entrar com a chave' }))
    expect(runOp).toHaveBeenCalledWith(expect.anything(), 'agent.connect', { agent: 'codex', method: 'key', key: 'sk-segredo-de-teste' })
    expect(field).toHaveValue('')
    expect(document.body.innerHTML).not.toContain('sk-segredo-de-teste')
  })
  it('a máquina que sai do ar com o painel aberto: os botões param com o motivo, e a chave digitada fica no campo até ela voltar', async () => {
    const status = createStore<object>({ link: 'live', lastSync: 0 })
    vi.spyOn(access, 'liveFor').mockReturnValue({ device: pc(), skew: 0, status, on: () => () => {}, fetchInventory: async () => inventory({ protocol: 3 }) } as never)
    show([codex], 'codex')
    const field = screen.getByLabelText(/^Chave de API da OpenAI/)
    await userEvent.type(field, 'sk-segredo-de-teste')
    act(() => status.set({ link: 'offline', lastSync: 0, error: GONE }))
    for (const name of ['Entrar com a chave', 'Entrar com a conta', 'Remover']) { expect(screen.getByRole('button', { name })).toBeDisabled(); expect(screen.getByRole('button', { name })).toHaveAttribute('title', 'Máquina sem conexão.') }
    expect(screen.getByRole('note')).toHaveTextContent('Máquina sem conexão.')
    field.closest('form')!.requestSubmit()
    expect([vi.mocked(runOp).mock.calls.length, (field as HTMLInputElement).value]).toEqual([0, 'sk-segredo-de-teste'])
    act(() => status.set({ link: 'live', lastSync: 0 }))
    await userEvent.click(screen.getByRole('button', { name: 'Entrar com a chave' }))
    expect(runOp).toHaveBeenCalledWith(expect.anything(), 'agent.connect', { agent: 'codex', method: 'key', key: 'sk-segredo-de-teste' })
  })
  it('conta por chave diz só o dia em que ela foi guardada', () => {
    show([{ ...codex, login: { state: 'ok', methods: ['account', 'key'], keySavedAt: Date.now() }, actions: ['agent.disconnect'] }], 'codex')
    expect(screen.getByRole('region', { name: 'Conta' })).toHaveTextContent('Chave salva: hoje')
    expect(screen.queryByLabelText(/^Chave de API/)).toBeNull()
  })
})
