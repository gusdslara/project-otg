import { confirmPassword, expect, login, mock, test } from './helpers'

test('a conversa diz o projeto antes da máquina e de qual conversa ela saiu, na lista e aberta', async ({ page, isMobile }) => {
  await login(page, '#/sessoes')
  const card = page.getByRole('main').getByRole('article', { name: 'Fila de mensagens editável' }).first()
  await expect(card.getByRole('link', { name: 'Subagente de Corrigir a reconexão do relay' })).toHaveAttribute('href', /#\/s\/casa\/s-relay$/)
  if (!isMobile) {
    const row = page.getByRole('navigation', { name: 'Conversas' }).locator('[data-row="s-fila"]'), side = row.getByRole('link', { name: /Fila de mensagens editável/ })
    await expect(row.getByRole('link', { name: 'Subagente de Corrigir a reconexão do relay' })).toBeVisible()
    const [project, origin] = [await side.locator('[data-project]').boundingBox(), await side.locator('[data-origin] > span').last().boundingBox()]
    expect(project!.x).toBeLessThan(origin!.x)
  }
  await page.goto('#/s/casa/s-fila')
  await expect(page.getByRole('navigation', { name: 'Líder', exact: true })).toContainText('Subagente de Corrigir a reconexão do relay')
})

test('da barra lateral se vê quem é subagente de quem e se abre cada um; a conversa aberta também lista a equipe', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a barra lateral é do computador')
  await login(page, '#/')
  const talks = page.getByRole('navigation', { name: 'Conversas' }), lead = talks.locator('[data-row="s-relay"]')
  // A líder diz quantos são: a conversa que ela abriu e os dois subagentes de dentro dela.
  await lead.getByRole('button', { name: 'Subagentes de Corrigir a reconexão do relay: 3' }).click()
  const team = lead.getByRole('list', { name: 'Subagentes de Corrigir a reconexão do relay' })
  await expect(team.getByRole('link')).toHaveText([/Fila de mensagens editável/, /Medir a reconexão em rede lenta/, /Revisor de testes/])
  // Um subagente de dentro abre na conversa da líder, já no painel dele.
  await team.getByRole('link', { name: /Revisor de testes/ }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-relay\?agente=a1$/)
  await expect(page.getByRole('region', { name: 'Revisor de testes' })).toContainText('Revise os testes de queda de conexão.')
  // Na conversa aberta, o botão de subagentes tem a conversa que ela abriu e os subagentes pelo nome.
  await page.getByRole('button', { name: '2 de 3 subagentes trabalhando' }).click()
  const family = page.getByRole('region', { name: 'Subagentes', exact: true })
  await expect(family.getByRole('button', { name: /Medir a reconexão em rede lenta/ })).toBeVisible()
  await family.getByRole('link', { name: /Fila de mensagens editável/ }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-fila$/)
  // E da subagente se volta à líder com um toque, na barra lateral.
  await talks.locator('[data-row="s-fila"]').getByRole('link', { name: 'Subagente de Corrigir a reconexão do relay' }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-relay$/)
})

test('renomear a máquina e dar um ícone a ela, pelo menu do Painel', async ({ page }) => {
  await login(page, '#/maquinas/casa')
  await page.getByRole('button', { name: /^Ações de/ }).first().click()
  await page.getByRole('menuitem', { name: 'Nome e ícone' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nome e ícone' })
  await dialog.getByLabel('Nome', { exact: false }).first().fill('Minha oficina')
  await dialog.getByTitle('Casa', { exact: true }).click()
  await dialog.getByRole('button', { name: 'Salvar' }).click()
  await confirmPassword(page)
  await expect.poll(async () => (await mock(page, 'log')).items!.filter(item => item.path.includes('machines/casa')).map(item => item.body)).toContainEqual({ name: 'Minha oficina', icon: 'home' })
  await expect(page.getByText('Minha oficina').filter({ visible: true }).first()).toBeVisible()
})
