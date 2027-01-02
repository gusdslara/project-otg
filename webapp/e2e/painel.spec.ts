import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { expect, login, mock, PASSWORD, sideways, test } from './helpers'

const LANGUAGES = ['pt-BR', 'es', 'en', 'fr'] as const
const go = (page: Page, hash: string) => page.evaluate(to => { location.hash = to }, hash)
/** O cartão da máquina, no topo; e o trabalho dela, mais abaixo. */
const home = (page: Page) => page.getByRole('article', { name: 'Desktop de casa', exact: true })
/** Deixa ligadas só as n primeiras das quatro máquinas do simulador. */
const ALL = ['casa', 'vps', 'notebook', 'termux']
const light = async (page: Page, n: number) => { for (const [index, pc] of ALL.entries()) await mock(page, 'online', { pc, online: index < n }) }
const work = (page: Page, name = 'Desktop de casa') => page.getByRole('region', { name, exact: true })

test('em 390 px, com 9 pedidos abertos e uma máquina ligada, ela vem no topo e o primeiro pedido cabe inteiro na primeira tela; com duas, a lista ainda começa nela', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'É da tela estreita.')
  await light(page, 1)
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
  await mock(page, 'online', { pc: 'vps', online: true })
  await expect(page.locator('[data-machine=vps] button[data-measure]')).toHaveCount(6, { timeout: 15_000 })
  const title = (await needs.getByRole('heading').first().boundingBox())!
  expect(title.y + title.height).toBeLessThanOrEqual(floor)
})

test('todas as ligadas no topo, sem abas, e o trabalho de cada uma abaixo; as desligadas ficam em Máquinas, a um toque', async ({ page, isMobile }) => {
  await login(page)
  const main = page.getByRole('main'), cards = main.locator('[data-machine]')
  await expect(cards).toHaveCount(3)
  await expect(main.getByRole('group', { name: 'Máquinas' })).toHaveCount(0)
  await expect(page.locator('[data-machine=termux]')).toHaveCount(0)
  for (const name of ['Desktop de casa', 'VPS de produção', 'Notebook']) { await expect(page.getByRole('article', { name, exact: true })).toBeVisible(); await expect(work(page, name)).toBeVisible() }
  // Lista, Kanban e Escritório estão na barra, e o filtro, no celular, em Máquinas: o Painel não os repete.
  await expect(main.getByRole('navigation', { name: 'Ver sessões em' })).toHaveCount(0)
  await expect(main.getByRole('button', { name: /^Máquina: / })).toHaveCount(0)
  if (!isMobile) {
    await page.setViewportSize({ width: 1440, height: 900 })
    // O cartão é baixo mesmo com aviso, custo e a linha de núcleos e GB sob as medidas, e todos ficam acima do que espera a pessoa.
    for (const strip of await cards.all()) expect((await strip.boundingBox())!.height).toBeLessThan(275)
    const [one, two] = [(await work(page).boundingBox())!, (await work(page, 'VPS de produção').boundingBox())!]
    expect(two.x).toBeGreaterThan(one.x + one.width - 1)
    expect(Math.abs(one.y - two.y)).toBeLessThan(2)
  }
  const last = (await cards.last().boundingBox())!
  expect(last.y + last.height).toBeLessThan((await page.getByRole('region', { name: 'Espera você' }).boundingBox())!.y)
  await main.getByRole('link', { name: '1 desligada' }).click()
  await expect(page).toHaveURL(/#\/maquinas$/)
  await expect(cards).toHaveCount(4)
  expect(await cards.evaluateAll(list => list.map(item => (item as HTMLElement).dataset.machine))).toEqual(['casa', 'vps', 'notebook', 'termux'])
  await expect(page.locator('[data-machine=termux]').getByRole('button', { name: 'Como reconectar' })).toBeVisible()
  await expect(main.getByRole('button', { name: 'Adicionar máquina' })).toBeVisible()
  await cards.getByRole('link', { name: 'VPS de produção' }).click()
  await expect(page).toHaveURL(/#\/maquinas\/vps$/)
  await expect(page.getByRole('button', { name: /, trocar de máquina$/ })).toBeVisible()
})

test('a grade segue a quantidade: no celular uma por linha, no tablet duas e a terceira na linha inteira; no computador três ou quatro lado a lado, e uma só na largura toda', async ({ page, isMobile }) => {
  await login(page)
  const boxes = () => page.locator('[data-machine]').evaluateAll(list => list.map(item => { const { x, y, width } = item.getBoundingClientRect(); return { x: Math.round(x), y: Math.round(y), width: Math.round(width) } }))
  /** Quantas em cada fileira, e se toda fileira vai de ponta a ponta. */
  const rows = async () => {
    const list = await boxes(), wide = await page.getByRole('region', { name: 'Máquinas', exact: true }).evaluate(node => Math.round(node.getBoundingClientRect().width))
    const lines = [...new Set(list.map(item => item.y))].map(y => list.filter(item => item.y === y))
    return { per: lines.map(line => line.length), whole: lines.every(line => Math.abs(line.at(-1)!.x + line.at(-1)!.width - line[0]!.x - wide) <= 2) }
  }
  const expected: [width: number, per: number[][]][] = isMobile ? [[360, [[1], [1, 1], [1, 1, 1], [1, 1, 1, 1]]], [430, [[1], [1, 1], [1, 1, 1], [1, 1, 1, 1]]], [768, [[1], [2], [2, 1], [2, 2]]]] : [[1360, [[1], [2], [3], [2, 2]]], [1920, [[1], [2], [3], [4]]]]
  for (const n of [1, 2, 3, 4]) {
    await light(page, n)
    await expect(page.locator('[data-machine]')).toHaveCount(n, { timeout: 15_000 })
    for (const [width, per] of expected) { await page.setViewportSize({ width, height: 900 }); await expect.poll(rows, n + ' em ' + width).toEqual({ per: per[n - 1], whole: true }) }
  }
  // As ações: numa linha só, na altura do nome e à direita dele, por cima das medidas, que ficam com a largura toda.
  await light(page, 2)
  await expect(page.locator('[data-machine]')).toHaveCount(2, { timeout: 15_000 })
  await page.setViewportSize({ width: isMobile ? 390 : 1360, height: 900 })
  const box = async (selector: string) => (await home(page).locator(selector).boundingBox())!
  const start = (await home(page).getByRole('button', { name: 'Sessão', exact: true }).boundingBox())!, load = await box('[data-measure=load]'), ram = await box('[data-measure=ram]')
  const title = (await home(page).getByRole('heading').boundingBox())!
  expect(start.x).toBeGreaterThanOrEqual(title.x + title.width - 1)
  expect(start.y).toBeLessThan(title.y + title.height)
  const actions = await home(page).locator('[data-actions] > *').filter({ visible: true }).evaluateAll(list => list.map(node => node.getBoundingClientRect()).map(({ y, width, height }) => ({ y, side: Math.min(width, height) })))
  expect(actions.length).toBeGreaterThanOrEqual(4)
  expect(new Set(actions.map(item => Math.round(item.y))).size).toBe(1)
  for (const item of actions) expect(item.side).toBeGreaterThanOrEqual(isMobile ? 44 : 32)
  expect(start.y + start.height).toBeLessThanOrEqual(load.y)
  // Três medidas por linha, com as barras na mesma altura.
  expect(Math.abs(ram.y - load.y)).toBeLessThan(2)
  if (isMobile) return
  // Filtrada, a única máquina ocupa a linha, com as seis medidas lado a lado.
  await page.getByRole('button', { name: 'Máquina: todas' }).filter({ visible: true }).click()
  await page.getByRole('menuitemcheckbox', { name: /Desktop de casa/ }).or(page.getByRole('menuitem', { name: /Desktop de casa/ })).first().click()
  await expect(page.locator('[data-machine]')).toHaveCount(1)
  await expect.poll(async () => Math.abs((await box('[data-measure=net]')).y - (await box('[data-measure=load]')).y)).toBeLessThan(2)
})

/** O que está cortado, com reticências ou saindo da caixa dentro dos cartões. O texto solto conta pelo que ele ocupa de fato, não pela caixa de quem o guarda. */
const clipped = (page: Page) => page.locator('[data-machine]').evaluateAll(cards => cards.flatMap(card => {
  const name = (card as HTMLElement).dataset.machine + ': ', frame = card.getBoundingClientRect(), found: string[] = []
  for (const node of card.querySelectorAll<HTMLElement>('*')) {
    if (!node.checkVisibility() || node.closest('.sr-only, svg')) continue
    const look = getComputedStyle(node), text = (node.textContent ?? '').trim().slice(0, 40)
    if (text && (look.overflowX !== 'visible' || look.overflowY !== 'visible') && (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1)) found.push(name + 'cortado: ' + text)
    // O endereço é o único que se encurta: fica numa linha só, e a dica e o copiar levam o inteiro.
    if (node.closest('[data-copy][title]')) { const lines = new Set([...node.querySelectorAll('span')].map(item => Math.round(item.getBoundingClientRect().top))); if (lines.size > 1) found.push(name + 'endereço em mais de uma linha: ' + text); continue }
    if (text && (look.textOverflow === 'ellipsis' || look.webkitLineClamp !== 'none')) found.push(name + 'pode ser cortado: ' + text)
    const box = node.getBoundingClientRect()
    if (box.width && (box.left < frame.left - 1 || box.right > frame.right + 1 || box.bottom > frame.bottom + 1)) found.push(name + 'fora da caixa: ' + (text || node.tagName))
    for (const child of node.childNodes) {
      if (child.nodeType !== Node.TEXT_NODE || !child.textContent!.trim()) continue
      const range = document.createRange(); range.selectNodeContents(child)
      const cell = node.closest('button, a')?.getBoundingClientRect() ?? frame
      for (const line of range.getClientRects()) if (line.left < cell.left - 1 || line.right > cell.right + 1) found.push(name + 'texto para fora: ' + child.textContent!.trim().slice(0, 40))
    }
  }
  return found
}))
test('nada é cortado nem sai do cartão, e o endereço fica numa linha, em 360, 390, 768, 1280 e 1920 px, com uma, duas, três e quatro máquinas, no Painel e em Máquinas', async ({ page }) => {
  test.setTimeout(120_000)
  // Nome comprido, IPv6 e a linha da volta: o pior caso que o cartão precisa aguentar.
  await page.route(/\/v1\/machines$/, async route => { const response = await route.fetch(), body = await response.json() as { items: { id: string; name: string; address?: string }[] }; for (const item of body.items) if (item.id === 'vps') { item.name = 'Servidor de produção da loja nova'; item.address = '2001:db8:85a3:1234:5678:8a2e:370:7334' } await route.fulfill({ response, json: body }) })
  await mock(page, 'always', { pc: 'vps', bootedAt: Date.now() - 20 * 60_000, change: { boot: { machineAt: Date.now() - 20 * 60_000, otgAt: Date.now() - 19 * 60_000, checkedAt: Date.now() - 18 * 60_000, units: { back: 6, total: 6, missing: [] }, sessions: 3 } } })
  await login(page)
  for (const n of [1, 2, 3, 4]) {
    await light(page, n)
    for (const hash of ['#/', '#/maquinas']) {
      await go(page, hash)
      await expect(page.locator('[data-machine]')).toHaveCount(hash === '#/' ? n : 4, { timeout: 15_000 })
      await expect(page.locator('[data-machine] [data-measure]')).toHaveCount(Math.min(n, 2) * 6, { timeout: 15_000 })
      if (n > 1) await expect(page.locator('[data-machine=vps] [data-return]')).toBeVisible()
      for (const width of [360, 390, 768, 1280, 1920]) {
        await page.setViewportSize({ width, height: 900 })
        const at = hash + ' com ' + n + ' em ' + width
        await expect.poll(() => clipped(page), at).toEqual([])
        expect(await sideways(page), at).toEqual([])
      }
    }
  }
  // Parada pelo provedor: a linha dele e o botão de ligar também cabem no cartão estreito.
  await mock(page, 'energia', { pc: 'casa', scene: 'parada' })
  await go(page, '#/maquinas')
  await expect(home(page).getByRole('button', { name: 'Ligar a máquina' })).toBeVisible({ timeout: 15_000 })
  for (const width of [360, 390, 768, 1280, 1440]) { await page.setViewportSize({ width, height: 900 }); await expect.poll(() => clipped(page), 'parada em ' + width).toEqual([]) }
})

test('o bloco: seis medidas na ordem fixa, o que está no ar com endereço copiável, e os atalhos', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await login(page)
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
  // No cartão estreito a área de trabalho fica no menu, com as outras ações da máquina.
  await expect(vps.getByRole('link', { name: 'Área de trabalho' })).toBeHidden()
  await vps.getByRole('button', { name: 'Ações de VPS de produção' }).click()
  await page.getByRole('menuitem', { name: 'Área de trabalho' }).click()
  await expect(page).toHaveURL(/#\/maquinas\/vps\/tela$/)
  await page.goBack()
  await vps.getByRole('button', { name: 'Sessão', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Nova sessão' })).toBeVisible()
})

test('copiar o endereço não muda a medida de nada no cartão: o ícone vira o de certo, o texto pisca e o leitor de tela ouve', async ({ page, context, isMobile }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await login(page)
  const card = page.locator('[data-machine=casa]'), copy = card.locator('[data-copy]')
  await expect(card.locator('[data-measure]')).toHaveCount(6)
  /** Caixa de tudo o que está no cabeçalho do cartão, mais quantas linhas o endereço ocupa. Só ele: as medidas mudam sozinhas. */
  const shape = () => copy.evaluate(node => {
    const round = (item: Element) => { const { x, y, width, height } = item.getBoundingClientRect(); return [x, y, width, height].map(value => Math.round(value * 10) / 10).join(' ') }
    return { boxes: [...node.closest('article')!.firstElementChild!.querySelectorAll('*:not(.sr-only):not(path, rect, line, polyline)')].map(round), lines: Math.round(node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight)) }
  })
  for (const width of isMobile ? [360, 390, 768] : [1280, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(copy).not.toHaveAttribute('data-copied')
    const before = await shape()
    await copy.click()
    await expect(copy).toHaveAttribute('data-copied', 'true')
    const after = await copy.evaluate(node => node.getAnimations().map(item => (item as CSSAnimation).animationName))
    expect(await shape(), 'em ' + width).toEqual(before)
    expect(after, 'pisca em ' + width).toEqual(['copied'])
    expect(before.lines).toBe(1)
    await expect(card.locator('[aria-live=polite]')).toHaveText('Copiado')
    // Volta a ser o ícone de copiar, de novo sem mexer em nada.
    await expect(copy).not.toHaveAttribute('data-copied')
    expect(await shape(), 'depois, em ' + width).toEqual(before)
  }
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('devops@203.0.113.20')
})

test('na página da máquina as ações ficam numa linha só, com o nome escrito: na altura do nome no computador e uma fileira embaixo no celular, nos quatro idiomas', async ({ page, isMobile }) => {
  let language: typeof LANGUAGES[number] = 'pt-BR'
  await page.route(/\/v1\/me$/, async route => { const response = await route.fetch(), json = await response.json() as { user?: { language: string } }; if (json.user) json.user.language = language; await route.fulfill({ response, json }) })
  for (language of LANGUAGES) {
    await page.goto('about:blank'); await page.context().clearCookies(); await page.goto('/#/maquinas/vps')
    await page.locator('input[type=password]').fill(PASSWORD); await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    const actions = page.locator('main header [data-actions]').first()
    await expect(actions.locator('> *')).toHaveCount(4)
    for (const width of isMobile ? [360, 390, 768] : [1280, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      const at = language + ' em ' + width
      const boxes = await actions.locator('> *').evaluateAll(list => list.map(node => ({ y: Math.round(node.getBoundingClientRect().y), out: node.scrollWidth > node.clientWidth + 1 })))
      expect(boxes, at).toHaveLength(4)
      expect(new Set(boxes.map(item => item.y)).size, at).toBe(1)
      expect(boxes.filter(item => item.out), at).toEqual([])
      const row = (await actions.boundingBox())!, copy = (await page.locator('main header [data-copy]').first().boundingBox())!
      // As ações nunca espremem o endereço.
      expect(await page.locator('main header [data-copy] span').evaluateAll(list => list.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.textContent)), at).toEqual([])
      if (isMobile) expect(row.y, at).toBeGreaterThanOrEqual(copy.y + copy.height - 1)
      else expect(row.y + row.height, at).toBeLessThanOrEqual(copy.y + 1)
      expect(await sideways(page), at).toEqual([])
    }
  }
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

test('quem não vê máquinas só vê o que está no ar: nem medida, nem endereço, nem atalho', async ({ page }) => {
  await mock(page, 'me', { user: 'u-eva' })
  await login(page)
  await expect(page.getByRole('region', { name: 'No ar' }).filter({ visible: true })).toContainText('lojamodelo')
  const main = page.getByRole('main')
  await expect(main.locator('[data-machine] button[data-measure]')).toHaveCount(0)
  await expect(main.getByRole('button', { name: /^(Sessão|Pedir algo)/ })).toHaveCount(0)
  await expect(main.getByRole('link', { name: 'Terminal' })).toHaveCount(0)
  expect(await main.innerText()).not.toMatch(/203\.0\.113\.\d+/)
})

test('a máquina que cai sai do Painel e deixa o aviso; em Máquinas estão os últimos valores e desde quando, e ela volta sem recarregar', async ({ page }) => {
  await login(page)
  await expect(home(page).locator('button[data-measure]')).toHaveCount(6)
  await mock(page, 'online', { pc: 'casa', online: false })
  await expect(home(page)).toHaveCount(0, { timeout: 15_000 })
  const off = page.getByRole('main').getByRole('link', { name: /desligadas/ })
  await expect(off.getByRole('img', { name: 'Atenção em Desktop de casa' })).toBeVisible()
  await off.click()
  await expect(home(page)).toContainText(/Sem conexão\. Vista pela última vez (agora|há)/)
  await expect(home(page)).toContainText(/Últimos valores, medidos .*: Carga .* de 12 núcleos/)
  await expect(home(page).locator('button[data-measure]')).toHaveCount(0)
  await mock(page, 'online', { pc: 'casa', online: true })
  await expect(home(page).locator('button[data-measure]')).toHaveCount(6, { timeout: 15_000 })
  await go(page, '#/')
  await expect(home(page).locator('button[data-measure]')).toHaveCount(6)
})

test('com todas desligadas, o Painel diz isso e leva a Máquinas', async ({ page }) => {
  await light(page, 0)
  await login(page)
  await expect(page.getByText('Nenhuma máquina ligada agora')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[data-machine]')).toHaveCount(0)
  await page.getByRole('link', { name: 'Ver as máquinas' }).click()
  await expect(page.locator('[data-machine]')).toHaveCount(4)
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
  ['todas as máquinas', '#/maquinas'],
  ['máquina sem conexão', '#/maquinas', async page => { await mock(page, 'online', { pc: 'casa', online: false }); await expect(home(page)).toContainText('Últimos valores', { timeout: 15_000 }) }],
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

test('o Painel resume os projetos: o que está no ar e o que não está, cada um com o endereço, e o botão leva à lista inteira', async ({ page, isMobile }) => {
  await login(page)
  const summary = page.getByRole('region', { name: 'Resumo dos projetos' })
  await expect(summary.locator('[data-counts]')).toHaveText(/1 fora do ar.*3 no ar/)
  const rows = summary.locator('[data-part=air] [data-project]')
  // O que caiu vem primeiro.
  await expect(rows.first()).toContainText(/precos.*fora do ar.*precos\.exemplo\.com/)
  await expect(rows.filter({ hasText: 'project-otg' })).toContainText(/no ar.*otg\.exemplo\.com\.br.*conferido/)
  await expect(rows.filter({ hasText: 'project-otg' }).getByRole('link', { name: /Abrir project-otg$/ })).toHaveAttribute('href', 'https://otg.exemplo.com.br/')
  const strip = page.getByRole('navigation', { name: 'Resumo da Home' })
  if (isMobile) await expect(strip).toBeHidden()
  else await expect(strip.getByRole('link', { name: /Em produção/ })).toContainText('1 fora do ar')
  await summary.getByRole('link', { name: 'Ver todos os projetos' }).click()
  await expect(page).toHaveURL(/#\/projetos$/)
  await expect(page.locator('[data-group=air]')).toBeVisible()
})
