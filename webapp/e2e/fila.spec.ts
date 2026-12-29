import { expect, login, mock, test } from './helpers'

test('a fila: enviar uma agora, parar, continuar de onde parou', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  const field = page.getByRole('textbox', { name: /Mensagem/ }), log = page.getByRole('log'), queue = page.getByRole('region', { name: 'Fila de mensagens' })
  await field.fill('sem parar, por favor')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  for (const text of ['primeira', 'segunda sem parar', 'terceira']) { await field.fill(text); await page.getByRole('button', { name: 'Colocar na fila' }).click(); await expect(field).toHaveValue('') }
  await expect(queue.getByRole('heading')).toHaveText('3 mensagens na fila')
  await expect(queue.getByRole('button', { name: 'Continuar a fila' })).toHaveCount(0)
  // A escolhida interrompe a de agora e passa na frente das outras.
  await queue.getByRole('listitem').nth(1).getByText('Enviar agora', { exact: true }).click()
  await expect(queue.getByRole('listitem')).toHaveText([/primeira/, /terceira/])
  await expect(log).toContainText('segunda sem parar')
  // Parar segura as que faltam, e elas não somem.
  await page.getByRole('button', { name: 'Interromper', exact: true }).last().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Interromper', exact: true }).click()
  await expect(queue.getByRole('heading')).toHaveText('Fila parada: 2 mensagens')
  await queue.getByRole('button', { name: 'Continuar a fila' }).click()
  await expect(log).toContainText('Recebi: primeira', { timeout: 12_000 })
  await expect(log).toContainText('Recebi: terceira', { timeout: 12_000 })
  await expect(queue).toHaveCount(0)
  const sent = (await mock(page, 'log')).items!.filter(item => item.path.endsWith('/queue')).map(item => (item.body as { action: string }).action)
  expect(sent).toEqual(['send', 'continue'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
