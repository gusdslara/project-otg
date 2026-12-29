import { expect, test } from '@playwright/test'
import { closeBrowser, login, microphone, same, shot } from './navegador'

test.afterEach(closeBrowser)

test('conversar por voz: a fala vira pedido sem tocar em nada, e a resposta é dita em voz alta', async () => {
  const { page } = await microphone('mensagem')
  const said: string[] = [], failed: string[] = []
  page.on('request', request => { if (request.url().endsWith('/v1/voice')) { const body = request.postDataJSON() as { action: string; text?: string }; if (body.action === 'say') said.push(body.text!) } })
  page.on('console', message => { if (message.type() === 'error') failed.push(message.text()) })
  await login(page, '#/nova')
  const dialog = page.getByRole('dialog', { name: 'Nova sessão' })
  await dialog.getByRole('button', { name: /^Agente:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Antigravity/ }).or(page.getByRole('menuitem', { name: /Antigravity/ })).click()
  await dialog.getByRole('textbox').fill('primeira mensagem')
  await dialog.getByRole('button', { name: 'Iniciar conversa' }).click()
  const log = page.getByRole('log')
  await expect(log).toContainText('eco: primeira mensagem')
  await page.getByRole('button', { name: 'Conversar por voz' }).click()
  const talk = page.getByRole('region', { name: 'Conversa por voz' }), status = talk.getByRole('status')
  await expect(status).toHaveText('Ouvindo você…', { timeout: 20_000 })
  await shot(page, 'conversa-ouvindo')
  await expect(status).toHaveText('Falando', { timeout: 60_000 })
  await shot(page, 'conversa-falando')
  const heard = /Você disse: (.+)/
  await expect(talk).toContainText(heard, { timeout: 60_000 })
  same(heard.exec((await talk.textContent())!)![1]!.replace(/EncerrarEncerrar$|Encerrar$/, ''), 'mensagem', 'branch', 'commit', 'deploy')
  await expect(status).toHaveText('Pode falar')
  // A primeira resposta, de antes de abrir, não é lida; a do pedido falado é, uma vez só.
  expect(said.join(' ')).toMatch(/^eco: /)
  expect(said.join(' ').match(/eco/g)).toHaveLength(1)
  await talk.getByRole('button', { name: 'Encerrar' }).click()
  await expect(talk).toBeHidden()
  expect(failed.filter(text => /Content Security|Refused/.test(text))).toEqual([])
})
