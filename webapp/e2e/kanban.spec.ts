import type { Page } from '@playwright/test'
import { confirmPassword, expect, login, mock, test } from './helpers'

const uid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
/** Reconhecimento de fala do navegador trocado por um que o teste comanda: window.speech.say(texto, final). */
const fakeSpeech = (page: Page) => page.addInitScript(() => {
  class Recognition {
    lang = ''; continuous = false; interimResults = false
    onstart: (() => void) | null = null; onresult: ((event: unknown) => void) | null = null; onend: (() => void) | null = null; onerror: ((event: unknown) => void) | null = null
    start() { Object.assign(window, { speech: this }); this.onstart?.() }
    stop() { this.onend?.() }
    abort() {}
    say(text: string) { this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] }) }
  }
  Object.assign(window, { SpeechRecognition: Recognition, webkitSpeechRecognition: Recognition })
})
const say = (page: Page, text: string) => page.evaluate(words => (window as unknown as { speech: { say(text: string): void } }).speech.say(words), text)
/** Cola imagens no campo, como um Ctrl+V com um print na área de transferência. */
const paste = (page: Page, field: ReturnType<Page['getByLabel']>, files: { name: string; type: string; base64: string }[]) => field.evaluate((node, list) => {
  const transfer = new DataTransfer()
  for (const file of list) transfer.items.add(new File([Uint8Array.from(atob(file.base64), c => c.charCodeAt(0))], file.name, { type: file.type }))
  node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
}, files)
const column = async (page: Page, name: string, mobile: boolean) => { if (mobile) await page.getByRole('tab', { name: new RegExp('^' + name) }).click(); return page.getByRole('region', { name, exact: true }) }

test('cria um card com o projeto escolhido e move pelo menu', async ({ page, isMobile }) => {
  await login(page, '#/kanban')
  await page.getByRole('combobox', { name: 'Projeto' }).selectOption('lojamodelo')
  await page.getByRole('button', { name: 'Novo card' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Novo card' })
  await expect(dialog.getByRole('combobox', { name: 'Projeto' }).locator('option:checked')).toHaveText('lojamodelo')
  await dialog.getByLabel('Título').fill('Filtro por bairro')
  await dialog.getByLabel(/Descrição/).fill('Mostrar só as lojas do bairro escolhido.')
  await dialog.getByRole('button', { name: 'Adicionar critério' }).click()
  await dialog.getByRole('textbox', { name: 'Critério 1' }).fill('Filtra na hora')
  await dialog.getByRole('button', { name: 'Criar card' }).click()
  const ideas = await column(page, 'Ideias', isMobile)
  const card = ideas.getByRole('article', { name: /Filtro por bairro/ })
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: /Mover para/ }).click()
  await page.getByRole('menuitem', { name: /A fazer/ }).click()
  await expect((await column(page, 'A fazer', isMobile)).getByRole('article', { name: /Filtro por bairro/ })).toBeVisible()
  const { items } = await mock(page, 'log')
  expect(items!.find(i => i.path.endsWith('/kanban/cards'))!.body).toMatchObject({ title: 'Filtro por bairro', column: 'ideas', acceptance: [{ text: 'Filtra na hora', done: false }], coder: null })
})

test('tocar em "Novo card" logo depois de escolher o projeto mantém a escolha', async ({ page }) => {
  await login(page, '#/kanban')
  await expect(page.getByRole('article').first()).toBeVisible()
  // Os dois toques antes de a tela se redesenhar, como num celular ocupado.
  await page.evaluate(() => {
    const select = document.querySelector<HTMLSelectElement>('select[aria-label=Projeto]')!
    select.value = [...select.options].find(option => option.text === 'lojamodelo')!.value
    select.dispatchEvent(new Event('change', { bubbles: true }))
    ;[...document.querySelectorAll<HTMLButtonElement>('header button')].find(button => (button.getAttribute('aria-label') ?? button.textContent) === 'Novo card' && button.checkVisibility())!.click()
  })
  await expect(page.getByRole('dialog', { name: 'Novo card' }).getByRole('combobox', { name: 'Projeto' }).locator('option:checked')).toHaveText('lojamodelo')
})

test('arrasta com o mouse e com o teclado', async ({ page, isMobile }) => {
  test.skip(isMobile, 'No celular a mudança é pelo menu Mover para.')
  await login(page, '#/kanban')
  const review = page.getByRole('region', { name: 'Review', exact: true }), ready = page.getByRole('region', { name: 'Pronto', exact: true })
  const card = ready.getByRole('article', { name: /Reconexão sem perder/ })
  await review.scrollIntoViewIfNeeded()
  const from = (await card.boundingBox())!, to = (await review.boundingBox())!
  await page.mouse.move(from.x + 40, from.y + 60); await page.mouse.down()
  await page.mouse.move(from.x + 80, from.y + 70, { steps: 4 }); await page.mouse.move(to.x + 120, to.y + 120, { steps: 10 }); await page.mouse.up()
  await expect(review.getByRole('article', { name: /Reconexão sem perder/ })).toBeVisible()
  await expect(page).toHaveURL(/#\/kanban$/)
  const handle = page.getByRole('region', { name: 'Ideias', exact: true }).getByRole('button', { name: 'Arrastar card 1' })
  await handle.focus()
  await page.keyboard.press('Space'); await page.waitForTimeout(200)
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300)
  await page.keyboard.press('Space')
  await expect(page.getByRole('region', { name: 'A fazer', exact: true }).getByRole('article', { name: /Resumo diário/ })).toBeVisible()
})

test('modal do card: endereço, PR, linha do tempo, comentário e ações', async ({ page, isMobile }) => {
  await login(page, '#/kanban')
  // No quadro o endereço só aparece no card que publicou; o do projeto fica no modal.
  await expect((await column(page, 'Concluído', isMobile)).getByRole('article', { name: /Instalador/ }).getByRole('link', { name: 'otg.exemplo.com.br' })).toHaveAttribute('href', 'https://otg.exemplo.com.br/')
  const ready = await column(page, 'Pronto', isMobile)
  const tile = ready.getByRole('article', { name: /Reconexão sem perder/ })
  await expect(tile.getByRole('link', { name: 'otg.exemplo.com.br' })).toHaveCount(0)
  await tile.getByRole('button', { name: /Reconexão sem perder/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(page).toHaveURL(/#\/kanban\/[0-9a-f-]{36}/)
  for (const [name, href] of [['otg.exemplo.com.br', 'https://otg.exemplo.com.br/'], ['#41', 'https://github.com/exemplo/project-otg/pull/41']] as const) {
    const link = dialog.getByRole('link', { name }).first()
    await expect(link).toHaveAttribute('href', href); await expect(link).toHaveAttribute('rel', /noopener/)
  }
  await expect(dialog).toContainText('otg/7-reconexao'); await expect(dialog).toContainText('128 testes passaram em 41 s')
  await expect(dialog.getByText('Programação iniciada em casa.')).toBeHidden()
  await dialog.getByRole('tab', { name: 'Tudo' }).click()
  await expect(dialog.getByText('Programação iniciada em casa.')).toBeVisible()
  await dialog.getByLabel('Comentário').fill('Ficou ótimo')
  await dialog.getByRole('button', { name: 'Comentar' }).click()
  await expect(dialog.getByRole('region', { name: 'Linha do tempo' }).getByRole('listitem').last()).toContainText('Ficou ótimo')
  await dialog.getByRole('button', { name: 'Assumir' }).click()
  await page.getByRole('dialog', { name: 'Assumir este card?' }).getByRole('button', { name: 'Assumir' }).click()
  await expect(dialog.getByText('Assumido por você.')).toBeVisible()
  await dialog.getByRole('link', { name: 'Abrir conversa' }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-relay/)
})

test('editar com uma versão velha mostra o conflito e a versão atual', async ({ page, isMobile }) => {
  await login(page, '#/kanban')
  const todo = await column(page, 'A fazer', isMobile)
  await todo.getByRole('button', { name: /Exportar uma conversa/ }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Baixa um arquivo .md')
  await page.route('**/v1/kanban/cards/*', async (route, request) => { if (request.method() === 'PATCH') await mock(page, 'card', { number: 3, change: { priority: 'low' } }); await route.fallback() })
  await dialog.getByRole('checkbox', { name: /Funciona no celular/ }).click()
  await expect(page.getByText('O card mudou em outro lugar. Mostrando a versão atual.')).toBeVisible()
  await expect(dialog).toContainText('Baixa')
})

test('parada geral, automação do projeto e domínio novo', async ({ page }) => {
  await login(page, '#/kanban')
  await page.getByRole('button', { name: 'Parada geral' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Parar/ }).click()
  await expect(page.getByText(/Automação parada/).first()).toBeVisible()
  await page.getByRole('button', { name: 'Ajustes do projeto' }).click()
  const dialog = page.getByRole('dialog', { name: 'Ajustes do projeto' })
  await dialog.getByRole('switch', { name: /Revisar sozinha/ }).click()
  await dialog.getByRole('button', { name: 'Salvar configuração' }).click()
  await expect(page.getByText('Configuração salva.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Carregar domínios' }).click()
  await dialog.getByLabel(/^Nome/).fill('ocupado')
  await dialog.getByRole('button', { name: 'Criar endereço' }).click()
  await page.getByRole('dialog', { name: /Criar ocupado/ }).getByRole('button', { name: 'Criar endereço' }).click()
  await expect(dialog.getByRole('alert')).toContainText('já aponta para')
  await dialog.getByLabel(/^Nome/).fill('novo')
  await dialog.getByRole('button', { name: 'Criar endereço' }).click()
  await page.getByRole('dialog', { name: /Criar novo/ }).getByRole('button', { name: 'Criar endereço' }).click()
  await expect(dialog.getByRole('status')).toContainText('novo.exemplo.com.br criado')
  // Pedir de novo um endereço que já é nosso não cria nada, e a tela não diz que criou.
  await dialog.getByRole('button', { name: 'Criar endereço' }).click()
  await page.getByRole('dialog', { name: /Criar novo/ }).getByRole('button', { name: 'Criar endereço' }).click()
  await expect(dialog.getByRole('status')).toContainText('novo.exemplo.com.br já existia')
})

test('sem banco configurado explica o que falta', async ({ page }) => {
  await mock(page, 'kanban', { off: true })
  await login(page, '#/kanban')
  await expect(page.getByText('Kanban ainda não configurado')).toBeVisible()
  await page.goto('/#/')
  await expect(page.getByRole('heading', { name: 'Painel', level: 1 })).toBeVisible()
})

test('aprovar aparece quando a decisão não é uma pergunta; projeto desligado explica e liga', async ({ page }) => {
  await login(page, '#/kanban/00000000-0000-4000-8000-000000000007')
  const dialog = page.getByRole('dialog')
  await mock(page, 'card', { number: 7, change: { flag: 'needs_you', hold: 'question', flagReason: 'Qual cor?' } })
  await expect(dialog).toContainText('Responda no comentário abaixo')
  await expect(dialog.getByRole('button', { name: 'Aprovar' })).toHaveCount(0)
  await mock(page, 'card', { number: 7, change: { flag: 'needs_you', hold: 'sensitive', flagReason: 'A mudança altera arquivos protegidos: deploy.yml.' } })
  await dialog.getByRole('button', { name: 'Aprovar' }).click()
  await expect(dialog.getByRole('button', { name: 'Aprovar' })).toHaveCount(0)
  await page.goto('/#/kanban?projeto=00000000-0000-4000-8000-000000000903')
  await expect(page.getByText('A automação deste projeto está desligada', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Configurar' }).click()
  await page.getByRole('switch', { name: 'Automação ligada' }).click()
  await page.getByRole('button', { name: 'Salvar configuração' }).click()
  await expect(page.getByText('A automação deste projeto está desligada', { exact: false })).toBeHidden()
})

// ---------- quadro ----------
test('de 1680 px para cima as sete colunas cabem na tela; de 1280 a 1679, cinco por vez, com a faixa que leva às outras', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Larguras de notebook e monitor.')
  const names = ['Ideias', 'A fazer', 'Em andamento', 'Espera você', 'Pronto', 'Review', 'Concluído']
  for (const width of [1280, 1360, 1680, 1920]) {
    await page.setViewportSize({ width, height: 860 })
    if (width === 1280) await login(page, '#/kanban')
    const boxes = await Promise.all(names.map(async name => (await page.getByRole('region', { name, exact: true }).boundingBox())!))
    const whole = boxes.filter(box => box.x >= 0 && box.x + box.width <= width + 1)
    if (width < 1680) expect(whole.length, 'em ' + width).toBeGreaterThanOrEqual(4)
    else expect(whole.length, 'em ' + width).toBe(7)
    for (const box of boxes) expect(box.width, 'em ' + width).toBeGreaterThanOrEqual(140)
    await expect(page.getByRole('navigation', { name: 'Ir para a coluna' })).toBeVisible({ visible: width < 1680 })
  }
})

test('no tablet aparecem três colunas, começando pela que precisa do dono', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Largura de tablet.')
  await page.setViewportSize({ width: 768, height: 1024 })
  await login(page, '#/kanban')
  const seen = async () => { const names: string[] = []; for (const name of ['Ideias', 'A fazer', 'Em andamento', 'Espera você', 'Pronto', 'Review', 'Concluído']) { const box = (await page.getByRole('region', { name, exact: true }).boundingBox())!; if (box.x >= -1 && box.x + box.width <= 769) names.push(name) } return names }
  await expect.poll(seen).toEqual(['Espera você', 'Pronto', 'Review'])
  const jump = page.getByRole('navigation', { name: 'Ir para a coluna' })
  await expect(jump.getByRole('button', { name: /^Espera você/ }).getByRole('img', { name: '5 precisam de você' })).toBeVisible()
  await jump.getByRole('button', { name: /^Ideias/ }).click()
  await expect.poll(seen).toEqual(['Ideias', 'A fazer', 'Em andamento'])
})

test('no celular o menu do card muda a ordem da coluna, também para o fim, e a ordem fica guardada', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'No computador a ordem muda arrastando.')
  await login(page, '#/kanban')
  const coding = await column(page, 'Espera você', isMobile)
  const numbers = () => coding.getByRole('article').evaluateAll(list => list.map(node => node.getAttribute('data-card')))
  const [first, second, ...rest] = await numbers()
  const order = async (number: string, item: string) => { await coding.locator('[data-card="' + number + '"]').getByRole('button', { name: /Mover para/ }).click(); await page.getByRole('menuitem', { name: item }).click() }
  await order(second!, 'Subir')
  await expect.poll(numbers).toEqual([second, first, ...rest])
  const last = rest.at(-1)!
  await order(rest.at(-2)!, 'Descer')
  const expected = [second, first, ...rest.slice(0, -2), last, rest.at(-2)]
  await expect.poll(numbers).toEqual(expected)
  // De volta ao app, o quadro vem do relay: a ordem ficou guardada lá.
  await page.reload()
  await login(page, '#/kanban')
  await expect.poll(numbers).toEqual(expected)
})

test('no celular o quadro abre na coluna que precisa do dono, com selo numérico', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Abas do celular.')
  await login(page, '#/kanban')
  const tab = page.getByRole('tab', { name: /^Espera você/ })
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(tab.getByRole('img', { name: '5 precisam de você' })).toHaveText('5')
  await expect(page.getByRole('tab', { name: /^Ideias/ }).getByRole('img')).toHaveCount(0)
  // Resolvida a pendência, o selo acompanha; a aba que o dono escolheu não muda sozinha.
  await page.getByRole('tab', { name: /^Pronto/ }).click()
  await mock(page, 'card', { number: 6, change: { flag: null, flagReason: null, hold: null } })
  await expect(tab.getByRole('img', { name: '4 precisam de você' })).toBeVisible()
  await expect(page.getByRole('tab', { name: /^Pronto/ })).toHaveAttribute('aria-selected', 'true')
})

test('o card mostra estado, progresso ao vivo, tarefa atual, testes, agente e origem', async ({ page, isMobile }) => {
  await login(page, '#/kanban')
  const coding = await column(page, 'Em andamento', isMobile)
  const tile = coding.getByRole('article', { name: /Fila de mensagens editável/ })
  await expect(tile.locator('span[data-situation]')).toHaveAttribute('data-situation', 'working')
  await expect(tile.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '60')
  await expect(tile).toContainText('Testes rodando')
  await expect(tile).toContainText('project-otg'); await expect(tile).toContainText('Claude'); await expect(tile).toContainText('#5')
  // card.live: o que muda a cada instante chega sem recarregar o quadro.
  await mock(page, 'live', { number: 5, change: { progress: { percent: 68, done: 3, total: 4, label: 'Conferindo a fila' }, now: 'Executando bun test fila', tests: { state: 'failed', total: 12, passed: 11, failed: 1, skipped: 0, failures: ['fila > mantém a ordem'], summary: '1 de 12 falhou', command: 'bun test', startedAt: null, at: Date.now(), durationMs: 900, source: 'engine' } } })
  await expect(tile.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '68')
  await expect(tile).toContainText('68%'); await expect(tile).toContainText('Executando bun test fila'); await expect(tile).toContainText('1 falhou')
  await expect(tile).not.toContainText('Conversa')
  await expect(coding.getByRole('article', { name: /Trocar a galeria/ }).getByRole('link', { name: 'Abrir conversa' })).toBeVisible()
  await expect(coding.getByRole('article', { name: /Trocar a galeria/ })).toContainText('Antigravity')
  // O que parou e precisa do dono não divide a coluna com o que anda.
  await expect(coding.locator('[data-situation=permission], [data-situation=error], [data-situation=question]')).toHaveCount(0)
  const waiting = await column(page, 'Espera você', isMobile)
  await expect(waiting.getByRole('article', { name: /Exportar relatórios em PDF/ })).toContainText('4 falharam')
  await expect(waiting.getByRole('article', { name: /Migrar o cadastro/ }).locator('span[data-situation]')).toHaveAttribute('data-situation', 'permission')
})

test('filtra por situação e por origem, e limpa', async ({ page, isMobile }) => {
  await login(page, '#/kanban')
  const filters = page.getByRole('button', { name: /^Filtros/ })
  await filters.click()
  await page.getByRole('menuitemcheckbox', { name: 'Espera você' }).click()
  await expect(page).toHaveURL(/situacao=voce/)
  await expect(page.getByRole('status').filter({ hasText: 'Mostrando 7 de 19 cards' })).toBeVisible()
  const waiting = await column(page, 'Espera você', isMobile)
  await expect(waiting.getByRole('article', { name: /Migrar o cadastro/ })).toBeVisible()
  await expect(waiting.getByRole('article', { name: /Fila de mensagens editável/ })).toHaveCount(0)
  await filters.click()
  await page.getByRole('menuitemcheckbox', { name: 'De conversas' }).click()
  await expect(page).toHaveURL(/origem=session/)
  await expect(page.getByRole('status').filter({ hasText: 'Mostrando 2 de 19 cards' })).toBeVisible()
  await expect(waiting.getByRole('article')).toHaveCount(2)
  await expect(waiting.getByRole('article', { name: /Escolher o formato/ })).toBeVisible()
  await page.getByRole('button', { name: 'Limpar filtros' }).click()
  await expect(page).toHaveURL(/#\/kanban$/)
  await expect((await column(page, 'Em andamento', isMobile)).getByRole('article', { name: /Fila de mensagens editável/ })).toBeVisible()
})

// ---------- modal ----------
test('o resumo vem no topo: situação, progresso com a decomposição, testes com as falhas, review e custo', async ({ page }) => {
  await login(page, '#/kanban/' + uid(11))
  const summary = page.getByRole('dialog').getByRole('region', { name: 'Resumo' })
  await expect(summary.locator('span[data-situation]')).toHaveAttribute('data-situation', 'error')
  await expect(summary).toContainText('4 de 131 testes falharam (código 1). Limite de 3 tentativas atingido.')
  await expect(summary.getByRole('progressbar', { name: 'Progresso do card' })).toHaveAttribute('aria-valuenow', '60')
  await expect(summary.getByRole('list', { name: 'De onde vem o progresso' })).toHaveText('Etapa: TestandoCritérios: 1 de 2Tentativa 3 de 3')
  await expect(summary).toContainText('4 de 131 falharam')
  await expect(summary.getByRole('list', { name: 'Testes que falharam' }).getByRole('listitem')).toHaveCount(4)
  await expect(summary).toContainText('precos > arredonda centavos')
  await expect(summary).toContainText('Ainda não houve'); await expect(summary).toContainText('US$ 3,10')
  // O resumo é a primeira coisa do modal, antes de qualquer rolagem, em qualquer largura.
  const top = await page.getByRole('dialog').evaluate(node => node.querySelector('[aria-label=Resumo]')!.getBoundingClientRect().top - node.getBoundingClientRect().top)
  expect(top).toBeLessThan(140)
  await expect(page.getByRole('dialog').getByRole('group', { name: 'Ações do card' }).getByRole('button').first()).toHaveText('Tentar de novo')
  await page.goto('/#/kanban/' + uid(8))
  const other = page.getByRole('dialog').getByRole('region', { name: 'Resumo' })
  await expect(other).toContainText('Aprovada'); await expect(other).toContainText('Simples e bem testado.'); await expect(other).toContainText('64 passaram')
})

test('o pedido de permissão da conversa é respondido dentro do card', async ({ page }) => {
  await login(page, '#/kanban/' + uid(6))
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('region', { name: 'Resumo' }).locator('span[data-situation]')).toHaveAttribute('data-situation', 'permission')
  const ask = dialog.getByRole('article', { name: 'Claude quer usar Bash' })
  await expect(ask).toContainText('bun run migrate --database teste')
  // Atalhos que não valem para uma permissão não aparecem.
  for (const name of ['Tentar de novo', 'Retomar', 'Aprovar']) await expect(dialog.getByRole('button', { name, exact: true })).toHaveCount(0)
  await ask.getByRole('button', { name: 'Permitir desta vez', exact: true }).click()
  await expect(ask).toHaveCount(0)
  const { items } = await mock(page, 'log')
  expect(items!.find(i => i.path.endsWith('/decision'))!.body).toMatchObject({ pending: 'pd-1' })
})

test('ações certas para cada situação', async ({ page }) => {
  await login(page, '#/kanban/' + uid(7))
  const dialog = page.getByRole('dialog'), actions = dialog.getByRole('group', { name: 'Ações do card' })
  // Pronto, esperando o dono: autorizar a review é a ação principal.
  await actions.getByRole('button', { name: 'Autorizar review e merge' }).click()
  await expect(page.getByText('#7 foi para Review.').first()).toBeVisible()
  await expect(actions.getByRole('button', { name: 'Autorizar review e merge' })).toHaveCount(0)
  // Esperando publicar.
  await page.goto('/#/kanban/' + uid(8))
  await actions.getByRole('button', { name: 'Publicar' }).click()
  await page.getByRole('dialog', { name: 'Publicar agora?' }).getByRole('button', { name: 'Publicar' }).click()
  await expect(page.getByText('Publicação iniciada.').first()).toBeVisible()
  await expect(actions.getByRole('button', { name: 'Publicar' })).toHaveCount(0)
  // Limite de uso: a hora em que a IA volta sozinha, e o atalho para tentar já.
  await page.goto('/#/kanban/' + uid(12))
  await expect(dialog.getByRole('region', { name: 'Resumo' })).toContainText(/A IA tenta de novo sozinha às \d\d:\d\d/)
  await expect(actions.getByRole('button', { name: 'Tentar agora' })).toBeVisible()
  await expect(actions.getByRole('button', { name: 'Aprovar' })).toHaveCount(0)
  // Interrompido pelo dono: retomar.
  await page.goto('/#/kanban/' + uid(13))
  await expect(dialog.getByRole('region', { name: 'Resumo' }).locator('span[data-situation]')).toHaveAttribute('data-situation', 'interrupted')
  await actions.getByRole('button', { name: 'Retomar' }).click()
  await expect(page.getByText('Card retomado.').first()).toBeVisible()
  // A fazer: liberar para a IA.
  await page.goto('/#/kanban/' + uid(3))
  await actions.getByRole('button', { name: 'Programar agora' }).click()
  await expect(dialog.getByRole('region', { name: 'Resumo' }).locator('span[data-situation]')).toHaveAttribute('data-situation', 'queued')
})

test('card de conversa: prints ampliáveis, concluir, reabrir, editar o nome e arquivar', async ({ page, isMobile }) => {
  await login(page, '#/kanban/' + uid(10))
  const dialog = page.getByRole('dialog', { name: /Tema escuro nos gráficos/ }), actions = dialog.getByRole('group', { name: 'Ações do card' })
  await expect(dialog.getByRole('region', { name: 'Resumo' })).toContainText('Falta você concluir')
  await expect(dialog).toContainText('Criado de uma conversa, com nome dado pela IA')
  // Ações do motor não existem aqui: o relay as recusaria.
  for (const name of ['Pausar', 'Assumir', 'Mover para', 'Tentar de novo']) await expect(actions.getByRole('button', { name })).toHaveCount(0)
  // Linha do tempo com autor, tipo e hora, e o print que a IA anexou.
  const print = dialog.getByRole('region', { name: 'Linha do tempo' }).locator('li[data-kind=evidence]').first()
  await expect(print).toContainText('IA'); await expect(print).toContainText('Print'); await expect(print.locator('time')).toHaveText(/às \d\d:\d\d/)
  await print.getByRole('button', { name: /^Ampliar/ }).click()
  const viewer = page.getByRole('dialog').last()
  await expect(viewer.getByRole('img').first()).toBeVisible()
  await page.keyboard.press('Escape')
  // Com o print por cima o card fica fora da árvore de acessibilidade, então contar diálogos não prova nada:
  // o que vale é o print sumir e o card continuar aberto.
  await expect(page.getByTestId('viewer-stage')).toHaveCount(0)
  await expect(actions.getByRole('button', { name: 'Concluir' })).toBeVisible()
  // Esc logo depois de abrir o print, antes de a Radix trocar de camada (acontecia com a máquina carregada e com o
  // voltar do Android): fecha só o print, nunca o card junto.
  await print.getByRole('button', { name: /^Ampliar/ }).evaluate(async (button: HTMLElement) => {
    button.click()
    for (let turn = 0; turn < 50; turn++) await Promise.resolve()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
  await expect(page.getByTestId('viewer-stage')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp('#/kanban/' + uid(10) + '$'))
  await expect(actions.getByRole('button', { name: 'Concluir' })).toBeVisible()
  await actions.getByRole('button', { name: 'Concluir' }).click()
  await expect(dialog.getByRole('region', { name: 'Resumo' }).locator('span[data-situation]')).toHaveAttribute('data-situation', 'delivered')
  await expect(dialog.getByRole('region', { name: 'Resumo' }).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  await actions.getByRole('button', { name: 'Reabrir' }).click()
  await expect(actions.getByRole('button', { name: 'Concluir' })).toBeVisible()
  // Editar: só o que é do dono. Agente, projeto e automação são da conversa.
  await actions.getByRole('button', { name: 'Editar' }).click()
  const form = page.getByRole('dialog', { name: 'Editar card #10' })
  await expect(form.getByRole('combobox', { name: 'Projeto' })).toHaveCount(0)
  await expect(form.getByRole('group', { name: 'Quem programa' })).toHaveCount(0)
  await form.getByLabel('Título').fill('Gráficos no tema escuro')
  await form.getByRole('button', { name: 'Salvar' }).click()
  await expect(page.getByText('Card salvo.').first()).toBeVisible()
  const patch = (await mock(page, 'log')).items!.find(i => i.method === 'PATCH' && i.path.endsWith('/kanban/cards/' + uid(10)))!.body
  expect(Object.keys(patch).sort()).toEqual(['acceptance', 'priority', 'spec', 'title', 'version'])
  await expect(page.getByRole('dialog', { name: /Gráficos no tema escuro/ })).toBeVisible()
  await page.getByRole('button', { name: 'Mais ações' }).click()
  await page.getByRole('menuitem', { name: 'Arquivar' }).click()
  await page.getByRole('dialog', { name: 'Arquivar card?' }).getByRole('button', { name: 'Arquivar' }).click()
  await expect(page).toHaveURL(/#\/kanban$/)
  await expect((await column(page, 'Pronto', isMobile)).getByRole('article', { name: /Gráficos no tema escuro/ })).toHaveCount(0)
})

test('comentário ditado, com print colado, e a resposta sobre quando a IA vai ler', async ({ page }) => {
  await fakeSpeech(page)
  await login(page, '#/kanban/' + uid(5))
  const dialog = page.getByRole('dialog'), timeline = dialog.getByRole('region', { name: 'Linha do tempo' }), box = dialog.getByLabel('Comentário')
  await box.fill('Troque a cor: ')
  await timeline.getByRole('button', { name: 'Ditar' }).click()
  await expect(timeline.getByRole('button', { name: 'Parar o ditado' })).toBeVisible()
  await say(page, 'use o verde do tema')
  await timeline.getByRole('button', { name: 'Parar o ditado' }).click()
  await expect(box).toHaveValue('Troque a cor: use o verde do tema')
  await paste(page, box, [{ name: 'tela.png', type: 'image/png', base64: PNG }])
  await expect(timeline.getByRole('list', { name: 'Prints a enviar' }).getByRole('img', { name: 'tela.png' })).toBeVisible()
  await timeline.getByRole('button', { name: 'Comentar' }).click()
  // O card já estava nos testes: a mensagem o devolve para a IA, e a tela diz isso.
  await expect(timeline.getByRole('status').filter({ hasText: 'O card voltou para a IA com a sua mensagem.' })).toBeVisible()
  await expect(box).toHaveValue('')
  await expect(timeline.getByRole('list', { name: 'Prints a enviar' })).toHaveCount(0)
  const mine = timeline.locator('li[data-kind=comment]').last()
  await expect(mine).toContainText('Você'); await expect(mine).toContainText('Comentário'); await expect(mine).toContainText('Troque a cor: use o verde do tema')
  await expect(mine.getByRole('button', { name: /^Ampliar: tela.png/ })).toBeVisible()
  // O print foi junto com o comentário: não aparece de novo como registro solto.
  await timeline.getByRole('tab', { name: 'Tudo' }).click()
  await expect(timeline.getByRole('button', { name: /^Ampliar: tela.png/ })).toHaveCount(1)
  const { items } = await mock(page, 'log')
  const sent = items!.find(i => i.path.endsWith('/comment'))!.body as { toSession: boolean; images: string[] }
  expect(sent.toSession).toBe(true); expect(sent.images).toHaveLength(1)
  expect(items!.find(i => i.path.endsWith('/evidence'))!.body).toMatchObject({ name: 'tela.png', mime: 'image/png', data: PNG })
  // Só o print, anexado pelo botão, sem texto: fica guardado, e a tela explica que a IA não foi avisada.
  await expect(timeline.getByRole('button', { name: 'Anexar print' })).toBeEnabled()
  await timeline.getByLabel('Escolher prints').setInputFiles({ name: 'outra.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') })
  await expect(timeline.getByRole('list', { name: 'Prints a enviar' }).getByRole('img', { name: 'outra.png' })).toBeVisible()
  await timeline.getByRole('button', { name: 'Comentar' }).click()
  await expect(timeline.getByRole('status').filter({ hasText: '1 print guardado no card. Para a IA ver, escreva uma mensagem junto.' })).toBeVisible()
  // Arquivo que não é imagem é recusado na hora.
  await paste(page, box, [{ name: 'notas.txt', type: 'text/plain', base64: 'b2k=' }])
  await expect(timeline.getByRole('alert')).toHaveText('Só imagens PNG, JPEG, WebP ou GIF podem ser anexadas.')
})

test('print grande é reduzido antes de subir', async ({ page }) => {
  await login(page, '#/kanban/' + uid(5))
  const timeline = page.getByRole('dialog').getByRole('region', { name: 'Linha do tempo' }), box = page.getByLabel('Comentário')
  // Ruído não comprime: um PNG de 1800 x 1400 assim passa de 1,5 MB com folga.
  const size = await box.evaluate(async node => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1800, height: 1400 })
    const context = canvas.getContext('2d')!, pixels = context.createImageData(1800, 1400)
    for (let i = 0; i < pixels.data.length; i++) pixels.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256)
    context.putImageData(pixels, 0, 0)
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(file => resolve(file!), 'image/png'))
    const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'grande.png', { type: 'image/png' }))
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
    return blob.size
  })
  expect(size).toBeGreaterThan(1_572_864)
  await timeline.getByRole('button', { name: 'Comentar' }).click()
  await expect(timeline.getByRole('status').filter({ hasText: '1 print guardado no card.' })).toBeVisible({ timeout: 20_000 })
  const body = (await mock(page, 'log')).items!.find(i => i.path.endsWith('/evidence'))!.body as { mime: string; data: string }
  expect(body.mime).toBe('image/jpeg')
  expect(body.data.length * 3 / 4).toBeLessThanOrEqual(1_572_864)
})

test('a resposta do relay muda com a situação do card, e a recusa aparece com o motivo', async ({ page }) => {
  await login(page, '#/kanban/' + uid(3))
  const dialog = page.getByRole('dialog'), timeline = dialog.getByRole('region', { name: 'Linha do tempo' })
  const comment = async (text: string) => { await dialog.getByLabel('Comentário').fill(text); await timeline.getByRole('button', { name: 'Comentar' }).click() }
  // Ainda em A fazer: a IA lê quando pegar o card.
  await comment('Use a biblioteca que já existe.')
  await expect(timeline.getByRole('status').filter({ hasText: 'Guardado. A IA lê quando voltar a trabalhar neste card.' })).toBeVisible()
  // Sem mandar para a IA: só fica registrado.
  await timeline.getByRole('checkbox', { name: 'Enviar para a IA' }).uncheck()
  await comment('Lembrar de avisar o time.')
  await expect(timeline.getByRole('status').filter({ hasText: 'Comentário guardado no card. A IA não foi avisada.' })).toBeVisible()
  // Em andamento, com a conversa viva: a IA recebe na hora.
  await page.goto('/#/kanban/' + uid(6))
  await comment('Pode usar o banco de testes.')
  await expect(timeline.getByRole('status').filter({ hasText: 'A IA recebeu agora.' })).toBeVisible()
  // Em Pronto, a mensagem devolve o card para a IA.
  await page.goto('/#/kanban/' + uid(7))
  await comment('Faltou tratar a queda no meio do envio.')
  await expect(timeline.getByRole('status').filter({ hasText: 'O card voltou para a IA com a sua mensagem.' })).toBeVisible()
  await expect(dialog.getByRole('region', { name: 'Resumo' }).locator('span[data-situation]')).toHaveAttribute('data-situation', 'working')
  // Concluído: não dá para mandar para a IA, e a tela diz por quê em vez de aceitar e perder.
  await page.goto('/#/kanban/' + uid(9))
  await expect(timeline.getByRole('checkbox', { name: 'Enviar para a IA' })).toHaveCount(0)
  await expect(timeline).toContainText('O PR deste card já foi mesclado: para pedir mudanças, crie outro card.')
  await comment('Ficou bom.')
  await expect(timeline.getByRole('status').filter({ hasText: 'A IA não foi avisada.' })).toBeVisible()
  // Recusa do relay (409): o motivo aparece e o texto continua no campo.
  await page.goto('/#/kanban/' + uid(5))
  await page.route('**/v1/kanban/cards/*/comment', route => route.fulfill({ status: 409, json: { error: 'O merge está em andamento. Pause o card antes.' } }))
  await comment('Espere, mude o nome do botão.')
  await expect(timeline.getByRole('alert')).toHaveText('O merge está em andamento. Pause o card antes.')
  await expect(dialog.getByLabel('Comentário')).toHaveValue('Espere, mude o nome do botão.')
})

// ---------- criar e configurar ----------
test('novo card: ditado no título e na descrição, e o Codex desligado com o motivo', async ({ page }) => {
  await fakeSpeech(page)
  await login(page, '#/kanban?novo=1')
  const dialog = page.getByRole('dialog', { name: 'Novo card' })
  await dialog.getByRole('group', { name: 'Falar o nome do card' }).getByRole('button', { name: 'Ditar' }).click()
  await say(page, 'Exportar pedidos em CSV')
  await dialog.getByRole('group', { name: 'Falar o nome do card' }).getByRole('button', { name: 'Parar o ditado' }).click()
  await expect(dialog.getByLabel('Título')).toHaveValue('Exportar pedidos em CSV')
  await dialog.getByRole('group', { name: 'Falar os detalhes do card' }).getByRole('button', { name: 'Ditar' }).click()
  await say(page, 'Botão na tela de pedidos que baixa o mês atual')
  await dialog.getByRole('group', { name: 'Falar os detalhes do card' }).getByRole('button', { name: 'Parar o ditado' }).click()
  await expect(dialog.getByLabel('Descrição')).toHaveValue('Botão na tela de pedidos que baixa o mês atual')
  for (const role of ['Quem programa', 'Quem revisa']) {
    const picker = dialog.getByRole('group', { name: role })
    await expect(picker.getByRole('combobox', { name: 'Agente' }).locator('option', { hasText: 'Codex' })).toBeDisabled()
    await expect(picker.getByRole('combobox', { name: 'Agente' }).locator('option', { hasText: 'Antigravity' })).toBeEnabled()
    await expect(picker.getByRole('list')).toContainText('Codex indisponível: O isolamento do Codex não funciona nesta máquina')
  }
  await dialog.getByRole('group', { name: 'Quem revisa' }).getByRole('combobox', { name: 'Agente' }).selectOption({ label: 'Antigravity (AGY)' })
  await dialog.getByRole('button', { name: 'Criar card' }).click()
  await expect(page.getByText('Card criado.').first()).toBeVisible()
  expect((await mock(page, 'log')).items!.find(i => i.path.endsWith('/kanban/cards'))!.body).toMatchObject({ title: 'Exportar pedidos em CSV', spec: 'Botão na tela de pedidos que baixa o mês atual', coder: null, reviewer: { agent: 'antigravity' } })
})

test('ajustes do projeto: o ambiente de dev vem desligado, explicado, e só liga completo', async ({ page }) => {
  await login(page, '#/kanban?ajustes=' + uid(901))
  const dialog = page.getByRole('dialog', { name: 'Ajustes do projeto' }), dev = dialog.getByRole('region', { name: 'Ambiente de dev' })
  await expect(dialog.getByLabel('Branch de destino')).toHaveValue('main')
  await expect(dialog.getByLabel('Comando de testes')).toHaveValue('bun test')
  await expect(dev).toContainText('Desligado: tudo segue na main.')
  await expect(dev).toContainText('Levar de dev para a main é um passo seu, ainda não automático.')
  const toggle = dev.getByRole('switch', { name: 'Usar o ambiente de dev' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false'); await expect(toggle).toBeDisabled()
  await expect(dev.getByRole('list', { name: 'O que falta para ligar o ambiente de dev' }).getByRole('listitem')).toHaveText(['Informe o comando de publicação em dev.', 'Informe o endereço de dev.'])
  await dev.getByLabel('Publicação em dev').fill('deployer up --env dev')
  await dev.getByLabel('Endereço de dev').fill('https://otg.exemplo.com.br/')
  await expect(dev.getByRole('listitem')).toHaveText(['O endereço de dev precisa ser diferente do de produção.'])
  await expect(toggle).toBeDisabled()
  await dev.getByLabel('Endereço de dev').fill('https://dev.otg.exemplo.com.br/')
  await expect(dev.getByRole('list')).toHaveCount(0)
  await toggle.click()
  await expect(dev).toContainText('Ligado: os cards novos nascem da branch de dev')
  await dialog.getByRole('button', { name: 'Salvar configuração' }).click()
  // O comando de publicação em dev roda na máquina: gravá-lo pede a senha do site.
  await confirmPassword(page)
  await expect(page.getByText('Configuração salva.').first()).toBeVisible()
  const body = (await mock(page, 'log')).items!.find(i => i.method === 'PATCH' && i.path.endsWith('/kanban/projects/' + uid(901)))!.body
  expect(body).toMatchObject({ targetBranch: 'main', dev: { enabled: true, branch: 'dev', deployCommand: 'deployer up --env dev', url: 'https://dev.otg.exemplo.com.br/' } })
  // Fechar não empilha telas: o Voltar não reabre os ajustes.
  await dialog.getByRole('button', { name: 'Fechar' }).click()
  await expect(page).toHaveURL(/#\/kanban$/)
})

test('a lista de projetos diz o que espera por você, leva aos ajustes e desliga o projeto sem pasta', async ({ page }) => {
  await login(page, '#/projetos')
  const row = (name: string) => page.locator('[data-project]').filter({ has: page.getByRole('link', { name, exact: true }) })
  await expect(row('lojamodelo').getByText(/^\d+ precisam de você$/).filter({ visible: true })).toHaveCount(1)
  // A pasta sumiu da máquina: o projeto continua na lista, com o motivo, e não abre sessão.
  await expect(row('Notas').getByText('A pasta /home/demo/notas não existe mais nesta máquina.').filter({ visible: true })).toHaveCount(1)
  await expect(row('Notas').getByRole('button', { name: /^Nova sessão/ })).toHaveCount(0)
  await row('lojamodelo').getByRole('button', { name: 'Ações de lojamodelo' }).click()
  await page.getByRole('menuitem', { name: 'Ajustes e domínio' }).click()
  await expect(page.getByRole('dialog', { name: 'Ajustes do projeto' }).getByRole('combobox', { name: 'Projeto' }).locator('option:checked')).toHaveText('lojamodelo')
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click()
  await expect(page).toHaveURL(new RegExp('#/kanban\\?projeto=' + uid(902) + '$'))
  await expect(page.getByRole('combobox', { name: 'Projeto' })).toHaveValue(uid(902))
})

// ---------- foco e voltar ----------
test('fechar o card devolve o foco ao card do quadro', async ({ page, isMobile }) => {
  await login(page, '#/kanban')
  const title = (await column(page, 'Em andamento', isMobile)).getByRole('article', { name: /Fila de mensagens editável/ }).getByRole('button', { name: 'Fila de mensagens editável' })
  await title.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: /Fila de mensagens editável/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(title).toBeFocused()
})

test('voltar não reabre o card: fechar desfaz a abertura em vez de empilhar', async ({ page, isMobile }) => {
  // No celular o Kanban fica dentro de Sessões.
  await login(page, isMobile ? '#/sessoes' : '#/')
  await (isMobile ? page.getByRole('tab', { name: 'Kanban' }) : page.getByRole('link', { name: /^Kanban/ }).first()).click()
  await expect(page).toHaveURL(/#\/kanban$/)
  // O Painel também tem um "Em andamento": espera ele sair da tela.
  await expect(page.getByRole('heading', { name: 'Kanban', level: 1 })).toBeVisible()
  await (await column(page, 'Em andamento', isMobile)).getByRole('button', { name: 'Fila de mensagens editável' }).click()
  await expect(page).toHaveURL(new RegExp('#/kanban/' + uid(5)))
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click()
  await expect(page).toHaveURL(/#\/kanban$/)
  await page.goBack()
  await expect(page).toHaveURL(isMobile ? /#\/sessoes$/ : /#\/$/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Chegando por um link direto (aviso, conversa), fechar troca a tela em vez de voltar para fora do quadro.
  await page.goto('/#/kanban/' + uid(7) + '?projeto=' + uid(901))
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click()
  await expect(page).toHaveURL(new RegExp('#/kanban\\?projeto=' + uid(901) + '$'))
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('card de conversa com pergunta em aberto: concluir pede confirmação e não é a ação em destaque', async ({ page }) => {
  await login(page, '#/kanban/' + uid(18))
  const dialog = page.getByRole('dialog', { name: /Escolher o formato dos relatórios/ })
  await expect(dialog.getByRole('article', { name: 'Pergunta' })).toBeVisible()
  await dialog.getByRole('group', { name: 'Ações do card' }).getByRole('button', { name: 'Concluir' }).click()
  const confirm = page.getByRole('dialog', { name: 'Concluir mesmo assim?' })
  await expect(confirm).toContainText('A IA ainda espera sua resposta nesta conversa.')
  await confirm.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog.getByRole('article', { name: 'Pergunta' })).toBeVisible()
  const { items } = await mock(page, 'log')
  expect(items!.filter(item => item.path.endsWith('/action'))).toEqual([])
})

test('com as colunas lado a lado, todo card mostra o estado e o resultado dos testes inteiros, sem cortar', async ({ page, isMobile }) => {
  test.skip(isMobile, 'O corte acontecia nas colunas lado a lado.')
  await login(page, '#/kanban')
  const tiles = page.locator('[data-column] article')
  await expect(page.getByRole('region', { name: 'Espera você', exact: true }).getByRole('article', { name: /Exportar relatórios em PDF/ })).toContainText('4 falharam')
  // O rótulo mais largo da tabela: testes que passaram sem a contagem (resultado visto só na conversa).
  await mock(page, 'card', { number: 5, change: { tests: { state: 'passed' } } })
  await expect(tiles.filter({ hasText: 'Fila de mensagens editável' })).toContainText('Testes passaram')
  for (const width of [1680, 1360, 1280]) {
    await page.setViewportSize({ width, height: 860 })
    // Nenhum selo de estado ou de testes está cortado com reticências: o texto cabe na largura dele.
    const cut = await tiles.locator('span[data-situation], span[data-tests]').evaluateAll(nodes => nodes.flatMap(node => [node, ...node.querySelectorAll(':not(.sr-only)')]).filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.textContent))
    expect(cut, 'cortado em ' + width + ' px').toEqual([])
    expect(await tiles.count()).toBeGreaterThan(10)
  }
})

test('ajustes do projeto: mudar o comando de testes pede a senha do site e salva; sem mexer nos comandos salva direto', async ({ page }) => {
  await login(page, '#/kanban')
  const open = async () => { await page.getByRole('button', { name: 'Ajustes do projeto' }).click(); return page.getByRole('dialog', { name: 'Ajustes do projeto' }) }
  const dialog = await open()
  await dialog.getByLabel('Comando de testes').fill('bun test --bail')
  await dialog.getByRole('button', { name: 'Salvar configuração' }).click()
  const ask = page.getByRole('dialog', { name: 'Confirme a sua senha' })
  await expect(ask).toContainText('Os comandos de teste e de publicação rodam na máquina, como o terminal.')
  await confirmPassword(page)
  await expect(page.getByText('Configuração salva.')).toBeVisible()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  const saves = async () => (await mock(page, 'log')).items!.filter(item => item.method === 'PATCH' && item.path.includes('/kanban/projects/'))
  // A primeira tentativa foi recusada (403 com elevate); a segunda, depois da senha, gravou.
  expect((await saves()).map(item => item.body.testCommand)).toEqual(['bun test --bail', 'bun test --bail'])
  // Gravou no servidor: a tela reaberta lê o projeto de novo.
  await dialog.getByRole('button', { name: 'Fechar' }).click()
  const again = await open()
  await expect(again.getByLabel('Comando de testes')).toHaveValue('bun test --bail')
  // Cancelar a senha não grava nada e a tela diz por quê.
  await mock(page, 'elevation')
  await again.getByLabel('Comando de publicação').fill('deployer up')
  await again.getByRole('button', { name: 'Salvar configuração' }).click()
  await page.getByRole('dialog', { name: 'Confirme a sua senha' }).getByRole('button', { name: 'Cancelar' }).click()
  await expect(again.getByRole('alert')).toContainText('Sem a senha não dá para continuar.')
  expect((await saves()).at(-1)!.body.deployCommand).toBe('deployer up')
  await again.getByRole('button', { name: 'Fechar' }).click()
  await expect((await open()).getByLabel('Comando de publicação')).toHaveValue('')
})

test('concluir card de conversa com pedido aberto: confirmado na tela vai com force; recusa 409 do servidor vira a mesma pergunta', async ({ page }) => {
  await login(page, '#/kanban/' + uid(18))
  const dialog = page.getByRole('dialog', { name: /Escolher o formato dos relatórios/ })
  await dialog.getByRole('group', { name: 'Ações do card' }).getByRole('button', { name: 'Concluir' }).click()
  await page.getByRole('dialog', { name: 'Concluir mesmo assim?' }).getByRole('button', { name: 'Concluir' }).click()
  await expect(page.getByText('Card concluído.')).toBeVisible()
  const actions = async () => (await mock(page, 'log')).items!.filter(item => item.path.endsWith('/action')).map(item => item.body)
  expect(await actions()).toEqual([{ action: 'conclude', force: true }])
  // O card #10 parece pronto na tela, mas a conversa dele acabou de abrir uma pergunta: o servidor recusa e explica.
  await page.goto('/#/kanban/' + uid(10))
  const ready = page.getByRole('dialog', { name: /Tema escuro nos gráficos/ })
  await expect(ready.getByRole('group', { name: 'Ações do card' }).getByRole('button', { name: 'Concluir' })).toBeVisible()
  let refused = false
  await page.route('**/v1/kanban/cards/*/action', async (route, request) => {
    if (refused || request.postDataJSON().force) return route.fallback()
    refused = true
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'A conversa ainda espera a resposta de uma pergunta. Responda antes, ou confirme para concluir mesmo assim.', force: true }) })
  })
  await ready.getByRole('group', { name: 'Ações do card' }).getByRole('button', { name: 'Concluir' }).click()
  const confirm = page.getByRole('dialog', { name: 'Concluir mesmo assim?' })
  await expect(confirm).toContainText('A conversa ainda espera a resposta de uma pergunta.')
  await confirm.getByRole('button', { name: 'Concluir' }).click()
  await expect(ready.getByRole('group', { name: 'Ações do card' }).getByRole('button', { name: 'Reabrir' })).toBeVisible()
  expect((await actions()).at(-1)).toEqual({ action: 'conclude', force: true })
})

test('testes que ficaram da tentativa anterior aparecem como tal no quadro e no card; custo não informado nunca vira zero', async ({ page, isMobile }) => {
  await login(page, '#/kanban')
  const waiting = await column(page, 'Espera você', isMobile)
  const tile = waiting.getByRole('article', { name: /Migrar o cadastro de lojas/ })
  await expect(tile.locator('[data-tests][data-previous]')).toContainText('2 falharam')
  await expect(tile.locator('[data-tests]')).toHaveAttribute('data-tone', 'muted')
  await expect(tile).toContainText('da tentativa anterior')
  await tile.getByRole('button', { name: /Migrar o cadastro de lojas/ }).first().click()
  const summary = page.getByRole('dialog').getByRole('region', { name: 'Resumo' })
  await expect(summary).toContainText('2 de 96 falharam')
  await expect(summary).toContainText('Da tentativa anterior')
  await expect(summary.locator('[data-tests]')).toHaveAttribute('data-tone', 'muted')
  await expect(summary).toContainText('Corrigindo os testes, tentativa 2 de 3')
  await expect(summary).toContainText('US$ 1,10')
  // O Antigravity não informa custo: o card diz isso, e não US$ 0,00.
  await page.goto('/#/kanban/' + uid(16))
  const agy = page.getByRole('dialog').getByRole('region', { name: 'Resumo' })
  await expect(agy).toContainText('Não informado')
  await expect(agy).not.toContainText('US$')
})

test('no celular o parecer da review usa a largura toda', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'só na tela estreita')
  await login(page, '#/kanban/' + uid(7))
  await mock(page, 'card', { number: 7, change: { review: { state: 'approved', summary: 'A função está certa e cada caso tem o seu teste.' } } })
  const summary = page.getByRole('dialog').getByRole('region', { name: 'Resumo' })
  const words = summary.getByText('A função está certa', { exact: false })
  await expect(words).toBeVisible()
  const width = (box: { width: number } | null) => box!.width
  expect(width(await summary.locator('dl > div').filter({ hasText: 'Review' }).boundingBox())).toBeGreaterThan(width(await summary.boundingBox()) * 0.8)
})

test('a IA parou sem fazer o commit: o quadro diz o que falta, e abrir a conversa, copiar o SSH e concluir ficam à vista', async ({ page, isMobile, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await login(page, '#/kanban')
  if (isMobile) await page.getByRole('tab', { name: /^Espera você/ }).click()
  const tile = page.getByRole('article', { name: /Corrigir o frete grátis/ }).filter({ visible: true })
  await tile.scrollIntoViewIfNeeded()
  await expect(tile).toContainText('Falta terminar')
  await expect(tile.getByRole('list', { name: 'O que ficou em aberto' }).getByRole('listitem')).toHaveCount(2)
  await tile.getByRole('button', { name: 'Copiar SSH' }).click()
  await expect(tile.getByRole('button', { name: 'Copiado' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^ssh -t .+@/)
  await expect(page).toHaveURL(/#\/kanban$/)
  await tile.getByRole('button', { name: 'Concluir' }).click()
  const confirm = page.getByRole('dialog', { name: 'Concluir mesmo assim?' })
  await expect(confirm).toContainText('Sem commit em lojamodelo: frete.ts, carrinho.tsx.')
  await confirm.getByRole('button', { name: 'Cancelar' }).click()
  expect((await mock(page, 'log')).items!.filter(item => item.path.endsWith('/action'))).toEqual([])
  await tile.getByRole('link', { name: 'Abrir conversa' }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-antiga-1/)
})
