import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { expect, login, mock, sideways, test } from './helpers'

const uid = (number: number) => '00000000-0000-4000-8000-' + String(number).padStart(12, '0')
const go = (page: Page, hash: string) => page.evaluate(to => { location.hash = to }, hash)
const sequence = (page: Page) => page.getByRole('dialog').getByRole('region', { name: 'Sequência' })
const column = async (page: Page, name: string, isMobile: boolean) => {
  if (isMobile) await page.getByRole('tab', { name: new RegExp('^' + name) }).click()
  return page.getByRole('region', { name, exact: true })
}

test('pôr um card depois de outro, ver por quem ele espera e por quê, e desfazer', async ({ page, isMobile }) => {
  await login(page, '#/kanban/' + uid(1))
  await expect(sequence(page)).toContainText('Posto depois de outro, este card só começa quando aquele for concluído.')
  await sequence(page).getByLabel('Vem depois de').selectOption(uid(15))
  await expect(page.getByText('O card entrou na sequência.').first()).toBeVisible()
  await expect(sequence(page)).toContainText('Espera o card #15, que está parado.')
  await expect(sequence(page).getByRole('link', { name: 'Abrir o card 15: Atalhos de teclado no quadro' })).toBeVisible()
  // Mover para A fazer libera: ele fica na fila, esperando a vez, sem ninguém liberar.
  await page.getByRole('dialog').getByRole('button', { name: 'Mover para' }).click()
  await page.getByRole('menuitem', { name: /A fazer/ }).click()
  await expect(page.getByRole('dialog').getByRole('region', { name: 'Resumo' }).locator('span[data-situation]')).toHaveAttribute('data-situation', 'queued')
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Programar agora' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  const tile = (await column(page, 'A fazer', isMobile)).getByRole('article', { name: /^#1 / })
  await expect(tile).toContainText('Espera o card #15, que está parado.')
  await expect(tile).toContainText('Atalhos de teclado no quadro')
  // O motivo acompanha o card de antes, ao vivo; concluído, ele solta.
  await mock(page, 'card', { number: 15, change: { flag: 'failed', flagReason: 'Os testes falharam.', hold: null } })
  await expect(tile).toContainText('Espera o card #15, que falhou.')
  await mock(page, 'card', { number: 15, change: { flag: null, flagReason: null, column: 'delivered', stage: 'done' } })
  await expect(tile).not.toContainText('Espera o card')
  await expect(tile).toContainText('Na fila')
  // Desfazer.
  await go(page, '#/kanban/' + uid(1))
  await expect(sequence(page)).toContainText('O card #15 já foi concluído e não segura este.')
  await sequence(page).getByRole('button', { name: 'Tirar da sequência' }).click()
  await expect(page.getByText('O card saiu da sequência.').first()).toBeVisible()
  await expect(sequence(page).getByLabel('Vem depois de')).toHaveValue('')
  expect((await mock(page, 'log')).items!.filter(item => item.method === 'PATCH' && item.path.endsWith('/kanban/cards/' + uid(1))).map(item => item.body.after)).toEqual([uid(15), null])
})

test('a volta é recusada com o motivo, e quem já vem depois nem aparece para escolher', async ({ page }) => {
  await login(page, '#/kanban/' + uid(1))
  await sequence(page).getByLabel('Vem depois de').selectOption(uid(3))
  await expect(sequence(page)).toContainText('Espera o card #3, que ainda não foi liberado.')
  await go(page, '#/kanban/' + uid(3))
  await expect(page.getByRole('dialog', { name: /^#3/ })).toBeVisible()
  await expect(sequence(page).getByLabel('Vem depois de').locator('option[value="' + uid(1) + '"]')).toHaveCount(0)
  // Outra pessoa pode ter mudado a ordem antes desta tela saber: quem decide é o relay.
  await page.route('**/v1/kanban/cards/' + uid(3), route => route.request().method() === 'PATCH' ? route.continue({ postData: { ...route.request().postDataJSON() as object, after: uid(1) } }) : route.continue())
  await sequence(page).getByLabel('Vem depois de').selectOption(uid(2))
  await expect(page.getByText('O card #1 já vem depois deste. A sequência daria a volta e nenhum dos dois começaria.').first()).toBeVisible()
  await expect(sequence(page).getByLabel('Vem depois de')).toHaveValue('')
})

test('com a automação do projeto desligada, mover para A fazer diz isso e liga ali mesmo', async ({ page }) => {
  await login(page, '#/kanban?projeto=' + uid(903) + '&novo=1')
  const form = page.getByRole('dialog', { name: 'Novo card' })
  await form.getByLabel('Título').fill('Trocar o rodapé')
  await form.getByLabel('Vem depois de').selectOption(uid(3))
  await form.getByLabel('Começa em').selectOption('todo')
  await expect(form).toContainText('A automação deste projeto está desligada: o card espera em A fazer até você ligar.')
  await form.getByRole('button', { name: 'Criar card' }).click()
  await expect(form).toHaveCount(0)
  await go(page, '#/kanban?projeto=' + uid(903))
  const bar = page.getByRole('status').filter({ hasText: 'A automação deste projeto está desligada' })
  await bar.getByRole('button', { name: 'Ligar automação' }).click()
  await expect(page.getByText('Automação ligada em site.').first()).toBeVisible()
  await expect(bar).toHaveCount(0)
  await expect(page.getByRole('article', { name: /Trocar o rodapé/ }).first()).toContainText('Espera o card #3, que ainda não foi liberado.')
})

test('a sequência cabe e não tem achado de acessibilidade em 360 px e no computador, no claro e no escuro', async ({ page, isMobile }) => {
  test.setTimeout(120_000)
  await page.addInitScript(install)
  await login(page, '#/kanban/' + uid(1))
  await sequence(page).getByLabel('Vem depois de').selectOption(uid(11))
  await expect(sequence(page)).toContainText('Espera o card #11, que falhou.')
  const found: string[] = []
  const screens: [string, string, () => Promise<void>][] = [
    ['card', '#/kanban/' + uid(1), async () => { await sequence(page).scrollIntoViewIfNeeded() }],
    ['quadro', '#/kanban', async () => { await expect((await column(page, 'Ideias', isMobile)).locator('[data-after="11"]')).toBeVisible() }],
    ['novo', '#/kanban?novo=1', async () => { await page.getByRole('dialog').getByLabel('Vem depois de').scrollIntoViewIfNeeded() }],
  ]
  for (const width of isMobile ? [360] : [1440]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [name, hash, ready] of screens) {
      // Espera chegar em Ajustes: dois endereços no mesmo instante montam a tela seguinte duas vezes.
      await go(page, '#/ajustes'); await expect(page.getByRole('heading', { name: 'Aparência' })).toBeVisible(); await go(page, hash); await ready()
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await page.evaluate(() => window.otgA11y.settled())
        const list: Finding[] = await page.evaluate(min => [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()], isMobile ? 44 : 24)
        found.push(...list.map(item => [name, width, colorScheme, item.rule, item.where, item.detail].join(' · ')))
        if (process.env.OTG_SHOTS) await page.screenshot({ path: process.env.OTG_SHOTS + '/' + [name, width, colorScheme].join('-') + '.png' })
      }
      expect(await sideways(page), name).toEqual([])
    }
  }
  expect(found).toEqual([])
})
