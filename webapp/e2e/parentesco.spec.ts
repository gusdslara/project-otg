import { confirmPassword, expect, login, mock, test } from './helpers'

test('a conversa diz o projeto antes da máquina e de qual conversa ela saiu, na lista e aberta', async ({ page, isMobile }) => {
  await login(page, '#/sessoes')
  const card = page.getByRole('main').getByRole('article', { name: 'Fila de mensagens editável' }).first()
  await expect(card).toContainText('Sub-sessão de Corrigir a reconexão do relay')
  if (!isMobile) {
    const side = page.getByRole('navigation', { name: 'Conversas' }).getByRole('link', { name: /Fila de mensagens editável/ })
    await expect(side).toContainText('Sub-sessão de Corrigir a reconexão do relay')
    const [project, origin] = [await side.locator('[data-project]').boundingBox(), await side.locator('[data-origin] > span').last().boundingBox()]
    expect(project!.x).toBeLessThan(origin!.x)
  }
  await page.goto('#/s/casa/s-fila')
  await expect(page.getByRole('navigation', { name: 'Sub-sessões' })).toContainText('Sub-sessão de Corrigir a reconexão do relay')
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
