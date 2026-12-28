import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Dialogs } from '@/features/shell/feedback'
import { ApiError, request } from '@/lib/api'
import { json } from '@/test/helpers'
import './elevate'

const device = { prefix: '/pc/casa', token: 'tk' }
type Answer = (url: string, body: Record<string, unknown>) => Response
let answer: Answer
const calls: string[] = []
beforeEach(() => {
  calls.length = 0
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => { calls.push(url); return Promise.resolve(answer(url, init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {})) }))
  render(<Dialogs />)
})
afterEach(() => vi.unstubAllGlobals())
const password = () => screen.findByLabelText<HTMLInputElement>(/^Senha do site/)

it('três ações recusadas juntas pedem a senha uma vez só, e as três seguem depois dela', async () => {
  let elevated = false
  answer = url => url.endsWith('/elevate') ? (elevated = true, json({ ok: true })) : elevated ? json({ ok: true }) : json({ error: 'Confirme a senha do console para continuar.', elevate: true }, 403)
  const all = Promise.all(['runtime', 'settings', 'ops'].map(path => request(device, path, { a: 1 })))
  await userEvent.type(await password(), 'senha')
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
  expect(await all).toEqual([{ ok: true }, { ok: true }, { ok: true }])
  // A senha vai ao relay, não à máquina.
  expect(calls.filter(url => url.endsWith('elevate'))).toEqual(['/v1/elevate'])
})
it('senha errada pergunta de novo, sem encerrar a sessão', async () => {
  answer = (url, body) => url.endsWith('/elevate') ? body.password === 'certa' ? json({ ok: true }) : json({ error: 'Senha inválida.' }, 401) : calls.includes('/v1/elevate') ? json({ ok: true }) : json({ error: 'x', elevate: true }, 403)
  const saving = request(device, 'settings', { key: 'a' })
  await userEvent.type(await password(), 'errada{Enter}')
  expect(await screen.findByText('Senha incorreta. Tente de novo.')).toBeVisible()
  await waitFor(async () => expect(await password()).toHaveValue(''))
  await userEvent.type(await password(), 'certa{Enter}')
  expect(await saving).toEqual({ ok: true })
})
it('operação que só aceita senha recente diz por quanto tempo a confirmação vale', async () => {
  answer = () => json({ error: 'x', elevate: true, fresh: true }, 403)
  const saving = request(device, 'ops', { op: 'docker.remove' }).catch((error: unknown) => error)
  expect(await screen.findByText('A confirmação vale por 5 minutos.')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(await saving).toMatchObject({ message: 'Sem a senha não dá para continuar.' })
})
it('uma leitura recusada não abre janela sozinha: a tela oferece o botão', async () => {
  answer = () => json({ error: 'x', elevate: true }, 403)
  expect(await request(device, 'machine/tools').catch((error: unknown) => error)).toBeInstanceOf(ApiError)
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('aparelho pareado com um relay antigo, que não aceita a senha dele, recebe a instrução de liberar o aparelho', async () => {
  answer = url => url.endsWith('/elevate') ? json({ error: 'Não encontrado.' }, 404) : json({ error: 'x', elevate: true }, 403)
  const opening = request(device, 'terminal', { action: 'open' }).catch((error: unknown) => error)
  await userEvent.type(await password(), 'senha{Enter}')
  expect(await opening).toMatchObject({ message: expect.stringMatching(/^Este aparelho ainda não foi liberado/) as unknown })
})
