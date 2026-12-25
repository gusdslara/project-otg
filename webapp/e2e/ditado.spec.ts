import { expect, test, type Locator } from '@playwright/test'
import { login } from './helpers'

const REASON = 'Rode scripts/install-voice.sh neste PC, uma vez, ou cadastre uma chave OpenAI ou Gemini nas configurações.'

/** O motivo aparece inteiro (sem reticências nem corte), dentro da tela, e o campo continua largo. */
async function explains(area: Locator, field: Locator) {
  await area.getByRole('button', { name: /^Ditado indisponível/ }).click({ force: true })
  const status = area.getByRole('status').filter({ hasText: REASON })
  await expect(status).toBeVisible()
  const page = await field.evaluate(node => (node.ownerDocument.defaultView!).innerWidth)
  const box = (await status.boundingBox())!, input = (await field.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(page)
  expect(await status.evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight + 1)).toBe(true)
  // Na largura de uma frase que se lê, não uma palavra por linha.
  expect(box.height).toBeLessThan(70)
  expect(input.width).toBeGreaterThan(200)
}

test('sem ditado neste PC, o motivo diz o que fazer e cabe em todo campo com microfone', async ({ page }) => {
  await page.addInitScript(() => { Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined }) })
  await page.route('**/v1/inventory*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: (await response.text()).replace(/"transcription":\{"ready":(true|false),"reason":(null|"[^"]*")\}/g, '"transcription":' + JSON.stringify({ ready: false, reason: REASON })) })
  })
  await login(page, '#/')
  const answer = page.getByLabel('Outra resposta').first()
  await explains(page.locator('form').filter({ has: answer }), answer)
  await page.getByRole('button', { name: 'Comando', exact: true }).first().click()
  const command = page.getByRole('dialog', { name: 'Comando rápido' })
  await explains(command, command.getByLabel('O que você quer fazer?'))
  await page.keyboard.press('Escape')
  await expect(command).toBeHidden()
  await page.goto('/#/kanban')
  await page.getByRole('button', { name: 'Novo card' }).first().click()
  const form = page.getByRole('dialog', { name: 'Novo card' })
  await explains(form.getByRole('group', { name: 'Falar o nome do card' }), form.getByLabel('Título'))
  await explains(form.getByRole('group', { name: 'Falar os detalhes do card' }), form.getByLabel('Descrição'))
  await page.keyboard.press('Escape')
  await expect(form).toBeHidden()
  await page.goto('/#/nova')
  const session = page.getByRole('dialog', { name: 'Nova sessão' })
  await explains(session, session.getByRole('textbox'))
})
