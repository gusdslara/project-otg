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

test('os gerados são privados; quem pode liga um link, e quem só tem o endereço vê e baixa sem entrar; desligado, o link morre', async ({ page, browser }) => {
  await login(page, '#/s/casa/s-direta')
  await page.getByRole('button', { name: 'Abrir painel' }).click()
  await page.getByRole('tab', { name: 'Gerados' }).click()
  const panel = page.getByRole('tabpanel', { name: 'Gerados' })
  await panel.getByRole('button', { name: 'Compartilhar' }).click()
  const dialog = page.getByRole('dialog', { name: 'Compartilhar os arquivos gerados' })
  await expect(dialog).toContainText('Privado: só quem entra no Project OTG')
  await dialog.getByRole('button', { name: 'Criar link público' }).click()
  const url = await dialog.getByLabel('Link público').inputValue()
  expect(url).toMatch(/\/#\/compartilhado\/[A-Za-z0-9_-]{43}$/)
  await expect(dialog).toContainText('Qualquer pessoa com este link')
  await expect(page.locator('[data-shared="on"]')).toHaveText('Link ligado')

  // Outro navegador, sem conta nenhuma.
  const visitor = await (await browser.newContext()).newPage()
  // Sem o link, nada da conversa responde a quem não entrou.
  expect((await visitor.request.get(new URL('/pc/casa/v1/sessions/s-direta?artifacts=1', url).href)).status()).toBe(401)
  await visitor.goto(url)
  await expect(visitor.getByRole('heading', { name: 'Arquivos compartilhados' })).toBeVisible()
  await expect(visitor.getByLabel('Senha de acesso')).toHaveCount(0)
  const files = visitor.getByRole('region', { name: 'Arquivos gerados' })
  await expect(visitor.getByRole('region', { name: 'Imagens' }).getByRole('button', { name: /^Ampliar/ })).toHaveCount(2)
  await expect(files.getByRole('button')).toHaveText([/relay\.ts/, /contrato\.md/, /relatorio-do-tema\.pdf/])
  await files.getByRole('button', { name: /contrato\.md/ }).click()
  await expect(visitor.getByRole('dialog', { name: 'contrato.md' }).locator('pre')).toContainText('# Contra')
  await visitor.getByRole('dialog').getByRole('button', { name: 'Próximo arquivo' }).click()
  const download = visitor.waitForEvent('download')
  await visitor.getByRole('dialog', { name: 'relatorio-do-tema.pdf' }).getByRole('button', { name: 'Baixar' }).click()
  expect((await download).suggestedFilename()).toBe('relatorio-do-tema.pdf')
  // Nada do console vai junto: nem o menu, nem a conversa.
  await expect(visitor.getByRole('navigation')).toHaveCount(0)
  // Só o que a lista mostra: outro arquivo da mesma pasta não sai pelo link.
  const token = url.split('/').at(-1)!
  expect((await visitor.request.post(new URL('/v1/shared/' + token + '/file', url).href, { data: { path: 'package.json' }, headers: { 'Idempotency-Key': 'e2e-fora-da-lista' } })).status()).toBe(404)

  await dialog.getByRole('button', { name: 'Desligar o link' }).click()
  await expect(dialog).toContainText('Privado: só quem entra no Project OTG')
  await visitor.reload()
  await expect(visitor.getByText('Este link não existe ou foi desligado')).toBeVisible()
  await visitor.context().close()
})
