import { expect, login, mock, test } from './helpers'
import type { Page } from '@playwright/test'

const start = async (page: Page) => { await page.getByRole('button', { name: 'Nova', exact: true }).click(); return page.getByRole('dialog', { name: 'Nova sessão' }) }
const picker = (page: Page) => page.getByRole('dialog', { name: 'Agente, modelo e esforço' })
const close = async (page: Page, isMobile: boolean) => { if (isMobile) await picker(page).getByRole('button', { name: 'Usar esta escolha' }).click(); else await page.keyboard.press('Escape'); await expect(picker(page)).toBeHidden() }

test('agente, modelo e esforço ficam em um botão só, e a escolha volta depois de recarregar, separada por agente', async ({ page, isMobile }) => {
  await login(page)
  let dialog = await start(page)
  const button = () => dialog.getByRole('button', { name: /^Agente: / })
  await button().click()
  await picker(page).getByRole('tab', { name: 'Antigravity (AGY)' }).click()
  await picker(page).getByRole('radio', { name: /^Carbon/ }).click()
  await picker(page).getByRole('radio', { name: 'Low', exact: true }).click()
  await picker(page).getByRole('tab', { name: 'Claude Code' }).click()
  await picker(page).getByRole('radio', { name: /^Sonnet 5\.6/ }).click()
  await picker(page).getByRole('tab', { name: 'Antigravity (AGY)' }).click()
  await expect(picker(page).getByRole('radio', { name: /^Carbon/ })).toBeChecked()
  await close(page, isMobile)
  await expect(button()).toHaveAccessibleName(/^Agente: Antigravity \(AGY\)\. Modelo: Carbon, esforço Low/)
  await page.reload()
  dialog = page.getByRole('dialog', { name: 'Nova sessão' })
  if (!await dialog.isVisible()) dialog = await start(page)
  await expect(button()).toHaveAccessibleName(/^Agente: Antigravity \(AGY\)\. Modelo: Carbon, esforço Low/)
  await button().click()
  await picker(page).getByRole('tab', { name: 'Claude Code' }).click()
  await expect(picker(page).getByRole('radio', { name: /^Sonnet 5\.6/ })).toBeChecked()
})

test('a lista que a máquina não conseguiu aparece com o motivo, e Tentar de novo traz a de verdade', async ({ page }) => {
  await mock(page, 'models', { pc: 'casa', agent: 'claude', listing: { from: 'known', error: 'O agente demorou demais para responder.' } })
  await login(page)
  const dialog = await start(page)
  await dialog.getByRole('button', { name: /^Agente: / }).click()
  await picker(page).getByRole('tab', { name: 'Claude Code' }).click()
  await expect(picker(page).getByRole('status')).toContainText('Claude Code ainda não disse quais modelos tem nesta máquina')
  await expect(picker(page).getByRole('radio', { name: /^Opus/ }).first()).toBeVisible()
  await picker(page).getByRole('button', { name: 'Tentar de novo' }).click()
  await expect(picker(page).getByRole('radio', { name: /^Sonnet 5\.6/ })).toBeVisible()
  await expect(picker(page).getByRole('button', { name: 'Tentar de novo' })).toHaveCount(0)
})

test('em 360 px o seletor abre inteiro, sem nada fora da folha', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Medida do celular.')
  await page.setViewportSize({ width: 360, height: 640 })
  await login(page)
  await (await start(page)).getByRole('button', { name: /^Agente: / }).click()
  const box = (await picker(page).boundingBox())!
  expect([box.x, box.width]).toEqual([0, 360])
  for (const tab of await picker(page).getByRole('tab').all()) expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(picker(page).getByRole('button', { name: 'Usar esta escolha' })).toBeInViewport()
})
