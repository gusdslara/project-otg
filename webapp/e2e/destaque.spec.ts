import type { Page, Request } from '@playwright/test'
import { install } from './a11y/measure'
import { expect, login, mock, test } from './helpers'

/**
 * O destaque do tutorial: todos os botões principais de uma tela de uma vez, sobre dados de exemplo.
 * O que cada tela tem de mostrar está aqui, escrito à mão: um alvo que sumir da tela derruba o teste.
 * wide: os alvos da tela larga, todos à vista juntos. list: os itens da lista do celular (390 x 844); com a lista recolhida, todos eles ficam
 * à vista juntos. Com a lista aberta, o que não cabe diz isso no item dele e a tela rola até lá.
 */
const SCREENS = [
  { id: 'painel', title: 'Home', wide: ['acao.session', 'acao.ask', 'acao.terminal', 'medidas', 'painel.espera', 'painel.projetos', 'busca', 'nova', 'menu.home'], list: 9 },
  { id: 'sessoes', title: 'Sessões', wide: ['sessoes.nova', 'sessoes.busca', 'sessoes.filtros', 'sessoes.grupo', 'sessoes.lista', 'nova', 'menu.sessoes'], list: 6 },
  { id: 'kanban', title: 'Kanban', wide: ['kanban.novo', 'kanban.coluna', 'kanban.coluna.waiting', 'kanban.card', 'kanban.ajustes', 'menu.kanban'], list: 5 },
  { id: 'maquinas', title: 'Máquinas', wide: ['maquinas.adicionar', 'maquina.abrir', 'acao.session', 'acao.terminal', 'medidas', 'maquina.aviso', 'menu.maquinas'], list: 7 },
  { id: 'projetos', title: 'Projetos', wide: ['projetos.adicionar', 'projetos.busca', 'projetos.grupo', 'projetos.abrir', 'projetos.sessao', 'projetos.medidas', 'menu.projetos'], list: 6 },
] as const
const WORDS = {
  'pt-BR': { open: 'Conhecer as telas', next: /^(Entendi, próxima tela|Entendi, concluir)$/, example: 'Dados de exemplo', away: 'Fora da vista' },
  en: { open: 'Tour the screens', next: /^(Got it, next screen|Got it, finish)$/, example: 'Example data', away: 'Out of view' },
  es: { open: 'Conocer las pantallas', next: /^(Entendido, siguiente pantalla|Entendido, terminar)$/, example: 'Datos de ejemplo', away: 'Fuera de la vista' },
  fr: { open: 'Découvrir les écrans', next: /^(Compris, écran suivant|Compris, terminer)$/, example: "Données d'exemple", away: 'Hors de vue' },
} as const
type Language = keyof typeof WORDS
const EXAMPLE = 'Bearer exemplo-do-tutorial'

interface Rect { name: string; x: number; y: number; w: number; h: number }
interface Drawn { compact: boolean; view: { w: number; h: number }; holes: Rect[]; notes: Rect[]; head?: Rect; sheet?: Rect; badges: string[]; inert: boolean }
const spot = (page: Page, id?: string) => page.locator(id ? `[data-spotlight="${id}"][data-ready]` : '[data-spotlight]')
/** O que o destaque desenhou, em pixels da janela. */
const drawn = (page: Page) => page.evaluate((): Drawn => {
  const rect = (name: string) => (node: Element): Rect => { const box = node.getBoundingClientRect(); return { name: node.getAttribute(name) ?? name, x: box.left, y: box.top, w: box.width, h: box.height } }
  const all = (selector: string, name: string) => [...document.querySelectorAll(selector)].filter(node => node.getClientRects().length > 0).map(rect(name))
  const layer = document.querySelector('[data-spotlight]')!
  return { compact: layer.hasAttribute('data-compact'), view: { w: innerWidth, h: innerHeight }, holes: all('[data-hole]', 'data-hole'), notes: all('[data-note]', 'data-note'), head: all('[data-head]', 'data-head')[0], sheet: all('[data-sheet]', 'data-sheet')[0],
    badges: [...document.querySelectorAll('[data-hole] > span')].map(node => node.textContent ?? ''), inert: document.getElementById('root')!.inert }
})
/** O destaque mede a tela de novo a cada mudança: lê quando duas leituras seguidas dão o mesmo. */
async function settled(page: Page): Promise<Drawn> {
  let last = ''
  await expect.poll(async () => { const now = JSON.stringify(await drawn(page)), same = now === last; last = now; if (!same) await page.waitForTimeout(300); return same }, { timeout: 10_000 }).toBe(true)
  return JSON.parse(last) as Drawn
}
const over = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
const pairs = (items: Rect[], others: Rect[] = items) => items.flatMap((a, index) => others.filter((b, at) => (others !== items || at > index) && over(a, b) > 1).map(b => a.name + ' sobre ' + b.name))
const inside = (items: Rect[], view: { w: number; h: number }, bottom = view.h) => items.filter(item => item.x < 0 || item.y < 0 || item.x + item.w > view.w + 0.5 || item.y + item.h > bottom + 0.5).map(item => item.name)

/** Anota tudo o que sai da página para o servidor enquanto o teste roda. */
function watch(page: Page) {
  const sent: Request[] = []
  page.on('request', request => { if (/\/v1\//.test(request.url())) sent.push(request) })
  return {
    writes: () => sent.filter(request => request.method() !== 'GET').map(request => request.method() + ' ' + new URL(request.url()).pathname),
    /** Pedidos que levaram a credencial de exemplo para fora da página: nunca pode haver um. */
    leaked: () => sent.filter(request => request.headers()['authorization'] === EXAMPLE).map(request => request.url()),
    clear: () => { sent.length = 0 },
  }
}
const speak = (page: Page, language: Language) => language === 'pt-BR' ? Promise.resolve() : page.route(/\/v1\/me$/, async route => { const response = await route.fetch(), json = await response.json() as { user?: { language: string } }; if (json.user) json.user.language = language; await route.fulfill({ response, json }) })
async function open(page: Page, language: Language = 'pt-BR') {
  await speak(page, language)
  await login(page, '#/tutorial')
  await page.getByRole('button', { name: WORDS[language].open }).click()
  await expect(spot(page, 'painel')).toBeVisible()
}
/** Tela larga: cada alvo tem o recorte e a legenda dele, e nada cobre nada. */
function wide(state: Drawn, expected: readonly string[], what: string) {
  expect(state.compact, what).toBe(false)
  expect(state.holes.map(hole => hole.name), what + ': alvos à vista juntos').toEqual(expected)
  expect(state.notes.map(note => note.name), what + ': uma legenda por alvo').toEqual(expected)
  expect(inside([...state.holes, ...state.notes, state.head!], state.view), what + ': fora da janela').toEqual([])
  expect(pairs(state.notes), what + ': legenda sobre legenda').toEqual([])
  expect(pairs(state.notes, state.holes), what + ': legenda sobre alvo').toEqual([])
  expect(pairs([state.head!], [...state.holes, ...state.notes]), what + ': cabeçalho sobre alvo ou legenda').toEqual([])
  expect(pairs(state.holes), what + ': recorte sobre recorte').toEqual([])
}
/** Celular e tela baixa: os alvos à vista têm número, ficam acima da folha, e a lista tem todos, em ordem. */
function narrow(state: Drawn, count: number, what: string) {
  expect(state.compact, what).toBe(true)
  expect(state.notes, what + ': itens da lista').toHaveLength(count)
  expect(state.holes.length, what + ': alvos à vista').toBeGreaterThanOrEqual(2)
  expect(inside(state.holes, state.view, state.sheet!.y + 1), what + ': alvo atrás da folha ou fora da janela').toEqual([])
  expect(pairs(state.holes), what + ': recorte sobre recorte').toEqual([])
  // O número de cada alvo é o do item dele na lista.
  expect(state.badges, what + ': números').toEqual(state.holes.map(hole => String(state.notes.findIndex(note => note.name === hole.name) + 1)))
  expect(state.sheet!.y, what + ': a folha deixa a tela aparecer').toBeGreaterThan(state.view.h * 0.3)
}

for (const language of ['pt-BR', 'en', 'es', 'fr'] as const) test('o destaque mostra todos os botões de cada tela de uma vez, com exemplos, e nada é escrito: ' + language, async ({ page, isMobile }) => {
  test.setTimeout(90_000)
  const net = watch(page), words = WORDS[language], full = language === 'pt-BR'
  await page.addInitScript(() => { let shown = 0; const Real = window.Notification; (window as unknown as { otgShown(): number }).otgShown = () => shown; if (Real) window.Notification = new Proxy(Real, { construct(target, args: ConstructorParameters<typeof Notification>) { shown++; return new target(...args) } }) })
  await speak(page, language)
  await login(page, '#/')
  // A pessoa tem dados de verdade: eles não podem aparecer no destaque, nem os exemplos depois dele.
  if (full) await expect(page.getByRole('main').getByText('Desktop de casa').first()).toBeVisible()
  await page.goto('/#/tutorial')
  await expect(page.getByRole('button', { name: words.open })).toBeVisible()
  const before = await page.evaluate(() => JSON.stringify({ ...localStorage }))
  net.clear()
  await page.getByRole('button', { name: words.open }).click()

  for (const [index, screen] of SCREENS.entries()) {
    await expect(spot(page, screen.id)).toBeVisible()
    const layer = spot(page, screen.id)
    await expect(layer.locator('[data-example]')).toContainText(words.example)
    await expect(page.locator('#root')).toHaveAttribute('inert', '')
    const state = await settled(page), what = screen.id + ' ' + language
    if (isMobile) narrow(state, screen.list, what); else wide(state, screen.wide, what)
    if (full) {
      await expect(layer).toHaveAccessibleName(screen.title)
      await expect(layer).toContainText('Tela ' + (index + 1) + ' de ' + SCREENS.length)
      // Só exemplo na tela de trás: nada do que a pessoa tem de verdade.
      await expect(page.locator('#root').getByText(/de exemplo|-de-exemplo/).first()).toBeAttached()
      await expect(page.locator('#root').getByText(/Desktop de casa|lojamodelo|Notebook/)).toHaveCount(0)
      // O leitor de tela lê a lista na ordem dos números.
      const items = await layer.getByRole('list', { name: 'O que cada botão faz' }).getByRole('listitem').evaluateAll(list => list.map(item => item.querySelector('[data-note]')?.getAttribute('data-note') ?? item.getAttribute('data-note')))
      expect(items, what + ': ordem da lista').toEqual(state.notes.map(note => note.name))
    }
    if (isMobile) {
      // Recolher a lista deixa a tela quase inteira à vista, com os números.
      const fold = layer.locator('[aria-expanded]')
      await fold.click()
      await expect(fold).toHaveAttribute('aria-expanded', 'false')
      const open = await settled(page)
      expect(open.holes.map(hole => hole.name).sort(), what + ': com a lista recolhida, todos os alvos à vista juntos').toEqual(state.notes.map(note => note.name).sort())
      // O recorte de um item do menu não passa da barra: nada do que está atrás aparece por ele.
      const bar = await page.locator('nav:visible').last().boundingBox(), menu = open.holes.find(hole => hole.name.startsWith('menu.'))!
      // Máquinas e Projetos ficam no menu do topo; as outras, na barra de baixo.
      if (['painel', 'sessoes', 'kanban'].includes(screen.id)) { expect(menu.y, what + ': recorte do menu dentro da barra').toBeGreaterThanOrEqual(bar!.y - 0.5); expect(menu.y + menu.h, what + ': recorte do menu dentro da barra').toBeLessThanOrEqual(bar!.y + bar!.height + 0.5) }
      expect(inside(open.holes, open.view, open.sheet!.y + 1), what + ': recolhida, alvo atrás da folha').toEqual([])
      expect(pairs(open.holes), what + ': recolhida, recorte sobre recorte').toEqual([])
      await expect(layer.locator('[data-example]')).toBeVisible()
      await fold.click()
      await expect(layer.locator('[data-note]').first()).toBeVisible()
    }
    if (isMobile && full) {
      // Um alvo fora da vista diz isso no item dele, e tocar no item rola a tela até ele.
      const away = layer.locator('[data-note]').filter({ hasText: words.away })
      if (await away.count()) {
        const target = (await away.first().getAttribute('data-note'))!
        await expect(layer.locator(`[data-hole="${target}"]`)).toHaveCount(0)
        await away.first().click()
        await expect(layer.locator(`[data-hole="${target}"][data-lit]`)).toBeVisible()
        narrow(await settled(page), screen.list, what + ' depois de rolar')
      }
    }
    await layer.getByRole('button', { name: words.next }).click()
  }

  await expect(page).toHaveURL(/#\/tutorial$/)
  await expect(spot(page)).toHaveCount(0)
  await expect(page.locator('#root')).not.toHaveAttribute('inert', '')
  // Do destaque inteiro, só o progresso do tutorial foi ao servidor; nenhum pedido das máquinas de exemplo saiu da página.
  expect(net.leaked()).toEqual([])
  expect([...new Set(net.writes())]).toEqual(['PATCH /v1/guide'])
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage })), 'nada novo guardado no navegador').toBe(before)
  expect(await page.evaluate(() => (window as unknown as { otgShown(): number }).otgShown())).toBe(0)
  await expect(page.locator('[aria-live] [role=status], [aria-live] [role=alert]')).toHaveCount(0)
  if (!full) return
  // O curso contou o que cada tela ensinou.
  await expect(page.locator('[data-module=kanban]')).toContainText('3/4')
  await expect(page.locator('[data-module=painel]')).toContainText('4/4')
  await expect(page.locator('[data-badge=painel]')).toHaveAttribute('data-earned', 'true')
  // E a tela de verdade voltou, sem sobra do exemplo.
  await page.goto('/#/')
  await expect(page.getByRole('main').getByText('Desktop de casa').first()).toBeVisible()
  await expect(page.getByText(/Servidor de exemplo|Produção de exemplo|de exemplo/)).toHaveCount(0)
  await page.goto('/#/kanban')
  await expect(page.locator('[data-card]:visible').first()).toBeVisible()
  await expect(page.getByText('Carrinho de compras com frete')).toHaveCount(0)
})

test('nada do exemplo é acionado, nem pelo teclado; Esc sai e o foco volta', async ({ page, isMobile }) => {
  const net = watch(page)
  await open(page)
  net.clear()
  const layer = spot(page, 'painel')
  await expect(layer.getByRole('heading', { name: 'Home' })).toBeFocused()
  // O Tab dá a volta só dentro do destaque.
  for (let press = 0; press < 14; press++) { await page.keyboard.press(press % 5 === 4 ? 'Shift+Tab' : 'Tab'); expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-spotlight]'))), 'foco preso, tecla ' + press).toBe(true) }
  // Atalhos do console, Enter e espaço não chegam à tela de trás.
  await layer.getByRole('heading', { name: 'Home' }).focus()
  for (const key of ['Control+k', 'Meta+k', 'Enter', 'Space', 'n', '/']) await page.keyboard.press(key)
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(spot(page, 'painel')).toBeVisible()
  // Clicar ou tocar num botão recortado não o aciona.
  for (const target of ['nova', 'acao.session', 'acao.terminal']) {
    const hole = layer.locator(`[data-hole="${target}"]`)
    if (!await hole.count()) continue
    const box = (await hole.boundingBox())!
    if (isMobile) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  }
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(page).toHaveURL(/#\/$/)
  expect(net.writes()).toEqual([])
  expect(net.leaked()).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#\/tutorial$/)
  await expect(spot(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Conhecer as telas' })).toBeFocused()
  expect(net.writes()).toEqual([])
})

test('recarregar, voltar pelo navegador ou cair a conexão devolve o que é da pessoa', async ({ page, context }) => {
  await open(page)
  await expect(page.locator('#root').getByText('Servidor de exemplo').first()).toBeAttached()
  // Cair a conexão: o exemplo sai na hora.
  await context.setOffline(true)
  await expect(spot(page)).toHaveCount(0)
  await expect(page.getByText('Servidor de exemplo')).toHaveCount(0)
  await context.setOffline(false)
  await page.goto('/#/tutorial'); await page.reload()
  // Recarregar no meio: a tela abre com os dados de verdade, sem destaque.
  await page.getByRole('button', { name: 'Conhecer as telas' }).click()
  await expect(spot(page, 'painel')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('main').getByText('Desktop de casa').first()).toBeVisible()
  await expect(spot(page)).toHaveCount(0)
  await expect(page.getByText(/Servidor de exemplo|Dados de exemplo/)).toHaveCount(0)
  // Voltar pelo navegador: o destaque acaba e o exemplo some.
  await page.goto('/#/tutorial')
  await page.getByRole('button', { name: 'Conhecer as telas' }).click()
  await expect(spot(page, 'painel')).toBeVisible()
  await page.goBack()
  await expect(spot(page)).toHaveCount(0)
  await expect(page).toHaveURL(/#\/tutorial$/)
  await page.goto('/#/')
  await expect(page.getByRole('main').getByText('Desktop de casa').first()).toBeVisible()
  await expect(page.getByText('Servidor de exemplo')).toHaveCount(0)
})

test('a sessão de verdade vence durante o tutorial: ao sair aparece a tela de entrada, sem sobra do exemplo', async ({ page }) => {
  const net = watch(page)
  await open(page)
  await expect(page.locator('#root').getByText('Servidor de exemplo').first()).toBeAttached()
  // O servidor esquece todas as credenciais: a de verdade venceu, com o exemplo na tela.
  await mock(page, 'expire')
  await page.keyboard.press('Escape')
  await expect(spot(page)).toHaveCount(0)
  await expect(page.getByLabel('Senha de acesso')).toBeVisible()
  await expect(page.getByText('Sessão expirada. Entre novamente.')).toBeVisible()
  await expect(page.getByText(/de exemplo|Dados de exemplo/)).toHaveCount(0)
  expect(net.leaked()).toEqual([])
  // E entrar de novo traz o que é da pessoa.
  await page.getByLabel('Senha de acesso').fill('otg-demo-1234')
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.goto('/#/')
  await expect(page.getByRole('main').getByText('Desktop de casa').first()).toBeVisible()
  await expect(page.getByText('Servidor de exemplo')).toHaveCount(0)
})

test('girar ou redimensionar a janela refaz o destaque', async ({ page, isMobile }) => {
  await open(page)
  const sizes = isMobile ? [[844, 390], [390, 844], [360, 640]] as const : [[700, 800], [1360, 860], [1920, 1080], [1100, 500], [1360, 860]] as const
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await expect.poll(async () => (await drawn(page)).view.w + 'x' + (await drawn(page)).view.h).toBe(width + 'x' + height)
    await expect(spot(page, 'painel')).toBeVisible()
    const state = await settled(page), what = 'painel ' + width + 'x' + height
    if (width < 768 || height < 560) narrow(state, 9, what)
    else if (!state.compact) wide(state, state.holes.map(hole => hole.name), what)
    else narrow(state, 9, what)
  }
})

test('o destaque passa na medida de acessibilidade, no claro e no escuro, e não se mexe para quem pediu menos movimento', async ({ page, isMobile }) => {
  test.setTimeout(120_000)
  await page.addInitScript(install)
  await open(page)
  for (const screen of SCREENS) {
    const layer = spot(page, screen.id)
    await expect(layer).toBeVisible()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const found = await page.evaluate(async min => { await window.otgA11y.settled(); return [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()] }, isMobile ? 44 : 24)
      expect(found, screen.id + ' ' + colorScheme).toEqual([])
    }
    // Só transform e opacity animam, e com menos movimento nada dura.
    const moving = await layer.evaluate(node => [node, ...node.querySelectorAll('*')].flatMap(item => { const style = getComputedStyle(item); return (style.animationName !== 'none' && parseFloat(style.animationDuration) > 0.001) || parseFloat(style.transitionDuration) > 0.001 ? [item.tagName + ' ' + style.animationName + ' ' + style.animationDuration + ' ' + style.transitionDuration] : [] }))
    expect(moving, screen.id + ': movimento').toEqual([])
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
    await layer.getByRole('button', { name: WORDS['pt-BR'].next }).click()
  }
  await expect(page).toHaveURL(/#\/tutorial$/)
})
