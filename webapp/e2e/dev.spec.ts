import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { confirmPassword, expect, login, mock, test } from './helpers'

// Os servidores de dev e os endereços no build de verdade: ligar, abrir, compartilhar, o caderno de nomes e o pedido da IA.
const PROJECT = '#/projetos?lado=projeto:casa/', NETWORK = '#/maquinas/casa?aba=rede'
const sheet = (page: Page) => page.locator('[data-sheet]')
const services = (page: Page) => sheet(page).getByRole('tab').nth(2).click()
const server = (page: Page, name: string) => sheet(page).locator('[data-server]').filter({ has: page.getByText(name, { exact: true }) })
const posted = async (page: Page, path: string) => ((await mock(page, 'log')).items ?? []).filter(item => item.method === 'POST' && item.path.endsWith(path)).map(item => item.body)
const menu = async (page: Page, name: string, item: string) => { await server(page, name).getByRole('button', { name: 'Ações do servidor ' + name }).click(); await page.getByRole('menuitem', { name: item }).click() }
/** O servidor do projeto passa a ser um Next que recusou o endereço. */
const next = (page: Page) => mock(page, 'dev', { pc: 'casa', server: { id: 'dev-project-otg', needs: "allowedDevOrigins: ['project-otg.dev.exemplo.com']," } })
/** Um endereço de fora do simulador: basta saber que o navegador foi até ele. */
const outside = (page: Page) => page.context().route(/dev\.exemplo\.com/, route => route.fulfill({ contentType: 'text/html', body: '<h1>Loja em desenvolvimento</h1>' }))

// O simulador é um só para todos os arquivos, e nem todos começam por limpá-lo: o idioma e o pedido daqui não ficam para o próximo.
test.afterEach(async ({ page }) => { await mock(page, 'reset') })

test('no projeto: ligar com um toque, ver ficar pronto, copiar, abrir e parar', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await login(page, PROJECT + 'p-loja')
  await services(page)
  await expect(sheet(page).locator('[data-found]')).toContainText('bun run dev')
  await sheet(page).locator('[data-found]').getByRole('button', { name: 'Ligar' }).click()
  await confirmPassword(page)
  await expect(server(page, 'web')).toHaveAttribute('data-state', 'running')
  await expect(server(page, 'web').getByText('Ligado')).toBeVisible()
  await server(page, 'web').locator('[data-copy="https://lojamodelo.dev.exemplo.com"]').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://lojamodelo.dev.exemplo.com')
  await expect(server(page, 'web').getByRole('link', { name: 'Abrir lojamodelo.dev.exemplo.com' })).toHaveAttribute('href', 'https://lojamodelo.dev.exemplo.com/')
  await server(page, 'web').getByRole('button', { name: 'Parar o servidor web' }).click()
  await expect(server(page, 'web').getByText('Parado')).toBeVisible()
  await expect(server(page, 'web').getByRole('link')).toHaveCount(0)
  expect((await posted(page, '/dev')).slice(-2)).toEqual([{ action: 'up', project: 'p-loja', name: 'web' }, { action: 'down', id: 'dev-lojamodelo' }])
})

test('o que não abriu diz por quê, com o log a um toque, e a política fica guardada', async ({ page }) => {
  await login(page, PROJECT + 'p-api')
  await services(page)
  await expect(server(page, 'web').getByText('O programa terminou: error: Cannot find module "./rotas"')).toBeVisible()
  await server(page, 'web').getByRole('button', { name: 'Ver o log' }).click()
  const log = page.getByRole('dialog', { name: 'Log de web' })
  await expect(log.getByText('Cannot find module')).toBeVisible()
  await log.getByRole('button', { name: 'Fechar' }).last().click()
  await server(page, 'web').getByLabel('Quando liga').selectOption({ label: 'Pelo botão' })
  await confirmPassword(page)
  await expect(page.getByText('Salvo.')).toBeVisible()
  await expect(server(page, 'web').getByText('Só liga e para quando alguém pede.')).toBeVisible()
})

test('o Next recusou o endereço: a linha que falta para copiar, ou um toque para seguir sem mexer no projeto', async ({ page }) => {
  await next(page)
  await login(page, PROJECT + 'p-otg')
  await services(page)
  await expect(server(page, 'web').locator('[data-next]')).toContainText("allowedDevOrigins: ['project-otg.dev.exemplo.com'],")
  await server(page, 'web').getByRole('button', { name: 'Apresentar como localhost' }).click()
  await confirmPassword(page)
  await expect(server(page, 'web').locator('[data-next]')).toHaveCount(0)
})

test('compartilhar: o link aparece uma vez e tem prazo; aberto a qualquer pessoa pede confirmação e deixa o selo', async ({ page }) => {
  await login(page, PROJECT + 'p-otg')
  await services(page)
  await menu(page, 'web', 'Quem pode abrir')
  const dialog = page.getByRole('dialog', { name: 'Quem pode abrir project-otg.dev.exemplo.com?' })
  await dialog.getByRole('radio', { name: /^Quem tem o link/ }).check()
  await dialog.getByRole('button', { name: 'Criar o link' }).click()
  await confirmPassword(page)
  await expect(page.getByRole('dialog').getByText(/otg-entrada=/)).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).last().click()
  await expect(server(page, 'web').getByText(/^Quem tem o link, até /)).toBeVisible()
  await menu(page, 'web', 'Quem pode abrir')
  await dialog.getByRole('radio', { name: /^Qualquer pessoa/ }).check()
  await expect(dialog.getByText(/mostra erros por inteiro/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Abrir para qualquer pessoa' }).click()
  await expect(server(page, 'web').getByText('Aberto para qualquer pessoa')).toBeVisible()
})

test('na conversa, o endereço do servidor dela em um toque', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  const link = page.getByRole('link', { name: 'Abrir project-otg.dev.exemplo.com' }).filter({ visible: true })
  await expect(link).toHaveCount(1)
  await expect(link).toHaveAttribute('href', 'https://project-otg.dev.exemplo.com/')
  // O evento da máquina basta: com o servidor parado, o botão sai sem recarregar.
  await mock(page, 'dev', { pc: 'casa', change: { items: [] } })
  await expect(link).toHaveCount(0)
})

test('quem o porteiro mandou entrar volta ao endereço de dev com uma entrada', async ({ page }) => {
  await outside(page)
  await login(page, PROJECT + 'p-otg&abrir=dev-project-otg')
  await expect(page.getByRole('heading', { name: 'Loja em desenvolvimento' })).toBeVisible()
  expect(page.url()).toBe('https://project-otg.dev.exemplo.com/?otg-entrada=exemplo')
})

test('criar endereço de produção: mostra a máquina de destino e o registro antes, e só então grava', async ({ page }) => {
  await login(page, PROJECT + 'p-otg')
  await services(page)
  await sheet(page).getByRole('button', { name: 'Criar endereço' }).click()
  const form = page.getByRole('dialog', { name: 'Criar endereço' })
  await expect(form.getByText('project-otg.dev.exemplo.com')).toBeVisible()
  await form.getByRole('tab', { name: 'Produção' }).click()
  await expect(form.getByLabel('Máquina de destino')).toHaveValue('vps')
  await form.getByLabel('Nome').fill('painel')
  await expect(form.getByText('painel.exemplo.com')).toBeVisible()
  await form.getByRole('button', { name: 'Ver o que muda' }).click()
  const plan = page.getByRole('dialog', { name: 'Criar painel.exemplo.com?' })
  await expect(plan.locator('[data-change=create]')).toContainText('203.0.113.10')
  await expect(plan.locator('[data-origin="VPS de produção"]')).toBeVisible()
  expect(await posted(page, '/names/run')).toEqual([])
  await plan.getByRole('button', { name: 'Criar endereço' }).click()
  await confirmPassword(page)
  await expect(page.getByText(/^Endereço criado\./)).toBeVisible()
  await page.evaluate(() => { location.hash = '#/maquinas/vps?aba=rede' })
  await expect(page.getByText('painel.exemplo.com')).toBeVisible()
})

test('na aba Rede: o que é do OTG tem ação, o resto do DNS é só para ler, e o que mudou por fora fica dito', async ({ page }) => {
  await login(page, '#/maquinas/vps?aba=rede')
  await expect(page.getByText('O OTG escreveu 203.0.113.10, e agora está 198.51.100.8. Ele não mexe mais neste.')).toBeVisible()
  await page.getByText('4 registros que não são do OTG').click()
  const foreign = page.locator('[data-foreign]')
  await expect(foreign).toHaveCount(4)
  await expect(foreign.filter({ hasText: 'antigo.exemplo.com' })).toContainText('Desativado')
  await expect(foreign.getByRole('button', { name: /^Ações/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Ações de loja.exemplo.com' }).click()
  await page.getByRole('menuitem', { name: 'Apagar' }).click()
  const plan = page.getByRole('dialog', { name: 'Apagar loja.exemplo.com?' })
  await expect(plan.getByRole('button', { name: 'Apagar' })).toBeDisabled()
  await plan.getByRole('textbox').fill('loja.exemplo.com')
  await plan.getByRole('button', { name: 'Apagar' }).click()
  await confirmPassword(page)
  await expect(page.getByText('loja.exemplo.com', { exact: true })).toHaveCount(0)
})

test('o provedor deu outro IP: um aviso muda os nomes que são do OTG, com o antes e o depois', async ({ page }) => {
  await mock(page, 'names', { change: { places: [{ machine: 'casa', address: '203.0.113.20', dev: 'dev.exemplo.com', wildcard: true, now: '203.0.113.99', auto: false }] } })
  await login(page, NETWORK)
  await page.getByRole('status').filter({ hasText: '203.0.113.99' }).getByRole('button', { name: 'Mudar os nomes' }).click()
  const plan = page.getByRole('dialog', { name: 'Mudar *.dev.exemplo.com?' })
  await expect(plan.locator('[data-change=change]')).toContainText('203.0.113.20')
  await plan.getByRole('button', { name: 'Mudar os nomes' }).click()
  await confirmPassword(page)
  await expect(page.getByRole('status').filter({ hasText: '203.0.113.99' })).toHaveCount(0)
  await expect(page.getByText('A 203.0.113.99')).toBeVisible()
})

test('a IA pede um endereço: o Painel mostra o nome, a máquina e o motivo, e aprovar faz o card seguir', async ({ page, isMobile }) => {
  test.skip(isMobile, 'No celular o Painel mostra um pedido por vez; a medida de telas, abaixo, passa por ele.')
  await mock(page, 'pedido')
  await login(page)
  const need = page.locator('[data-need]').filter({ hasText: 'exportar.dev.exemplo.com' })
  await expect(need).toContainText('A IA pediu um endereço')
  await expect(need).toContainText('O cliente quer ver a exportação funcionando antes de eu abrir o PR.')
  await expect(need.locator('[data-origin="Desktop de casa"]').first()).toBeVisible()
  await need.getByRole('button', { name: 'Aprovar' }).click()
  const plan = page.getByRole('dialog', { name: 'Criar exportar.dev.exemplo.com?' })
  await expect(plan.locator('[data-change=create]')).toContainText('203.0.113.20')
  await plan.getByRole('button', { name: 'Aprovar' }).click()
  await confirmPassword(page)
  await expect(need).toHaveCount(0)
  await expect(page.getByText('Endereço aprovado. O card continua sozinho.')).toBeVisible()
})

/** Passa por outra página: o que uma tela abriu (diálogo, aba) não fica para a seguinte. */
const go = async (page: Page, hash: string) => { await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0); for (const next of ['#/sessoes', hash]) { await page.evaluate(to => { location.hash = to }, next); await page.waitForTimeout(100) } }
const shown = [
  ['projeto', PROJECT + 'p-otg', async (page: Page) => { await services(page); await expect(server(page, 'web')).toBeVisible() }],
  ['projeto que falhou', PROJECT + 'p-api', async (page: Page) => { await services(page); await expect(server(page, 'web')).toHaveAttribute('data-state', 'failed') }],
  ['rede', NETWORK, async (page: Page) => { await expect(page.getByText('*.dev.exemplo.com').first()).toBeVisible() }],
  ['caderno', '#/maquinas/vps?aba=rede', async (page: Page) => { const more = page.locator('details:has([data-foreign]) > summary'); await more.click(); await more.scrollIntoViewIfNeeded(); await expect(page.locator('[data-foreign]').first()).toBeVisible() }],
  ['card com pedido', '#/kanban/00000000-0000-4000-8000-000000000005', async (page: Page) => { await expect(page.getByRole('dialog').getByText('exportar.dev.exemplo.com', { exact: true })).toBeVisible() }],
  ['criar endereço', NETWORK, async (page: Page) => { const button = page.locator('button:has(.lucide-plus)').filter({ hasText: /endereço|dirección|address|adresse/i }).filter({ visible: true }).first(); await button.click(); await page.getByRole('dialog').getByRole('tab').nth(1).click(); await expect(page.getByRole('dialog').locator('form')).toBeVisible() }],
] as const

test('contraste, área de toque e largura nos dois temas', async ({ page, isMobile }) => {
  test.setTimeout(180_000)
  await page.addInitScript(install)
  // Sem as animações de entrada: medir no meio de uma daria cores que ninguém vê.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mock(page, 'pedido', { card: 5 }); await next(page)
  await login(page)
  const found: string[] = []
  for (const [name, hash, ready] of shown) for (const width of isMobile ? [360, 390, 768] : [768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await go(page, hash)
    await ready(page)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.evaluate(() => window.otgA11y.settled())
      const list: Finding[] = await page.evaluate(min => [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()], isMobile ? 44 : 24)
      found.push(...list.map(item => [name, width, colorScheme, item.rule, item.where, item.detail].join(' · ')))
    }
  }
  expect(found).toEqual([])
})

test('nos quatro idiomas, tudo cabe em 360 px e nada fica em português', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(install)
  // Sem as animações de entrada: medir no meio de uma daria cores que ninguém vê.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mock(page, 'pedido', { card: 5 }); await next(page)
  await login(page, '#/ajustes')
  const found: string[] = []
  for (const language of ['pt-BR', 'es', 'en', 'fr'] as const) {
    await page.setViewportSize({ width: 390, height: 900 })
    await go(page, '#/ajustes')
    await page.locator('select:has(option[value="fr"])').selectOption(language)
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    for (const [name, hash, ready] of shown) {
      await go(page, hash)
      await ready(page)
      await page.setViewportSize({ width: 360, height: 900 })
      await page.evaluate(() => window.otgA11y.settled())
      const list: Finding[] = await page.evaluate(() => window.otgA11y.sideways())
      found.push(...list.map(item => [language, name, item.where, item.detail].join(' · ')))
      if (language !== 'pt-BR' && name === 'card com pedido') found.push(...await page.getByRole('dialog').locator('section[aria-label="Resumo"]').getByText(/A IA pediu|Aprove|Responda/).allTextContents().then(texts => texts.map(text => language + ' · ' + name + ' · ' + text)))
      if (language !== 'pt-BR' && /projeto|rede/.test(name)) found.push(...await page.getByText(/Servidor de dev$|Criar endereço|Nomes no DNS|Quando liga/).filter({ visible: true }).allTextContents().then(texts => texts.map(text => language + ' · ' + name + ' · ' + text)))
    }
  }
  expect(found).toEqual([])
})
