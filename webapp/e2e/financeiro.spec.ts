import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { confirmPassword, expect, login, mock, PASSWORD, sideways, test } from './helpers'

const go = (page: Page, hash: string) => page.evaluate(to => { location.hash = to }, hash)
const sheet = (page: Page) => page.locator('[data-sheet]')
const vps = async (page: Page, mobile: boolean) => { if (mobile) await page.getByRole('main').getByRole('group', { name: 'Máquinas' }).getByRole('button', { name: /VPS de produção/ }).click(); return page.getByRole('article', { name: 'VPS de produção', exact: true }) }

test('no computador o Financeiro tem lugar na barra; no celular, no menu da conta', async ({ page, isMobile }) => {
  await login(page)
  const bar = page.getByRole('navigation', { name: 'Seções' }).filter({ visible: true })
  if (isMobile) {
    await expect(bar.getByRole('link', { name: 'Financeiro' })).toHaveCount(0)
    await page.getByRole('button', { name: /^Conta/ }).filter({ visible: true }).click()
    await page.getByRole('menuitem', { name: 'Financeiro' }).click()
  } else await bar.getByRole('link', { name: 'Financeiro' }).click()
  await expect(page).toHaveURL(/#\/financeiro$/)
  await expect(page.getByRole('heading', { name: 'Financeiro', level: 1 })).toBeVisible()
  // 89,90 do servidor e um doze avos de 60,00 do domínio; o dólar fica à parte, e a energia é dita como estimativa.
  const month = page.getByRole('region', { name: 'Este mês', exact: true })
  await expect(month).toContainText('R$ 94,90'); await expect(month).toContainText('US$ 20,00'); await expect(month).toContainText(/de energia, estimativa/)
  await expect(page.getByRole('region', { name: 'Investido em aparelhos' })).toContainText('R$ 2.250,50')
  await expect(page.getByRole('region', { name: 'Aparelhos', exact: true })).toContainText('Grátis')
})

test('custo informado pela máquina: aparece no bloco na hora, e a troca de preço guarda o anterior', async ({ page, isMobile }) => {
  await mock(page, 'financeiro', { empty: true })
  await login(page)
  const block = await vps(page, isMobile)
  await block.getByRole('button', { name: 'Informar custo' }).click()
  await sheet(page).getByRole('button', { name: 'Já tinha ou ganhei' }).click()
  await expect(sheet(page)).toContainText('Grátis')
  await sheet(page).getByRole('button', { name: 'Adicionar custo' }).click()
  await sheet(page).getByLabel('Nome').fill('Servidor')
  await sheet(page).getByLabel('Valor').fill('1.054,90')
  await sheet(page).getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(block.locator('[data-cost]')).toContainText('R$ 1.054,90 por mês · Grátis')
  await go(page, '#/maquinas/vps')
  await expect(page.getByRole('main').locator('[data-cost=vps]')).toContainText('R$ 1.054,90 por mês · Grátis')
  await go(page, '#/financeiro')
  await page.getByRole('button', { name: 'Mudar o preço de Servidor' }).click()
  await page.getByLabel(/^Preço novo/).fill('1100')
  await page.getByLabel('Vale a partir de').fill('2199-01-01')
  await page.getByRole('button', { name: 'Salvar preço' }).click()
  const costs = page.getByRole('region', { name: 'Custos' })
  await expect(costs).toContainText('R$ 1.054,90 por mês'); await expect(costs).toContainText('R$ 1.100,00 a partir de 01/01/2199')
  const sent = (await mock(page, 'log')).items!.filter(item => item.path.includes('/finance/')).map(item => item.body)
  expect(sent.map(body => body.cents)).toEqual([null, 105_490, 110_000])
})

test('o aparelho planejado vira a máquina que chegou, com tudo o que já estava escrito', async ({ page }) => {
  await login(page, '#/financeiro')
  await page.getByRole('button', { name: 'Já chegou' }).click()
  await sheet(page).getByLabel('Máquina').selectOption('notebook')
  await sheet(page).getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Já chegou' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Investido em aparelhos' })).toContainText('R$ 6.750,50')
  await page.getByRole('link', { name: 'Notebook que quero comprar' }).click()
  await expect(sheet(page).getByLabel('Fornecedor')).toHaveValue('Loja Exemplo')
  await expect(sheet(page).getByLabel('Observação')).toHaveValue('Com 32 GB de memória')
})

test('quem não tem acesso não vê item, linha nem valor, e nenhum pedido de valores sai; o administrador libera ali mesmo', async ({ page, isMobile }) => {
  const asked: string[] = []
  page.on('request', request => { if (/\/v1\/finance/.test(request.url())) asked.push(new URL(request.url()).pathname) })
  await mock(page, 'me', { user: 'u-caio' })
  await login(page)
  const block = await vps(page, isMobile)
  await expect(block.getByRole('heading', { name: 'VPS de produção' })).toBeVisible()
  await expect.poll(() => asked).toEqual(['/v1/finance/access'])
  await expect(page.locator('[data-cost]')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Financeiro' })).toHaveCount(0)
  await go(page, '#/financeiro')
  await expect(page).toHaveURL(/#\/$/)
  expect(await page.locator('body').innerText()).not.toMatch(/R\$/)
  expect(asked).toEqual(['/v1/finance/access'])

  await mock(page, 'me', { user: 'u-ana' })
  await page.goto('about:blank'); await login(page, '#/financeiro?lado=financeiro')
  await sheet(page).getByLabel('O que Caio Reis pode no Financeiro').selectOption('view')
  await confirmPassword(page)
  await expect(sheet(page).getByLabel('O que Caio Reis pode no Financeiro')).toHaveValue('view')
  await mock(page, 'me', { user: 'u-caio' })
  await page.goto('about:blank'); await login(page, '#/financeiro')
  await expect(page.getByRole('region', { name: 'Custos' })).toContainText('Servidor de produção')
  await expect(page.getByRole('button', { name: 'Custo', exact: true })).toHaveCount(0)
  // O celular está fora do alcance dele, e da máquina que saiu ele não sabe nem o nome.
  await expect(page.getByRole('region', { name: 'Aparelhos', exact: true })).toContainText('Outros')
  expect(await page.locator('body').innerText()).not.toMatch(/vps-antiga|Celular antigo|removida/)
})

test('o que já passou só muda com um sim, e a energia de uma máquina se encerra sem apagar o que contou', async ({ page }) => {
  await login(page, '#/financeiro?lado=custo:c-vps')
  await sheet(page).getByLabel('Quando se paga').selectOption('yearly')
  await sheet(page).getByRole('button', { name: 'Salvar', exact: true }).click()
  const ask = page.getByRole('dialog', { name: 'Mudar meses que já passaram?' })
  await expect(ask).toContainText('informe o fim deste custo e crie outro')
  if (process.env.OTG_SHOTS) await page.screenshot({ path: process.env.OTG_SHOTS + '/passado-' + page.viewportSize()!.width + '.png' })
  await ask.getByRole('button', { name: 'Cancelar' }).click()
  await expect(ask).toHaveCount(0)
  await sheet(page).getByLabel('Quando se paga').selectOption('monthly')
  await sheet(page).getByLabel('Dia do vencimento').fill('20')
  await sheet(page).getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet(page)).toHaveCount(0)
  await go(page, '#/financeiro?lado=energia:casa')
  await expect(sheet(page).getByLabel('Vale a partir de')).toHaveCount(0)
  await sheet(page).getByLabel('Fim, se houver').fill('2199-12-31')
  if (process.env.OTG_SHOTS) await page.screenshot({ path: process.env.OTG_SHOTS + '/energia-fim-' + page.viewportSize()!.width + '.png' })
  await sheet(page).getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Energia (estimativa)' })).toContainText('até 31/12/2199')
  const sent = (await mock(page, 'log')).items!.filter(item => item.path.includes('/finance/')).map(item => Object.keys(item.body).sort().join())
  expect(sent).toEqual(['dueDay,today', 'currency,end,from,hours,machine,tariff,watts'])
})

test('sem Postgres a tela diz o que falta, sem total nenhum', async ({ page }) => {
  await mock(page, 'financeiro', { ready: false })
  await login(page, '#/financeiro')
  await expect(page.getByText('O Financeiro fica no Postgres. Configure o banco do intermediador para usar isto.')).toBeVisible()
  await expect(page.locator('[data-cost]')).toHaveCount(0)
})

test('informado e medido da mesma máquina: o total do mês é um dos dois, nunca a soma, e a troca vale deste mês em diante', async ({ page }) => {
  await mock(page, 'financeiro', { measured: true })
  await login(page, '#/financeiro')
  const month = page.getByRole('region', { name: 'Este mês', exact: true }), card = page.locator('[data-measured=vps]')
  // 89,90 informado da VPS, 5,00 do domínio, 43,23 medido do desktop e 1,25 de crédito da conta dele.
  await expect(month).toContainText('R$ 136,88')
  for (const text of ['R$ 89,90', 'R$ 72,35', 'R$ 17,55', 'medido abaixo do informado', 'No total: informado']) await expect(card).toContainText(text)
  await expect(page.locator('[data-measured=casa]')).toContainText('Conta o medido porque ninguém informou o valor.')
  await card.getByRole('button', { name: 'Trocar' }).click()
  await card.getByRole('button', { name: 'Salvar' }).click()
  await expect(card).toContainText('No total: medido')
  // Agora também entra o resto da conta da VPS: 72,35 + 12,90 + 5,00 + 43,23 - 1,25.
  await expect(month).toContainText('R$ 132,23')
  await page.getByRole('region', { name: 'Medido pelos provedores' }).getByLabel('Mês').selectOption({ index: 1 })
  await expect(card).toContainText('R$ 81,10'); await expect(card).toContainText('No total: informado')
  const [sent] = (await mock(page, 'log')).items!.filter(item => item.path.endsWith('/finance/sources')).map(item => item.body)
  expect(sent).toMatchObject({ machine: 'vps', source: 'measured' })
})

test('a sugestão vira custo informado, e a consulta paga da Amazon só liga depois de ler o preço', async ({ page }) => {
  await mock(page, 'financeiro', { measured: true })
  await login(page, '#/financeiro')
  await expect(page.locator('[data-measured=termux]')).toContainText('O Google não informa o gasto. Use o valor da fatura.')
  await page.locator('[data-measured=notebook]').getByRole('button', { name: 'Usar este valor' }).click()
  await expect(sheet(page).getByLabel('Valor')).toHaveValue('59,99')
  await sheet(page).getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Este mês', exact: true })).toContainText('R$ 196,87')
  await expect(page.locator('[data-suggestion=notebook]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Ver como ligar' }).click()
  await sheet(page).getByRole('switch', { name: 'Amazon EC2' }).click()
  const ask = page.getByRole('dialog', { name: 'Ligar a consulta de custo da Amazon?' })
  await expect(ask).toContainText('US$ 0,01 por página')
  await ask.getByRole('button', { name: 'Cancelar' }).click()
  await expect(sheet(page).getByRole('switch', { name: 'Amazon EC2' })).not.toBeChecked()
  await sheet(page).getByRole('switch', { name: 'Amazon EC2' }).click()
  await ask.getByRole('button', { name: 'Ligar a consulta' }).click()
  await confirmPassword(page)
  await expect(sheet(page).getByRole('switch', { name: 'Amazon EC2' })).toBeChecked()
})

/** 360, 390, 768, 1280 e 1440 px, claro e escuro, nos quatro idiomas: contraste, toque e nada passando da largura. short: as telas dos outros idiomas. */
async function fits(page: Page, isMobile: boolean, prefix: string, screens: readonly (readonly [string, string])[], short: string[]) {
  // Sem isto a medida podia pegar o painel lateral ainda aparecendo, com as cores misturadas ao fundo.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(install)
  // O idioma da conta vale mais que o do navegador: troca-se o que o servidor conta dela.
  let language = 'pt-BR'
  await page.route(/\/v1\/me$/, async route => { const response = await route.fetch(), json = await response.json() as { user?: { language: string } }; if (json.user) json.user.language = language; await route.fulfill({ response, json }) })
  const found: string[] = [], shots = process.env.OTG_SHOTS
  const measure = async (name: string) => {
    await page.evaluate(() => window.otgA11y.settled())
    const list: Finding[] = await page.evaluate(coarse => [...window.otgA11y.visual().findings, ...window.otgA11y.targets(coarse ? 44 : 24).findings, ...window.otgA11y.sideways()], isMobile)
    found.push(...list.map(item => name + ' ' + item.rule + ' ' + item.where + ' ' + item.detail), ...(await sideways(page)).map(text => name + ' ' + text))
    if (shots) await page.screenshot({ path: shots + '/' + prefix + name + '.png' })
  }
  for (language of ['pt-BR', 'es', 'en', 'fr']) {
    await page.goto('about:blank'); await page.context().clearCookies(); await page.goto('/#/financeiro')
    await page.locator('input[type=password]').fill(PASSWORD); await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    for (const [screen, hash] of screens) {
      // Todas as telas em português; nos outros idiomas, a principal, um formulário e o bloco.
      if (language !== 'pt-BR' && !short.includes(screen)) continue
      await go(page, hash)
      await expect(screen === 'tela' ? page.locator('h1') : screen === 'bloco' ? page.locator('[data-cost]').first() : sheet(page).locator('header h2')).toBeVisible()
      // As medidas são do conteúdo, não do que aparece enquanto ele carrega.
      if (!['tela', 'bloco'].includes(screen)) await expect(sheet(page).locator('input, select, h3').first()).toBeVisible()
      // O painel é uma grade: solta nela, a escolha encolhia até virar uma linha, e nenhuma medida acusava.
      if (screen === 'aparelho') expect((await sheet(page).getByRole('tablist').boundingBox())!.height).toBeGreaterThan(32)
      if (screen === 'tela') await expect(page.locator('main dl').first()).toBeVisible()
      for (const width of isMobile ? [360, 390, 768] : [1280, 1440]) for (const theme of ['light', 'dark']) {
        await page.setViewportSize({ width, height: 900 })
        await page.evaluate(look => { document.documentElement.dataset.theme = look }, theme)
        await measure([width, theme, language, screen].join('-'))
      }
    }
  }
  expect([...new Set(found)]).toEqual([])
}
test('360, 390, 768, 1280 e 1440 px, claro e escuro, nos quatro idiomas', async ({ page, isMobile }) => {
  test.setTimeout(300_000)
  await fits(page, isMobile, '', [['tela', '#/financeiro'], ['custo', '#/financeiro?lado=custo:c-vps'], ['aparelho', '#/financeiro?lado=aparelho:d-casa'], ['moedas', '#/financeiro?lado=financeiro'], ['maquina', '#/maquinas/casa?lado=custos:casa'], ['energia', '#/maquinas/casa?lado=energia:casa'], ['bloco', '#/maquinas/casa']], ['tela', 'custo', 'maquina'])
})
test('com o medido: 360, 390, 768, 1280 e 1440 px, claro e escuro, nos quatro idiomas', async ({ page, isMobile }) => {
  test.setTimeout(300_000)
  await mock(page, 'financeiro', { measured: true })
  await fits(page, isMobile, 'medido-', [['tela', '#/financeiro'], ['moedas', '#/financeiro?lado=financeiro'], ['maquina', '#/maquinas/casa?lado=custos:casa'], ['vps', '#/financeiro?lado=custos:vps'], ['bloco', '#/maquinas/casa']], ['tela', 'moedas', 'maquina', 'vps', 'bloco'])
})
