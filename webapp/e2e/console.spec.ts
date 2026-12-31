import type {} from '../src/lib/native'
import { confirmPassword, expect, login, mock, openPanel, PASSWORD, sideways, test } from './helpers'

test('console que não carrega diz isso em vez de ficar em branco', async ({ page }) => {
  await page.route('**/assets/*.js', route => route.fulfill({ status: 404, body: '' }))
  await page.goto('/')
  await expect(page.getByText('O console não abriu.')).toBeVisible({ timeout: 9000 })
  await page.unroute('**/assets/*.js')
  await page.getByRole('link', { name: 'tente de novo' }).click()
  await expect(page.getByLabel('Senha de acesso')).toBeVisible()
  await expect(page.getByText('O console não abriu.')).toHaveCount(0)
})

test('aparelhos: confirma a senha, libera o terminal e revoga', async ({ page }) => {
  await login(page, '#/ajustes/maquinas')
  await page.getByRole('button', { name: 'Confirmar senha' }).click()
  await confirmPassword(page)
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
    Object.assign(window, { calls, OtgNative: { session: () => JSON.stringify({ theme: 'dark', pcs: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: value }] }), expired: () => {}, back: () => {}, openExternal: (url: string) => calls.push('abrir ' + url), haptic: () => {}, setBadge: (text: string) => calls.push('selo ' + text), settings: () => calls.push('ajustes do app') } })
  }, token)
  await page.goto('/?app=android')
  await expect(page.getByRole('heading', { name: 'Painel', level: 1 })).toBeVisible()
  expect(await page.evaluate(() => window.otgBack!())).toBe(false)
  await page.evaluate(() => window.otgOpen!('#/s/s-relay?pc=casa'))
  await expect(page.getByRole('heading', { name: 'Reconexão corrigida' })).toBeVisible()
  await page.getByRole('link', { name: 'documentação do SSE' }).click()
  await page.getByRole('button', { name: 'Ações da conversa' }).click()
  expect(await page.evaluate(() => window.otgBack!())).toBe(true)
  await expect(page.getByRole('menu')).toBeHidden()
  await openPanel(page)
  await expect(page.getByRole('complementary', { name: 'Lateral da conversa' })).toBeVisible()
  expect(await page.evaluate(() => window.otgBack!())).toBe(true)
  await expect(page.getByRole('complementary', { name: 'Lateral da conversa' })).toBeHidden()
  await page.evaluate(() => window.otgBack!())
  await expect(page.getByRole('heading', { name: 'Painel', level: 1 })).toBeVisible()
  // Compartilhar agora pergunta o destino (antes abria sempre uma conversa nova) e o texto chega como texto, não como arquivo.
  await page.evaluate(() => window.otgShare!([{ name: 'foto.txt', mime: 'text/plain', data: btoa('oi') }], 'Olha este erro'))
  const where = page.getByRole('dialog', { name: 'Onde colocar o que você compartilhou?' })
  await expect(where.getByRole('button', { name: /^Conversa: / })).toHaveCount(4)
  await where.getByRole('button', { name: 'Nova conversa' }).click()
  const fresh = page.getByRole('dialog', { name: 'Nova sessão' })
  await expect(fresh.getByRole('listitem', { name: 'foto.txt' })).toBeVisible()
  await expect(fresh.getByRole('textbox')).toHaveValue('Olha este erro')
  // Uma notificação tocada com um diálogo aberto fecha o diálogo antes de abrir a conversa.
  await page.evaluate(() => window.otgOpen!('#/s/s-relay?pc=casa'))
  await expect(page.getByRole('heading', { name: 'Reconexão corrigida' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Compartilhado para a conversa aberta: entra no campo de mensagem, para revisar antes de enviar.
  await page.evaluate(() => window.otgShare!([{ name: 'tela.txt', mime: 'text/plain', data: btoa('oi') }], 'Veja o log'))
  await page.getByRole('dialog', { name: 'Onde colocar o que você compartilhou?' }).getByRole('button', { name: 'Conversa aberta: Corrigir a reconexão do relay' }).click()
  await expect(page.getByRole('textbox', { name: 'Mensagem', exact: true })).toHaveValue('Veja o log')
  await expect(page.getByRole('listitem', { name: 'tela.txt' })).toBeVisible()
  // Dentro do app os avisos são do app: a tela leva aos ajustes dele em vez de dizer que o navegador não avisa.
  await page.evaluate(() => window.otgOpen!('#/ajustes'))
  await expect(page.getByText('Este navegador não oferece notificações.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Avisos do app' }).click()
  expect(await page.evaluate(() => (window as unknown as { calls: string[] }).calls)).toEqual(expect.arrayContaining(['abrir https://html.spec.whatwg.org/multipage/server-sent-events.html', 'ajustes do app', 'selo 9']))
})

test('uma conversa aberta por notificação volta para a lista sem laço', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'O botão Voltar da conversa só existe em telas estreitas.')
  await login(page, '#/s/casa/s-relay')
  await expect(page.getByRole('heading', { name: 'Reconexão corrigida' })).toBeVisible()
  const entries = await page.evaluate(() => history.length)
  await page.getByRole('button', { name: 'Voltar' }).click()
  await expect(page.getByRole('heading', { name: 'Sessões' })).toBeVisible()
  // A lista entrou no lugar da conversa: um Voltar a mais não cai de novo na conversa.
  expect(await page.evaluate(() => history.length)).toBe(entries)
})

// "Terminou hoje" conta pelo dia do navegador, e o simulador marca tudo em relação a agora: logo depois da meia-noite o que
// terminou há uma hora seria de ontem. Num fuso em que agora é meio-dia, as últimas horas são sempre de hoje.
const midday = () => { const ahead = new Date().getUTCHours() - 12; return 'Etc/GMT' + (ahead < 0 ? '-' : '+') + Math.abs(ahead) }
test.describe('com o relógio do navegador no meio do dia', () => {
  test.use({ timezoneId: midday() })
  test('o Painel mostra em uma olhada o que espera a pessoa, o que roda em cada máquina e o que terminou', async ({ page }) => {
    await login(page)
    // O selo do Painel conta tudo o que espera a pessoa: os 7 cards que o Kanban conta e mais 2 conversas sem card.
    await expect(page.getByRole('navigation', { name: 'Seções' }).filter({ visible: true }).getByRole('link', { name: /Painel/ })).toContainText('9')
    const needs = page.getByRole('region', { name: 'Espera você' })
    await expect(needs.getByRole('heading')).toContainText('9')
    // O pedido e o card da mesma conversa são um item só, com o card a um toque, e a resposta cabe ali mesmo.
    const permission = needs.getByRole('article', { name: 'Migrar o cadastro de lojas' })
    await expect(permission).toContainText('#6')
    await expect(permission).toContainText('Desktop de casa')
    await expect(needs.getByRole('button', { name: 'Ver o comando' })).toBeVisible()
    // Uma máquina por bloco.
    const home = page.getByRole('region', { name: 'Desktop de casa', exact: true })
    const working = home.getByRole('region', { name: 'Em andamento' })
    await expect(working.getByRole('progressbar', { name: 'Progresso de Fila de mensagens editável' })).toBeVisible()
    await expect(working.getByRole('article', { name: 'Fila de mensagens editável' })).toContainText('Testes rodando')
    await expect(home.getByRole('region', { name: 'Projetos' }).getByRole('article')).toHaveCount(3)
    await expect(page.getByRole('region', { name: 'Terminou hoje' })).toContainText('Corrigir a reconexão do relay')
    await expect(page.getByRole('region', { name: 'Terminou hoje' })).not.toContainText('Atualizar dependências')
    // Os que esperam sem pedido aberto dizem o motivo: publicar, revisar, limite, testes que falharam e agente que fechou.
    await needs.getByRole('link', { name: 'Ver os 9' }).click()
    const all = page.getByRole('region', { name: 'Espera você' })
    for (const [title, why] of [['Busca de lojas por nome', 'Falta publicar'], ['Reconexão sem perder mensagens', 'Pronta para review'], ['Avisar no relógio', 'Limite de uso até 18:00'], ['Trocar o robô de preços por filas', 'Limite de uso até 18:00'], ['Exportar relatórios em PDF', '4 de 131 testes falharam (código 1). Limite de 3 tentativas atingido.'], ['Atualizar dependências', 'O agente foi fechado no meio do trabalho.']] as const)
      await expect(all.locator('[data-need]').filter({ has: page.getByRole('article', { name: title }) }), title).toContainText(why)
    // O que parou sem depender da pessoa (interrompida, máquina sem conexão) tem lista própria, com o motivo.
    await page.goto('/#/')
    await page.getByRole('link', { name: '2 pararam sem terminar' }).click()
    const stuck = page.getByRole('region', { name: 'Pararam sem terminar' })
    await expect(stuck.getByRole('article', { name: /Cache das imagens de produto/ })).toContainText('Você interrompeu a IA.')
    await expect(stuck.getByRole('article', { name: /Backup diário das conversas/ })).toContainText('Sem conexão')
    await expect(stuck.getByRole('article')).toHaveCount(2)
  })
})

test('com as máquinas sem conexão nada que dependa delas é oferecido, e os cards continuam à vista', async ({ page, isMobile }) => {
  await login(page, '#/s/casa/s-perm')
  const request = page.getByRole('article', { name: 'Claude quer usar Bash' })
  await expect(request.getByRole('button', { name: 'Permitir desta vez', exact: true })).toBeEnabled()
  for (const pc of ['casa', 'notebook', 'vps']) await mock(page, 'online', { pc, online: false })
  await expect(request.getByRole('status')).toContainText('A máquina está sem conexão. Dá para responder quando ela voltar.', { timeout: 15_000 })
  await expect(request.getByRole('button', { name: 'Permitir desta vez', exact: true })).toBeDisabled()
  await expect(page.getByRole('form', { name: 'Mensagem' })).toContainText('A máquina está sem conexão.')
  if (isMobile) {
    await page.getByRole('button', { name: 'Ações da conversa' }).click()
    await expect(page.getByRole('menuitem').first()).toBeDisabled()
    await page.keyboard.press('Escape')
  } else await expect(page.getByRole('button', { name: 'Abrir painel' })).toBeDisabled()
  await page.goto('/#/')
  await expect(page.getByRole('heading', { name: 'Painel', level: 1 })).toBeVisible()
  await expect(page.locator('main')).toContainText('0 de 4 conectadas')
  await expect(page.getByText('Nenhuma máquina ligada agora')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Permitir desta vez', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Pedir algo/ })).toHaveCount(0)
  await page.goto('/#/maquinas')
  await expect(page.locator('[data-machine]').getByRole('button', { name: 'Como reconectar' })).toHaveCount(4)
  await page.goto('/#/sessoes?situacao=voce')
  await expect(page.getByRole('region', { name: 'Espera você' }).getByRole('article', { name: /Busca de lojas por nome/ })).toBeVisible()
  await page.goto('/#/sessoes?situacao=parou')
  await expect(page.getByRole('region', { name: 'Pararam sem terminar' }).getByRole('article', { name: /Migrar o cadastro de lojas/ })).toContainText('Sem conexão')
})

test('ajustes: card automático das conversas e transcrição por voz, por máquina', async ({ page }) => {
  await login(page, '#/ajustes/maquinas')
  await page.getByLabel('Card automático das conversas').selectOption('off')
  await confirmPassword(page)
  await expect(page.getByRole('status').filter({ hasText: 'Salvo na máquina.' })).toBeVisible()
  await expect(page.getByLabel('Card automático das conversas')).toHaveValue('off')
  await expect(page.getByLabel(/^Transcrição e ditado por voz/)).toBeVisible()
  const { items } = await mock(page, 'log')
  expect(items!.filter(i => i.path.endsWith('/settings')).map(i => i.body)).toContainEqual({ key: 'autoCards', value: 'off' })
})

test('rede da máquina: túnel, logs, domínio local e DNS público', async ({ page }) => {
  await login(page, '#/maquinas/casa?aba=rede')
  await page.getByLabel('Porta local').fill('5173')
  await page.getByRole('button', { name: 'Abrir túnel' }).click()
  const opening = page.getByRole('dialog', { name: 'Abrir a porta 5173 para fora?' })
  await expect(opening).toContainText('A porta fica pública')
  await opening.getByRole('button', { name: 'Abrir para fora' }).click()
  await confirmPassword(page)
  await expect(page.getByRole('link', { name: 'Testar URL' })).toHaveAttribute('href', 'https://p5173.dev.exemplo.com.br/')
  await page.getByRole('button', { name: 'Subir dev' }).click()
  await page.getByRole('button', { name: 'Logs' }).first().click()
  await expect(page.getByRole('dialog')).toContainText('pronto na porta 5173')
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar', exact: true }).last().click()
  await page.getByRole('button', { name: 'Domínio local' }).first().click()
  await expect(page.getByLabel('Slug')).toHaveValue('project-otg')
  // O projeto do servidor tem o mesmo nome do domínio: o que se espera é um a mais.
  const names = page.getByText('project-otg', { exact: true }), before = await names.count()
  await page.getByRole('button', { name: 'Expor domínio local' }).click()
  await expect(names).toHaveCount(before + 1)
  await page.getByRole('button', { name: 'Carregar domínios' }).click()
  await expect(page.getByLabel('Domínio', { exact: true })).toHaveValue('exemplo.com.br')
  await page.getByLabel('Subdomínio (@ é a raiz)').fill('loja')
  await page.getByRole('button', { name: 'Publicar DNS' }).click()
  const change = page.getByRole('dialog', { name: 'Trocar o DNS de loja.exemplo.com.br?' })
  await expect(change).toContainText('A 198.51.100.7')
  await change.getByRole('button', { name: 'Trocar' }).click()
  await expect(page.getByRole('region', { name: 'Domínios e DNS' }).getByRole('status').filter({ hasText: 'loja.exemplo.com.br' })).toBeVisible()
})

test('máquina sem conexão mostra como conectar e gera o código', async ({ page }) => {
  // O endereço antigo, que os apps e a documentação ainda usam, cai no painel lateral da máquina.
  await login(page, '#/pcs/termux')
  await expect(page).toHaveURL(/#\/maquinas\/termux\?lado=conectar/)
  const sheet = page.getByRole('complementary', { name: /Conectar Celular/ }).or(page.getByRole('dialog', { name: /Conectar Celular/ }))
  await sheet.getByRole('button', { name: 'Gerar código seguro' }).click()
  await confirmPassword(page)
  await expect(sheet.getByText('Pronto para copiar')).toBeVisible()
  await expect(sheet.getByLabel('Código da máquina')).toHaveText(/^codigo-de-exemplo/)
})

test('issues, quadro do GitHub e projetos continuam disponíveis', async ({ page }) => {
  await login(page, '#/projetos')
  await page.getByRole('button', { name: 'Ações de project-otg' }).click()
  await page.getByRole('menuitem', { name: 'Issues' }).click()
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
    for (const hash of ['#/', '#/sessoes', '#/sessoes?situacao=voce', '#/kanban', '#/projetos', '#/maquinas/vps', '#/maquinas/vps?aba=ferramentas', '#/maquinas/vps?aba=seguranca', '#/maquinas/casa?aba=rede', '#/maquinas/vps?aba=ajustes', '#/maquinas/termux', '#/maquinas/vps/tela', '#/terminal/casa', '#/ajustes', '#/ajustes/maquinas', '#/ajustes/usuarios', '#/s/casa/s-relay', '#/quadro']) {
      await page.goto('/' + hash)
      await expect(page.locator('main h1, main h2').first()).toBeVisible()
      expect(await sideways(page), hash + ' em ' + width).toEqual([])
    }
  }
})

test('o filtro de máquina vale no Painel e em Sessões, e o selo continua contando todas', async ({ page, isMobile }) => {
  await login(page, '#/ajustes/maquinas')
  await page.getByRole('combobox', { name: /^Ajustes da máquina/ }).selectOption({ label: 'Notebook' })
  await page.goto('/#/')
  // Escolher a máquina nos Ajustes não filtra o console.
  const needs = page.getByRole('region', { name: 'Espera você' })
  await expect(needs.getByRole('heading')).toContainText('9')
  // No celular o Painel não tem o filtro: ele se escolhe em Projetos e vale aqui também.
  if (isMobile) await page.goto('/#/projetos')
  await page.getByRole('button', { name: /^Máquina: todas/ }).filter({ visible: true }).click()
  await page.getByRole('menuitemcheckbox', { name: /Notebook/ }).or(page.getByRole('menuitem', { name: /Notebook/ })).first().click()
  if (isMobile) await page.goto('/#/')
  await expect(page.getByRole('article', { name: 'Notebook', exact: true })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Desktop de casa', exact: true })).toHaveCount(0)
  // Os cards são do relay e continuam à vista; as 2 conversas sem card da outra máquina saem da lista, e o selo conta por elas.
  await expect(needs.getByRole('heading')).toContainText('7')
  await expect(page.getByRole('navigation', { name: 'Seções' }).filter({ visible: true }).getByRole('link', { name: /Painel/ })).toContainText('9')
  if (isMobile) await page.getByRole('main').getByRole('button', { name: 'Ver todas as máquinas' }).click()
  else {
    await page.getByRole('button', { name: /^Máquina: Notebook/ }).filter({ visible: true }).click()
    await page.getByRole('menuitemcheckbox', { name: /Todas/ }).or(page.getByRole('menuitem', { name: /Todas/ })).first().click()
  }
  await expect(needs.getByRole('heading')).toContainText('9')
})

test('#/nova, o atalho "Nova conversa" do app, abre o diálogo de nova sessão sobre o Painel', async ({ page }) => {
  await login(page, '#/nova')
  await expect(page.getByRole('dialog', { name: 'Nova sessão' })).toBeVisible()
  await expect(page).toHaveURL(/#\/$/)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'Painel', level: 1 })).toBeVisible()
})

test('túnel: sem campo de destino; em máquina sem destino no host.json a instrução dela fica à vista', async ({ page }) => {
  await login(page, '#/maquinas/casa?aba=rede')
  await expect(page.getByLabel('Porta local')).toBeVisible()
  await expect(page.getByLabel('Destino SSH')).toHaveCount(0)
  await mock(page, 'runtime', { change: { tunnelConfigured: false } })
  const told = 'Esta máquina não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.'
  // A tela consulta a máquina de tempos em tempos: o aviso aparece sozinho, antes de qualquer clique.
  await expect(page.getByRole('status').filter({ hasText: told })).toBeVisible({ timeout: 12_000 })
  await page.getByLabel('Porta local').fill('5173')
  await expect(page.getByRole('button', { name: 'Abrir túnel' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Abrir túnel' })).toHaveAttribute('title', told)
})

test('aparelhos: a tela diz o que um aparelho pareado alcança', async ({ page }) => {
  await login(page, '#/ajustes/maquinas')
  await expect(page.getByText('Um aparelho pareado tem acesso total aos projetos desta máquina. Para ver o Kanban de todas as máquinas, o aparelho entra com a senha do site.')).toBeVisible()
})

test('ajustes de voz usam o que a máquina diz que vale e deixam escolher o Claude dela', async ({ page }) => {
  await login(page, '#/ajustes/maquinas')
  const command = page.getByLabel(/^IA do comando rápido/)
  await expect(command).toHaveValue('gemini')
  await command.selectOption('claude')
  await confirmPassword(page)
  await expect(page.getByRole('status').filter({ hasText: 'Salvo na máquina.' })).toBeVisible()
  await expect(command).toHaveValue('claude')
  await expect(page.getByText('Quem interpreta os comandos agora é o Claude desta máquina.')).toBeVisible()
  expect((await mock(page, 'log')).items!.filter(item => item.path.endsWith('/settings')).map(item => item.body)).toContainEqual({ key: 'voiceKind', value: 'claude' })
})
