import { composer, expect, login, mock, test } from './helpers'
import type { Page } from '@playwright/test'

const sent = async (page: Page, path: string) => (await mock(page, 'log')).items!.filter(item => item.path.endsWith(path)).map(item => item.body)
const form = (page: Page) => page.getByRole('form', { name: 'Mensagem' })

test('a conversa abre com o modelo e o esforço que usou; trocar avisa o que muda, dá para desfazer, e o envio leva a escolha', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  const model = form(page).getByRole('button', { name: /^Modelo: / })
  await expect(model).toHaveAccessibleName(/^Modelo: Opus 5\.6, esforço High/)
  await model.click()
  const menu = page.getByRole('menu')
  // O que está em uso é o primeiro, e os anteriores ficam atrás de um toque.
  await expect(menu.getByRole('menuitemcheckbox').first()).toHaveText(/Opus 5\.6.*em uso nesta conversa/)
  await menu.getByRole('menuitem', { name: 'Mais 2 modelos' }).click()
  await menu.getByRole('menuitemcheckbox', { name: /^Opus 4\.6/ }).click()
  await expect(menu.getByRole('group', { name: 'Esforço de Opus 4.6' }).getByRole('menuitemcheckbox')).toHaveText(['Low', 'Medium', 'High', 'Max'])
  await page.keyboard.press('Escape')
  const notice = page.getByRole('status', { name: 'Troca de modelo' })
  await expect(notice).toContainText('De Opus 5.6 · High para Opus 4.6 · High')
  await expect(notice).toContainText('Ela não cabe inteira.')
  await notice.getByRole('button', { name: 'Desfazer' }).click()
  await expect(notice).toBeHidden()
  await expect(model).toHaveAccessibleName(/^Modelo: Opus 5\.6/)
  await model.click()
  await page.getByRole('menu').getByRole('group', { name: 'Esforço de Opus 5.6' }).getByRole('menuitemcheckbox', { name: 'Low' }).click()
  await expect(notice).toContainText('para Opus 5.6 · Low')
  const box = composer(page)
  await box.fill('Siga')
  await form(page).getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect.poll(() => sent(page, '/message')).toEqual([expect.objectContaining({ text: 'Siga', model: 'claude-opus-5-6', effort: 'low' })])
  await expect(notice).toBeHidden()
})

test('troca que não chegou a responder: a próxima vai com o modelo mostrado, e a fila guarda o de cada mensagem', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  await mock(page, 'session', { pc: 'casa', session: 's-relay', change: { situation: 'blocked', situationText: 'Limite de uso atingido.', model: 'claude-sonnet-5-6', effort: 'low', finished: Date.now(), used: { model: 'claude-opus-5-6', label: null, effort: 'high', at: Date.now() - 60_000 } } })
  await expect(page.getByText('Você pediu Sonnet 5.6, mas a última resposta usou Opus 5.6. A próxima vai com Opus 5.6.')).toBeVisible()
  const model = form(page).getByRole('button', { name: /^Modelo: / }), box = composer(page), send = form(page).getByRole('button', { name: /^(Enviar|Pôr na fila|Colocar na fila)/ })
  await expect(model).toHaveAccessibleName(/^Modelo: Opus 5\.6, esforço High/)
  await box.fill('Siga devagar')
  await send.first().click()
  await expect.poll(() => sent(page, '/message')).toEqual([expect.objectContaining({ text: 'Siga devagar', model: 'claude-opus-5-6', effort: 'high' })])
  await model.click()
  await page.getByRole('menuitemcheckbox', { name: /^Sonnet 5\.6/ }).click()
  await page.keyboard.press('Escape')
  await box.fill('Depois isto')
  await box.press('Control+Enter')
  const queue = page.getByRole('region', { name: 'Fila de mensagens' })
  await expect(queue.getByRole('listitem')).toHaveText(/Depois isto.*Sonnet 5\.6 · High/)
  // Sem escolher de novo, a seguinte continua com o que a última da fila pediu.
  await expect(model).toHaveAccessibleName(/^Modelo: Sonnet 5\.6, esforço High/)
})

test('modelo e uso cabem na linha do campo em 360 e 390 px, com o aviso acima e sem cobrir o que se escreve', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Medida do celular.')
  await login(page, '#/s/casa/s-relay')
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 800 })
    const model = form(page).getByRole('button', { name: /^Modelo: / }), usage = form(page).getByRole('button', { name: /^Uso: / }), send = form(page).getByRole('button', { name: 'Enviar', exact: true })
    await expect(usage).toHaveText('42%')
    const [a, b, c, field] = await Promise.all([model, usage, send, composer(page)].map(async item => (await item.boundingBox())!))
    expect(Math.abs(a!.y + a!.height / 2 - (c!.y + c!.height / 2)), 'mesma linha').toBeLessThan(4)
    expect(a!.x + a!.width).toBeLessThanOrEqual(b!.x + 1)
    expect(b!.x + b!.width).toBeLessThanOrEqual(c!.x + 1)
    expect(c!.x + c!.width).toBeLessThanOrEqual(width)
    expect(field!.y + field!.height).toBeLessThanOrEqual(a!.y + 1)
    expect(await model.locator('.truncate').evaluateAll(list => list.map(item => [item.textContent, item.scrollWidth <= item.clientWidth])), 'nada cortado').toEqual([['Opus 5.6', true], ['High', true]])
  }
  // Um nome comprido de cada agente: em 360 px sai a família, que o logo já diz; o nome inteiro continua para o leitor de tela.
  for (const [session, id, name] of [['s-limite', 'gpt-6.3-astra', 'GPT-6.3-Astra'], ['s-parada', 'gemini-4-hydrogen', 'Gemini Hydrogen'], ['s-longa', 'claude-sonnet-5-6', 'Sonnet 5.6']]) {
    await mock(page, 'session', { pc: 'casa', session, change: { used: { model: id, label: name, effort: 'medium', at: Date.now() } } })
    await page.goto('/#/s/casa/' + session)
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 800 })
      const model = form(page).getByRole('button', { name: 'Modelo: ' + name + ', esforço Medium, modo Sem pedir permissão' })
      await expect(model).toBeVisible()
      expect(await model.locator('.truncate').evaluateAll(list => list.map(item => [(item as HTMLElement).innerText, item.clientWidth, item.scrollWidth <= item.clientWidth])), name + ' em ' + width).toEqual([[width === 360 ? name.replace(/^(GPT-|Gemini )/, '') : name, expect.any(Number), true], ['Medium', expect.any(Number), true]])
    }
  }
})

test('o uso da conversa abre no lugar, por modelo e por pedido, e o que falta é dito', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  await form(page).getByRole('button', { name: /^Uso: Contexto 420 mil de 1 mi/ }).click()
  await page.getByText(/^Uso e custo/).click()
  await expect(page.getByRole('definition').filter({ hasText: 'US$ 1,84' })).toBeVisible()
  await page.getByText('Por pedido (2)').click()
  await expect(page.getByText(/^entrada 2 mi, saída 14 mil/)).toBeVisible()
  await page.goto('/#/s/casa/s-limite')
  await expect(form(page).getByRole('button', { name: 'Uso: Contexto Não informado, Entrada Não informado, Lido do cache Não informado, Saída Não informado, Custo da conversa Não informado' })).toBeVisible()
})

test('conversa aberta no terminal mostra o modelo do histórico; nas Sessões, cada linha traz o uso e o total abre no lugar', async ({ page }) => {
  await login(page, '#/s/casa/s-hist')
  await expect(form(page).getByRole('button', { name: /^Modelo: Haiku 4\.5/ })).toBeVisible()
  await page.goto('/#/sessoes')
  const main = page.getByRole('main'), box = main.getByRole('region', { name: 'Uso dos agentes' })
  await expect(main.getByRole('article', { name: 'Fila de mensagens editável' })).toContainText(/Opus 5\.6 High.*contexto 6% de 1 mi.*US\$ 0,92/)
  await expect(box.getByText('Claude: 81%, Semana')).toBeAttached()
  await box.getByRole('button', { name: /^Uso dos agentes/ }).click()
  // A mesma conta em duas máquinas é um limite só.
  await expect(box.getByRole('list', { name: 'Limites dos agentes' }).getByRole('listitem').filter({ hasText: /^Claude/ })).toHaveCount(1)
  await expect(box.getByText('O Codex não informou os limites desta conta.')).toBeVisible()
  await box.getByRole('tab', { name: '30 dias' }).click()
  await box.getByRole('tab', { name: 'Máquina' }).click()
  await expect(box.getByText('VPS de produção').last()).toBeVisible()
  await expect(box.getByText(/^Sem o uso de /)).toBeVisible()
})

test('os limites cabem lado a lado: as contas do mesmo agente dividem a linha, e nada é cortado nem no celular', async ({ page, isMobile }) => {
  await login(page, '#/')
  await page.getByRole('main').getByRole('button', { name: /^Uso dos agentes/ }).click()
  const list = page.getByRole('main').getByRole('list', { name: 'Limites dos agentes' })
  await expect(list.getByRole('listitem')).toHaveCount(3)
  const antigravity = list.getByRole('listitem').filter({ hasText: 'Antigravity' })
  await expect(antigravity.getByRole('group', { name: 'Gemini Models' })).toHaveCount(2)
  for (const width of isMobile ? [360, 390] : [1024, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    const [one, two] = await antigravity.getByRole('group', { name: 'Gemini Models' }).evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON() as DOMRect))
    if (isMobile) expect(two!.y, 'uma embaixo da outra').toBeGreaterThan(one!.y + one!.height)
    else { expect(Math.abs(one!.y - two!.y), 'na mesma linha').toBeLessThan(2); expect(two!.x).toBeGreaterThan(one!.x + one!.width) }
    // A hora de verdade varia com o relógio: aqui entram as mais largas, "20:48" na de 5 horas e com o dia na da semana.
    expect(await list.locator('span[title] > .truncate').evaluateAll(items => items.filter(item => { const old = item.textContent, week = item.closest('[data-tone]')!.querySelector('[aria-label="Semana"]'); item.textContent = (week ? 'qua ' : '') + '20:48'; const cut = item.scrollWidth > item.clientWidth + 1; item.textContent = old; return cut }).length), 'horas cortadas em ' + width).toBe(0)
    expect(await list.locator('.truncate').evaluateAll(items => items.filter(item => item.clientWidth && item.scrollWidth > item.clientWidth + 1).map(item => item.textContent)), 'nada cortado em ' + width).toEqual([])
    expect((await list.boundingBox())!.height, 'altura em ' + width).toBeLessThan(isMobile ? 460 : 200)
  }
})
