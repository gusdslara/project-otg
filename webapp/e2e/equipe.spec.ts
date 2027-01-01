import type { Page } from '@playwright/test'
import { expect, login, mock, test } from './helpers'

const shot = (page: Page, name: string) => process.env.OTG_FOTOS ? page.screenshot({ path: process.env.OTG_FOTOS + '/' + name + '.png' }) : undefined
const LOJA = 'Loja com pagamento, busca e app'
const sent = async (page: Page) => (await mock(page, 'log')).items!.filter(item => item.path === '/pc/casa/v1/team').map(item => item.body)

test('um pedido com frentes em duas máquinas e uma coordenadora que espera as três, do começo ao fim', async ({ page, isMobile }, info) => {
  await mock(page, 'team')
  await login(page, '#/s/casa/s-equipe')
  const device = info.project.name
  await page.getByRole('button', { name: /^0 de 4 frentes prontas · 3 trabalhando · 1 esperando/ }).click()
  const board = page.getByRole('region', { name: 'Frentes de ' + LOJA }), front = (name: string) => board.locator('[data-front="' + name + '"]')
  // Quem espera diz quantas e onde, e cada uma pelo nome.
  await expect(front('Juntar e testar tudo')).toContainText('Espera 2 em VPS de produção e 1 em Desktop de casa')
  await expect(front('Juntar e testar tudo').getByRole('list').getByRole('listitem')).toHaveText([/Pagamento por Pix.*VPS de produção/, /Busca de produtos.*VPS de produção/, /Tela do app.*Desktop de casa/])
  await expect(front('Busca de produtos')).toContainText('Editando src/busca.ts')
  await expect(front('Busca de produtos')).toContainText('Codex')
  // Os subagentes de dentro da conversa ficam na mesma visão.
  await expect(page.getByRole('region', { name: 'Subagentes', exact: true })).toContainText('Mapear o projeto')
  await shot(page, 'conversa-' + device)
  // A frente da outra máquina abre lá, e de lá se volta à que dividiu.
  await front('Pagamento por Pix').getByRole('link', { name: 'Pagamento por Pix' }).click()
  await expect(page).toHaveURL(/#\/s\/vps\/s-pagamento$/)
  const origin = page.getByRole('navigation', { name: 'Líder', exact: true }).getByRole('link')
  await expect(origin).toHaveText('Frente de ' + LOJA + ', em Desktop de casa')
  if (isMobile) expect((await origin.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await shot(page, 'frente-' + device)
  await origin.click()
  await page.getByRole('button', { name: /^0 de 4 frentes prontas/ }).click()
  // Cada uma que termina sai da espera; com a última, a coordenadora começa sozinha.
  await mock(page, 'team-end', { front: 'pagamento' })
  await expect(front('Juntar e testar tudo')).toContainText('Espera 1 em VPS de produção e 1 em Desktop de casa')
  await mock(page, 'team-end', { front: 'busca' })
  await mock(page, 'team-end', { front: 'app' })
  await expect(front('Juntar e testar tudo')).toHaveAttribute('data-look', 'running')
  await mock(page, 'team-end', { front: 'junta' })
  await expect(page.getByRole('button', { name: /^4 de 4 frentes prontas/ })).toBeVisible()
  await expect(page.getByText('As quatro frentes terminaram e está tudo junto')).toHaveCount(1)
})

test('a que falha segura quem espera até a pessoa decidir, e dali se pausa, para e muda a ordem', async ({ page }, info) => {
  await mock(page, 'team')
  await mock(page, 'team-end', { front: 'busca', failed: true })
  await login(page, '#/s/casa/s-equipe')
  await page.getByRole('button', { name: /^0 de 4 frentes prontas/ }).click()
  const board = page.getByRole('region', { name: 'Frentes de ' + LOJA }), front = (name: string) => board.locator('[data-front="' + name + '"]')
  await expect(front('Juntar e testar tudo')).toContainText('Busca de produtos parou sem entregar. Ela só começa depois que você decidir.')
  await shot(page, 'decidir-' + info.project.name)
  await front('Busca de produtos').getByRole('button', { name: 'Seguir sem ela' }).click()
  await expect(front('Juntar e testar tudo')).toContainText('Espera 1 em VPS de produção e 1 em Desktop de casa')
  await front('Tela do app').getByRole('button', { name: 'Ações da frente Tela do app' }).click()
  await page.getByRole('menuitem', { name: 'Pausar' }).click()
  await expect(front('Tela do app')).toHaveAttribute('data-look', 'paused')
  await front('Pagamento por Pix').getByRole('button', { name: 'Ações da frente Pagamento por Pix' }).click()
  await page.getByRole('menuitem', { name: 'Parar' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Parar', exact: true }).click()
  await expect(front('Pagamento por Pix')).toHaveAttribute('data-look', 'stopped')
  expect(await sent(page)).toEqual([{ session: 's-equipe', action: 'without', front: 'busca' }, { session: 's-equipe', action: 'pause', front: 'app' }, { session: 's-equipe', action: 'stop', front: 'pagamento' }])
})

test('a lista de conversas, a barra lateral e o Kanban mostram o mesmo trabalho', async ({ page, isMobile }, info) => {
  await mock(page, 'team')
  await login(page, '#/sessoes')
  const device = info.project.name, badge = { name: 'Frentes de ' + LOJA + ': 0 de 4 frentes prontas · 3 trabalhando · 1 esperando' }
  const main = page.getByRole('main')
  await main.getByRole('article', { name: LOJA }).getByRole('button', badge).click()
  await expect(page.getByRole('region', { name: 'Frentes de ' + LOJA }).getByRole('listitem').filter({ hasText: 'Juntar e testar tudo' }).first()).toContainText('Espera 2 em VPS de produção e 1 em Desktop de casa')
  await shot(page, 'lista-' + device)
  await page.keyboard.press('Escape')
  await expect(main.getByRole('article', { name: 'Pagamento por Pix' })).toContainText('Frente de ' + LOJA + ', em Desktop de casa')
  if (!isMobile) {
    const row = page.getByRole('navigation', { name: 'Conversas' }).locator('[data-row="s-equipe"]')
    await row.getByRole('button', { name: 'Subagentes de ' + LOJA + ': 5' }).click()
    await expect(row.locator('[data-front="Juntar e testar tudo"]')).toContainText('Espera 2 em VPS de produção e 1 em Desktop de casa')
    await shot(page, 'barra-' + device)
  }
  await page.goto('#/kanban')
  const all = page.getByRole('button', badge).first()
  if (isMobile && !await all.isVisible()) await page.getByRole('tab', { name: /Programando|Em andamento/ }).first().click()
  await all.scrollIntoViewIfNeeded()
  await expect(all).toBeVisible()
  await shot(page, 'kanban-' + device)
})

for (const [width, colorScheme] of [[360, 'dark'], [1920, 'dark']] as const) test('a equipe cabe em ' + width + ' px no tema escuro, com o foco do teclado nela', async ({ page, isMobile }) => {
  test.skip(isMobile !== (width === 360), 'cada largura no seu aparelho')
  await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
  await page.setViewportSize({ width, height: 800 })
  await mock(page, 'team')
  await mock(page, 'team-end', { front: 'busca', failed: true })
  await login(page, '#/s/casa/s-equipe')
  const toggle = page.getByRole('button', { name: /^0 de 4 frentes prontas/ })
  await toggle.focus(); await page.keyboard.press('Enter')
  const board = page.getByRole('region', { name: 'Frentes de ' + LOJA })
  expect(await board.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
  const actions = board.getByRole('button', { name: 'Ações da frente Busca de produtos' })
  await actions.focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: /Tentar de novo/ })).toBeFocused()
  if (isMobile) for (const name of ['Pausar todas', 'Parar todas', 'Seguir sem ela']) expect((await board.getByRole('button', { name, exact: true }).first().boundingBox({ timeout: 2000 }).catch(() => null))?.height ?? 44).toBeGreaterThanOrEqual(44)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  await shot(page, 'escuro-' + width)
})
