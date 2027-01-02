import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { expect, login, mock, test } from './helpers'

// Onde cada projeto está publicado: a conferência do endereço, os tipos, as lojas e o que é de outra pessoa.
const rows = (page: Page) => page.locator('tr[data-project]')
const row = (page: Page, name: string) => rows(page).filter({ has: page.getByRole('link', { name, exact: true }) })
const places = (page: Page) => page.locator('[data-sheet]').getByRole('region', { name: 'Onde está publicado' })
const open = async (page: Page, hash: string) => { await login(page, '#/ajustes'); await mock(page, 'publicados'); await page.evaluate(next => { location.hash = next }, hash) }

test('no ar sem publicação pelo Kanban, com senha e fora do ar com o motivo; terceiros e aplicativos ficam à parte', async ({ page }) => {
  await open(page, '#/projetos')
  const air = page.locator('[data-group=air]')
  await expect(air.locator('[data-project]')).toHaveCount(7)
  await expect(row(page, 'blog').locator('[data-air=up]')).toHaveText('no ar')
  await expect(row(page, 'blog').locator('[data-production]')).toContainText('conferido')
  await expect(row(page, 'blog').getByText('exemplo.github.io não respondeu').filter({ visible: true })).toHaveCount(1)
  await expect(row(page, 'painel-interno').locator('[data-air=up]')).toBeVisible()
  await expect(row(page, 'agenda').locator('[data-air=down]')).toHaveText('fora do ar')
  await expect(row(page, 'agenda')).toContainText('O certificado HTTPS venceu.')
  await expect(page.locator('[data-group=out] [data-project]')).toHaveCount(3)
  await expect(row(page, 'emulador')).toHaveCount(0)
  await page.getByRole('button', { name: /^De terceiros/ }).click()
  await expect(row(page, 'emulador').locator('[data-owner=third]')).toHaveText('De terceiros')
  await expect(row(page, 'tv-simples')).toContainText('Cópia de outro/tv-simples')
})

test('a aba do tipo filtra e fica no endereço; o teclado passa de uma a outra', async ({ page }) => {
  await open(page, '#/projetos')
  const tabs = page.getByRole('tablist', { name: 'Tipo de projeto' })
  await tabs.getByRole('tab', { name: /^Relógio/ }).click()
  await expect(page).toHaveURL(/tipo=watch/)
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'corrida-neon')).toContainText('atrasado')
  // Um aplicativo que só se baixa não está "parado".
  await expect(row(page, 'corrida-neon')).not.toContainText('parado')
  await page.keyboard.press('ArrowRight')
  await expect(tabs.getByRole('tab', { name: /^TV/ })).toHaveAttribute('aria-selected', 'true')
  await expect(row(page, 'tv-simples')).toBeVisible()
})

test('o painel do projeto traz todos os lugares, e conferir de novo atualiza na hora', async ({ page }) => {
  await open(page, '#/projetos?lado=projeto:casa/p-corrida')
  await expect(places(page).getByRole('listitem')).toHaveCount(4)
  await expect(places(page)).toContainText('Atrasado: o código está na 2.1.0')
  await expect(places(page).getByRole('link', { name: 'Abrir Google Play' })).toHaveAttribute('href', /com\.exemplo\.corrida/)
  await page.evaluate(() => { location.hash = '#/projetos?lado=projeto:casa/p-cofre' })
  await expect(places(page).getByText('Só com senha ou conta')).toHaveCount(2)
  await page.evaluate(() => { location.hash = '#/projetos?lado=projeto:casa/p-agenda' })
  await expect(places(page).locator('[data-check=false]')).toContainText('O certificado HTTPS venceu.')
  await places(page).getByRole('button', { name: 'Conferir agora' }).click()
  await expect(places(page).locator('[data-check=true]')).toContainText('respondeu')
})

const SCREENS = ['#/projetos', '#/projetos?lado=projeto:casa/p-corrida', '#/projetos?lado=projeto:casa/p-blog', '#/projetos?lado=projeto:casa/p-emulador']
const show = async (page: Page, hash: string) => { await page.evaluate(next => { location.hash = next }, hash); await (hash.includes('lado') ? page.locator('[data-sheet] h3') : rows(page)).first().waitFor() }
test('contraste, alvo de toque e corte de lado, em claro e escuro, de 360 a 1920 px', async ({ page, isMobile }) => {
  test.setTimeout(240_000)
  await page.addInitScript(install)
  await open(page, '#/projetos')
  const found: string[] = []
  for (const hash of SCREENS) {
    await show(page, hash)
    for (const width of isMobile ? [360, 768] : [1280, 1920]) for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.evaluate(() => window.otgA11y.settled())
      const list: Finding[] = await page.evaluate(min => [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()], isMobile ? 44 : 24)
      found.push(...list.map(item => [hash, width, colorScheme, item.rule, item.where, item.detail].join(' · ')))
    }
  }
  expect(found).toEqual([])
})

test('nos outros idiomas, a lista e o painel cabem em 360 px', async ({ page }) => {
  await page.addInitScript(install)
  await open(page, '#/projetos')
  const found: string[] = []
  for (const language of ['fr', 'es', 'en']) {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.evaluate(() => { location.hash = '#/ajustes' })
    await page.locator('select:has(option[value="fr"])').selectOption(language)
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    for (const hash of SCREENS) {
      await show(page, hash)
      await page.setViewportSize({ width: 360, height: 900 })
      await page.evaluate(() => window.otgA11y.settled())
      const list: Finding[] = await page.evaluate(() => window.otgA11y.sideways())
      found.push(...list.map(item => [language, hash, item.where, item.detail].join(' · ')))
    }
  }
  expect(found).toEqual([])
})

test('aberta por um link, a aba escolhida está à vista', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, '#/projetos?tipo=library')
  const bar = page.getByRole('tablist', { name: 'Tipo de projeto' }), chosen = bar.getByRole('tab', { selected: true })
  await expect(chosen).toHaveText(/Biblioteca/)
  await expect(chosen).toBeInViewport({ ratio: 0.95 })
})
