import { expect, login, mock, sideways, test } from './helpers'

/** Uma máquina na página, pelo nome. */
const floor = (page: import('@playwright/test').Page, id: string) => page.locator(`[data-floor="${id}"]`)
const seat = (page: import('@playwright/test').Page, id: string) => page.locator(`[data-person="casa/${id}"]`)

test('o escritório: quem trabalha está na mesa do projeto, e um toque mostra os detalhes', async ({ page, isMobile }) => {
  await login(page, '#/sessoes')
  if (isMobile) await page.getByRole('navigation', { name: 'Seções' }).filter({ visible: true }).getByRole('link', { name: 'Agentes' }).click()
  else await page.getByRole('tablist', { name: 'Ver sessões em' }).getByRole('tab', { name: 'Agentes' }).click()
  await expect(page).toHaveURL(/#\/escritorio$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Agentes' })).toBeVisible()
  const project = floor(page, 'casa').getByRole('region', { name: 'project-otg', exact: true })
  await expect(project.getByRole('button', { name: /Executando bun test.*Fila de mensagens editável/s })).toHaveAttribute('data-pose', 'typing')
  await expect(seat(page, 's-perm').getByRole('button')).toHaveAttribute('data-pose', 'hand')
  // Quem terminou há pouco descansa, com quando e quanto trabalhou; o que é de dias atrás não aparece.
  const rest = floor(page, 'casa').getByRole('region', { name: 'Terminaram há pouco' })
  await expect(rest.locator('[data-person="casa/s-direta"]')).toContainText(/há \d+ min/)
  await expect(page.locator('[data-person*="s-antiga"]')).toHaveCount(0)
  await seat(page, 's-fila').getByRole('button').click()
  const detail = page.getByRole('dialog')
  await expect(detail).toContainText('Testar a fila no celular')
  await expect(detail).toContainText('Último pedido às')
  await detail.getByRole('link', { name: 'Abrir conversa' }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-fila/)
})

test('o escritório é vivo: um pedido novo senta à mesa, e ao terminar vai para a poltrona', async ({ page }) => {
  await login(page, '#/escritorio')
  const rest = floor(page, 'casa').getByRole('region', { name: 'Terminaram há pouco' })
  await expect(rest.locator('[data-person]')).not.toHaveCount(0)
  await rest.locator('[data-person="casa/s-direta"]').getByRole('button').click()
  await page.getByRole('dialog').getByRole('link', { name: 'Abrir conversa' }).click()
  await page.getByRole('textbox', { name: /Mensagem/ }).fill('devagar, por favor')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await page.goto('/#/escritorio')
  const desk = floor(page, 'casa').getByRole('region', { name: 'lojamodelo', exact: true }).locator('[data-person="casa/s-direta"]')
  await expect(desk).toBeVisible()
  await expect(rest.locator('[data-person="casa/s-direta"]')).toHaveCount(0)
  await expect(rest.locator('[data-person="casa/s-direta"]')).toContainText('agora', { timeout: 20_000 })
  await expect(desk).toHaveCount(0)
})

test('o período de quem terminou é escolha da pessoa e fica guardado', async ({ page }) => {
  await login(page, '#/escritorio')
  const rest = floor(page, 'casa').getByRole('region', { name: 'Terminaram há pouco' }), people = rest.locator('[data-person]')
  await expect(people).not.toHaveCount(0)
  await page.getByRole('tablist', { name: 'Mostrar quem terminou' }).getByRole('tab', { name: '30 min' }).click()
  const few = await people.count()
  await page.getByRole('tablist', { name: 'Mostrar quem terminou' }).getByRole('tab', { name: 'Hoje' }).click()
  expect(await people.count()).toBeGreaterThanOrEqual(few)
  await page.goto('/#/sessoes')
  await expect(rest).toHaveCount(0)
  await page.goto('/#/escritorio')
  await expect(page.getByRole('tablist', { name: 'Mostrar quem terminou' }).getByRole('tab', { name: 'Hoje' })).toHaveAttribute('aria-selected', 'true')
})

test('o cubículo mostra a líder, quem é subagente dela e quem só está no mesmo projeto', async ({ page, isMobile }) => {
  await login(page, '#/escritorio')
  const project = floor(page, 'casa').getByRole('region', { name: 'project-otg', exact: true }), team = project.getByRole('region', { name: 'Equipe de Corrigir a reconexão do relay' })
  // A líder terminou o pedido dela, mas continua com a equipe enquanto a subagente trabalha.
  await expect(team.locator('[data-person="casa/s-relay"]')).toHaveAttribute('data-role', 'lead')
  await expect(team.locator('[data-person="casa/s-relay"]')).toContainText('Líder')
  await expect(team.locator('[data-person="casa/s-fila"]')).toHaveAttribute('data-role', 'sub')
  await expect(team.locator('[data-person="casa/s-fila"]')).toContainText('Subagente de Corrigir a reconexão do relay')
  await expect(floor(page, 'casa').getByRole('region', { name: 'Terminaram há pouco' }).locator('[data-person="casa/s-relay"]')).toHaveCount(0)
  // Uma conversa nova no mesmo projeto, que ninguém abriu, fica fora do cubículo, com o nome dito.
  if (!isMobile) await expect(page.getByRole('button', { name: 'Novo agente' })).toBeVisible()
  await page.goto('/#/nova?pc=casa&projeto=p-otg')
  const start = page.getByRole('dialog', { name: 'Nova sessão' })
  await start.getByRole('textbox', { name: 'O que você quer fazer?' }).fill('Documentar o escritório')
  await start.getByRole('button', { name: 'Iniciar conversa' }).click()
  await expect(page).toHaveURL(/#\/s\/casa\//)
  await page.goto('/#/escritorio')
  const alone = project.getByRole('region', { name: 'No mesmo projeto, sem equipe' })
  await expect(alone.locator('[data-role="solo"]')).toHaveCount(1)
  await expect(team.locator('[data-person]')).toHaveCount(2)
})

test('o endereço antigo da sala leva ao escritório, e o menu tem Agentes', async ({ page }) => {
  await login(page, '#/sala')
  await expect(page).toHaveURL(/#\/escritorio$/)
  await page.goto('/#/')
  await page.getByRole('navigation', { name: 'Seções' }).filter({ visible: true }).getByRole('link', { name: 'Agentes' }).click()
  await expect(page).toHaveURL(/#\/escritorio$/)
  await expect(page.getByRole('navigation', { name: 'Seções' }).filter({ visible: true }).getByRole('link', { name: 'Agentes' })).toHaveAttribute('aria-current', 'page')
})

test('os agentes ficam na máquina que os roda, com o uso de cada projeto, a fila em ordem e o que roda sem agentes', async ({ page }) => {
  await login(page, '#/escritorio')
  const casa = floor(page, 'casa'), vps = floor(page, 'vps')
  await expect(casa.getByRole('heading', { level: 2, name: 'Desktop de casa' })).toBeVisible()
  await expect(casa.locator('[data-measure="ram"]')).toBeVisible()
  await expect(casa.getByRole('button', { name: 'Vez e recursos de Desktop de casa: Com folga' })).toBeVisible()
  // O projeto soma os agentes e os serviços dele.
  const project = casa.getByRole('region', { name: 'project-otg', exact: true })
  await expect(project.locator('[data-spent]')).toContainText(/CPU\s*\d+%/)
  await expect(project.locator('[data-spent]')).toContainText('serviços: CPU 5% · RAM 370 MB')
  await expect(seat(page, 's-fila').locator('[data-use]').first()).toBeVisible()
  await expect(floor(page, 'notebook').locator('[data-person]')).not.toHaveCount(0)
  await expect(vps).toContainText('Ninguém trabalhando nesta máquina agora.')
  await expect(vps.getByRole('region', { name: 'Rodando sem agentes' })).toContainText('lojamodelo')
  await mock(page, 'resources', { pc: 'casa', level: 'critical', why: ['ram'], ram: 29.6, hold: { session: 's-fila', why: 'ram', started: true } })
  const queue = casa.getByRole('region', { name: 'Fila' })
  await expect(queue.getByRole('list', { name: 'Conversas na fila' }).getByRole('listitem')).toHaveText([/^1Fila de mensagens editável.*Pausada · Esperando memória/])
  await expect(queue.getByRole('list', { name: 'Cards que esperam uma IA' }).getByRole('listitem')).toHaveCount(1)
  await casa.getByRole('button', { name: 'Vez e recursos de Desktop de casa: No limite: memória' }).click()
  await expect(page.locator('[data-sheet]')).toContainText('No limite: quem tem menos prioridade pausa até haver folga.')
})

test('nenhum nome é cortado na página de Agentes, de 360 a 1920 px, mesmo comprido', async ({ page }) => {
  await login(page, '#/escritorio')
  const title = 'Migrar o cadastro de lojas antigas para o novo esquema de endereços com validação de CEP e histórico'
  await mock(page, 'session', { pc: 'casa', session: 's-fila', change: { title } })
  await expect(seat(page, 's-fila')).toContainText(title)
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    const cut = await page.locator('[data-floor]').evaluateAll(floors => floors.flatMap(one => [...one.querySelectorAll('h2, h3, h4, [data-person] button > span > span:first-child, li a')]).filter(node => { const box = getComputedStyle(node); return node.scrollWidth > node.clientWidth + 1 && box.display !== 'inline' || [node, ...node.querySelectorAll('*')].some(item => getComputedStyle(item).textOverflow === 'ellipsis' || (getComputedStyle(item).webkitLineClamp || 'none') !== 'none') }).map(node => node.textContent))
    expect(cut, width + ' px').toEqual([])
    expect(await sideways(page), width + ' px').toEqual([])
  }
})
