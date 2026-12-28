// Adicionar máquina de ponta a ponta contra o simulador, no computador e no celular.
import type { Page } from '@playwright/test'
import { confirmPassword, expect, login, mock, sideways, test } from './helpers'

const SHOTS = process.env.OTG_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: SHOTS + '/' + name + '-' + page.viewportSize()!.width + '.png' }) }
const sheetOf = (page: Page, name: string) => page.getByRole(page.viewportSize()!.width < 1024 ? 'dialog' : 'complementary', { name })

test('celular com Termux: o comando e o código aparecem separados, e a tela avisa quando ele conecta', async ({ page }) => {
  await login(page, '#/maquinas?lado=nova-maquina')
  const sheet = sheetOf(page, 'Adicionar máquina')
  await shot(page, 'adicionar')
  for (const kind of ['VPS ou servidor', 'PC ou notebook', 'Celular com Termux', 'Outra máquina']) await expect(sheet.getByRole('radio', { name: kind })).toBeVisible()
  await sheet.getByRole('radio', { name: 'Celular com Termux' }).check()
  await sheet.getByLabel('Nome').fill('Celular antigo')
  await sheet.getByRole('button', { name: 'Gerar o comando' }).click()
  await confirmPassword(page)
  await expect(sheet.getByText('pkg install -y curl && curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host celular-antigo')).toBeVisible()
  await expect(sheet.getByLabel('Código da máquina')).toHaveText('codigo-de-exemplo-0123456789')
  await expect(sheet.getByText('Esperando a máquina conectar…')).toBeVisible()
  await shot(page, 'adicionar-comando')
  expect(await sideways(page)).toEqual([])
  await mock(page, 'enroll', { id: 'celular-antigo' })
  await expect(sheet.getByText('Celular antigo conectou.')).toBeVisible({ timeout: 40_000 })
})

test('por ssh: a impressão digital é conferida antes, a prévia mostra o que muda e desistir não deixa rastro', async ({ page }) => {
  await login(page, '#/maquinas?lado=nova-maquina')
  const sheet = sheetOf(page, 'Adicionar máquina')
  await sheet.getByRole('tab', { name: 'Por ssh' }).click()
  await sheet.getByLabel('Nome').fill('vps-nova')
  await sheet.getByLabel('Endereço').fill('203.0.113.20')
  await sheet.getByLabel('Usuário do ssh').fill('ubuntu')
  await sheet.getByRole('button', { name: 'Testar conexão' }).click()
  await confirmPassword(page)
  const go = sheet.getByRole('button', { name: 'Ver o que será feito' })
  await expect(sheet.getByText('Impressão digital', { exact: true })).toBeVisible()
  await expect(go).toBeDisabled()
  await expect(sheet.getByRole('switch', { name: 'Ver contêineres, sites e logs' })).not.toBeChecked()
  await sheet.getByRole('switch', { name: 'É a mesma impressão digital' }).click()
  await shot(page, 'adicionar-ssh')
  await go.click()
  const ask = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Cancelar' }) }).last()
  await expect(ask.getByRole('button', { name: 'Instalar', exact: true })).toBeEnabled()
  await shot(page, 'adicionar-previa')
  await ask.getByRole('button', { name: 'Cancelar' }).click()
  await expect(go).toBeEnabled()
  const items = (await mock(page, 'log')).items!
  const plans = items.filter(item => item.body?.op === 'remote.install')
  expect(plans.length).toBeGreaterThan(0)
  expect(JSON.stringify(plans)).not.toContain('codigo-de-exemplo')
  expect(items.some(item => item.method === 'DELETE' && item.path.endsWith('machines/vps-nova'))).toBe(true)
})

test('atualizar e religar não pedem código', async ({ page }) => {
  await login(page, '#/maquinas/termux?lado=conectar:termux')
  const sheet = sheetOf(page, 'Conectar Celular (Termux)').or(page.getByRole('dialog', { name: /^Conectar/ })).or(page.getByRole('complementary', { name: /^Conectar/ })).first()
  await expect(sheet.getByText('otg doctor')).toBeVisible()
  await expect(sheet.getByText(/^pkg install -y curl && curl .*\/instalar\.sh \| sh$/)).toBeVisible()
  await shot(page, 'conectar')
})
