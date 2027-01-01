import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { expect, login, mock, test } from './helpers'

// A tela de Projetos no build de verdade: a linha que abre no lugar, as dependências, copiar, logs, e pôr e tirar um projeto.
const row = (page: Page, name: string) => page.locator('[data-project]').filter({ has: page.getByRole('link', { name, exact: true }) })
const sheet = (page: Page) => page.locator('[data-sheet]')
const posted = async (page: Page, action: string) => ((await mock(page, 'log')).items ?? []).filter(item => item.method === 'POST' && item.path.endsWith('/projects') && item.body.action === action).map(item => item.body)

test('abrir a linha mostra versões e vulneráveis, copia o endereço e leva aos logs, no celular e em 1440 px', async ({ page, context, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await login(page, '#/projetos')
  // Está em duas máquinas e é uma linha só, com o usuário e o IP de cada uma.
  const store = row(page, 'lojamodelo')
  await expect(store).toHaveCount(1)
  await expect(store.locator('[data-origin="VPS de produção"]').filter({ visible: true })).toContainText('203.0.113.10')
  await expect(store.locator('[data-origin="Desktop de casa"]').filter({ visible: true })).toContainText('203.0.113.20')
  await expect(store.getByText('2 vulneráveis').filter({ visible: true })).toHaveCount(1)
  await store.locator('[data-copy="https://loja.exemplo.com/"]').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://loja.exemplo.com/')

  await store.getByRole('button', { name: 'Ver medidas e serviços de lojamodelo' }).click()
  const open = page.locator('tr[id]').filter({ has: page.getByRole('tablist', { name: 'Onde ver lojamodelo' }) })
  await expect(open.getByText('Next.js 16')).toBeVisible()
  await expect(open.getByText('2 vulneráveis (a pior é alta)')).toBeVisible()
  await expect(open.locator('[data-unit="docker:lojamodelo-web"]')).toBeVisible()
  await open.getByRole('tab', { name: 'Desktop de casa' }).click()
  await expect(open.locator('[data-unit="docker:lojamodelo-web"]')).toHaveCount(0)
  await open.getByRole('tab', { name: 'VPS de produção' }).click()
  await open.locator('[data-unit="docker:lojamodelo-web"]').getByRole('button', { name: 'Logs' }).click()
  await expect(sheet(page).getByRole('heading', { level: 2 })).toContainText('lojamodelo-web')
  await expect(sheet(page).getByText(/^\d+ linhas$/)).toBeVisible()
})

test('o painel do projeto: dependências com a correção, serviços, histórico e o uso dos agentes', async ({ page }) => {
  await login(page, '#/projetos?lado=projeto:vps/p-loja')
  const panel = sheet(page)
  await expect(panel.getByText('TypeScript 82%')).toBeVisible()
  await expect(panel.getByRole('region', { name: 'Uso dos agentes' })).toBeVisible()
  await panel.getByRole('tab', { name: /^Dependências/ }).click()
  await expect(panel.getByText(/^Conferidas hoje às /)).toContainText('de bun.lock')
  const weak = panel.getByRole('region', { name: 'Vulneráveis' })
  await expect(weak.getByRole('listitem').filter({ hasText: 'exemplo-http1' }).first()).toContainText('4.1.3')
  await panel.getByRole('tab', { name: /^Serviços/ }).click()
  await expect(panel.locator('[data-unit]')).toHaveCount(2)
  await panel.getByRole('tab', { name: 'Histórico' }).click()
  await panel.getByRole('tab', { name: 'Rede' }).click()
  await expect(panel.getByRole('tab', { name: '30 dias' })).toBeVisible()
  await expect(panel.getByRole('slider', { name: /Histórico de Rede/ })).toBeVisible()
  // A correção abre uma sessão onde se programa, com a lista escrita. Nada foi enviado ainda.
  await panel.getByRole('tab', { name: /^Dependências/ }).click()
  await weak.getByRole('button', { name: 'Pedir a correção' }).click()
  await expect(page.getByRole('dialog', { name: 'Nova sessão' }).getByRole('textbox').first()).toHaveValue(/- exemplo-http 4\.1\.0 \(npm\): corrigida na 4\.1\.2, GHSA-exemplo-0001 alta/)
})

test('conferir as dependências só acontece a pedido, e a tela acompanha até o fim', async ({ page }) => {
  await login(page, '#/projetos?lado=projeto:casa/p-api')
  const panel = sheet(page)
  await panel.getByRole('tab', { name: 'Dependências' }).click()
  await expect(panel.getByText(/envia o nome e a versão dos pacotes públicos a osv.dev e deps.dev/)).toBeVisible()
  expect(await posted(page, 'refresh')).toEqual([])
  await panel.getByRole('button', { name: 'Conferir agora' }).click()
  await expect(panel.getByRole('status').filter({ hasText: 'Conferidas' })).toBeVisible()
  await expect(panel.getByRole('region', { name: 'Vulneráveis' }).getByRole('listitem').first()).toContainText('exemplo-http')
  expect(await posted(page, 'refresh')).toEqual([{ action: 'refresh', project: 'p-api', what: 'dependencies' }])
})

test('usar uma pasta põe o projeto na lista sem recarregar, e tirar do painel o leva embora', async ({ page }) => {
  await login(page, '#/projetos')
  await page.getByRole('button', { name: 'Adicionar projeto' }).click()
  const dialog = page.getByRole('dialog', { name: 'Pôr um projeto no painel' })
  await dialog.getByRole('tab', { name: 'Usar uma pasta' }).click()
  await dialog.getByLabel('Caminho completo da pasta').fill('/home/demo/dev/novidade')
  await dialog.getByRole('button', { name: 'Pôr no painel' }).click()
  const ask = page.getByRole('dialog', { name: 'Confirme a sua senha' })
  await ask.getByLabel('Senha do site').fill('otg-demo-1234')
  await ask.getByRole('button', { name: 'Confirmar', exact: true }).click()
  await expect(sheet(page).getByRole('heading', { level: 2 })).toHaveText('novidade')
  await expect(sheet(page).getByText('Linguagem não reconhecida')).toBeVisible()
  await sheet(page).locator('[data-back]').click()
  await page.getByRole('button', { name: /^Parados/ }).click()
  await expect(row(page, 'novidade')).toBeVisible()
  await row(page, 'novidade').getByRole('button', { name: 'Ações de novidade' }).click()
  await page.getByRole('menuitem', { name: 'Tirar do painel' }).click()
  await page.getByRole('dialog', { name: 'Tirar novidade do painel?' }).getByRole('button', { name: 'Tirar do painel' }).click()
  await expect(row(page, 'novidade')).toHaveCount(0)
})

const STATES: [name: string, hash: string, open?: (page: Page) => Promise<void>][] = [
  ['lista', '#/projetos'],
  ['linha aberta', '#/projetos', async page => { await page.getByRole('button', { name: 'Ver medidas e serviços de lojamodelo' }).click(); await page.locator('[data-unit]').first().waitFor() }],
  ['pôr um projeto', '#/projetos', async page => { await page.getByRole('button', { name: 'Adicionar projeto' }).click(); await page.getByLabel(/^Repositório/).fill('exemplo/loja') }],
  ...(['Resumo', 'Dependências', 'Serviços', 'Histórico'] as const).map((tab): [string, string, (page: Page) => Promise<void>] => ['painel: ' + tab, '#/projetos?lado=projeto:vps/p-loja', async page => { await sheet(page).getByRole('tab', { name: new RegExp('^' + tab) }).click() }]),
]
test('contraste, alvo de toque e corte de lado: a lista, a linha aberta, o diálogo e o painel, em claro e escuro', async ({ page, isMobile }) => {
  test.setTimeout(240_000)
  await page.addInitScript(install)
  await login(page, '#/ajustes')
  const found: string[] = []
  for (const [name, hash, open] of STATES) {
    const cancel = page.getByRole('dialog').getByRole('button', { name: 'Cancelar', exact: true })
    if (await cancel.isVisible()) await cancel.click()
    for (const to of ['#/ajustes', hash]) await page.evaluate(next => { location.hash = next }, to)
    await page.locator('[data-project]').first().waitFor({ state: 'attached' })
    await open?.(page)
    for (const width of isMobile ? [360, 390, 768, 1280] : [1280, 1440]) for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.evaluate(() => window.otgA11y.settled())
      const list: Finding[] = await page.evaluate(min => [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()], isMobile ? 44 : 24)
      found.push(...list.map(item => [name, width, colorScheme, item.rule, item.where, item.detail].join(' · ')))
    }
  }
  expect(found).toEqual([])
})

test('nos quatro idiomas, a lista, o painel e as issues cabem em 360 px', async ({ page }) => {
  await page.addInitScript(install)
  await login(page, '#/ajustes')
  const found: string[] = []
  for (const [language, title] of [['pt-BR', 'Projetos'], ['es', 'Proyectos'], ['en', 'Projects'], ['fr', 'Projets']] as const) {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.evaluate(() => { location.hash = '#/ajustes' })
    await page.locator('select:has(option[value="fr"])').selectOption(language)
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    for (const [name, hash, ready] of [
      ['lista', '#/projetos', () => page.getByRole('heading', { level: 1, name: title, exact: true })],
      ['painel', '#/projetos?lado=projeto:vps/p-loja', () => sheet(page).getByRole('tab').first()],
      ['issues', '#/issues/casa/p-otg', () => page.getByText('#12')],
    ] as const) {
      await page.evaluate(next => { location.hash = next }, hash)
      await expect(ready()).toBeVisible()
      await page.setViewportSize({ width: 360, height: 900 })
      await page.evaluate(() => window.otgA11y.settled())
      const list: Finding[] = await page.evaluate(() => window.otgA11y.sideways())
      found.push(...list.map(item => [language, name, item.where, item.detail].join(' · ')))
    }
  }
  expect(found).toEqual([])
})

test('o projeto que só o quadro sabe que está publicado entra em "Em produção", com o endereço e a conferência da última publicação', async ({ page }) => {
  await login(page, '#/projetos')
  const group = page.locator('[data-group=air]')
  await expect(group.getByRole('button', { name: /^Em produção/ })).toBeVisible()
  // O project-otg não roda em nenhuma máquina que o sirva: quem diz que ele está publicado, e que respondeu, é o quadro.
  const otg = group.locator('[data-project]').filter({ has: page.getByRole('link', { name: 'project-otg', exact: true }) })
  await expect(otg.locator('[data-air=up]')).toHaveText('no ar')
  await expect(otg).toContainText('otg.exemplo.com.br')
  await expect(otg.locator('[data-production]')).toContainText(/Em produção.*conferido/)
  await expect(group.locator('[data-summary]')).toHaveText(/1 fora do ar.*3 no ar/)
  await expect(row(page, 'precos').locator('[data-air=down]')).toHaveText('fora do ar')
})
test('a caixa de escolha abre a lista do console no clique, no toque e no teclado, e a escolha vale como a de um select', async ({ page, isMobile }) => {
  await login(page, '#/projetos')
  const order = page.getByRole('combobox', { name: 'Ordenar por' }), list = page.getByRole('listbox', { name: 'Ordenar por' })
  if (isMobile) await order.tap(); else await order.click()
  await expect(list.getByRole('option')).toHaveText(['Ordenar: RAM', 'Ordenar: CPU', 'Ordenar: Disco', 'Ordenar: Rede', 'Ordenar: Avisos', 'Ordenar: Nome'])
  await expect(list.getByRole('option', { name: 'Ordenar: RAM' })).toBeFocused()
  // Cada opção tem a altura de um toque.
  if (isMobile) await expect.poll(async () => (await list.getByRole('option').first().boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await list.getByRole('option', { name: 'Ordenar: Nome' }).click()
  await expect(list).toBeHidden()
  await expect(order).toHaveValue('nome')
  await expect(page).toHaveURL(/ordem=nome/)
  await expect(order).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(list.getByRole('option', { name: 'Ordenar: Nome' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(order).toHaveValue('avisos')
  await page.keyboard.press('Space')
  await expect(list).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()
  await expect(order).toHaveValue('avisos')
  await expect(order).toBeFocused()
})
