import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { expect, login, mock, PASSWORD, sideways, test } from './helpers'

const LANGUAGES = ['pt-BR', 'es', 'en', 'fr'] as const
const go = (page: Page, hash: string) => page.evaluate(to => { location.hash = to }, hash)
/** O cartão da máquina, no topo; e o trabalho dela, mais abaixo. */
const home = (page: Page) => page.getByRole('article', { name: 'Desktop de casa', exact: true })
const work = (page: Page, name = 'Desktop de casa') => page.getByRole('region', { name, exact: true })

test('em 390 px, com 9 pedidos abertos, a máquina vem no topo e o primeiro pedido cabe inteiro na primeira tela', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'É da tela estreita.')
  await login(page)
  const needs = page.getByRole('region', { name: 'Espera você' })
  await expect(needs.getByRole('heading')).toContainText('9')
  const first = needs.locator('[data-need]').filter({ visible: true })
  await expect(first).toHaveCount(1)
  await expect(first).toContainText('Desktop de casa')
  await expect(first.locator('[data-copy="devops@203.0.113.20"]')).toBeVisible()
  // O fim da primeira tela é o topo da barra de baixo.
  const floor = (await page.getByRole('navigation', { name: 'Seções' }).filter({ visible: true }).boundingBox())!.y
  const need = (await first.boundingBox())!, strip = (await home(page).boundingBox())!
  expect(strip.y + strip.height).toBeLessThan(need.y)
  expect(need.y + need.height).toBeLessThanOrEqual(floor)
  await expect(home(page).getByRole('heading', { name: 'Desktop de casa' })).toBeInViewport()
})

test('em tela estreita, uma máquina por vez nas abas, e a última escolhida volta; em tela larga, todas no topo, em grade, e o trabalho lado a lado', async ({ page, isMobile }) => {
  await login(page)
  const tabs = page.getByRole('main').getByRole('group', { name: 'Máquinas' }), vps = page.getByRole('article', { name: 'VPS de produção', exact: true })
  if (!isMobile) {
    await expect(tabs).toBeHidden()
    await page.setViewportSize({ width: 1440, height: 900 })
    // O cartão é baixo mesmo com aviso, custo e a linha de núcleos e GB sob as medidas, e o de quem não é medida é menor ainda. Os quatro ficam acima do que espera a pessoa.
    for (const strip of await page.locator('[data-machine]').all()) expect((await strip.boundingBox())!.height).toBeLessThan(250)
    expect((await page.locator('[data-machine=termux]').boundingBox())!.height).toBeLessThan(140)
    const last = (await page.locator('[data-machine]').last().boundingBox())!
    expect(last.y + last.height).toBeLessThan((await page.getByRole('region', { name: 'Espera você' }).boundingBox())!.y)
    const [one, two] = [(await work(page).boundingBox())!, (await work(page, 'VPS de produção').boundingBox())!]
    expect(two.x).toBeGreaterThan(one.x + one.width - 1)
    expect(Math.abs(one.y - two.y)).toBeLessThan(2)
    return
  }
  await expect(vps).toBeHidden()
  await tabs.getByRole('button', { name: /VPS de produção/ }).click()
  await expect(vps).toBeVisible()
  await expect(home(page)).toBeHidden()
  await go(page, '#/projetos'); await go(page, '#/')
  await expect(vps).toBeVisible()
})

test('as máquinas em grade: duas por linha em 1360 px, as quatro em 1920, uma só na largura toda; os atalhos vêm à esquerda das medidas, ou por cima no celular', async ({ page, isMobile }) => {
  await login(page)
  const box = async (id: string) => (await page.locator('[data-machine=' + id + ']').boundingBox())!
  const start = (await home(page).getByRole('button', { name: 'Sessão', exact: true }).boundingBox())!, load = (await home(page).locator('[data-measure=load]').boundingBox())!, ram = (await home(page).locator('[data-measure=ram]').boundingBox())!, swap = (await home(page).locator('[data-measure=swap]').boundingBox())!
  // Três medidas por linha: a RAM fecha a primeira, a Swap abre a segunda.
  expect(Math.abs(ram.y - load.y)).toBeLessThan(2)
  expect(swap.y).toBeGreaterThan(load.y + load.height - 1)
  expect(Math.abs(swap.x - load.x)).toBeLessThan(2)
  if (isMobile) {
    expect(start.y + start.height).toBeLessThanOrEqual(load.y)
    expect(Math.min(start.width, start.height)).toBeGreaterThanOrEqual(44)
    return
  }
  expect(start.x + start.width).toBeLessThan(load.x)
  const [casa, vps, notebook] = [await box('casa'), await box('vps'), await box('notebook')]
  expect(Math.abs(casa.y - vps.y)).toBeLessThan(2)
  expect(vps.x).toBeGreaterThan(casa.x + casa.width - 1)
  expect(notebook.y).toBeGreaterThan(casa.y + casa.height - 1)
  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect.poll(async () => Math.abs((await box('termux')).y - (await box('casa')).y)).toBeLessThan(2)
  // Filtrada, a única máquina ocupa a linha, com as seis medidas lado a lado.
  await page.getByRole('button', { name: 'Máquina: todas' }).filter({ visible: true }).click()
  await page.getByRole('menuitemcheckbox', { name: /Desktop de casa/ }).or(page.getByRole('menuitem', { name: /Desktop de casa/ })).first().click()
  await expect(page.locator('[data-machine]')).toHaveCount(1)
  expect((await box('casa')).width).toBeGreaterThan(1200)
  await expect.poll(async () => Math.abs((await home(page).locator('[data-measure=net]').boundingBox())!.y - (await home(page).locator('[data-measure=load]').boundingBox())!.y)).toBeLessThan(2)
})

test('do Painel se vai direto à Lista, ao Kanban e ao Escritório', async ({ page, isMobile }) => {
  await login(page)
  // No celular são botões da barra de baixo, e o Painel não os repete.
  const views = page.getByRole('navigation', { name: isMobile ? 'Seções' : 'Ver sessões em' }).filter({ visible: true })
  if (isMobile) await expect(page.getByRole('navigation', { name: 'Ver sessões em' })).toHaveCount(0)
  else await expect(views.getByRole('link')).toHaveText(['Lista', 'Kanban', 'Escritório'])
  await expect(views.locator('[aria-current]')).toHaveCount(isMobile ? 1 : 0)
  for (const [name, path] of [[isMobile ? 'Sessões' : 'Lista', '/sessoes'], ['Kanban', '/kanban'], ['Escritório', '/escritorio']] as const) {
    await views.getByRole('link', { name }).click()
    await expect(page).toHaveURL(new RegExp('#' + path + '$'))
    await go(page, '#/')
  }
})

test('o bloco: seis medidas na ordem fixa, o que está no ar com endereço copiável, e os atalhos', async ({ page, isMobile, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await login(page)
  if (isMobile) await page.getByRole('main').getByRole('group', { name: 'Máquinas' }).getByRole('button', { name: /VPS de produção/ }).click()
  const vps = page.getByRole('article', { name: 'VPS de produção', exact: true })
  await expect(vps.locator('button[data-measure]')).toHaveCount(6)
  expect(await vps.locator('button[data-measure]').evaluateAll(list => list.map(item => item.getAttribute('data-measure')))).toEqual(['load', 'cpu', 'ram', 'swap', 'disk', 'net'])
  await expect(vps.locator('[data-measure=swap]')).toContainText('Sem swap')
  const live = work(page, 'VPS de produção').getByRole('region', { name: 'No ar' })
  await live.locator('[data-copy="https://loja.exemplo.com/"]').first().click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://loja.exemplo.com/')
  // O endereço da máquina também se copia, e é o usuário@IP, não o nome dela.
  await vps.getByRole('button', { name: /deploy.*203\.0\.113\.10/ }).first().click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('deploy@203.0.113.10')
  await expect(vps.getByRole('link', { name: 'Terminal' })).toHaveAttribute('href', '#/terminal/vps')
  await vps.getByRole('button', { name: 'Área de trabalho' }).click()
  await expect(page).toHaveURL(/#\/maquinas\/vps\/tela$/)
  await page.goBack()
  await vps.getByRole('button', { name: 'Sessão', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Nova sessão' })).toBeVisible()
})

test('a linha do projeto abre no lugar e fecha a outra; o nome abre o projeto ao lado', async ({ page }) => {
  await login(page)
  const projects = work(page).getByRole('region', { name: 'Projetos' })
  await projects.getByRole('button', { name: 'Ver medidas e serviços de lojamodelo' }).click()
  await expect(projects.getByText('Next.js 16')).toBeVisible()
  await expect(projects.getByRole('list', { name: 'Serviços de lojamodelo' })).toContainText('lojamodelo-db')
  await expect(page).toHaveURL(/#\/$/)
  await projects.getByRole('button', { name: 'Ver medidas e serviços de project-otg' }).click()
  await expect(projects.getByText('Next.js 16')).toHaveCount(0)
  await projects.getByRole('link', { name: 'project-otg', exact: true }).click()
  await expect(page).toHaveURL(/lado=projeto/)
})

test('quem não vê máquinas só vê o que está no ar: nem medida, nem endereço, nem atalho', async ({ page, isMobile }) => {
  await mock(page, 'me', { user: 'u-eva' })
  await login(page)
  if (isMobile && await page.getByRole('main').getByRole('group', { name: 'Máquinas' }).count()) await page.getByRole('main').getByRole('group', { name: 'Máquinas' }).getByRole('button', { name: /VPS/ }).click()
  await expect(page.getByRole('region', { name: 'No ar' }).filter({ visible: true })).toContainText('lojamodelo')
  const main = page.getByRole('main')
  await expect(main.locator('[data-machine] button[data-measure]')).toHaveCount(0)
  await expect(main.getByRole('button', { name: /^(Sessão|Pedir algo)/ })).toHaveCount(0)
  await expect(main.getByRole('link', { name: 'Terminal' })).toHaveCount(0)
  expect(await main.innerText()).not.toMatch(/203\.0\.113\.\d+/)
})

test('a máquina que cai mostra os últimos valores e desde quando, e volta sem recarregar', async ({ page }) => {
  await login(page)
  await expect(home(page).locator('button[data-measure]')).toHaveCount(6)
  await mock(page, 'online', { pc: 'casa', online: false })
  await expect(home(page)).toContainText(/Sem conexão\. Vista pela última vez (agora|há)/, { timeout: 15_000 })
  await expect(home(page)).toContainText(/Últimos valores, medidos .*: Carga .* de 12 núcleos/)
  await expect(home(page).locator('button[data-measure]')).toHaveCount(0)
  await mock(page, 'online', { pc: 'casa', online: true })
  await expect(home(page).locator('button[data-measure]')).toHaveCount(6, { timeout: 15_000 })
})

test('arquivo solto sobre o bloco abre "Pedir algo" naquela máquina, com ele anexado', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Arrastar é do mouse.')
  await login(page)
  const vps = page.getByRole('article', { name: 'VPS de produção', exact: true })
  await expect(vps.getByRole('button', { name: 'Pedir algo' })).toBeVisible()
  const data = await page.evaluateHandle(() => { const list = new DataTransfer(); list.items.add(new File(['oi'], 'erro.txt', { type: 'text/plain' })); return list })
  await vps.dispatchEvent('drop', { dataTransfer: data })
  const ask = page.getByRole('dialog', { name: 'Pedir algo' })
  await expect(ask.getByRole('listitem', { name: 'erro.txt' })).toBeVisible()
  await expect(ask).toContainText('VPS de produção')
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  // Colar em qualquer ponto do Painel faz o mesmo, sem escolher a máquina.
  await page.evaluate(() => { const list = new DataTransfer(); list.items.add(new File(['oi'], 'tela.png', { type: 'image/png' })); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: list, bubbles: true, cancelable: true })) })
  await expect(ask.getByRole('listitem', { name: 'tela.png' })).toBeVisible()
})

test('o Painel nos quatro idiomas: nada sobra em português e nada passa da largura', async ({ page }) => {
  // O idioma da conta vale mais que o do navegador: troca-se o que o servidor conta dela.
  let language: typeof LANGUAGES[number] = 'pt-BR'
  await page.route(/\/v1\/me$/, async route => { const response = await route.fetch(), json = await response.json() as { user?: { language: string } }; if (json.user) json.user.language = language; await route.fulfill({ response, json }) })
  const titles: Record<string, string> = {}
  for (language of LANGUAGES) {
    await page.goto('about:blank'); await page.context().clearCookies(); await page.goto('/#/')
    await page.locator('input[type=password]').fill(PASSWORD); await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    await expect(page.locator('main button[data-measure]').filter({ visible: true }).first()).toBeVisible()
    titles[language] = await page.locator('main h1').innerText()
    if (language !== 'pt-BR') expect(await page.locator('main').innerText(), language).not.toMatch(/Em andamento|No ar\b|Espera você|Terminou hoje|Conversas gerais|Área de trabalho|Vista pela última|vulneráve|Nenhum|Sem swap|contêiner/)
    expect(await sideways(page), language).toEqual([])
  }
  expect(new Set(Object.values(titles)).size).toBeGreaterThanOrEqual(3)
})

/** Contraste, alvos e rolagem de cada estado, nas cinco larguras e nos dois temas. */
const STATES: [name: string, hash: string, open?: (page: Page) => Promise<void>][] = [
  ['painel', '#/'],
  ['projeto aberto', '#/', async page => { await work(page).getByRole('button', { name: 'Ver medidas e serviços de lojamodelo' }).click() }],
  ['máquina sem conexão', '#/', async page => { await mock(page, 'online', { pc: 'casa', online: false }); await expect(home(page)).toContainText('Últimos valores', { timeout: 15_000 }) }],
]
test('sem achados de acessibilidade em 360, 390, 768, 1280 e 1440 px, no claro e no escuro', async ({ page, isMobile }) => {
  test.setTimeout(120_000)
  await page.addInitScript(install)
  await login(page)
  const found: string[] = []
  for (const [name, hash, open] of STATES) {
    // O Painel precisa sair da tela: as duas trocas de endereço juntas não o fecham, e o projeto aberto no estado de antes continuaria aberto.
    await go(page, '#/ajustes'); await expect(home(page)).toHaveCount(0); await go(page, hash)
    await expect(home(page).locator('button[data-measure]')).toHaveCount(6)
    await open?.(page)
    for (const width of isMobile ? [360, 390, 768] : [1280, 1440]) for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.evaluate(() => window.otgA11y.settled())
      const list: Finding[] = await page.evaluate(min => [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()], isMobile ? 44 : 24)
      found.push(...list.map(item => [name, width, colorScheme, item.rule, item.where, item.detail].join(' · ')))
    }
  }
  expect(found).toEqual([])
})
