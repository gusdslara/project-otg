import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as feedback from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { SessionDetail } from '@/lib/types'
import { keys } from '@/live/live'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { detail, session } from '@/test/helpers'
import { mount } from '@/test/render'
import { ChatView } from './ChatView'

beforeEach(() => { touchScreen(); enter(pc()) })
afterEach(() => { leave(); vi.unstubAllGlobals() })
/** Abre a conversa s1 como o celular mostra; later é o que o PC responde quando ela é lida de novo. */
function open(data: SessionDetail, later = data) {
  online(() => later)
  return mount(<ChatView pc="casa" id="s1" several={false} onClose={() => {}} onReplaced={() => {}} />, '/s/casa/s1', queries => {
    queries.setQueryData(keys.session('casa', 's1'), data)
    queries.setQueryData(keys.inventory('casa'), inventory({ sessions: [data.session] }))
    queries.setQueryData(keys.board, { cards: [], projects: [], controls: { paused: false } })
  })
}
const box = () => screen.getByRole('textbox', { name: 'Mensagem' })

it('com a IA ocupada a mensagem vai para a fila, e a fila fica à vista', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ queued: true } as never)
  open(detail(), detail({ queue: [{ id: 'q1', text: 'Depois rode os testes' }] }))
  await userEvent.type(box(), 'Depois rode os testes')
  await userEvent.click(screen.getByRole('button', { name: 'Colocar na fila' }))
  expect(request).toHaveBeenCalledWith(pc(), 'message', { session: 's1', text: 'Depois rode os testes' })
  expect(within(await screen.findByRole('region', { name: 'Fila de mensagens' })).getByText('Depois rode os testes')).toBeVisible()
  expect(box()).toHaveValue('')
})
it('interromper para a IA depois de confirmado', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({} as never)
  const confirm = vi.spyOn(feedback, 'confirmDialog').mockResolvedValue(true)
  open(detail())
  await userEvent.click(within(screen.getByRole('form', { name: 'Mensagem' })).getByRole('button', { name: 'Interromper' }))
  expect(confirm).toHaveBeenCalledWith('Interromper esta sessão?', expect.any(String), 'Interromper', true)
  await waitFor(() => expect(request).toHaveBeenCalledWith(pc(), 'interrupt', { session: 's1' }))
})
it('conversa interrompida continua com um toque', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({} as never)
  open(detail({ running: false, session: session({ status: 'interrompida', situation: 'interrupted', stoppedBy: 'user' }) }))
  const notice = screen.getByRole('region', { name: 'Interrompida' })
  expect(notice).toHaveTextContent('Você interrompeu a IA.')
  await userEvent.click(within(notice).getByRole('button', { name: 'Continuar' }))
  expect(request).toHaveBeenCalledWith(pc(), 'message', { session: 's1', text: 'Continue de onde parou.' })
})
it('imagem, áudio, vídeo e PDF sobem para o PC e vão na mensagem', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:previa')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const files = [['tela.png', 'image/png'], ['recado.mp3', 'audio/mpeg'], ['erro.mp4', 'video/mp4'], ['nota.pdf', 'application/pdf']] as const
  const request = vi.spyOn(api, 'request').mockImplementation(async (_device, path, body) => {
    if (path === 'uploads') return { id: 'up-' + (body as { name: string }).name, chunkSize: 1 << 20, parts: 1 } as never
    return {} as never
  })
  open(detail({ running: false, session: session({ status: 'pronta', situation: 'done' }) }))
  await userEvent.upload(screen.getByLabelText('Escolher arquivos'), files.map(([name, type]) => new File(['conteúdo'], name, { type })))
  await userEvent.type(box(), 'Veja estes arquivos')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled())
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  for (const [name, mime] of files) expect(request).toHaveBeenCalledWith(pc(), 'uploads', { name, size: 9, mime }, expect.anything())
  expect(request).toHaveBeenCalledWith(pc(), 'message', { session: 's1', text: 'Veja estes arquivos', attachments: files.map(([name]) => 'up-' + name) })
})
it('a conversa mostra quanto falta, a tarefa de agora e o resultado dos testes', () => {
  const tests = { state: 'failed', total: 131, passed: 127, failed: 4, skipped: 0, failures: [], summary: '', source: 'agent', at: 1 } as unknown as SessionDetail['session']['tests']
  open(detail({ session: session({ situation: 'working', progress: { percent: 50, done: 2, total: 4, label: 'Corrigir o frete' }, tests }) }))
  const progress = screen.getByRole('region', { name: 'Andamento' })
  expect(within(progress).getByRole('progressbar', { name: 'Progresso da conversa' })).toHaveAttribute('aria-valuenow', '50')
  expect(progress).toHaveTextContent('Corrigir o frete')
  expect(progress).toHaveTextContent('4 de 131 falharam')
})
