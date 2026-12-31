import type { Page } from '@playwright/test'
import { install } from './a11y/measure'
import { composer, confirmPassword, expect, login, mock, test } from './helpers'

// A parada por falta de uso no simulador: cada situação posta por /__mock/energia. Ligar e parar são da nuvem, uma etapa por nuvemPasso.
const scene = (page: Page, name: string, more: object = {}, pc = 'casa') => mock(page, 'energia', { pc, scene: name, ...more })
const step = (page: Page, pc = 'casa') => mock(page, 'nuvemPasso', { pc })
const strip = (page: Page) => page.getByRole('region', { name: 'Vai parar por falta de uso' })
const energy = (page: Page) => page.getByRole('region', { name: 'Energia', exact: true })
const TEXT = 'Confira a fila e rode os testes'
/** O que mudou alguma coisa no intermediador; o pedido que esbarrou na senha vai de novo, igual, e conta uma vez. */
const changes = async (page: Page, end: string) => [...new Map(((await mock(page, 'log')).items ?? []).filter(item => item.path.endsWith(end)).map(item => [JSON.stringify(item.body), item.body])).values()]
/** Troca a situação e abre de novo, como quem chega agora. */
async function reopen(page: Page, hash: string) { await page.goto('about:blank'); await login(page, hash) }

test('a contagem aparece em qualquer tela; adiar tira a faixa e diz quem segura, e cancelar devolve a regra', async ({ page }) => {
  test.slow()
  await scene(page, 'contagem')
  await login(page, '#/kanban')
  await expect(strip(page)).toContainText('Desktop de casa para às')
  await expect(strip(page)).toContainText(/\d:\d\d$|\d:\d\d/)
  await strip(page).getByRole('button', { name: 'Por quê?' }).click()
  await expect(strip(page)).toContainText('Nada roda nela há 51 min.')
  await strip(page).getByRole('button', { name: 'Adiar 1 h' }).click()
  await expect(strip(page)).toHaveCount(0)
  expect(await changes(page, 'machines/casa/power/hold')).toMatchObject([{ action: 'hold' }])
  await page.goto('/#/maquinas/casa')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Ligada por: Mantida ligada por Ana Souza' }).click()
  await main.getByRole('button', { name: 'Cancelar: Mantida ligada por Ana Souza' }).click()
  // Solto o pedido, a contagem volta de onde o servidor disser.
  await expect(strip(page)).toBeVisible()
})
test('"Parar agora" na faixa é a mesma confirmação de sempre, e nada para sem ela', async ({ page }) => {
  await scene(page, 'contagem')
  await login(page, '#/')
  await strip(page).getByRole('button', { name: 'Parar agora' }).click()
  await expect(page.getByRole('dialog', { name: 'Parar Desktop de casa?' })).toBeVisible()
  await page.keyboard.press('Escape')
  expect(await changes(page, 'power/run')).toEqual([])
  // Os endereços que a notificação abre: o motivo de não ter adiado, e a confirmação.
  await page.goto('/#/maquinas/casa?aviso=nao-adiou')
  await expect(strip(page).getByRole('alert')).toContainText('Nada foi adiado')
  await strip(page).getByRole('button', { name: 'Fechar o aviso' }).click()
  await expect(strip(page).getByRole('alert')).toHaveCount(0)
  await page.goto('/#/maquinas/casa?parar=casa')
  await expect(page.getByRole('dialog', { name: 'Parar Desktop de casa?' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#\/maquinas\/casa$/)
})
test('manter ligada: por algumas horas, com motivo, e quem não administra não segura sem prazo', async ({ page }) => {
  await scene(page, 'livre')
  await login(page, '#/maquinas/casa')
  const main = page.getByRole('main'), dialog = page.getByRole('dialog', { name: 'Manter Desktop de casa ligada' })
  await main.getByRole('button', { name: /^Nada rodando\. O aviso de parada vem às / }).click()
  await main.getByRole('button', { name: 'Manter ligada até…' }).click()
  await dialog.getByText('8 h', { exact: true }).click()
  await dialog.getByLabel('Motivo (opcional)').fill('importação')
  await dialog.getByRole('button', { name: 'Manter ligada' }).click()
  await expect(dialog).toBeHidden()
  await expect(main.getByRole('listitem').filter({ hasText: 'Mantida ligada por Ana Souza: importação' })).toContainText('até')
  await mock(page, 'me', { user: 'u-caio' })
  await reopen(page, '#/maquinas/casa')
  await main.getByRole('button', { name: /^Ligada por/ }).click()
  await expect(main.getByRole('button', { name: /^Cancelar: / })).toHaveCount(0)
  // O pedido de outra pessoa conta, sem o nome dela; o próprio aparece e se cancela.
  await expect(main.getByText(/Ana Souza|importação/)).toHaveCount(0)
  await main.getByRole('button', { name: 'Manter ligada até…' }).click()
  await expect(dialog.getByText('24 h', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Sem prazo', { exact: true })).toHaveCount(0)
  await dialog.getByText('3 h', { exact: true }).click()
  await dialog.getByRole('button', { name: 'Manter ligada' }).click()
  await main.getByRole('button', { name: 'Cancelar: Mantida ligada por Caio Reis' }).click()
  await expect(main.getByText('Mantida ligada por Caio Reis')).toHaveCount(0)
})
test('no quadro, o card de uma máquina parada espera por ela, e o rótulo ao lado do nome fica inteiro numa linha', async ({ page }) => {
  await scene(page, 'parada')
  await login(page, '#/kanban')
  const cards = page.locator('[data-card]').filter({ has: page.locator('[data-origin="Desktop de casa"]') }).filter({ hasText: 'Esperando a máquina' })
  if (page.viewportSize()!.width < 1024) await page.getByRole('tab', { name: /^Em andamento/ }).first().click()
  await expect(cards.first()).toContainText('Desktop de casa não está ligada agora.')
  // As outras máquinas podem estar sem conexão de verdade; esta não.
  await expect(page.locator('[data-card]').filter({ has: page.locator('[data-origin="Desktop de casa"]') }).filter({ hasText: /sem conexão|não responde/i })).toHaveCount(0)
  for (const width of page.viewportSize()!.width < 1024 ? [390, 360] : [1440, 1280]) {
    await page.setViewportSize({ width, height: 860 })
    const labels = page.getByRole('main').locator('[data-origin="Desktop de casa"]').getByText('parada', { exact: true }).filter({ visible: true })
    await expect(labels.first()).toBeVisible()
    expect(await labels.evaluateAll(list => list.map(item => { const range = document.createRange(); range.selectNodeContents(item); return [range.getClientRects().length, item.scrollWidth <= item.clientWidth || getComputedStyle(item).display === 'inline'] }))).toEqual((await labels.all()).map(() => [1, true]))
  }
})
test('quem perde o acesso com um pedido guardado lê o motivo, copia o próprio texto e apaga', async ({ page }) => {
  await mock(page, 'me', { user: 'u-caio' })
  await scene(page, 'parada')
  await login(page, '#/s/casa/s-relay')
  await composer(page).fill(TEXT)
  await page.getByRole('button', { name: 'Pedir para ligar' }).click()
  await expect(page.locator('[data-job="waiting"]')).toBeVisible()
  await mock(page, 'energia', { pc: 'casa', perde: true })
  await reopen(page, '#/maquinas')
  const lost = page.getByRole('region', { name: 'Pedidos que não chegaram' })
  await expect(lost).toContainText('Seu acesso a esta máquina mudou antes de ela voltar.')
  await expect(lost).toContainText(TEXT)
  await expect(page.getByText('Desktop de casa')).toHaveCount(0)
  await lost.getByRole('button', { name: 'Apagar este pedido' }).click()
  await expect(lost).toHaveCount(0)
})
test('produção: ligar uma chave mostra o que sai do ar e pede o nome; o horário, e o que fazer com o que roda, valem junto com a outra', async ({ page }) => {
  await mock(page, 'nuvem', { pc: 'vps', scene: 'ligada', provider: 'hostinger' })
  await login(page, '#/maquinas/vps?aba=ajustes')
  const section = energy(page), hour = section.getByRole('switch', { name: 'Desligar em um horário' }), idle = section.getByRole('switch', { name: 'Desligar quando ficar ociosa' }), form = section.getByRole('form', { name: 'Horário de ficar desligada' })
  await expect(section).toContainText('Parar não reduz a conta.')
  await expect(hour).not.toBeChecked(); await expect(idle).not.toBeChecked()
  const sign = async () => {
    const ask = page.getByRole('dialog', { name: 'Deixar VPS de produção desligar sozinha?' }), accept = ask.getByRole('button', { name: 'Aceitar' })
    await expect(ask).toContainText('app.exemplo.com')
    await expect(accept).toBeDisabled()
    await ask.getByLabel('Digite VPS de produção para confirmar').fill('VPS de produção')
    await accept.click()
  }
  await hour.click()
  await confirmPassword(page)
  await sign()
  await expect(hour).toBeChecked()
  await expect(section).toContainText('Fica desligada: todos os dias, das 00:00 às 07:00.')
  await form.getByLabel('Das', { exact: true }).fill('23:00')
  await form.getByRole('button', { name: 'Salvar o horário' }).click()
  await sign()
  await expect(section).toContainText('Fica desligada: todos os dias, das 23:00 às 07:00.')
  await form.getByRole('radio', { name: /^Parar tudo na hora/ }).click()
  await sign()
  await expect(form.getByRole('radio', { name: /^Parar tudo na hora/ })).toBeChecked()
  await idle.click()
  await sign()
  await expect(idle).toBeChecked(); await expect(hour).toBeChecked()
  expect((await changes(page, 'machines/vps/power')).filter(body => (body as { confirm?: string }).confirm)).toMatchObject([
    { sleep: { on: true, from: '00:00', to: '07:00', busy: 'wait' }, observe: false }, { sleep: { from: '23:00' } }, { sleep: { from: '23:00', busy: 'force' } }, { mode: 'idle', observe: false }])
})
test('a observação mostra quando teria parado, e só começa a parar por escolha; dá para desligar a chave', async ({ page }) => {
  await scene(page, 'observada')
  await login(page, '#/maquinas/casa?aba=ajustes')
  const section = energy(page)
  await expect(section).toContainText('e ainda estaria parada')
  await expect(section.getByRole('listitem')).toHaveCount(6)
  await section.getByRole('button', { name: 'Ver as 8 vezes' }).click()
  await expect(section.getByRole('listitem')).toHaveCount(8)
  await section.getByRole('button', { name: 'Começar a parar' }).click()
  await confirmPassword(page)
  await expect(section).not.toContainText('Só observando')
  await section.getByRole('switch', { name: 'Desligar quando ficar ociosa' }).click()
  await expect(section.getByRole('switch', { name: 'Desligar quando ficar ociosa' })).not.toBeChecked()
  expect(await changes(page, 'machines/casa/power')).toEqual([{ observe: false }, { mode: 'never' }])
})
test('bloqueada, a tela diz o que falta e leva até lá', async ({ page }) => {
  await scene(page, 'bloqueada', { block: 'expiring' })
  await login(page, '#/maquinas/casa?aba=ajustes')
  const note = energy(page).getByRole('note').filter({ hasText: 'Por enquanto ela não para sozinha.' })
  await expect(note).toContainText('vence em menos de 7 dias')
  await note.getByRole('button', { name: 'Trocar a chave' }).click()
  await expect(page).toHaveURL(/lado=nuvem%3Acasa%2Fconta/)
})

test('ligar e começar: a máquina liga, o pedido entra uma vez e a conversa abre sozinha', async ({ page }) => {
  test.slow()
  await scene(page, 'parada')
  await login(page, '#/maquinas/casa')
  await page.getByRole('main').getByRole('button', { name: 'Ligar e começar…' }).click()
  const sheet = page.getByRole('dialog', { name: 'Nova sessão' })
  await expect(sheet.getByRole('combobox', { name: 'Máquina' })).toHaveValue('Desktop de casa')
  await sheet.getByRole('textbox', { name: 'O que você quer fazer?' }).fill(TEXT)
  await sheet.getByRole('button', { name: 'Ligar e começar' }).click()
  await confirmPassword(page)
  await expect(sheet).toContainText('Ligando a máquina para começar')
  await expect(sheet).toContainText('Etapa 1 de 3: Ligar a máquina')
  for (let index = 0; index < 4; index++) await step(page)
  await expect(page).toHaveURL(/#\/s\/casa\/s-/, { timeout: 25_000 })
  // Só a mensagem da pessoa: a resposta do simulador repete o pedido no meio de uma frase, e às vezes já chegou.
  await expect(page.getByRole('log').getByRole('paragraph').filter({ hasText: new RegExp('^' + TEXT + '$') })).toHaveCount(1)
  expect(await changes(page, 'machines/casa/wake')).toMatchObject([{ start: true, call: { route: 'POST start', body: { text: TEXT } } }])
})
test('na conversa parada: a mensagem espera, sair da tela não a perde, e o que não chegou volta para o campo', async ({ page }) => {
  test.slow()
  await scene(page, 'parada')
  await login(page, '#/s/casa/s-relay')
  await expect(page.getByText('A conversa abre quando a máquina ligar')).toBeVisible()
  await expect(page.getByRole('main').getByText(/sem conexão/i)).toHaveCount(0)
  await composer(page).fill(TEXT)
  await page.getByRole('button', { name: 'Ligar e começar' }).click()
  await confirmPassword(page)
  const job = page.locator('[data-job]')
  await expect(job).toContainText('Pode sair desta tela: o pedido continua.')
  await expect(composer(page)).toHaveValue('')
  await page.goto('/#/maquinas/casa')
  await expect(job).toContainText(TEXT)
  await page.goto('/#/s/casa/s-relay')
  await scene(page, undefined as never, { fate: 'expired' })
  await expect(composer(page)).toHaveValue(TEXT, { timeout: 15_000 })
  await expect(page.getByText(/^O pedido não chegou e voltou para o campo\./)).toBeVisible()
  await expect(job).toHaveCount(0)
})
test('talvez entregue não se repete sozinho: a tela manda conferir a conversa', async ({ page }) => {
  test.slow()
  await scene(page, 'parada')
  await login(page, '#/s/casa/s-relay')
  await composer(page).fill(TEXT)
  await page.getByRole('button', { name: 'Ligar e começar' }).click()
  await confirmPassword(page)
  await expect(page.locator('[data-job="starting"]')).toBeVisible()
  await scene(page, undefined as never, { fate: 'maybe' })
  for (let index = 0; index < 4; index++) await step(page)
  const job = page.locator('[data-job="maybe"]')
  await expect(job).toContainText('A máquina não confirmou. Confira a conversa antes de mandar de novo.', { timeout: 20_000 })
  await expect(composer(page)).toHaveValue('')
  await job.getByRole('button', { name: 'Voltar o texto para o campo' }).click()
  await expect(composer(page)).toHaveValue(TEXT)
})
test('quem não liga máquinas pede: o pedido fica guardado, quem administra é avisado e nada liga', async ({ page }) => {
  await mock(page, 'me', { user: 'u-caio' })
  await scene(page, 'parada')
  await login(page, '#/s/casa/s-relay')
  await composer(page).fill(TEXT)
  await expect(page.getByRole('button', { name: 'Ligar e começar' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Pedir para ligar' }).click()
  const job = page.locator('[data-job="waiting"]')
  await expect(job).toContainText('Guardado para quando ela voltar')
  await job.getByRole('button', { name: 'Cancelar o pedido' }).click()
  await expect(composer(page)).toHaveValue(TEXT)
  expect(await changes(page, 'power/start')).toEqual([])
  expect(await changes(page, 'machines/casa/wake')).toMatchObject([{ start: false, ask: true }])
})
test('com a máquina parada o painel segue útil: como ela estava, as conversas e os gráficos', async ({ page }) => {
  await scene(page, 'parada', { card: true })
  await login(page, '#/maquinas/casa')
  const main = page.getByRole('main'), portrait = main.getByRole('region', { name: 'Como ela estava' })
  await expect(main).toContainText('Parada para economizar desde')
  await expect(portrait).toContainText(/visto (hoje|ontem) às/)
  await expect(portrait.getByRole('link', { name: /Corrigir a reconexão do relay/ })).toBeVisible()
  await expect(portrait.getByRole('link', { name: /Migrar o cadastro de lojas/ })).toContainText('Migrar')
  await expect(main.getByRole('region', { name: 'Esperando ela ligar' })).toContainText('Paginar a lista de pedidos')
  await portrait.getByRole('button', { name: /^RAM/ }).click()
  const sheet = page.getByRole(page.viewportSize()!.width < 1024 ? 'dialog' : 'complementary', { name: /RAM/ })
  await expect(sheet).toContainText('Parada. Medidas lidas até')
  await expect(page.getByRole('main').getByText(/sem conexão/i)).toHaveCount(0)
})
test('a máquina que para com a página aberta deixa a última lista lida, uma vez só, com o endereço para copiar', async ({ page, isMobile }) => {
  // No celular o filtro está em Projetos.
  await login(page, isMobile ? '#/projetos' : '#/')
  await page.getByRole('button', { name: 'Máquina: todas' }).filter({ visible: true }).click()
  await page.locator('[role^=menuitem]').filter({ hasText: 'Desktop de casa' }).click()
  await page.goto('/#/maquinas/casa')
  const units = page.getByRole('region', { name: 'No ar e rodando' })
  await expect(units.locator('[data-unit]').first()).toBeVisible()
  await scene(page, 'parada')
  await expect(units).toContainText('Parada. Lista lida', { timeout: 15_000 })
  await expect(units.locator('[data-copy]').first()).toBeVisible()
  await expect(page.locator('[data-portrait]')).toBeVisible()
  await expect(page.getByText('O que servia')).toHaveCount(0)
  // Em nenhum canto da tela, nem no pé do menu: parada não é problema de conexão.
  await expect(page.getByText(/sem conexão/i)).toHaveCount(0)
  if (!isMobile) await expect(page.getByRole('status').filter({ hasText: 'Desktop de casa · parada' })).toBeVisible()
})

/** Mede a tela aberta em cada largura, no claro e no escuro: contraste AA, alvo de toque e rolagem lateral. */
async function measure(page: Page, touch: boolean, what: string) {
  for (const [width, height] of touch ? [[390, 844], [360, 740], [768, 1024]] as const : [[1440, 900], [1280, 800], [1024, 768]] as const) {
    await page.setViewportSize({ width, height })
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const found = await page.evaluate(async min => { await window.otgA11y.settled(); return [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()] }, touch ? 44 : 24)
      expect(found, [what, width, colorScheme].join(' ')).toEqual([])
    }
  }
}
/** O nome de um botão da tela em cada idioma, para abrir as mesmas partes em todos. */
const WORDS = {
  'pt-BR': { change: 'Ajustar', by: /^Ligada por/, start: 'Ligar e começar', limits: 'Cards e limites', why: 'Por quê?' },
  en: { change: 'Adjust', by: /^On because of/, start: 'Turn on and start', limits: 'Cards and limits', why: 'Why?' },
  es: { change: 'Ajustar', by: /^Encendida por/, start: 'Encender y empezar', limits: 'Tarjetas y límites', why: '¿Por qué?' },
  fr: { change: 'Ajuster', by: /^Allumée pour/, start: 'Démarrer et commencer', limits: 'Cartes et limites', why: 'Pourquoi ?' },
} as const
for (const language of ['pt-BR', 'en', 'es', 'fr'] as const) test('cada situação cabe de 360 a 1440 px, no claro e no escuro, com contraste AA e alvo de 44 px: ' + language, async ({ page }, info) => {
  test.setTimeout(240_000)
  const touch = info.project.name === 'celular', words = WORDS[language]
  await page.addInitScript(install)
  // O idioma da conta vale mais que o do navegador.
  await page.route(/\/v1\/me$/, async route => { const response = await route.fetch(), json = await response.json() as { user?: { language: string } }; if (json.user) json.user.language = language; await route.fulfill({ response, json }) })
  const hours = { hours: [{ days: [1, 2, 3, 4, 5], from: '20:00', to: '07:00' }], startAt: [{ days: [1, 2, 3, 4, 5], at: '08:30' }] }, settings = 'maquinas/casa?aba=ajustes', talk = 's/casa/s-relay'
  const views: [name: string, more: object, hash: string, ready?: () => Promise<unknown>][] = [
    ['contagem', {}, '', () => page.locator('[data-strip]').getByRole('button', { name: words.why }).click()],
    ['uso', {}, 'maquinas/casa', () => page.getByRole('main').getByRole('button', { name: words.by }).click()],
    ['uso', { rule: hours }, settings, async () => { await page.getByRole('button', { name: words.change }).click(); await page.getByText(words.limits, { exact: true }).click() }],
    ['uso', { rule: { sleep: { on: true, days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '07:00', busy: 'force' } } }, settings, () => expect(page.locator('[data-sleep]')).toBeVisible()],
    ['contagem', { asleep: true }, '', () => page.locator('[data-strip]').getByRole('button', { name: words.why }).click()],
    ['observada', {}, settings, () => expect(page.locator('[data-watching]')).toBeVisible()],
    ['bloqueada', { block: 'expiring' }, settings, () => expect(page.locator('[data-block]')).toBeVisible()],
    ['parada', { card: true }, 'maquinas/casa', () => expect(page.locator('[data-portrait]')).toBeVisible()],
    ['parada', {}, talk, async () => { await page.locator('main textarea').fill(TEXT); await page.getByRole('button', { name: words.start }).click(); await page.getByRole('dialog').locator('input[type=password]').fill('otg-demo-1234'); await page.keyboard.press('Enter'); await expect(page.locator('[data-job="starting"]')).toBeVisible() }],
  ]
  for (const [name, more, hash, ready] of views) {
    await mock(page, 'reset')
    await scene(page, name, more)
    await page.setViewportSize(touch ? { width: 390, height: 844 } : { width: 1440, height: 900 })
    await page.goto('about:blank'); await page.context().clearCookies(); await page.goto('/#/' + hash)
    await page.locator('input[type=password]').first().fill('otg-demo-1234'); await page.keyboard.press('Enter')
    await ready?.()
    await measure(page, touch, [name, hash].join(' '))
  }
})
