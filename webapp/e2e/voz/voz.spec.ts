import { expect, test, type Locator } from '@playwright/test'
import { closeBrowser, login, microphone, same, shot, type Microphone } from './navegador'

test.afterEach(closeBrowser)

/** Toca o microfone, espera a fala acabar, para e devolve o que ficou no campo. */
async function dictate({ page, seconds, asked }: Microphone, area: Locator, field: Locator): Promise<string> {
  await area.getByRole('button', { name: 'Ditar', exact: true }).click()
  // O Chromium do Playwright tem o reconhecedor só no nome, sem o serviço do Google: a gravação assume sozinha.
  await expect(area.getByText('Ouvindo…')).toBeVisible()
  await page.waitForTimeout(seconds * 1000 + 500)
  await area.getByRole('button', { name: 'Parar o ditado' }).click()
  await expect(field).not.toHaveValue('', { timeout: 60_000 })
  await expect(area.getByRole('button', { name: 'Ditar', exact: true })).toBeVisible()
  expect(asked.length, 'quem transcreveu foi o PC').toBeGreaterThan(0)
  return field.inputValue()
}
test('Ajustes diz que a fala vira texto neste PC, sem chave', async () => {
  const { page } = await microphone()
  await login(page, '#/ajustes')
  const field = page.getByLabel(/^Transcrição e ditado por voz/)
  await expect(field).toHaveValue('auto')
  await expect(field.getByRole('option', { name: 'Automática (neste PC)' })).toBeAttached()
  await expect(page.getByText('o áudio não sai dele', { exact: false })).toBeVisible()
  await field.scrollIntoViewIfNeeded()
  await shot(page, 'ajustes')
})

test('ditar uma mensagem, que o agente recebe', async () => {
  const mic = await microphone('mensagem'), { page } = mic
  await login(page, '#/nova')
  const dialog = page.getByRole('dialog', { name: 'Nova sessão' })
  await dialog.getByRole('button', { name: /^Agente:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Antigravity/ }).or(page.getByRole('menuitem', { name: /Antigravity/ })).click()
  const field = dialog.getByRole('textbox')
  same(await dictate(mic, dialog, field), 'mensagem', 'branch', 'commit', 'deploy')
  await shot(page, 'mensagem')
  const text = await field.inputValue()
  await dialog.getByRole('button', { name: 'Iniciar conversa' }).click()
  await expect(page.getByRole('log')).toContainText('eco: ' + text)
})

test('ditar a resposta de uma pergunta da IA', async () => {
  const mic = await microphone('resposta'), { page } = mic
  await login(page, '#/')
  const card = page.getByRole('article').filter({ hasText: 'Qual banco usar?' }).first()
  same(await dictate(mic, card, card.getByLabel('Outra resposta')), 'resposta', 'banco', 'tabela')
  await shot(page, 'resposta')
})

test('ditar um card novo e um comentário nele', async () => {
  let mic = await microphone('card')
  await login(mic.page, '#/kanban')
  await mic.page.getByRole('button', { name: 'Novo card' }).first().click()
  const form = mic.page.getByRole('dialog', { name: 'Novo card' })
  const title = await dictate(mic, form.getByRole('group', { name: 'Falar o nome do card' }), form.getByLabel('Título'))
  same(title, 'card', 'kanban', 'card')
  await shot(mic.page, 'card')
  await form.getByRole('button', { name: 'Criar card' }).click()
  await expect(mic.page.getByRole('article', { name: new RegExp(title.replace(/[.]$/, '')) })).toBeVisible()

  mic = await microphone('comentario')
  await login(mic.page, '#/kanban')
  await mic.page.getByRole('article', { name: /Kanban/ }).getByRole('button', { name: /Kanban/ }).first().click()
  const timeline = mic.page.getByRole('region', { name: 'Linha do tempo' })
  same(await dictate(mic, timeline, timeline.getByLabel('Comentário')), 'comentario', 'merge', 'celular')
  await timeline.getByLabel('Comentário').scrollIntoViewIfNeeded()
  await shot(mic.page, 'comentario')
  await timeline.getByRole('button', { name: 'Comentar', exact: true }).click()
  await expect(timeline.getByRole('list').first()).toContainText('ainda não funciona no celular')
})

test('ditar o comando rápido', async () => {
  const mic = await microphone('comando'), { page } = mic
  await login(page, '#/')
  await page.getByRole('button', { name: 'Comando', exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Comando rápido' })
  same(await dictate(mic, dialog, dialog.getByLabel('O que você quer fazer?')), 'comando', 'card', 'projeto', 'conversa')
  await shot(page, 'comando')
})

test('microfone mudo: nada é escrito, e a tela diz que não ouviu', async () => {
  const { page, seconds } = await microphone()
  await login(page, '#/')
  await page.getByRole('button', { name: 'Comando', exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Comando rápido' })
  await dialog.getByRole('button', { name: 'Ditar', exact: true }).click()
  await expect(dialog.getByText('Ouvindo…')).toBeVisible()
  await page.waitForTimeout(seconds * 1000)
  await dialog.getByRole('button', { name: 'Parar o ditado' }).click()
  await expect(dialog.getByRole('status').filter({ hasText: 'Não ouvi nada. Tente de novo.' })).toBeVisible({ timeout: 60_000 })
  await expect(dialog.getByLabel('O que você quer fazer?')).toHaveValue('')
  await shot(page, 'silencio')
})
