import type {} from '../src/lib/native'
import { expect, login, mock, PASSWORD, sideways, test } from './helpers'

test('aparelhos: confirma a senha, libera o terminal e revoga', async ({ page }) => {
  await login(page, '#/ajustes')
  await page.getByRole('button', { name: 'Confirmar senha' }).click()
  await page.getByLabel('Senha do site').fill(PASSWORD)
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click()
  const row = page.getByRole('listitem').filter({ hasText: 'Celular S23' })
  await row.getByRole('switch', { name: 'Terminal' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Liberar' }).click()
  await expect(row.getByText('Terminal liberado')).toBeVisible()
  await row.getByRole('button', { name: 'Revogar' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Revogar' }).click()
  await expect(row).toHaveCount(0)
})

test('dentro do app usa as credenciais dele, abre notificações e trata o botão voltar', async ({ page }) => {
  const token = ((await (await page.request.post('/v1/login', { data: { password: PASSWORD } })).json()) as { token: string }).token
  await page.addInitScript(value => {
    const calls: string[] = []
    Object.assign(window, { calls, OtgNative: { session: () => JSON.stringify({ theme: 'dark', pcs: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: value }] }), expired: () => {}, back: () => {}, openExternal: (url: string) => calls.push('abrir ' + url), haptic: () => {}, setBadge: (text: string) => calls.push('selo ' + text) } })
  }, token)
  await page.goto('/?app=android')
  await expect(page.getByRole('heading', { name: 'Entrada' })).toBeVisible()
  expect(await page.evaluate(() => window.otgBack!())).toBe(false)
  await page.evaluate(() => window.otgOpen!('#/s/s-relay?pc=casa'))
  await expect(page.getByRole('heading', { name: 'Reconexão corrigida' })).toBeVisible()
  await page.getByRole('link', { name: 'documentação do SSE' }).click()
  await page.getByRole('button', { name: 'Ações da conversa' }).click()
  expect(await page.evaluate(() => window.otgBack!())).toBe(true)
  await expect(page.getByRole('menu')).toBeHidden()
  await page.getByRole('button', { name: 'Abrir painel' }).click()
  await expect(page.getByRole('complementary', { name: 'Painel da conversa' })).toBeVisible()
  expect(await page.evaluate(() => window.otgBack!())).toBe(true)
  await expect(page.getByRole('complementary', { name: 'Painel da conversa' })).toBeHidden()
  await page.evaluate(() => window.otgBack!())
  await expect(page.getByRole('heading', { name: 'Entrada' })).toBeVisible()
  await page.evaluate(() => window.otgShare!([{ name: 'foto.txt', mime: 'text/plain', data: btoa('oi') }]))
  await expect(page.getByRole('dialog', { name: 'Nova sessão' }).getByRole('listitem', { name: 'foto.txt' })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { calls: string[] }).calls)).toEqual(expect.arrayContaining(['abrir https://html.spec.whatwg.org/multipage/server-sent-events.html']))
})

test('servidores: túnel, logs, domínio local e DNS público', async ({ page }) => {
  await login(page, '#/servidores')
  await page.getByLabel('Porta local').fill('5173')
  await page.getByRole('button', { name: 'Abrir túnel' }).click()
  await expect(page.getByRole('link', { name: 'Testar URL' })).toHaveAttribute('href', 'https://p5173.dev.exemplo.com.br/')
  await page.getByRole('button', { name: 'Subir dev' }).click()
  await page.getByRole('button', { name: 'Logs' }).first().click()
  await expect(page.getByRole('dialog')).toContainText('pronto na porta 5173')
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar', exact: true }).last().click()
  await page.getByRole('button', { name: 'Domínio local' }).first().click()
  await expect(page.getByLabel('Slug')).toHaveValue('project-otg')
  await page.getByRole('button', { name: 'Expor domínio local' }).click()
  await expect(page.getByText('project-otg', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Carregar domínios' }).click()
  await expect(page.getByLabel('Domínio', { exact: true })).toHaveValue('exemplo.com.br')
  await page.getByRole('button', { name: 'Publicar DNS' }).click()
  await expect(page.getByText('app.exemplo.com.br', { exact: true })).toBeVisible()
})

test('PC desligado mostra como conectar e gera o código', async ({ page }) => {
  await login(page, '#/pcs/termux')
  await expect(page.getByRole('heading', { name: /Conectar Celular/ })).toBeVisible()
  await page.getByRole('button', { name: 'Gerar código seguro' }).click()
  await expect(page.getByText('Pronto para copiar')).toBeVisible()
  await expect(page.getByText(/OTG_ENROLL_CODE='codigo-de-exemplo/).first()).toBeVisible()
  await mock(page, 'online', { pc: 'termux', online: true })
  await expect(page.getByRole('heading', { name: 'Entrada' })).toBeVisible({ timeout: 12_000 })
})

test('issues, quadro do GitHub e projetos continuam disponíveis', async ({ page }) => {
  await login(page, '#/projetos')
  await page.getByRole('link', { name: 'Issues' }).first().click()
  await expect(page.getByText('Terminal some ao girar o celular')).toBeVisible()
  await page.goto('/#/quadro')
  await page.getByRole('button', { name: 'Mover Publicar no hub de apps' }).click()
  await page.getByRole('menuitem', { name: 'Feito' }).click()
  await expect(page.getByRole('region', { name: 'Feito' })).toContainText('Publicar no hub de apps')
})

test('todas as telas cabem em 360 px e em 1920 px', async ({ page }) => {
  await login(page)
  for (const width of [360, 1920]) {
    await page.setViewportSize({ width, height: 800 })
    for (const hash of ['#/', '#/sessoes', '#/kanban', '#/projetos', '#/servidores', '#/ajustes', '#/pcs/termux', '#/mais', '#/s/casa/s-relay', '#/quadro']) {
      await page.goto('/' + hash)
      await expect(page.locator('main h1, main h2').first()).toBeVisible()
      expect(await sideways(page), hash + ' em ' + width).toEqual([])
    }
  }
})
