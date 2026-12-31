import { expect, login, mock, test } from './helpers'
import type { Locator } from '@playwright/test'

/** A linha ocupa a largura do lugar onde está: não divide a linha com o texto do que a IA faz. */
const ownRow = async (line: Locator, inside: Locator) => {
  const [a, b] = await Promise.all([line.boundingBox(), inside.boundingBox()])
  expect(a!.width, 'linha própria').toBeGreaterThan(b!.width * 0.7)
}

test('o andamento tem linha própria com spinner, barra e feito/total, igual no cartão, na conversa e no Escritório, e o total cresce com trabalho novo', async ({ page, isMobile }) => {
  await login(page, '#/sessoes')
  for (const width of isMobile ? [360, 390] : [1280, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    const card = page.getByRole('main').getByRole('article', { name: 'Fila de mensagens editável' }).filter({ visible: true }).first(), line = card.locator('[data-workline]')
    await expect(line.locator('svg.animate-spin')).toBeVisible()
    await expect(line.locator('[data-count]')).toHaveText('2/4')
    await expect(line.getByRole('progressbar', { name: 'Progresso de Fila de mensagens editável' })).toBeVisible()
    await ownRow(line, card)
  }
  // A IA achou dois bugs e pôs na lista: o total sobe, o feito fica.
  await mock(page, 'session', { pc: 'casa', session: 's-fila', change: { progress: { percent: 42, done: 2, total: 6, label: 'Corrigir o bug da fila' } } })
  await expect(page.getByRole('main').getByRole('article', { name: 'Fila de mensagens editável' }).filter({ visible: true }).first().locator('[data-count]')).toHaveText('2/6')
  // Na conversa aberta.
  await page.goto('/#/s/casa/s-fila')
  const region = page.getByRole('region', { name: 'Andamento' }), row = region.locator('[data-progress-row]')
  await expect(row.locator('[data-count]')).toHaveText('2/6')
  await expect(row.locator('svg.animate-spin')).toBeVisible()
  await ownRow(row, region)
  // No Escritório, o agente na mesa mostra o mesmo.
  if (isMobile) return
  await page.goto('/#/escritorio')
  const seat = page.locator('[data-person="casa/s-fila"]')
  await expect(seat.locator('[data-workline] [data-count]')).toHaveText('2/6')
  await expect(seat.getByRole('progressbar', { name: 'Progresso de Fila de mensagens editável' })).toBeVisible()
})

test('o uso dos agentes começa em uma linha no Painel, abre e fecha no toque, e o Antigravity mostra a cota do Gemini e a do Claude', async ({ page }) => {
  await login(page, '#/')
  const box = page.getByRole('main').getByRole('region', { name: 'Uso dos agentes' }), button = box.getByRole('button', { name: /^Uso dos agentes/ })
  const limits = box.getByRole('list', { name: 'Limites dos agentes' })
  await expect(button).toContainText('Gemini')
  await expect(limits).toBeHidden()
  expect((await box.boundingBox())!.height, 'recolhido').toBeLessThan(72)
  expect(await button.evaluate(item => item.scrollWidth <= item.clientWidth), 'nada sai da linha').toBe(true)
  await button.click()
  await expect(limits.getByRole('meter', { name: 'Semana' }).first()).toBeVisible()
  await expect(limits.getByRole('group', { name: 'Gemini Models' }).first().getByRole('meter')).toHaveCount(2)
  await expect(limits.getByRole('group', { name: 'Claude and GPT models' }).first().getByRole('meter', { name: '5 horas' })).toHaveAttribute('aria-valuenow', '61')
  await button.click()
  await expect(limits).toBeHidden()
})
