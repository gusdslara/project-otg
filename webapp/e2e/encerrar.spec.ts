import { expect, login, mock, test } from './helpers'

const posts = async (page: Parameters<typeof login>[0], path: string) => (await mock(page, 'log')).items!.filter(item => item.path.endsWith(path)).map(item => item.body as Record<string, unknown>)

test('uma conversa que falhou se dá por terminada no Painel, some do que precisa de você, e dá para desfazer', async ({ page }) => {
  await login(page, '#/sessoes?situacao=voce')
  const list = page.getByRole('region', { name: 'Precisa de você' }), failed = list.locator('[data-need]').filter({ has: page.getByRole('article', { name: 'Atualizar dependências' }) })
  await expect(failed.getByRole('button', { name: 'Tentar de novo' })).toBeVisible()
  await failed.getByRole('button', { name: 'Já terminou' }).click()
  await expect(failed).toHaveCount(0)
  expect(await posts(page, '/session')).toEqual([{ session: 's-erro', action: 'dismiss' }])
  await page.getByRole('button', { name: 'Desfazer' }).click()
  await expect(failed).toBeVisible()
  // Retomar faz a IA trabalhar sem abrir a conversa.
  await failed.getByRole('button', { name: 'Tentar de novo' }).click()
  await expect(failed).toHaveCount(0)
  expect(await posts(page, '/message')).toMatchObject([{ session: 's-erro', text: 'Tente de novo.' }])
})

test('as que pararam se encerram de uma vez, depois de confirmar', async ({ page }) => {
  await login(page, '#/sessoes')
  await page.getByRole('button', { name: /^Encerrar as \d+ que pararam$/ }).click()
  const ask = page.getByRole('dialog', { name: /^Dar \d+ conversas por terminadas\?$/ })
  await ask.getByRole('button', { name: 'Já terminaram' }).click()
  await expect(page.getByText(/^\d+ conversas encerradas\.$/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Encerrar as/ })).toHaveCount(0)
  expect((await posts(page, '/session')).map(item => item.session)).toEqual(expect.arrayContaining(['s-erro', 's-parada']))
})

test('no quadro, Continuar manda a IA terminar o que a conferência achou em aberto', async ({ page, isMobile }) => {
  await login(page, '#/kanban')
  if (isMobile) await page.getByRole('tab', { name: /Programando/ }).click()
  await page.getByRole('article', { name: /Corrigir o frete grátis/ }).filter({ visible: true }).getByRole('button', { name: 'Continuar' }).click()
  await expect.poll(async () => [...await posts(page, '/message'), ...await posts(page, '/resume')].map(item => String(item.text))).toEqual([expect.stringContaining('Sem commit em lojamodelo: frete.ts, carrinho.tsx.')])
})

test('os subagentes da conversa: quem trabalha, a conversa inteira de cada um, e criar outros', async ({ page, isMobile }) => {
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('button', { name: '2 subagentes', exact: true }).click()
  const side = page.getByRole('complementary', { name: 'Lateral da conversa' })
  await expect(side).toContainText('1 de 2 trabalhando')
  await side.getByRole('button', { name: /Medir a reconexão/ }).click()
  const talk = side.getByRole('region', { name: 'Medir a reconexão em rede lenta' })
  await expect(talk).toContainText('Meça quanto a reconexão demora numa rede lenta.')
  await expect(talk.getByLabel('Em execução')).toBeVisible()
  await talk.getByRole('button', { name: 'Todos os subagentes' }).click()
  await side.getByRole('button', { name: /Revisor de testes/ }).click()
  await expect(side.getByRole('region', { name: 'Revisor de testes' })).toContainText('Os 8 passam.')
  await side.getByRole('button', { name: 'Todos os subagentes' }).click()
  await side.getByRole('button', { name: 'Dividir entre subagentes' }).click()
  const form = page.getByRole('dialog', { name: 'Dividir entre subagentes' })
  await form.getByRole('textbox', { name: 'Uma tarefa por linha' }).fill('Revisar os testes\n\n- Traduzir a tela')
  await form.getByRole('button', { name: 'Criar subagentes' }).click()
  await expect(form).toHaveCount(0)
  const [sent] = await posts(page, '/message')
  expect(sent).toMatchObject({ session: 's-relay' })
  expect(String(sent!.text)).toMatch(/um subagente para cada tarefa[\s\S]*\n\n1\. Revisar os testes\n2\. Traduzir a tela$/)
  expect(isMobile || await side.isVisible()).toBe(true)
})
