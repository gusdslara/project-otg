import { expect, login, test } from './helpers'

test('o que a conversa gerou fica reunido: imagens na galeria, documentos na lista, e cada um abre, passa ao vizinho e baixa', async ({ page }) => {
  await login(page, '#/s/casa/s-direta')
  await page.getByRole('button', { name: 'Abrir painel' }).click()
  await page.getByRole('tab', { name: 'Gerados' }).click()
  const panel = page.getByRole('tabpanel', { name: 'Gerados' }), files = panel.getByRole('region', { name: 'Arquivos gerados' }), pictures = panel.getByRole('region', { name: 'Imagens' })
  // As capturas que a IA tirou durante o trabalho e os arquivos que ela escreveu, do mais novo para o mais antigo.
  await expect(pictures.getByRole('button', { name: /^Ampliar/ })).toHaveCount(2)
  await expect(files.getByRole('button')).toHaveText([/relay\.ts/, /contrato\.md/, /relatorio-do-tema\.pdf/])
  await pictures.getByRole('button', { name: /^Ampliar/ }).first().click()
  await expect(page.getByRole('dialog').getByRole('img').first()).toBeVisible()
  await page.keyboard.press('Escape')
  // Só os documentos: o código e as imagens saem da frente.
  await panel.getByRole('tab', { name: 'Documentos' }).click()
  await expect(pictures).toHaveCount(0)
  await expect(files.getByRole('button')).toHaveText([/contrato\.md/, /relatorio-do-tema\.pdf/])
  await files.getByRole('button', { name: /contrato\.md/ }).click()
  await expect(page.getByRole('dialog', { name: 'contrato.md' }).locator('pre')).toContainText('# Contra')
  await page.getByRole('dialog').getByRole('button', { name: 'Próximo arquivo' }).click()
  const pdf = page.getByRole('dialog', { name: 'relatorio-do-tema.pdf' })
  await expect(pdf.getByRole('button', { name: 'Abrir em outra aba' })).toBeVisible()
  const download = page.waitForEvent('download')
  await pdf.getByRole('button', { name: 'Baixar' }).click()
  expect((await download).suggestedFilename()).toBe('relatorio-do-tema.pdf')
})

test('uma conversa que não gerou nada diz isso', async ({ page }) => {
  await login(page, '#/s/casa/s-limite')
  await page.getByRole('button', { name: 'Abrir painel' }).click()
  await page.getByRole('tab', { name: 'Gerados' }).click()
  await expect(page.getByRole('tabpanel', { name: 'Gerados' })).toContainText('Nada gerado ainda')
})
