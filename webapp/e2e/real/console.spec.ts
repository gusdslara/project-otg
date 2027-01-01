import { expect, test, type Page } from '@playwright/test'
import { composer, confirmPassword } from '../helpers'

const problems: string[] = []
test.beforeEach(({ page }) => {
  problems.length = 0
  page.on('pageerror', error => problems.push(error.message))
  page.on('console', message => { if (/Content Security Policy|Refused to/i.test(message.text())) problems.push(message.text()) })
})
test.afterEach(() => { expect(problems).toEqual([]) })
async function login(page: Page, hash: string) {
  await page.goto('/' + hash)
  await page.getByLabel('Senha de acesso').fill('senha-de-teste')
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByLabel('Senha de acesso')).toBeHidden()
}

test('conversa, anexo, fila, git, arquivos e terminal no servidor real', async ({ page }) => {
  await login(page, '#/')
  await page.getByRole('button', { name: 'Nova', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nova sessão' })
  await dialog.getByRole('button', { name: /^Agente:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Antigravity/ }).or(page.getByRole('menuitem', { name: /Antigravity/ })).click()
  await dialog.getByRole('button', { name: /^Modo:/ }).click()
  await expect(page.getByRole('menu')).toContainText('Planejar')
  await expect(page.getByRole('menu')).not.toContainText('Automático')
  await page.keyboard.press('Escape')
  await dialog.getByRole('textbox').fill('olá real')
  await dialog.getByRole('button', { name: 'Iniciar conversa' }).click()
  const log = page.getByRole('log')
  await expect(log).toContainText('eco: olá real')
  await expect(page.getByRole('button', { name: 'Enviar', exact: true })).toBeVisible()
  await page.getByLabel('Escolher arquivos').setInputFiles([{ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(1_500_000, 7)]) }])
  await composer(page).fill('devagar com anexo')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(log).toContainText('foto.png')
  await expect(page.getByRole('button', { name: 'Interromper', exact: true }).last()).toBeVisible()
  await composer(page).fill('da fila')
  await page.getByRole('button', { name: 'Colocar na fila' }).click()
  await expect(page.getByRole('region', { name: 'Fila de mensagens' })).toContainText('da fila')
  await expect(log).toContainText('eco: da fila', { timeout: 15_000 })
  await expect(page.getByRole('region', { name: 'Fila de mensagens' })).toBeHidden()

  await page.getByRole('button', { name: 'Abrir painel' }).click()
  const panel = page.getByRole('complementary', { name: 'Lateral da conversa' })
  await panel.getByRole('button', { name: /^M a\.txt/ }).click()
  await expect(panel).toContainText('dois')
  await panel.getByRole('tab', { name: 'Arquivos', exact: true }).click()
  await panel.getByRole('button', { name: /a\.txt/ }).click()
  await panel.getByRole('button', { name: 'Editar' }).click()
  await panel.getByRole('textbox').fill('três')
  await panel.getByRole('button', { name: 'Salvar' }).click()
  // Gravar na pasta do projeto pede a senha de novo.
  await confirmPassword(page, 'senha-de-teste')
  await expect(page.getByText('Arquivo salvo.')).toBeVisible()
  // A senha que acabou de ser confirmada vale também aqui: um toque e o terminal já está aberto.
  await page.getByRole('button', { name: 'Terminal', exact: true }).click()
  await page.locator('.xterm').click()
  await page.waitForTimeout(800)
  await page.keyboard.type('echo real-$((40+2))')
  await page.keyboard.press('Enter')
  await expect(page.locator('.xterm-rows')).toContainText('real-42')
})

test('card do início ao fim no Kanban real: projeto desligado, começar, aprovar mudança, review e entrega', async ({ page }) => {
  await login(page, '#/kanban')
  await expect(page.getByText('Nenhum projeto está com a automação ligada', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Novo card' }).first().click()
  const form = page.getByRole('dialog', { name: 'Novo card' })
  // O agente falso do teste (AGY) sempre pode ser usado. Claude Code e Codex dependem do que está instalado e logado na máquina
  // que roda o teste (o HOME daqui é descartável): quando não podem ser usados aparecem na lista desligados, com o motivo logo abaixo.
  const agents = form.getByRole('combobox', { name: 'Agente' }).first()
  await expect(agents.locator('option')).toHaveText(['Padrão do projeto', /^Claude Code( \(indisponível\))?$/, 'Antigravity (AGY)', /^Codex( \(indisponível\))?$/])
  await expect(agents.locator('option', { hasText: 'Antigravity (AGY)' })).toBeEnabled()
  for (const option of await agents.locator('option', { hasText: '(indisponível)' }).all()) {
    await expect(option).toBeDisabled()
    const name = (await option.textContent())!.replace(' (indisponível)', '')
    await expect(form.getByRole('list', { name: 'Quem programa: indisponíveis' }).getByRole('listitem').filter({ hasText: name })).toHaveText(new RegExp('^' + name + ' indisponível: .{8,}'))
  }
  await form.getByLabel('Título').fill('Somar números')
  await form.getByLabel(/Descrição/).fill('Crie a soma.')
  await form.getByLabel('Começa em').selectOption('todo')
  await form.getByRole('button', { name: 'Criar card' }).click()
  const column = (name: string) => page.getByRole('region', { name, exact: true }).getByRole('article', { name: /Somar números/ })
  await expect(column('A fazer')).toBeVisible()
  await column('A fazer').getByRole('button', { name: /Somar números/ }).click()
  const card = page.getByRole('dialog')
  await expect(card).toContainText('Crie a soma.')
  // Criado em A fazer ele já está liberado: ligada a automação, começa sozinho.
  await card.getByRole('button', { name: 'Ligar automação' }).click()
  await expect(card).toContainText('Aguardando review', { timeout: 30_000 })
  await expect(card.getByRole('link', { name: '#1' }).first()).toHaveAttribute('href', 'https://github.com/dono/app/pull/1')
  // Editar depois que a IA programou pede a decisão do dono antes do merge.
  await card.getByRole('button', { name: 'Editar' }).click()
  await page.getByRole('dialog').getByLabel(/Descrição/).fill('Crie a soma e o teste.')
  await page.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click()
  await expect(card).toContainText('Crie a soma e o teste.')
  await card.getByRole('button', { name: 'Mover para' }).click()
  await page.getByRole('menuitem', { name: /Review/ }).click()
  await card.getByRole('button', { name: 'Aprovar' }).click({ timeout: 30_000 })
  await expect(card).toContainText('Concluído', { timeout: 30_000 })
  await card.getByRole('button', { name: 'Fechar' }).click()
  await expect(column('Concluído')).toBeVisible()
  await page.getByRole('button', { name: 'Parada geral' }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Parar tudo' }).click()
  await expect(page.getByText(/Automação parada/).first()).toBeVisible()
})

test('ajustes do projeto no servidor real: mudar o comando de testes recebe 403 com elevate, pede a senha do site e grava', async ({ page }) => {
  await login(page, '#/kanban')
  const open = async () => { await page.getByRole('button', { name: 'Ajustes do projeto' }).click(); return page.getByRole('dialog', { name: 'Ajustes do projeto' }) }
  const patch = () => page.waitForResponse(response => response.request().method() === 'PATCH' && /\/v1\/kanban\/projects\//.test(response.url()))
  let dialog = await open()
  await expect(dialog.getByLabel('Comando de testes')).toHaveValue('sh teste.sh')
  // O mesmo script por outro caminho: o card do outro teste continua rodando os mesmos testes.
  await dialog.getByLabel('Comando de testes').fill('sh ./teste.sh')
  const refused = patch()
  await dialog.getByRole('button', { name: 'Salvar configuração' }).click()
  const first = await refused
  expect(first.status()).toBe(403)
  expect(await first.json()).toMatchObject({ elevate: true })
  const ask = page.getByRole('dialog', { name: 'Confirme a sua senha' })
  await expect(ask).toContainText('Os comandos de teste e de publicação rodam na máquina, como o terminal.')
  await ask.getByLabel('Senha do site').fill('senha-de-teste')
  const accepted = patch()
  await ask.getByRole('button', { name: 'Confirmar', exact: true }).click()
  expect((await accepted).status()).toBe(200)
  await expect(page.getByText('Configuração salva.')).toBeVisible()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  // Gravou no servidor: a tela reaberta lê o projeto de novo.
  await dialog.getByRole('button', { name: 'Fechar' }).click()
  dialog = await open()
  await expect(dialog.getByLabel('Comando de testes')).toHaveValue('sh ./teste.sh')
  // Com a senha confirmada, a próxima mudança de comando grava direto. Volta ao comando original.
  await dialog.getByLabel('Comando de testes').fill('sh teste.sh')
  const direct = patch()
  await dialog.getByRole('button', { name: 'Salvar configuração' }).click()
  expect((await direct).status()).toBe(200)
  await expect(page.getByRole('dialog', { name: 'Confirme a sua senha' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Fechar' }).click()
  dialog = await open()
  await expect(dialog.getByLabel('Comando de testes')).toHaveValue('sh teste.sh')
})
