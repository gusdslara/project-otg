import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Toasts } from '@/features/shell/feedback'
import { MachineMenu } from '@/features/machines/MachineMenu'
import * as api from '@/lib/api'
import { sendMode } from '@/lib/agents'
import type { Session } from '@/lib/types'
import { enter, leave, online, pc, touchScreen } from '@/test/app'
import { machine } from '@/test/machines'
import { mount } from '@/test/render'
import type { MachineView } from '@/live/machines'
import { CommandMenu } from './CommandMenu'
import { copyCommand, sessionCommands } from './commands'
import { CommandsBody } from './CommandsSheet'
import { listMachines } from '@/test/machines'

const view = (change: Parameters<typeof machine>[0] = {}) => machine({ sshPort: 22, ...change }) as MachineView
const session: Session = { id: 's1', project: 'p1', agent: 'claude', title: 'Preço', status: 'concluída', providerId: 'c-1' }
afterEach(() => { vi.restoreAllMocks(); leave() })
const copied = () => { const write = vi.fn(async () => {}); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } }); return write }

it('pelo cabeçalho, um toque copia o ssh que já abre a conversa', async () => {
  touchScreen()
  mount(<><CommandMenu machine={view()} session={session} path="/home/devops/dev/loja" running={false} /><Toasts /></>)
  const user = userEvent.setup(), write = copied()
  await user.click(screen.getByRole('button', { name: 'Continuar no terminal' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Copiar o ssh que já abre a conversa' }))
  const script = `export OTG_PASTA=/home/devops/dev/loja && exec "$SHELL" -lic 'cd "$OTG_PASTA" && claude --resume c-1' <&1\n`
  await waitFor(() => expect(write).toHaveBeenCalledWith(`ssh -t devops@203.0.113.20 "echo ${btoa(script)}|base64 -d|sh"`))
})

it('sem permissão de terminal não há comando nenhum', () => {
  const can = view().can.filter(name => name !== 'terminal.open')
  mount(<CommandMenu machine={view({ can })} session={session} path="/x" running={false} />)
  expect(screen.queryByRole('button')).toBeNull()
  mount(<CommandsBody pc="nenhuma" item="" />)
  expect(document.querySelector('[data-copy]')).toBeNull()
})

it('com a IA trabalhando, o comando e o aviso dizem isso; sem resposta ainda, não há o que continuar', async () => {
  const { inside, direct } = sessionCommands(view(), session, '/x', true)
  expect(inside).toEqual({ command: "printf '%s ' 'A IA trabalha nesta conversa pelo OTG. Enter abre mesmo assim; Ctrl+C desiste.' && read OTG_ENTER && cd /x && claude --resume c-1" })
  expect(direct).toHaveProperty('command')
  expect(sessionCommands(view(), { agent: 'claude', providerId: null }, '/x', false).inside).toHaveProperty('why')
  expect(sessionCommands(view({ address: undefined }), session, '/x', false).direct).toEqual({ why: { text: 'Esta máquina não tem um endereço conhecido.' } })
  mount(<Toasts />)
  copyCommand({ why: { text: 'Esta máquina não tem um endereço conhecido.' } })
  expect(await screen.findByText('Esta máquina não tem um endereço conhecido.')).toBeInTheDocument()
})

it('sem a porta, a pessoa que administra a informa e a máquina guarda', async () => {
  touchScreen(); enter(pc()); online()
  const send = vi.spyOn(api, 'request').mockResolvedValue({})
  mount(<CommandsBody pc="casa" item="" />, '/', queries => listMachines(queries, [machine({ sshPort: undefined })]))
  expect(screen.getByText('A porta do ssh desta máquina não é conhecida.')).toBeInTheDocument()
  const user = userEvent.setup()
  await user.type(screen.getByLabelText(/Porta do ssh/), '2222')
  await user.click(screen.getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'machine', { action: 'configure', sshPort: 2222 }))
})

it('o menu da máquina copia o ssh com a porta dela', async () => {
  touchScreen()
  mount(<MachineMenu machine={view({ sshPort: 8022, role: 'phone' })} />)
  const user = userEvent.setup(), write = copied()
  await user.click(screen.getByRole('button', { name: /Ações de/ }))
  await user.click(await screen.findByRole('menuitem', { name: 'Copiar o comando ssh' }))
  await waitFor(() => expect(write).toHaveBeenCalledWith('ssh -p 8022 devops@203.0.113.20'))
})

it('aberta na CLI, a conversa não recebe mensagem por cima: o Claude oferece a cópia, os outros esperam', () => {
  expect(sendMode(session)).toBe('message')
  expect(sendMode({ ...session, openAt: { tty: 'pts/3' } })).toBe('fork')
  expect(sendMode({ ...session, agent: 'codex', openAt: { tty: null } })).toBe('blocked')
  expect(sendMode({ ...session, agent: 'antigravity', external: true, status: 'atividade desconhecida', openAt: { tty: 'pts/3' } })).toBe('blocked')
})
