import type { Page } from '@playwright/test'
import { expect, login, mock, test } from './helpers'

// A casca: o menu em toda largura, tema e idioma, a troca de idioma sem recarregar, o painel lateral por endereço e os atalhos.
const WIDTHS = [360, 390, 768, 1280, 1440]
const LANGUAGES = [['pt-BR', 'Português', 'Ajustes', 'Máquinas'], ['es', 'Español', 'Ajustes', 'Máquinas'], ['en', 'English', 'Settings', 'Machines'], ['fr', 'Français', 'Réglages', 'Machines']] as const
const SECTIONS = 'nav:has(a[href="#/kanban"]):has(a[href="#/sessoes"]):not(main *)'
const account = (page: Page) => page.getByRole('button', { name: /^(Conta|Cuenta|Account|Compte|Mais opções|Más opciones|More options|Plus d'options)/ }).filter({ visible: true }).first()

/** O texto que, dentro de um elemento, passa da caixa dele, sai da tela ou aparece cortado com reticências. */
const clipped = (page: Page, selector: string) => page.locator(selector).filter({ visible: true }).evaluateAll(roots => roots.flatMap(root => {
  const frame = root.getBoundingClientRect()
  return [...root.querySelectorAll<HTMLElement>('a, button, span, [role=menuitem], [role=menuitemcheckbox]')].filter(node => node.checkVisibility() && !node.closest('.sr-only')).flatMap(node => {
    const box = node.getBoundingClientRect(), text = (node.textContent ?? '').trim().slice(0, 40)
    if (!text || box.width < 2) return []
    if (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX !== 'visible') return ['cortado: ' + text]
    return box.left < frame.left - 1 || box.right > frame.right + 1 || box.right > innerWidth + 1 ? ['fora da caixa: ' + text] : []
  })
}))

test('o menu cabe de 360 a 1440 px sem cortar, no claro e no escuro, nos quatro idiomas, e a troca não recarrega a página', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page, '#/ajustes')
  await page.evaluate(() => { Object.assign(window, { mesma: true }) })
  for (const [language, name, settings, machines] of LANGUAGES) {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.evaluate(() => { location.hash = '#/ajustes' })
    await page.locator('select:has(option[value="fr"])').selectOption({ label: name })
    await expect(page.locator(SECTIONS).filter({ visible: true }).getByRole('link', { name: machines })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    await page.evaluate(() => { location.hash = '#/' })
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      for (const width of WIDTHS) {
        const at = [language, colorScheme, width].join(' ')
        await page.setViewportSize({ width, height: 800 })
        await expect(page.locator(SECTIONS).filter({ visible: true })).toHaveCount(1)
        expect(await clipped(page, SECTIONS), 'menu, ' + at).toEqual([])
        if (width >= 1024) expect(await clipped(page, 'aside div:has(> button kbd)'), 'busca e nova, ' + at).toEqual([])
        // O menu da conta (Ajustes, idioma, tema, sair) abre inteiro dentro da tela.
        await account(page).click()
        const menu = page.getByRole('menu')
        await expect(menu.getByRole('menuitem', { name: settings, exact: true })).toBeVisible()
        // O menu nasce fora da tela e só depois de medido vai para o lugar.
        await expect.poll(() => menu.evaluate(node => { const box = node.getBoundingClientRect(); return { esquerda: box.left >= 0, direita: box.right <= innerWidth, topo: box.top >= 0, base: box.bottom <= innerHeight, inteiro: node.scrollHeight <= node.clientHeight + 1 } }), 'conta, ' + at).toEqual({ esquerda: true, direita: true, topo: true, base: true, inteiro: true })
        expect(await clipped(page, '[role=menu]'), 'conta, ' + at).toEqual([])
        await page.keyboard.press('Escape')
        await expect(menu).toHaveCount(0)
      }
    }
  }
  expect(await page.evaluate(() => (window as unknown as { mesma?: boolean }).mesma), 'a página é a mesma do começo').toBe(true)
  // O idioma é da conta: vai para o relay, que o usa nos avisos e no relógio.
  expect((await mock(page, 'log')).items!.filter(item => item.method === 'PATCH' && item.path.endsWith('/v1/me')).map(item => item.body).slice(-3)).toEqual([{ language: 'es' }, { language: 'en' }, { language: 'fr' }])
})

test('o painel lateral abre pelo endereço, fecha com Esc e com o voltar, e devolve o foco', async ({ page, isMobile }) => {
  await login(page, '#/maquinas/vps')
  const sheet = page.locator('[data-sheet]')
  const memory = page.getByRole('main').getByRole('button', { name: /^RAM: / }).filter({ visible: true }).first()
  await memory.click()
  await expect(page).toHaveURL(/lado=medida(:|%3A)vps(\/|%2F)ram/)
  await expect(sheet.getByRole('heading').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/#\/maquinas\/vps$/)
  await expect(memory).toBeFocused()
  await memory.click()
  await expect(sheet).toBeVisible()
  await page.goBack()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/#\/maquinas\/vps$/)
  // Quem chega pelo endereço (um link guardado, um aviso) vê o painel já aberto, e fechar mantém a tela.
  await page.goto('/#/maquinas/vps?lado=avisos:vps')
  await expect(sheet).toContainText('O ssh aceita senha.')
  await sheet.getByRole('button', { name: isMobile ? 'Voltar' : 'Fechar', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/#\/maquinas\/vps$/)
})

test('com o painel encaixado, abrir outro item troca o conteúdo, e um Esc ou um X fecha', async ({ page, isMobile }) => {
  test.skip(isMobile, 'No celular o painel cobre a lista: não dá para tocar em outro item.')
  await login(page, '#/')
  const sheet = page.locator('[data-sheet]')
  for (const [hash, title, first, second] of [['#/projetos', 'Projetos', 'lojamodelo', 'project-otg'], ['#/maquinas/vps?aba=ferramentas', 'VPS de produção', 'Claude Code', 'Codex'], ['#/ajustes/usuarios', 'Ajustes', 'Ana Souza', 'Caio Reis']] as const) for (const how of ['Escape', 'X'] as const) {
    await page.evaluate(to => { location.hash = to }, hash)
    // A página anterior fica na tela enquanto a nova carrega, e o Painel tem links com os mesmos nomes.
    await expect(page.getByRole('heading', { level: 1 })).toContainText(title)
    const item = (name: string) => page.getByRole('main').getByRole('link', { name, exact: true }).first()
    await item(first).click()
    await expect(sheet.getByRole('heading', { level: 2 }), hash).toHaveText(first)
    await item(second).click()
    await expect(sheet.getByRole('heading', { level: 2 }), hash).toHaveText(second)
    if (how === 'X') await sheet.getByRole('button', { name: 'Fechar', exact: true }).click(); else await page.keyboard.press('Escape')
    await expect(sheet, hash).toHaveCount(0)
    expect(page.url().endsWith(hash), page.url()).toBe(true)
    await expect(item(second)).toBeFocused()
  }
})

test('em 360 e 390 px o endereço da máquina e "Pedir algo" aparecem inteiros, nos quatro idiomas', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'É da tela estreita.')
  await login(page, '#/ajustes')
  const ASK = { 'pt-BR': 'Pedir algo: instalar, verificar, configurar…', es: 'Pide algo: instalar, revisar, configurar…', en: 'Ask for something: install, check, set up…', fr: 'Demandez : installer, vérifier, configurer…' }
  for (const [language, name] of LANGUAGES) {
    await page.evaluate(() => { location.hash = '#/ajustes' })
    await page.locator('select:has(option[value="fr"])').selectOption({ label: name })
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    for (const width of [360, 390]) {
      const at = language + ' ' + width
      await page.setViewportSize({ width, height: 760 })
      await page.evaluate(() => { location.hash = '#/' })
      const ask = page.getByRole('main').getByRole('button', { name: ASK[language], exact: true })
      await expect(ask, at).toBeVisible()
      expect(await ask.evaluate(node => [node, ...node.querySelectorAll('span')].filter(item => item.scrollWidth > item.clientWidth + 1).map(item => item.textContent)), at).toEqual([])
      for (const [pc, address] of [['vps', 'deploy@203.0.113.10'], ['casa', 'devops@203.0.113.20']] as const) {
        await page.evaluate(to => { location.hash = to }, '#/maquinas/' + pc)
        await expect(page.locator('main header [data-copy="' + address + '"]'), at).toBeVisible()
        expect(await clipped(page, 'main header div:has(> [data-copy="' + address + '"])'), at).toEqual([])
      }
    }
  }
})

test('ocultar endereços vale em todas as telas, e copiar ainda leva o endereço', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await login(page, '#/ajustes')
  await page.getByRole('switch', { name: /^Ocultar endereços/ }).click()
  for (const hash of ['#/', '#/sessoes', '#/projetos', '#/maquinas/vps', '#/maquinas/vps?aba=ajustes', '#/ajustes/maquinas', '#/s/casa/s-relay', '#/terminal/casa', '#/maquinas/vps?lado=medida:vps/ram']) {
    await page.evaluate(to => { location.hash = to }, hash)
    await expect(page.locator('[data-copy]').filter({ visible: true }).filter({ hasText: '•••' }).first(), hash).toBeVisible()
    expect(await page.locator('body').innerText(), hash).not.toMatch(/203\.0\.113\.(10|20)\b/)
  }
  await page.locator('[data-sheet] [data-copy="deploy@203.0.113.10"]').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('deploy@203.0.113.10')
})

test('atalhos: N, / e ? funcionam fora de um campo e podem ser desligados', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Atalho é de teclado.')
  await login(page, '#/sessoes')
  const search = page.getByRole('searchbox', { name: 'Buscar sessão ou projeto' })
  await expect(search).toBeVisible()
  await page.keyboard.press('/')
  await expect(search).toBeFocused()
  // Dentro do campo a letra é só uma letra.
  await page.keyboard.type('n?')
  await expect(search).toHaveValue('n?')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await search.fill(''); await search.blur()
  await page.keyboard.press('n')
  await expect(page.getByRole('dialog', { name: 'Nova sessão' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+?')
  await expect(page.getByRole('dialog', { name: 'Atalhos do teclado' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.evaluate(() => { location.hash = '#/ajustes' })
  await page.getByRole('switch', { name: /^Atalhos de uma letra/ }).click()
  await page.locator('main').focus()
  await page.keyboard.press('n')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog', { name: 'Buscar e executar' })).toBeVisible()
})

test('no celular o topo não sai do lugar: Nova sessão no canto, e à esquerda o que a página tem a dizer', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'No computador a barra lateral já tem Nova sempre à vista.')
  await login(page, '#/sessoes')
  const top = page.locator('main > header'), start = page.getByRole('button', { name: 'Nova', exact: true })
  const heights = new Set<number>()
  for (const [hash, title, said] of [['#/sessoes', 'Sessões', /conversas/], ['#/kanban', 'Kanban', /precisam de você/], ['#/escritorio', 'Agentes', /esperam você/], ['#/projetos', 'Projetos', /projetos em/], ['#/maquinas/vps', 'VPS de produção', /conectada/], ['#/', 'Painel', /3 de 4 conectadas/]] as const) {
    await page.evaluate(to => { location.hash = to }, hash)
    await expect(top.getByRole('heading', { level: 1 }), hash).toContainText(title)
    await expect(top, hash).toContainText(said)
    await expect(page.getByRole('heading', { level: 1 }), hash).toHaveCount(1)
    // Rolar até o fim não o leva embora, e nada fica por cima dele.
    await page.locator('#conteudo .overflow-y-auto').first().evaluate(node => { node.scrollTop = node.scrollHeight })
    await expect(start, hash).toHaveCount(1)
    const place = await start.evaluate(node => { const box = node.getBoundingClientRect(); return { right: innerWidth - box.right, top: box.top, size: Math.min(box.width, box.height), free: node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) } })
    expect(place.free, hash).toBe(true); expect(place.right, hash).toBeLessThanOrEqual(12); expect(place.top, hash).toBeLessThan(20); expect(place.size, hash).toBeGreaterThanOrEqual(44)
    heights.add(Math.round((await top.boundingBox())!.height))
  }
  expect([...heights], 'o topo tem a mesma altura em todas').toHaveLength(1)
  // A conversa, o terminal e a área de trabalho têm o próprio topo, com a máquina, e o mesmo botão no mesmo canto.
  for (const [hash, said] of [['#/terminal/casa', 'Terminal'], ['#/maquinas/casa/tela', 'Área de trabalho'], ['#/s/casa/s-relay', 'project-otg']] as const) {
    await page.evaluate(to => { location.hash = to }, hash)
    const own = page.getByRole('main').locator('header').first()
    await expect(own, hash).toContainText(said)
    await expect(own, hash).toContainText('Desktop de casa')
    await expect(start, hash).toHaveCount(1)
    expect(await start.evaluate(node => innerWidth - node.getBoundingClientRect().right), hash).toBeLessThanOrEqual(12)
  }
  await start.click()
  await expect(page.getByRole('dialog', { name: 'Nova sessão' })).toBeVisible()
})
