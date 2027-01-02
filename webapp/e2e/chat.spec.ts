import type { Locator, Page } from '@playwright/test'
import { composer, confirmPassword, expect, login, mock, openPanel, PASSWORD, quickCommand, test } from './helpers'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
/** Reconhecimento de fala do navegador trocado por um que o teste comanda: window.speech.say(texto). */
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
const sent = async (page: Page, path: string) => (await mock(page, 'log')).items!.filter(item => item.path.endsWith(path)).map(item => item.body)

test('login recusa a senha errada, aceita a certa e não guarda o token', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Senha de acesso').fill('errada')
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByRole('alert')).toContainText('Senha inválida')
  await page.getByLabel('Senha de acesso').fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
})

test('responde uma permissão e uma pergunta direto do Painel', async ({ page }) => {
  await login(page)
  const needs = page.getByRole('region', { name: 'Espera você' })
  const permission = needs.locator('[data-need=permission]')
  await expect(permission.locator('[data-command]')).toContainText('bun run migrate')
  // Há mais do que a linha mostra: permitir só aparece depois de abrir o comando.
  await expect(permission.getByRole('button', { name: 'Permitir desta vez', exact: true })).toHaveCount(0)
  await permission.getByRole('button', { name: 'Ver o comando' }).click()
  await permission.getByRole('button', { name: 'Permitir desta vez', exact: true }).click()
  await expect(permission).toBeHidden()
  await page.getByRole('button', { name: /^CSV/ }).filter({ visible: true }).click()
  await expect(page.getByRole('button', { name: /^CSV/ })).toHaveCount(0)
  const { items } = await mock(page, 'log')
  expect(items!.filter(i => i.path.endsWith('/decision')).map(i => i.body)).toEqual([{ pending: 'pd-1', option: 'allow' }, { pending: 'pd-2', answers: { 'Formato do relatório?': 'CSV' } }])
})

test('envia com anexo e acompanha a resposta ao vivo', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  await expect(page.getByRole('heading', { name: 'Reconexão corrigida' })).toBeVisible()
  await page.getByLabel('Escolher arquivos').setInputFiles([{ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.alloc(2_300_000, 7) }, { name: 'log.txt', mimeType: 'text/plain', buffer: Buffer.from('linha') }])
  await expect(page.getByRole('listitem', { name: 'foto.png' })).toContainText('2,2 MB')
  await composer(page).fill('Veja os arquivos')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  const log = page.getByRole('log')
  await expect(log).toContainText('Recebi: Veja os arquivos')
  await expect(log).toContainText('Li foto.png, log.txt.')
  await expect(page.getByRole('button', { name: 'Enviar', exact: true })).toBeVisible()
  const { items } = await mock(page, 'log')
  expect(items!.filter(i => i.path.endsWith('/part'))).toHaveLength(4)
  expect(items!.find(i => i.path.endsWith('/message'))!.body.attachments).toHaveLength(2)
})

test('um arquivo com erro pode ser enviado de novo sem perder os outros', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  await mock(page, 'uploads', { fail: 1 })
  await page.getByLabel('Escolher arquivos').setInputFiles([{ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') }])
  const chip = page.getByRole('listitem', { name: 'a.txt' })
  await expect(chip).toContainText('Falha simulada')
  await composer(page).fill('oi')
  await expect(page.getByRole('button', { name: 'Enviar', exact: true })).toBeDisabled()
  await chip.getByRole('button', { name: /Tentar de novo/ }).click()
  await expect(page.getByRole('button', { name: 'Enviar', exact: true })).toBeEnabled()
})

test('mensagens entram na fila, podem ser editadas, reordenadas e enviadas agora', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  await composer(page).fill('sem parar, por favor')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Interromper', exact: true }).last()).toBeVisible()
  for (const text of ['primeira', 'segunda']) { await composer(page).fill(text); await page.getByRole('button', { name: 'Colocar na fila' }).click(); await expect(composer(page)).toHaveValue('') }
  const queue = page.getByRole('region', { name: 'Fila de mensagens' })
  await expect(queue.getByRole('listitem')).toHaveText([/primeira/, /segunda/])
  await queue.getByRole('button', { name: 'Subir na fila' }).click()
  await expect(queue.getByRole('listitem')).toHaveText([/segunda/, /primeira/])
  await queue.getByRole('button', { name: 'Editar mensagem' }).first().click()
  await queue.getByRole('textbox').fill('segunda corrigida')
  await queue.getByRole('button', { name: 'Salvar' }).click()
  await queue.getByRole('button', { name: 'Tirar da fila' }).last().click()
  await expect(queue.getByRole('listitem')).toHaveText([/segunda corrigida/])
  await composer(page).fill('urgente')
  await page.getByRole('button', { name: 'Enviar agora', exact: true }).click()
  const log = page.getByRole('log')
  await expect(log).toContainText('Recebi: urgente', { timeout: 12_000 })
  await expect(log).toContainText('Recebi: segunda corrigida', { timeout: 12_000 })
})

test('depois de uma queda recebe o que perdeu, sem repetir', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  const log = page.getByRole('log')
  await expect(log).toContainText('Reconexão corrigida')
  await mock(page, 'message', { session: 's-relay', text: 'antes da queda' })
  await expect(log.getByText('antes da queda')).toHaveCount(1)
  await page.context().setOffline(true)
  await mock(page, 'drop')
  await mock(page, 'message', { session: 's-relay', text: 'durante a queda' })
  await expect(page.getByText('Sem internet. O que você vê é a última atualização.')).toBeVisible()
  await page.context().setOffline(false)
  await expect(log.getByText('durante a queda')).toHaveCount(1)
  await expect(log.getByText('antes da queda')).toHaveCount(1)
  await mock(page, 'epoch')
  await mock(page, 'message', { session: 's-relay', text: 'depois do reinício' })
  await expect(log.getByText('depois do reinício')).toHaveCount(1)
})

test('carrega mensagens anteriores e volta para a lista no mesmo lugar', async ({ page, isMobile }) => {
  await page.addInitScript(() => { localStorage.setItem('otg-sessions-group', 'projeto') })
  await login(page, '#/sessoes')
  await page.getByRole('region', { name: 'lojamodelo' }).getByRole('button', { name: /Mostrar mais/ }).click()
  const row = page.locator('main').getByRole('link', { name: /Tarefa antiga número 20/ })
  await row.scrollIntoViewIfNeeded()
  const before = await row.evaluate(node => node.getBoundingClientRect().top)
  await row.click()
  await expect(composer(page)).toBeVisible()
  if (isMobile) await page.getByRole('button', { name: 'Voltar', exact: true }).click(); else await page.goBack()
  await expect(row).toBeInViewport()
  await expect.poll(async () => Math.abs(await row.evaluate(node => node.getBoundingClientRect().top) - before)).toBeLessThan(4)
  await page.goto('/#/s/casa/s-longa')
  const log = page.getByRole('log')
  await expect(log).toContainText('Resposta antiga 70')
  await expect(log.getByText('Pergunta antiga 1', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Mensagens anteriores' }).click()
  await expect(log.getByText('Pergunta antiga 1', { exact: true })).toHaveCount(1)
})

test('terminal pede a senha, digita e respeita a CSP', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('button', { name: 'Ações da conversa' }).click()
  await page.getByRole('menuitem', { name: 'Terminal', exact: true }).click()
  await page.getByLabel('Senha do site').fill('errada')
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click()
  await expect(page.getByText('Senha incorreta. Tente de novo.')).toBeVisible()
  await page.getByLabel('Senha do site').fill(PASSWORD)
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click()
  const screen = page.locator('.xterm-rows')
  await expect(screen).toContainText('demo@casa')
  await page.locator('.xterm').click()
  await page.keyboard.type('echo funcionou')
  await page.keyboard.press('Enter')
  await expect(screen).toContainText(/funcionou\s*demo@casa|funcionou.*funcionou/)
})

test('o terminal abre com um toque, no cabeçalho ou, no celular, no campo de mensagem, e volta o mesmo depois de fechado', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  const button = page.getByRole('button', { name: 'Terminal', exact: true }), panel = page.getByRole('complementary', { name: 'Lateral da conversa' })
  await button.click()
  await confirmPassword(page)
  await expect(page.locator('.xterm-rows')).toContainText('demo@casa')
  // Antes da primeira senha digitada ali, a pessoa sabe quem mais lê o terminal; depois, o aviso não volta.
  await panel.getByRole('note').getByRole('button', { name: 'Entendi' }).click()
  await expect(panel.getByRole('note')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Fechar painel' }).click()
  await expect(panel).toHaveCount(0)
  // De volta, é o mesmo terminal, sem abrir outro nem pedir a senha.
  await button.click()
  await expect(page.locator('.xterm-rows')).toContainText('demo@casa')
  await expect(panel.getByRole('button', { name: /^Encerrar terminal/ })).toHaveCount(1)
  await expect(panel.getByRole('note')).toHaveCount(0)
})

test('entra por ssh com outra conta sem sair da conversa, e o próximo toque já usa esse acesso', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  const button = page.getByRole('button', { name: 'Terminal', exact: true }), panel = page.getByRole('complementary', { name: 'Lateral da conversa' }), rows = page.locator('.xterm-rows')
  await button.click()
  await confirmPassword(page)
  await expect(rows).toContainText('demo@casa')
  await panel.getByRole('button', { name: 'Com qual conta entrar: devops' }).click()
  await page.getByRole('menuitem', { name: 'Entrar por ssh com outra conta' }).click()
  const dialog = page.getByRole('dialog', { name: 'Entrar em Desktop de casa por ssh' })
  await dialog.getByLabel('Usuário do ssh').fill('ubuntu')
  await dialog.getByRole('button', { name: 'Testar conexão' }).click()
  await dialog.getByText('É a mesma impressão digital').click()
  await dialog.getByRole('button', { name: 'Salvar e entrar' }).click()
  await expect(rows).toContainText('ubuntu@desktop-de-casa')
  await expect(panel.getByRole('button', { name: 'Com qual conta entrar: ubuntu' })).toBeVisible()
  await panel.getByRole('button', { name: 'Fechar painel' }).click()
  await button.click()
  await expect(rows).toContainText('ubuntu@desktop-de-casa')
  await expect(panel.getByRole('button', { name: /^Encerrar terminal/ })).toHaveCount(1)
})

test('duas conversas lado a lado: na estreita o terminal fica no campo de mensagem e não disputa o cabeçalho', async ({ page, isMobile }) => {
  test.skip(isMobile, 'lado a lado é da tela larga')
  const button = page.getByRole('button', { name: 'Terminal', exact: true })
  await page.setViewportSize({ width: 1024, height: 860 })
  await login(page, '#/s/casa/s-relay?lado=notebook~s-site')
  await expect(button.first()).toBeVisible()
  for (const item of await button.all()) expect(await item.evaluate(node => node.closest('header') === null)).toBe(true)
})

test('terminal legível também com movimento reduzido', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('button', { name: 'Terminal', exact: true }).click()
  await confirmPassword(page)
  const rows = page.locator('.xterm-rows')
  await expect(rows).toContainText('demo@casa')
  // Texto e fundo do terminal nunca podem sair da mesma cor. O xterm pinta o fundo do tema na área de rolagem.
  const luminance = await rows.evaluate(node => {
    const light = (value: string) => { const [r, g, b] = value.match(/[\d.]+/g)!.map(Number); return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255 }
    const area = node.closest('.xterm')!.querySelector('.xterm-scrollable-element')!
    return [light(getComputedStyle(node).color), light(getComputedStyle(area).backgroundColor)]
  })
  expect(Math.abs(luminance[0]! - luminance[1]!), 'texto ' + luminance[0] + ', fundo ' + luminance[1]).toBeGreaterThan(0.4)
})

for (const colorScheme of ['light', 'dark'] as const) test('terminal: texto sobre fundo colorido continua legível, tema ' + colorScheme, async ({ page }) => {
  await page.emulateMedia({ colorScheme })
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('button', { name: 'Terminal', exact: true }).click()
  await confirmPassword(page)
  await expect(page.locator('.xterm-rows')).toContainText('demo@casa')
  await page.locator('.xterm').click()
  // Como a barra do tmux e do htop (preto no verde), uma pasta do ls (azul no verde), o erro em destaque (branco no vermelho)
  // e um programa com cores próprias de 24 bits.
  for (const [code, text] of [['30;42', 'BAR'], ['34;42', 'PST'], ['37;41', 'ERR'], ['38;2;90;90;90;48;2;20;30;60', 'COR']]) { await page.keyboard.press('Escape'); await page.keyboard.type('[' + code + 'm' + text) }
  const ratio = (text: string) => page.locator('.xterm-rows span', { hasText: text }).last().evaluate(node => {
    const light = (value: string) => { const [r, g, b] = value.match(/[\d.]+/g)!.slice(0, 3).map(v => { const c = Number(v) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
    const cs = getComputedStyle(node), [a, b] = [light(cs.color), light(cs.backgroundColor)]
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  })
  await expect(page.locator('.xterm-rows span', { hasText: 'COR' }).last()).toHaveCSS('background-color', 'rgb(20, 30, 60)')
  for (const text of ['BAR', 'PST', 'ERR', 'COR']) { await expect(page.locator('.xterm-rows')).toContainText(text); expect(await ratio(text), text).toBeGreaterThanOrEqual(4.45) }
})

test('mudanças: prepara, faz commit e vê o diff; arquivos: edita e salva', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  await openPanel(page)
  const panel = page.getByRole('complementary', { name: 'Lateral da conversa' })
  await panel.getByRole('button', { name: /^M relay\.ts/ }).click()
  await expect(panel).toContainText('const novo = true')
  await panel.getByRole('button', { name: 'Preparar src/relay.ts' }).click()
  await panel.getByLabel('Mensagem do commit').fill('fix: teste')
  await panel.getByRole('button', { name: 'Criar commit com 2 arquivos' }).click()
  await expect(page.getByText('Commit criado.')).toBeVisible()
  await panel.getByRole('tab', { name: 'Arquivos', exact: true }).click()
  await panel.getByRole('button', { name: /README\.md/ }).click()
  await panel.getByRole('button', { name: 'Editar' }).click()
  await panel.getByRole('textbox').fill('# Novo título')
  await panel.getByRole('button', { name: 'Salvar' }).click()
  await confirmPassword(page)
  await expect(page.getByText('Arquivo salvo.')).toBeVisible()
})

test('fechar o painel ou trocar de aba não apaga o arquivo em edição nem a mensagem do commit', async ({ page, isMobile }) => {
  await login(page, '#/s/casa/s-relay')
  const panel = page.getByRole('complementary', { name: 'Lateral da conversa' })
  // Na tela estreita o painel é uma camada e o Esc também o fecha.
  const close = async () => { if (isMobile) await page.keyboard.press('Escape'); else await panel.getByRole('button', { name: 'Fechar painel' }).click(); await expect(panel).toBeHidden() }
  await openPanel(page)
  await panel.getByLabel('Mensagem do commit').fill('fix: texto pela metade')
  await close(); await openPanel(page)
  await expect(panel.getByLabel('Mensagem do commit')).toHaveValue('fix: texto pela metade')
  await panel.getByRole('tab', { name: 'Arquivos', exact: true }).click()
  await panel.getByRole('button', { name: /README\.md/ }).click()
  await panel.getByRole('button', { name: 'Editar' }).click()
  await panel.getByRole('textbox').fill('# Texto que não pode sumir')
  await close(); await openPanel(page)
  await panel.getByRole('tab', { name: 'Arquivos', exact: true }).click()
  await expect(panel.getByRole('textbox', { name: 'Conteúdo de README.md' })).toHaveValue('# Texto que não pode sumir')
  await panel.getByRole('button', { name: 'Salvar' }).click()
  await confirmPassword(page)
  await expect(page.getByText('Arquivo salvo.')).toBeVisible()
  // Salvo, o arquivo deixa de estar em edição.
  await close(); await openPanel(page)
  await panel.getByRole('tab', { name: 'Arquivos', exact: true }).click()
  await expect(panel.getByRole('button', { name: /README\.md/ })).toBeVisible()
})

test('começa uma conversa nova e @ sugere arquivos do projeto', async ({ page, isMobile }) => {
  await login(page)
  await page.getByRole('button', { name: 'Nova', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nova sessão' })
  const text = dialog.getByRole('textbox')
  await text.fill('Leia @src/re')
  await dialog.getByRole('option', { name: /relay\.ts/ }).click()
  await expect(text).toHaveValue('Leia @src/relay.ts ')
  await dialog.getByRole('button', { name: 'Iniciar conversa' }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-/)
  await expect(page.getByRole('log')).toContainText('Recebi: Leia @src/relay.ts')
  if (isMobile) return
  // A resposta acaba em um segundo, e a conversa passa para "Concluído" na barra lateral: não some.
  const talks = page.getByRole('navigation', { name: 'Conversas' }), lane = (name: string) => talks.getByRole('group', { name, exact: true })
  await expect(lane('Concluído')).toContainText('Leia @src/relay.ts')
  await composer(page).fill('Siga sem parar')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(lane('Em andamento')).toContainText('Leia @src/relay.ts')
  await expect(lane('Concluído')).not.toContainText('Leia @src/relay.ts')
  // O grupo fecha, e continua fechado ao voltar.
  await lane('Concluído').getByRole('button', { name: /^Concluído/ }).click()
  await expect(lane('Concluído').getByRole('link').filter({ visible: true })).toHaveCount(0)
  await page.reload(); await login(page)
  await expect(lane('Concluído').getByRole('button', { name: /^Concluído/ })).toHaveAttribute('aria-expanded', 'false')
  await expect(lane('Espera você').getByRole('link').first()).toBeVisible()
})

test('a conversa mostra o estado, o progresso com a tarefa atual, os testes e o card, em qualquer largura', async ({ page }) => {
  await login(page, '#/s/casa/s-fila')
  await expect(page.locator('header span[data-situation=working]')).toHaveText('Em andamento')
  const progress = page.getByRole('region', { name: 'Andamento' })
  await expect(progress.getByRole('progressbar', { name: 'Progresso da conversa' })).toHaveAttribute('aria-valuenow', /^\d+$/)
  // A conversa é de um card do motor: o percentual é o do card, e as tarefas vão ao lado, em palavras.
  await expect(progress).toContainText(/\d+% do card · \d de 4 tarefas/)
  await expect(progress).toContainText('Rodar a suíte inteira')
  await expect(progress).toContainText('Testes rodando')
  await progress.getByRole('link', { name: /^Abrir o card 5: / }).click()
  await expect(page).toHaveURL(/#\/kanban\/00000000-0000-4000-8000-000000000005/)
})

test('impedida, falhou e interrompida dizem o motivo e oferecem a ação que retoma', async ({ page }) => {
  await login(page, '#/s/casa/s-limite')
  const blocked = page.getByRole('region', { name: 'Impedida' })
  await expect(blocked).toContainText('Limite de uso até 18:00')
  await expect(page.locator('header span[data-situation=blocked]')).toContainText('Impedida')
  // O motivo aparece uma vez só, no aviso com a ação: a mensagem do sistema com o mesmo texto não se repete na conversa.
  await expect(page.getByRole('log')).toContainText('Troque o robô de preços por uma fila de trabalhos.')
  await expect(page.getByRole('log')).not.toContainText('Limite de uso até')
  await blocked.getByRole('button', { name: 'Tentar de novo' }).click()
  await expect(page.getByRole('log')).toContainText('Recebi: Tente de novo.')
  await page.goto('/#/s/casa/s-parada')
  const stopped = page.getByRole('region', { name: 'Interrompida' })
  await expect(stopped).toContainText('Você interrompeu a IA.')
  await stopped.getByRole('button', { name: 'Continuar' }).click()
  await expect(stopped).toBeHidden()
  await page.goto('/#/s/casa/s-erro')
  const failed = page.getByRole('region', { name: 'Falhou' })
  await expect(failed).toContainText('O agente foi fechado no meio do trabalho.')
  await expect(failed.getByRole('button', { name: 'Tentar de novo' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Andamento' })).toContainText('4 de 131 falharam')
  expect(await sent(page, '/message')).toEqual([{ session: 's-limite', text: 'Tente de novo.' }, { session: 's-parada', text: 'Continue de onde parou.' }])
})

test('ao interromper, a ação que estava em execução aparece parada, não girando', async ({ page }) => {
  await login(page, '#/s/casa/s-fila')
  const log = page.getByRole('log')
  await expect(log.getByLabel('Em execução')).toBeVisible()
  await page.getByRole('button', { name: 'Ações da conversa' }).click()
  await page.getByRole('menuitem', { name: 'Interromper' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Interromper' }).click()
  await expect(page.getByRole('region', { name: 'Interrompida' })).toBeVisible()
  await expect(log.getByLabel('Parou sem terminar')).toBeVisible()
  await expect(log.getByLabel('Em execução')).toHaveCount(0)
})

test('os prints que a IA tirou aparecem em miniatura e abrem no visualizador com zoom', async ({ page }) => {
  await login(page, '#/s/casa/s-direta')
  const shots = page.getByRole('list', { name: 'Imagens da IA' })
  await expect(shots.getByRole('button', { name: /^Ampliar: / })).toHaveCount(2)
  await expect(shots.getByRole('img').first()).toBeVisible()
  await shots.getByRole('button', { name: /^Ampliar: / }).first().click()
  const viewer = page.getByRole('dialog')
  await expect(viewer.getByRole('status')).toContainText('1 de 2')
  await expect(viewer.getByRole('link', { name: 'Baixar' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viewer).toBeHidden()
})

test('depois de enviar uma imagem a conversa continua no fim', async ({ page }) => {
  await login(page, '#/s/casa/s-longa')
  const log = page.getByRole('log')
  await expect(log).toContainText('Resposta antiga 70')
  await page.getByLabel('Escolher arquivos').setInputFiles([{ name: 'tela.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') }])
  await composer(page).fill('Veja a tela')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(log).toContainText('Li tela.png.')
  await expect(log.getByRole('button', { name: 'Ampliar: tela.png' }).getByRole('img')).toBeVisible()
  await expect.poll(() => log.evaluate(node => Math.round(node.scrollHeight - node.scrollTop - node.clientHeight))).toBeLessThan(8)
  await expect(page.getByRole('button', { name: 'Ir para o fim' })).toHaveCount(0)
})

test('dita a mensagem, a outra resposta de uma pergunta e o comando rápido', async ({ page }) => {
  await fakeSpeech(page)
  await login(page, '#/s/casa/s-relay')
  await composer(page).fill('Depois ')
  await page.getByRole('form', { name: 'Mensagem' }).getByRole('button', { name: 'Ditar' }).click()
  await say(page, 'rode a suíte inteira')
  await expect(composer(page)).toHaveValue('Depois rode a suíte inteira')
  await page.goto('/#/sessoes?situacao=voce')
  const question = page.getByRole('article', { name: 'Pergunta' })
  await question.getByRole('button', { name: 'Ditar' }).click()
  await say(page, 'os dois formatos')
  await expect(question.getByRole('textbox', { name: 'Outra resposta' })).toHaveValue('os dois formatos')
  await question.getByRole('button', { name: 'Parar o ditado' }).click()
  await question.getByRole('button', { name: 'Enviar resposta' }).click()
  await expect(question).toBeHidden()
  const command = await quickCommand(page)
  await command.getByRole('button', { name: 'Ditar' }).click()
  await say(page, 'iniciar no otg com: corrigir o menu')
  await expect(command.getByRole('textbox', { name: 'O que você quer fazer?' })).toHaveValue('iniciar no otg com: corrigir o menu')
  expect(await sent(page, '/decision')).toEqual([{ pending: 'pd-2', answers: { 'Formato do relatório?': 'os dois formatos' } }])
})

test('o comando rápido mostra o que entendeu e só inicia a conversa depois de confirmado', async ({ page }) => {
  await login(page)
  const command = await quickCommand(page)
  await command.getByRole('textbox', { name: 'O que você quer fazer?' }).fill('corrigir o menu do celular')
  await command.getByRole('button', { name: 'Interpretar' }).click()
  const proposal = command.getByRole('region', { name: 'O que foi entendido' })
  await expect(proposal.getByRole('heading', { name: 'Iniciar uma conversa' })).toBeVisible()
  await expect(proposal).toContainText('project-otg')
  await expect(proposal).toContainText('corrigir o menu do celular')
  await expect(proposal).toContainText('ganha sozinha um card no Kanban')
  expect(await sent(page, '/start')).toEqual([])
  await proposal.getByRole('button', { name: 'Iniciar conversa' }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-/)
  await expect(page.getByRole('log')).toContainText('Recebi: corrigir o menu do celular')
  await expect(page.getByRole('region', { name: 'Andamento' }).getByRole('link', { name: /^Abrir o card \d+: corrigir o menu do celular/ })).toBeVisible()
  // A conversa nasce com o modelo e o esforço que a proposta mostrou, os últimos usados com esse agente, como em "Nova sessão".
  expect(await sent(page, '/start')).toEqual([{ project: 'p-otg', agent: 'claude', text: 'corrigir o menu do celular', model: 'claude-opus-5-6', effort: 'high' }])
})

test('nova conversa mostra o que cada agente faz e por que uma opção está desligada', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: 'Nova', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nova sessão' })
  // Abre no agente da conversa mais recente da pessoa.
  await expect(dialog.getByText(/^Antigravity \(AGY\) nesta máquina: recebe .+ · faz perguntas · planeja antes de mexer · programa e revisa cards\.$/)).toBeVisible()
  await dialog.getByRole('combobox', { name: 'Projeto' }).click()
  const places = dialog.getByRole('listbox', { name: 'Projeto' })
  await expect(places.getByRole('option', { name: /^Notas/ })).toHaveAttribute('aria-disabled', 'true')
  await places.getByRole('option', { name: 'site' }).click()
  await dialog.getByRole('button', { name: /^Agente: / }).click()
  const picker = page.getByRole('dialog', { name: 'Agente, modelo e esforço' })
  await picker.getByRole('tab', { name: 'Codex (indisponível)' }).click()
  await expect(picker.getByRole('tabpanel')).toContainText('Instale o Codex nesta máquina.')
  await expect(picker.getByRole('radio')).toHaveCount(0)
})

test('o agente que não recebe áudio barra o anexo na entrada, com o motivo, e não oferece gravar', async ({ page }) => {
  // s-limite é uma conversa do Codex, que nesta máquina só recebe imagem e arquivo.
  await login(page, '#/s/casa/s-limite')
  const form = page.getByRole('form', { name: 'Mensagem' })
  await form.getByLabel('Escolher arquivos').setInputFiles([{ name: 'recado.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('som') }, { name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('oi') }])
  await expect(page.getByRole('alert').filter({ hasText: 'Codex não recebe áudio nesta máquina: recado.mp3 ficou de fora.' })).toBeVisible()
  await expect(form.getByRole('listitem', { name: 'notas.txt' })).toBeVisible()
  await expect(form.getByRole('listitem', { name: 'recado.mp3' })).toHaveCount(0)
  await form.getByRole('button', { name: 'Anexar' }).click()
  await expect(page.getByRole('menuitem', { name: /Arquivos/ })).toContainText('Codex recebe imagem e arquivo')
  await expect(page.getByRole('menuitem', { name: 'Gravar áudio' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect((await sent(page, '/uploads')).map(item => item.name)).toEqual(['notas.txt'])
})

test('o aviso rápido não cobre o campo de mensagem no celular', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'No computador o aviso fica no canto, fora da conversa.')
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('button', { name: 'Ações da conversa' }).click()
  await page.getByRole('menuitem', { name: 'Copiar caminho da pasta' }).click()
  const toast = page.locator('[aria-live=polite] > [role=status], [aria-live=polite] > [role=alert]').first()
  await expect(toast).toBeVisible()
  const [notice, field, header] = await Promise.all([toast.boundingBox(), page.getByRole('form', { name: 'Mensagem' }).boundingBox(), page.locator('header').first().boundingBox()])
  expect(notice!.y + notice!.height).toBeLessThanOrEqual(field!.y)
  expect(notice!.y).toBeGreaterThanOrEqual(header!.y + header!.height)
})

test('no computador o aviso rápido não cobre o campo de mensagem nem os botões do painel lateral', async ({ page, isMobile }) => {
  test.skip(isMobile, 'No celular o aviso fica no alto.')
  const toast = page.locator('[aria-live=polite] > [role=status], [aria-live=polite] > [role=alert]').first()
  const clear = async (what: Locator) => { const [notice, box] = await Promise.all([toast.boundingBox(), what.boundingBox()]); expect(notice!.y + notice!.height <= box!.y || notice!.x + notice!.width <= box!.x || notice!.x >= box!.x + box!.width).toBe(true) }
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('button', { name: 'Ações da conversa' }).click()
  await page.getByRole('menuitem', { name: 'Copiar caminho da pasta' }).click()
  await expect(toast).toBeVisible()
  await clear(page.getByRole('form', { name: 'Mensagem' }))
  await page.goto('/#/projetos?lado=projeto:vps/p-loja')
  const sheet = page.locator('[data-sheet]')
  await expect(sheet.locator('footer')).toBeVisible()
  await sheet.getByRole('button', { name: /^Copiar/ }).first().click()
  await expect(toast).toBeVisible()
  await clear(sheet.locator('footer'))
})

test('o menu aberto enquanto a conversa carrega continua aberto quando ela chega; sem menu, o campo ganha o foco', async ({ page, isMobile }) => {
  test.skip(isMobile, 'No celular o campo não pede o foco.')
  let hold = true
  await page.route(/\/v1\/sessions\/s-relay/, async route => { while (hold) await new Promise(resolve => setTimeout(resolve, 50)); await route.continue() })
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('button', { name: 'Conta: Ana Souza' }).click()
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(composer(page)).toHaveCount(0)
  hold = false
  await expect(composer(page)).toBeVisible()
  await page.waitForTimeout(300)
  await expect(page.getByRole('menu')).toBeVisible()
  await page.goto('about:blank')
  await login(page, '#/s/casa/s-relay')
  await expect(composer(page)).toBeFocused()
})

test('com o celular deitado sobra conversa para ler, mesmo com um pedido aberto', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Tela baixa é o celular deitado.')
  await page.setViewportSize({ width: 740, height: 360 })
  await login(page, '#/s/casa/s-perm')
  await expect(page.getByRole('article', { name: 'Claude quer usar Bash' })).toBeVisible()
  const feed = await page.getByRole('log').boundingBox()
  // Antes sobravam 74 px: duas linhas de conversa.
  expect(feed!.height).toBeGreaterThanOrEqual(130)
  // O pedido e o campo de mensagem continuam alcançáveis rolando a parte de baixo.
  await page.getByRole('form', { name: 'Mensagem' }).scrollIntoViewIfNeeded()
  await expect(composer(page)).toBeInViewport()
})

test('comando rápido: mensagem para uma conversa e mover um card viram proposta, e só valem depois de confirmar', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  await composer(page).fill('rascunho que já estava aqui')
  await page.goto('/#/')
  const command = await quickCommand(page)
  await command.getByRole('textbox', { name: 'O que você quer fazer?' }).fill('diga na conversa Corrigir a reconexão do relay: rode os testes de novo')
  await command.getByRole('button', { name: 'Interpretar' }).click()
  const proposal = command.getByRole('region', { name: 'O que foi entendido' })
  await expect(proposal.getByRole('heading', { name: 'Enviar uma mensagem' })).toBeVisible()
  await expect(proposal).toContainText('Corrigir a reconexão do relay')
  await expect(proposal.getByRole('textbox', { name: 'Mensagem' })).toHaveValue('rode os testes de novo')
  expect(await sent(page, '/message')).toEqual([])
  await proposal.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-relay/)
  // A mensagem aparece na conversa, e o rascunho que estava no campo continua lá.
  await expect(page.getByRole('log')).toContainText('rode os testes de novo')
  await expect(composer(page)).toHaveValue('rascunho que já estava aqui')
  expect(await sent(page, '/message')).toEqual([{ session: 's-relay', text: 'rode os testes de novo' }])

  // Mover um card: pelo Kanban do OTG, com proposta. Nada vai ao GitHub.
  await page.goto('/#/')
  await quickCommand(page)
  await command.getByRole('textbox', { name: 'O que você quer fazer?' }).fill('mova o card #1 para a coluna A fazer')
  await command.getByRole('button', { name: 'Interpretar' }).click()
  await expect(proposal.getByRole('heading', { name: 'Mover um card' })).toBeVisible()
  await expect(proposal).toContainText('#1 Resumo diário por voz no relógio')
  await expect(proposal).toContainText('Ideias'); await expect(proposal).toContainText('A fazer')
  expect(await sent(page, '/move')).toEqual([])
  await proposal.getByRole('button', { name: 'Mover card' }).click()
  await expect(page).toHaveURL(/#\/kanban\/00000000-0000-4000-8000-000000000001/)
  expect(await sent(page, '/move')).toMatchObject([{ column: 'todo' }])
  expect(await sent(page, '/github')).toEqual([])
})

test('um número só: conversa de card do motor mostra o percentual do card, com as tarefas em palavras, na conversa, no Painel e em Sessões', async ({ page }) => {
  // O card #6 está em 22%; a lista da conversa dele tem 1 de 3 tarefas feitas e 1 em andamento (50% pela conta das tarefas).
  await login(page, '#/s/casa/s-perm')
  const progress = page.getByRole('region', { name: 'Andamento' })
  const bar = progress.getByRole('progressbar', { name: 'Progresso da conversa' })
  await expect(bar).toHaveAttribute('aria-valuenow', '22')
  await expect(progress).toContainText('22% do card · 1 de 3 tarefas')
  await expect(progress).not.toContainText('50%')
  // O card da mesma tarefa mostra o mesmo número.
  await page.goto('/#/kanban/00000000-0000-4000-8000-000000000006')
  await expect(page.getByRole('dialog').getByRole('region', { name: 'Resumo' }).getByRole('progressbar', { name: 'Progresso do card' })).toHaveAttribute('aria-valuenow', '22')
  // No Painel e em Sessões, a conversa que trabalha num card do motor (#5, em 60%) mostra o número do card.
  for (const hash of ['#/', '#/sessoes']) {
    await page.goto('/' + hash)
    const row = page.getByRole('main').getByRole('article', { name: 'Fila de mensagens editável' }).filter({ visible: true }).first()
    await expect(row.getByRole('progressbar', { name: 'Progresso de Fila de mensagens editável' })).toHaveAttribute('aria-valuenow', '60')
    await expect(row).toContainText('60%'); await expect(row).toContainText('2 de 4 tarefas')
    await expect(row).not.toContainText('63%')
  }
  // O card anda ao vivo e a linha acompanha, sem recarregar.
  await mock(page, 'live', { number: 5, change: { progress: { percent: 71, done: 3, total: 4, label: 'Abrindo o PR' } } })
  await expect(page.getByRole('main').getByRole('article', { name: 'Fila de mensagens editável' }).filter({ visible: true }).first()).toContainText('71%')
})

test('conversa sem card do motor tira o percentual das tarefas e diz a conta', async ({ page }) => {
  // O card #16 nasceu da conversa (não é do motor): 1 de 5 tarefas feita e 1 em andamento dão 30%.
  await login(page, '#/s/notebook/s-site')
  const progress = page.getByRole('region', { name: 'Andamento' })
  await expect(progress.getByRole('progressbar', { name: 'Progresso da conversa' })).toHaveAttribute('aria-valuenow', '30')
  await expect(progress).toContainText('30% · 1 de 5 tarefas, 1 em andamento')
  await expect(progress).not.toContainText('do card')
})

test('o rascunho da mensagem é durável por conversa: volta em outra aba, some ao enviar e ao sair da conta', async ({ page, context }) => {
  await login(page, '#/s/casa/s-relay')
  await composer(page).fill('ideia pela metade')
  await expect.poll(() => page.evaluate(() => [localStorage.getItem('otg-draft/casa/s-relay'), sessionStorage.getItem('otg-draft/casa/s-relay')])).toEqual(['ideia pela metade', null])
  // Outra aba do mesmo navegador não herda o sessionStorage: só um rascunho durável aparece nela.
  // A primeira aba sai do console antes: o navegador limita as conexões ao vivo por endereço.
  await page.goto('about:blank')
  const other = await context.newPage()
  await login(other, '#/s/casa/s-relay')
  await expect(composer(other)).toHaveValue('ideia pela metade')
  // Em outra conversa o campo está vazio.
  await other.goto('/#/s/casa/s-fila')
  await expect(composer(other)).toHaveValue('')
  await other.goto('/#/s/casa/s-relay')
  await expect(composer(other)).toHaveValue('ideia pela metade')
  await other.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(other.getByRole('log')).toContainText('ideia pela metade')
  await expect.poll(() => other.evaluate(() => localStorage.getItem('otg-draft/casa/s-relay'))).toBeNull()
  // Sair da conta apaga o que ficou escrito nas outras conversas.
  await other.goto('/#/s/casa/s-fila')
  await composer(other).fill('não mandei ainda')
  await expect.poll(() => other.evaluate(() => localStorage.getItem('otg-draft/casa/s-fila'))).toBe('não mandei ainda')
  await other.goto('/#/ajustes')
  await other.getByRole('button', { name: 'Sair', exact: true }).click()
  await other.getByRole('dialog', { name: 'Sair do OTG?' }).getByRole('button', { name: 'Sair' }).click()
  await expect(other.getByLabel('Senha de acesso')).toBeVisible()
  expect(await other.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('otg-draft/')))).toEqual([])
  await other.close()
})

test('com a máquina sem conexão a ação que rodava para de girar e de contar o tempo', async ({ page }) => {
  await login(page, '#/s/casa/s-fila')
  const log = page.getByRole('log')
  await expect(log.locator('.animate-spin').first()).toBeVisible()
  await mock(page, 'online', { pc: 'casa', online: false })
  await expect(page.getByText('A máquina está sem conexão. O que você escrever fica guardado aqui', { exact: false })).toBeVisible({ timeout: 15_000 })
  await expect(log.locator('.animate-spin')).toHaveCount(0)
})

test('girar o celular com o seletor aberto não o fecha', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'O computador abre um painel, e não a folha.')
  await login(page)
  await page.getByRole('button', { name: 'Nova', exact: true }).first().click()
  const form = page.getByRole('dialog', { name: 'Nova sessão' })
  await expect(form.getByRole('combobox', { name: 'Projeto' })).toBeEnabled()
  await form.getByRole('button', { name: /^Agente: / }).click()
  const picker = page.getByRole('dialog', { name: 'Agente, modelo e esforço' })
  for (const [width, height] of [[844, 390], [390, 844]] as const) {
    await page.setViewportSize({ width, height })
    // A folha que saía devolvia o foco um instante depois, e era isso que fechava o painel.
    await page.waitForTimeout(400)
    await expect(picker).toBeVisible()
  }
  await picker.getByRole('button', { name: 'Usar esta escolha' }).click()
  await expect(picker).toHaveCount(0)
  await expect(form).toBeVisible()
})
