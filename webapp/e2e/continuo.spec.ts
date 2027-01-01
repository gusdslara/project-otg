import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { expect, login, mock, sideways, test } from './helpers'

const uid = (number: number) => '00000000-0000-4000-8000-' + String(number).padStart(12, '0')
const go = (page: Page, hash: string) => page.evaluate(to => { location.hash = to }, hash)

test('o Painel diz de cada projeto se anda e por quê, e o botão leva aonde se resolve', async ({ page }) => {
  await login(page)
  const area = page.getByRole('main').getByRole('region', { name: 'Andamento dos projetos' })
  await expect(area.getByRole('listitem').filter({ hasText: 'project-otg' })).toContainText(/Andando.*A IA trabalha em \d+ card/)
  // O que não tem card em aberto não aparece como problema, e não some: a fila dele acabou, ou a máquina não está no ar.
  expect(await area.getByRole('listitem').count()).toBeGreaterThan(1)
  await area.getByRole('link', { name: 'project-otg' }).click()
  await expect(page).toHaveURL(new RegExp('#/kanban\\?projeto=' + uid(901)))
  await expect(page.getByRole('status').filter({ hasText: 'Andando' })).toContainText('A IA trabalha em')
})

test('no quadro, o resumo de todos abre a lista, e a parada geral fica com a faixa dela', async ({ page }) => {
  await login(page, '#/kanban')
  const area = page.getByRole('region', { name: 'Andamento dos projetos' }), toggle = area.getByRole('button', { name: /Andamento dos projetos/ })
  await expect(area.getByRole('listitem')).toHaveCount(0)
  await toggle.click()
  await expect(area.getByRole('listitem').filter({ hasText: 'project-otg' })).toContainText('Andando')
  await page.getByRole('button', { name: 'Parada geral' }).filter({ visible: true }).first().click()
  await page.getByRole('dialog', { name: 'Parar toda a automação?' }).getByRole('button', { name: 'Parar tudo' }).click()
  await expect(page.getByText('Nenhum card novo começa até você retomar.')).toBeVisible()
  await expect(area).toHaveCount(0)
})

test('documentação: o card mostra o que a IA fez, o ajuste muda por projeto, e completar cria um card só', async ({ page }) => {
  await login(page, '#/kanban/' + uid(7))
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('docs/ia/relay.md')).toBeVisible()
  await go(page, '#/kanban/' + uid(8))
  await expect(dialog.getByText('Faltando')).toBeVisible()
  await go(page, '#/kanban?ajustes=' + uid(901))
  const settings = page.getByRole('dialog', { name: 'Ajustes do projeto' })
  const field = settings.getByRole('combobox', { name: /^Documentação/ })
  await expect(field).toHaveValue('card')
  await field.selectOption('off')
  await settings.getByRole('button', { name: 'Salvar configuração' }).click()
  await expect(page.getByText('Configuração salva.').first()).toBeVisible()
  const ask = settings.getByRole('button', { name: 'Completar a documentação do projeto' })
  await ask.click()
  await expect(page.getByText(/^Card #\d+ criado\.$/).first()).toBeVisible()
  await ask.click()
  await expect(page.getByText(/^O card #\d+ já pede isso\.$/).first()).toBeVisible()
  const sent = (await mock(page, 'log')).items!
  expect(sent.find(item => item.method === 'PATCH' && item.path.endsWith('/kanban/projects/' + uid(901)))!.body).toMatchObject({ docs: 'off' })
  expect(sent.filter(item => item.path.endsWith('/kanban/cards')).map(item => item.body)).toEqual([expect.objectContaining({ title: 'Completar a documentação do projeto', project: uid(901), column: 'ideas' })])
})

test('na conversa, o menu põe o pedido de documentação no campo e não envia', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('button', { name: 'Ações da conversa' }).click()
  await page.getByRole('menuitem', { name: 'Pedir documentação do que foi feito' }).click()
  await expect(page.getByRole('main').locator('textarea')).toHaveValue(/^Documente o que foi feito nesta conversa/)
  expect((await mock(page, 'log')).items!.filter(item => item.path.endsWith('/message'))).toEqual([])
})

test('sem achados de acessibilidade nem rolagem de lado nas telas novas, no claro e no escuro', async ({ page, isMobile }) => {
  test.setTimeout(120_000)
  await page.addInitScript(install)
  await login(page)
  const found: string[] = []
  const screens: [string, string, () => Promise<void>][] = [
    ['painel', '#/', async () => { await page.getByRole('region', { name: 'Andamento dos projetos' }).scrollIntoViewIfNeeded() }],
    ['quadro', '#/kanban', async () => { const toggle = page.getByRole('region', { name: 'Andamento dos projetos' }).getByRole('button', { name: /Andamento dos projetos/ }); if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click() }],
    ['um projeto', '#/kanban?projeto=' + uid(903), async () => { await expect(page.getByRole('button', { name: 'Configurar' })).toBeVisible() }],
    ['ajustes', '#/kanban?ajustes=' + uid(901), async () => { await page.getByRole('button', { name: 'Completar a documentação do projeto' }).scrollIntoViewIfNeeded() }],
    ['card', '#/kanban/' + uid(8), async () => { await expect(page.getByRole('dialog').getByText('Faltando')).toBeVisible() }],
  ]
  for (const [name, hash, ready] of screens) {
    await go(page, '#/ajustes'); await go(page, hash); await ready()
    for (const width of isMobile ? [390] : [1440]) for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.evaluate(() => window.otgA11y.settled())
      const list: Finding[] = await page.evaluate(min => [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()], isMobile ? 44 : 24)
      found.push(...list.map(item => [name, width, colorScheme, item.rule, item.where, item.detail].join(' · ')))
      if (process.env.OTG_SHOTS) await page.screenshot({ path: process.env.OTG_SHOTS + '/' + [name.replace(' ', '-'), width, colorScheme].join('-') + '.png' })
    }
    expect(await sideways(page), name).toEqual([])
  }
  expect(found).toEqual([])
})
