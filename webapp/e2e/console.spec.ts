import type {} from '../src/lib/native'
import { expect, login, mock, PASSWORD, sideways, test } from './helpers'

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
    Object.assign(window, { calls, OtgNative: { session: () => JSON.stringify({ theme: 'dark', pcs: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: value }] }), expired: () => {}, back: () => {}, openExternal: (url: string) => calls.push('abrir ' + url), haptic: () => {}, setBadge: (text: string) => calls.push('selo ' + text), settings: () => calls.push('ajustes do app') } })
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
  expect(await page.evaluate(() => (window as unknown as { calls: string[] }).calls)).toEqual(expect.arrayContaining(['abrir https://html.spec.whatwg.org/multipage/server-sent-events.html', 'ajustes do app', 'selo 8']))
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
  test('a Entrada mostra em uma olhada o que precisa de você, o que trabalha, o que parou e o que terminou', async ({ page, isMobile }) => {
    await login(page)
    const summary = page.getByRole('navigation', { name: 'Resumo' })
    for (const label of ['Precisa de você: 8', 'Trabalhando: 3', 'Parou sem terminar: 2', 'Terminou hoje: 3']) await expect(summary.getByRole('button', { name: label })).toBeVisible()
    // O selo da Entrada conta tudo o que espera o dono: os 6 cards que o Kanban conta e mais 2 conversas sem card.
    const sections = page.getByRole('navigation', { name: 'Seções' }).first()
    await expect(sections.getByRole('link', { name: /Entrada/ })).toContainText('8')
    await expect(sections.getByRole('link', { name: /Kanban/ })).toContainText('6')
    // O pedido e o card da mesma conversa são um item só, com o card a um toque.
    const needs = page.getByRole('region', { name: 'Precisa de você' })
    await expect(needs.getByRole('article', { name: 'Executar comando' }).getByRole('link', { name: /^Abrir o card 6: / })).toBeVisible()
    await expect(needs.getByRole('link', { name: /^#6 / })).toHaveCount(0)
    // Cards que esperam o dono sem pedido aberto: publicar, revisar e o que bateu no limite.
    await expect(needs.getByRole('link', { name: /#8 Busca de lojas por nome/ })).toContainText('Publicar')
    await expect(needs.getByRole('link', { name: /#7 Reconexão sem perder mensagens/ })).toContainText('Revisar')
    await expect(needs.getByRole('link', { name: /#12 Avisar no relógio/ })).toContainText('Limite de uso do Claude atingido. Volta às 18h.')
    // Impedida e falhou esperam o dono (tabela de estados): ficam em "Precisa de você", com o motivo, e não em "Parou sem terminar".
    await expect(needs.getByRole('link', { name: /Trocar o robô de preços por filas/ })).toContainText('Limite de uso do Codex atingido. Volta às 18h.')
    await expect(needs.getByRole('link', { name: /#11 Exportar relatórios em PDF/ })).toContainText('4 de 131 falharam')
    await expect(needs.getByRole('link', { name: /Atualizar dependências/ })).toContainText('O agente foi fechado no meio do trabalho.')
    // O que parou sem depender do dono (interrompida, PC desligado) tem lista própria, com o motivo, fora das últimas respostas.
    const stuck = page.getByRole('region', { name: 'Parou sem terminar' })
    await expect(stuck.getByRole('link', { name: /Cache das imagens de produto/ })).toContainText('Você interrompeu a IA.')
    await expect(stuck.getByRole('link', { name: /#14 Backup diário das conversas/ })).toContainText('PC desligado')
    await expect(stuck.getByRole('link', { name: /Trocar o robô de preços por filas|#11 Exportar|Atualizar dependências/ })).toHaveCount(0)
    const answered = page.getByRole('region', { name: 'Últimas respostas' })
    await expect(answered).toContainText('Corrigir a reconexão do relay')
    await expect(answered).not.toContainText('Atualizar dependências')
    // Quem trabalha mostra o progresso e os testes na própria linha.
    const working = page.getByRole('region', { name: 'Trabalhando' })
    await expect(working.getByRole('progressbar', { name: 'Progresso de Fila de mensagens editável' })).toBeVisible()
    await expect(working.getByRole('link', { name: /Fila de mensagens editável/ })).toContainText('Testes rodando')
    await summary.getByRole('button', { name: 'Parou sem terminar: 2' }).click()
    await expect(stuck.getByRole('heading', { name: 'Parou sem terminar' })).toBeInViewport()
    // No celular o compositor fica recolhido para as listas caberem na primeira tela.
    const start = page.getByRole('form', { name: 'O que vamos construir agora?' })
    if (isMobile) {
      await expect(start).toHaveCount(0)
      await page.getByRole('button', { name: 'Pedir algo a uma IA' }).click()
    }
    await expect(start.getByRole('textbox')).toBeVisible()
  })
})

test('com os PCs desligados nada que dependa deles é oferecido, e os cards continuam à vista', async ({ page }) => {
  await login(page, '#/s/casa/s-perm')
  const request = page.getByRole('article', { name: 'Executar comando' })
  await expect(request.getByRole('button', { name: 'Permitir', exact: true })).toBeEnabled()
  for (const pc of ['casa', 'notebook']) await mock(page, 'online', { pc, online: false })
  await expect(request.getByRole('status')).toContainText('O PC está desligado. Dá para responder quando ele ligar.', { timeout: 15_000 })
  await expect(request.getByRole('button', { name: 'Permitir', exact: true })).toBeDisabled()
  await expect(page.getByRole('form', { name: 'Mensagem' })).toContainText('O PC está desligado.')
  await expect(page.getByRole('button', { name: 'Abrir painel' })).toBeDisabled()
  await page.goto('/#/')
  await expect(page.getByRole('status').filter({ hasText: 'Nenhum PC conectado' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Executar comando' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Parou sem terminar' }).getByRole('link', { name: /Migrar o cadastro de lojas/ })).toContainText('PC desligado')
  await expect(page.getByRole('region', { name: 'Precisa de você' }).getByRole('link', { name: /#8 Busca de lojas por nome/ })).toBeVisible()
  await expect(page.getByRole('form', { name: 'O que vamos construir agora?' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pedir algo a uma IA' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Comando', exact: true })).toHaveCount(0)
})

test('ajustes: card automático das conversas e transcrição por voz, por PC', async ({ page }) => {
  await login(page, '#/ajustes')
  await page.getByLabel('Card automático das conversas').selectOption('off')
  await expect(page.getByRole('status').filter({ hasText: 'Salvo no PC.' })).toBeVisible()
  await expect(page.getByLabel('Card automático das conversas')).toHaveValue('off')
  await expect(page.getByLabel(/^Transcrição e ditado por voz/)).toBeVisible()
  const { items } = await mock(page, 'log')
  expect(items!.filter(i => i.path.endsWith('/settings')).map(i => i.body)).toEqual([{ key: 'autoCards', value: 'off' }])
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

test('escolher o PC em Servidores e em Ajustes não filtra o console; com o filtro ligado, a Entrada diz o que ficou em outro PC', async ({ page, isMobile }) => {
  await login(page, '#/servidores')
  await page.getByRole('combobox', { name: 'PC', exact: true }).selectOption({ label: 'Notebook' })
  await page.goto('/#/ajustes')
  await page.getByRole('combobox', { name: /^Ajustes do PC/ }).selectOption({ label: 'Notebook' })
  await page.goto('/#/')
  const summary = page.getByRole('navigation', { name: 'Resumo' })
  await expect(summary.getByRole('button', { name: 'Precisa de você: 8' })).toBeVisible()
  await expect(page.getByText(/em outro PC/)).toHaveCount(0)
  if (isMobile) return
  // O filtro de verdade fica no menu de PCs. O selo continua contando tudo, e a Entrada avisa o que o filtro escondeu.
  await page.getByRole('button', { name: 'PC: todos' }).click()
  await page.getByRole('menuitemcheckbox', { name: /Notebook/ }).or(page.getByRole('menuitem', { name: /Notebook/ })).first().click()
  // Os cards são do relay e continuam à vista; as 2 conversas sem card do outro PC saem da lista, e o aviso conta por elas.
  await expect(summary.getByRole('button', { name: 'Precisa de você: 6' })).toBeVisible()
  const hidden = page.getByRole('status').filter({ hasText: 'em outro PC' })
  await expect(hidden).toContainText('2 itens esperam por você em outro PC. O filtro mostra só Notebook.')
  await expect(page.getByRole('navigation', { name: 'Seções' }).first().getByRole('link', { name: /Entrada/ })).toContainText('8')
  await hidden.getByRole('button', { name: 'Ver todos os PCs' }).click()
  await expect(summary.getByRole('button', { name: 'Precisa de você: 8' })).toBeVisible()
  await expect(hidden).toHaveCount(0)
})

test('#/nova, o atalho "Nova conversa" do app, abre o diálogo de nova sessão sobre a Entrada', async ({ page }) => {
  await login(page, '#/nova')
  await expect(page.getByRole('dialog', { name: 'Nova sessão' })).toBeVisible()
  await expect(page).toHaveURL(/#\/$/)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'Entrada' })).toBeVisible()
})

test('túnel: sem campo de destino; em PC sem destino no host.json a instrução do PC fica à vista', async ({ page }) => {
  await login(page, '#/servidores')
  await expect(page.getByLabel('Porta local')).toBeVisible()
  await expect(page.getByLabel('Destino SSH')).toHaveCount(0)
  await mock(page, 'runtime', { change: { tunnelConfigured: false } })
  const told = 'Este PC não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.'
  // A tela consulta o PC de tempos em tempos: o aviso aparece sozinho, antes de qualquer clique.
  await expect(page.getByRole('status').filter({ hasText: told })).toBeVisible({ timeout: 12_000 })
  await page.getByLabel('Porta local').fill('5173')
  await page.getByRole('button', { name: 'Abrir túnel' }).click()
  await expect(page.getByRole('alert').filter({ hasText: told })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Testar URL' })).toHaveCount(0)
  const sent = (await mock(page, 'log')).items!.filter(item => item.body.action === 'tunnel-open').map(item => item.body)
  expect(sent).toEqual([{ action: 'tunnel-open', mode: 'ssh', localPort: 5173 }])
})

test('aparelhos: a tela diz o que um aparelho pareado alcança', async ({ page }) => {
  await login(page, '#/ajustes')
  await expect(page.getByText('Um aparelho pareado tem acesso total aos projetos deste PC. Para ver o quadro de todos os PCs, o aparelho entra com a senha do site.')).toBeVisible()
})

test('ajustes de voz usam o que o PC diz que vale e deixam escolher o Claude deste PC', async ({ page }) => {
  await login(page, '#/ajustes')
  const command = page.getByLabel(/^IA do comando rápido/)
  await expect(command).toHaveValue('gemini')
  await command.selectOption('claude')
  await expect(page.getByRole('status').filter({ hasText: 'Salvo no PC.' })).toBeVisible()
  await expect(command).toHaveValue('claude')
  await expect(page.getByText('Quem interpreta os comandos agora é o Claude deste PC.')).toBeVisible()
  expect((await mock(page, 'log')).items!.filter(item => item.path.endsWith('/settings')).map(item => item.body)).toEqual([{ key: 'voiceKind', value: 'claude' }])
})
