import { composer, confirmPassword, expect, login, mock, test } from './helpers'

const sent = async (page: import('@playwright/test').Page) => (await mock(page, 'log')).items!.filter(item => item.path.endsWith('/message')).map(item => item.body)

test('o que foi ditado vai marcado como falado, mesmo corrigido à mão; o que foi digitado, não', async ({ page }) => {
  await page.addInitScript(() => {
    class Heard { onstart?: () => void; onresult?: (event: unknown) => void; onend?: () => void
      start() { setTimeout(() => { this.onstart?.(); this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'arruma o comitch da tela de pedidos' }], { isFinal: true })] }) }, 50) }
      stop() { this.onend?.() } abort() { this.onend?.() } }
    Object.assign(window, { SpeechRecognition: Heard, webkitSpeechRecognition: Heard })
  })
  await login(page, '#/s/casa/s-relay')
  const field = composer(page), send = page.getByRole('button', { name: 'Enviar', exact: true })
  await page.getByRole('button', { name: 'Ditar', exact: true }).click()
  await expect(field).toHaveValue(/comitch/)
  await page.getByRole('button', { name: 'Parar o ditado' }).click()
  await field.fill('Arruma o commit da tela de pedidos')
  await send.click()
  const log = page.getByRole('log')
  await expect(log.getByText('Falado', { exact: true })).toBeVisible()
  await expect(log).toContainText('Recebi: Arruma o commit', { timeout: 15_000 })
  await field.fill('trocar a cor do botão')
  await send.click()
  await expect.poll(async () => (await sent(page)).map(body => [body.text, body.voice])).toEqual([['Arruma o commit da tela de pedidos', true], ['trocar a cor do botão', undefined]])
  await expect(log.getByText('Falado', { exact: true })).toHaveCount(1)
})

test('afiar os pedidos se escolhe em cada máquina', async ({ page }) => {
  await login(page, '#/ajustes/maquinas')
  const choice = page.getByLabel('Afiar os pedidos')
  await expect(choice).toHaveValue('all')
  await choice.selectOption('voice')
  await confirmPassword(page)
  await expect.poll(async () => (await mock(page, 'log')).items!.filter(item => item.path.endsWith('/settings')).map(item => item.body)).toContainEqual({ key: 'sharpen', value: 'voice' })
})

test('terminar a entrega vem desligado e se liga em cada máquina', async ({ page }) => {
  await login(page, '#/ajustes/maquinas')
  const choice = page.getByLabel('Terminar a entrega')
  await expect(choice).toHaveValue('off')
  await choice.selectOption('on')
  await confirmPassword(page)
  await expect.poll(async () => (await mock(page, 'log')).items!.filter(item => item.path.endsWith('/settings')).map(item => item.body)).toContainEqual({ key: 'delivery', value: 'on' })
})
