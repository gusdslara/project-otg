import type { Page } from '@playwright/test'
import { confirmPassword, expect, login, mock, test } from './helpers'

const SCREEN = '#/ajustes/contas'
const part = (page: Page, name: string) => page.getByRole('main').getByRole('region', { name, exact: true })
test.beforeEach(async ({ page, isMobile }) => { if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 }) })

test('contas: cada máquina mostra as IAs dela, e Conectar começa a entrada na máquina escolhida', async ({ page }) => {
  await login(page, SCREEN)
  await expect(part(page, 'IAs e GitHub').getByRole('button', { name: /^Conectar Codex em / }).first()).toBeVisible()
  await part(page, 'IAs e GitHub').getByRole('button', { name: /^Conectar Codex em VPS/ }).click()
  await page.getByRole('dialog', { name: /^Conectar/ }).getByRole('button', { name: 'Conectar', exact: true }).click()
  await confirmPassword(page)
  await expect(page.getByRole('region', { name: 'Falta você entrar' })).toContainText('ABCD-1234')
  const asked = (await mock(page, 'log')).items!.filter(item => item.path.endsWith('/v1/ops') && item.body.action === 'plan')
  expect(asked.map(item => [item.path, item.body.op, item.body.params])).toEqual([['/pc/vps/v1/ops', 'agent.connect', { agent: 'codex', method: 'account' }]])
})

test('Google Drive: entra uma vez, todas as máquinas recebem, e a chave secreta não volta para a tela', async ({ page }) => {
  await login(page, SCREEN)
  const drive = part(page, 'Google Drive')
  // O app que já está no rclone de uma máquina é a primeira escolha.
  await expect(drive.getByLabel(/^App do Google/)).toHaveValue('casa|meu-drive')
  await drive.getByLabel(/^App do Google/).selectOption('Outro app')
  await drive.getByLabel('ID do cliente', { exact: true }).fill('123-abc.apps.googleusercontent.com')
  await drive.getByLabel(/^Chave secreta do cliente/).fill('segredo-de-exemplo')
  await drive.getByRole('button', { name: 'Conectar o Google Drive' }).click()
  await confirmPassword(page)
  await expect(drive.getByRole('link', { name: 'Entrar no Google' })).toHaveAttribute('href', 'https://exemplo.com/entrar-no-google')
  await drive.getByLabel('Endereço da página que não abriu').fill('http://127.0.0.1:53682/?state=a&code=b')
  await drive.getByRole('button', { name: 'Conectar', exact: true }).click()
  await expect(drive).toContainText('ana@exemplo.com')
  await expect(drive.getByRole('region', { name: 'Nas máquinas' }).getByRole('listitem').filter({ hasText: '/home/demo/Drive' })).toHaveCount(2)
  await expect(drive).toContainText('Sem conexão. Ela se prepara quando voltar.')
  expect(await page.content()).not.toContain('segredo-de-exemplo')
})

test('Google Drive: abre as pastas, e o endereço público só existe nos lançamentos e com aviso', async ({ page }) => {
  await login(page); await mock(page, 'drive', { on: true }); await page.goto('/' + SCREEN)
  const files = part(page, 'Google Drive').getByRole('region', { name: 'Arquivos do Drive' }), copy = files.getByRole('button', { name: /^Copiar o endereço de/ })
  await files.getByRole('button', { name: 'Lançamentos' }).click()
  await expect(files.getByRole('link', { name: 'launcher-2.1.0.apk' })).toBeVisible()
  await expect(copy).toHaveCount(0)
  await page.getByRole('switch', { name: /^Endereço público para os lançamentos/ }).click()
  await page.getByRole('dialog', { name: 'Abrir os lançamentos para todos?' }).getByRole('button', { name: 'Abrir', exact: true }).click()
  await confirmPassword(page)
  await expect(page.getByRole('switch', { name: /^Endereço público para os lançamentos/ })).toBeChecked()
  await files.getByRole('button', { name: 'Meu Drive' }).click()
  await files.getByRole('button', { name: 'Jogos' }).click()
  await expect(files.getByRole('link', { name: 'Corrida.gba' })).toBeVisible()
  await expect(copy).toHaveCount(0)
})

test('Google Drive: libera espaço de uma máquina pela prévia e traz de volta', async ({ page }) => {
  await login(page); await mock(page, 'drive', { on: true }); await page.goto('/' + SCREEN)
  const machine = part(page, 'Google Drive').getByRole('region', { name: 'Nas máquinas' }).getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Liberar espaço' }) }).first()
  await machine.getByRole('button', { name: 'Liberar espaço' }).click()
  await machine.getByRole('button', { name: 'Procurar o que é grande' }).click()
  await machine.getByRole('button', { name: 'Levar /home/demo/dev/antigo para o Drive' }).click()
  const ask = page.getByRole('dialog', { name: /^Levar antigo para o Drive/ })
  await expect(ask).toContainText('A cópia é conferida antes de apagar daqui')
  await ask.getByRole('button', { name: 'Levar', exact: true }).click()
  await confirmPassword(page)
  await expect(page.locator('[data-sheet]')).toContainText('pronto', { timeout: 15_000 })
  await page.goto('/' + SCREEN)
  await machine.getByRole('button', { name: 'Liberar espaço' }).click().catch(() => {})
  await machine.getByRole('button', { name: /^Procurar/ }).click()
  await expect(machine.getByRole('button', { name: 'Trazer /home/demo/dev/antigo de volta' })).toBeVisible()
})

test('Google Drive: quando o Google recusa o acesso, a tela diz por que e oferece conectar de novo', async ({ page }) => {
  await login(page); await mock(page, 'drive', { on: true, refused: true }); await page.goto('/' + SCREEN)
  await expect(part(page, 'Google Drive').getByRole('alert')).toContainText('O Google não aceita mais o acesso de ana@exemplo.com')
  await expect(part(page, 'Google Drive').getByRole('button', { name: 'Conectar o Google Drive' })).toBeVisible()
})
