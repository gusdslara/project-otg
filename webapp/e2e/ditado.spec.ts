import { expect, test, type Locator } from '@playwright/test'
import { login, quickCommand } from './helpers'

const REASON = 'Rode scripts/install-voice.sh nesta máquina, uma vez, ou cadastre uma chave OpenAI ou Gemini nas configurações.'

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

test('sem ditado nesta máquina, o motivo diz o que fazer e cabe em todo campo com microfone', async ({ page }) => {
  await page.addInitScript(() => { Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined }) })
  await page.route('**/v1/inventory*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: (await response.text()).replace(/"transcription":\{"ready":(true|false),"reason":(null|"[^"]*")\}/g, '"transcription":' + JSON.stringify({ ready: false, reason: REASON })) })
  })
  await login(page, '#/sessoes?situacao=voce')
  const answer = page.getByLabel('Outra resposta').first()
  await explains(page.locator('form').filter({ has: answer }), answer)
  const command = await quickCommand(page)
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

test('o navegador encerra a escuta a toda hora: o microfone segue ligado, e só o silêncio longo para, com aviso', async ({ page }, info) => {
  await page.clock.install()
  await page.addInitScript(() => {
    class Recognition {
      onstart?: () => void; onresult?: (event: unknown) => void; onend?: () => void
      start() { Object.assign(window, { ear: this, opened: ((window as { opened?: number }).opened ?? 0) + 1 }); this.onstart?.() }
      stop() { this.onend?.() }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: Recognition, webkitSpeechRecognition: Recognition })
  })
  const say = (text: string) => page.evaluate(transcript => (window as unknown as { ear: { onresult(event: unknown): void } }).ear.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript } }] }), text)
  const end = () => page.evaluate(() => (window as unknown as { ear: { onend(): void } }).ear.onend())
  await login(page, '#/')
  const command = await quickCommand(page), field = command.getByLabel('O que você quer fazer?'), status = command.getByRole('status')
  await command.getByRole('button', { name: 'Ditar', exact: true }).click()
  for (const part of ['abra o projeto', 'da loja', 'e rode os testes']) {
    await say(part)
    await page.clock.runFor(30_000)
    await end()
    await page.clock.runFor(20_000)
    await expect(status.filter({ hasText: 'Ouvindo…' })).toBeVisible()
  }
  await expect(field).toHaveValue('abra o projeto da loja e rode os testes')
  expect(await page.evaluate(() => (window as unknown as { opened: number }).opened)).toBe(4)
  await page.clock.runFor(27_000)
  const warning = status.filter({ hasText: 'Não ouço ninguém. Paro em 15 s se ninguém falar.' })
  await expect(warning).toBeVisible()
  // O aviso aparece inteiro, dentro da tela.
  expect(await warning.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('aviso.png') })
  await page.clock.runFor(20_000)
  await expect(status.filter({ hasText: 'Parei de ouvir depois de um bom tempo de silêncio.' })).toBeVisible()
  await expect(command.getByRole('button', { name: 'Ditar', exact: true })).toBeVisible()
  await expect(field).toHaveValue('abra o projeto da loja e rode os testes')
  await page.screenshot({ path: info.outputPath('parou.png') })
})
