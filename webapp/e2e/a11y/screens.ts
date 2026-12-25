// As telas, diálogos, painéis e menus que a medida de acessibilidade percorre (R41). Cada uma diz como chegar nela a partir do console aberto.
import type { Locator, Page } from '@playwright/test'

export const PASSWORD = 'otg-demo-1234'
export interface View { width: number; touch: boolean }
export interface Screen {
  name: string
  hash: string
  /** O que fazer depois de abrir o endereço. */
  open?(page: Page, view: View): Promise<void>
  /** A camada que o Escape tem de fechar (diálogo, menu ou painel). */
  layer?(page: Page): Locator
  /** A camada fica ao lado do resto da tela, sem prender o foco (o painel da conversa em tela larga). */
  beside?: boolean
  /** Tecla que tira o foco de onde o Tab é do próprio controle (o terminal). */
  leave?: string
  /** Num menu o Tab não anda: quem percorre os itens é a seta para baixo. */
  arrows?: boolean
  /** A tela muda o estado do simulador ou do console: a seguinte começa do zero. */
  dirty?: boolean
  only?(view: View): boolean
}

const uid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const card = (n: number) => '#/kanban/' + uid(n)
const dialog = (name?: string | RegExp) => (page: Page) => name ? page.getByRole('dialog', { name }) : page.getByRole('dialog').last()
const menu = (page: Page) => page.getByRole('menu')
const mock = (page: Page, action: string, data: object = {}) => page.request.post('/__mock/' + action, { data })
const composer = (page: Page) => page.getByRole('textbox', { name: 'Mensagem', exact: true })
const chatMenu = async (page: Page) => { await page.getByRole('button', { name: 'Ações da conversa' }).first().click(); await menu(page).waitFor() }
const panelTab = (name: string) => async (page: Page) => { await chatMenu(page); await page.getByRole('menuitem', { name, exact: true }).click(); await page.getByRole('complementary', { name: 'Painel da conversa' }).waitFor() }
const panel = (page: Page) => page.getByRole('complementary', { name: 'Painel da conversa' })
export async function elevate(page: Page) {
  await page.getByRole('button', { name: 'Confirmar senha' }).click()
  await page.getByLabel('Senha do site').fill(PASSWORD)
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click()
  await page.getByRole('dialog', { name: 'Confirme a sua senha' }).waitFor({ state: 'hidden' })
}
const wide = (view: View) => view.width >= 1024

/** Abre "Nova sessão" e espera a lista de projetos: enquanto ela carrega o diálogo ainda muda, e a volta do Tab sairia pela metade. */
async function newSession(page: Page) {
  await page.getByRole('button', { name: 'Nova', exact: true }).first().click()
  const form = page.getByRole('dialog', { name: 'Nova sessão' })
  await form.getByRole('combobox', { name: 'Projeto' }).and(page.locator(':enabled')).waitFor()
  return form
}
export const screens: Screen[] = [
  // Entrada e o que precisa de você.
  { name: 'entrada', hash: '#/', open: async page => { await page.getByRole('region', { name: 'Precisa de você' }).waitFor() } },
  { name: 'entrada: pedir algo', hash: '#/', open: async page => { const ask = page.getByRole('button', { name: 'Pedir algo a uma IA' }); if (await ask.count()) await ask.click(); await page.getByRole('form', { name: 'O que vamos construir agora?' }).getByRole('textbox').fill('Corrigir o menu') } },
  { name: 'entrada: menu de PCs', hash: '#/', open: async page => { await page.getByRole('button', { name: /^PC: / }).first().click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'entrada: aviso rápido', hash: '#/s/casa/s-relay', open: async page => { await chatMenu(page); await page.getByRole('menuitem', { name: 'Copiar caminho da pasta' }).click(); await page.locator('[aria-live=polite] > [role=status], [aria-live=polite] > [role=alert]').first().waitFor() } },
  { name: 'entrada sem PC ligado', hash: '#/', dirty: true, open: async page => { for (const pc of ['casa', 'notebook']) await mock(page, 'online', { pc, online: false }); await page.getByRole('status').filter({ hasText: 'Nenhum PC conectado' }).waitFor({ timeout: 20_000 }) } },
  // Sessões.
  { name: 'sessões', hash: '#/sessoes', open: async page => { await page.getByRole('heading', { name: 'Sessões' }).waitFor() } },
  { name: 'sessões: busca sem resultado', hash: '#/sessoes?busca=nadaparecido', open: async page => { await page.getByRole('heading', { name: 'Sessões' }).waitFor() } },
  { name: 'sessões: menu da linha', hash: '#/sessoes', open: async page => { await page.locator('main').getByRole('button', { name: /^Ações de / }).first().click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'sessões: renomear', hash: '#/sessoes', open: async page => { await page.locator('main').getByRole('button', { name: /^Ações de / }).first().click(); await page.getByRole('menuitem', { name: 'Renomear' }).click(); await page.getByRole('dialog').waitFor() }, layer: dialog() },
  // Conversa, em cada estado.
  { name: 'conversa concluída', hash: '#/s/casa/s-relay', open: async page => { await page.getByRole('heading', { name: 'Reconexão corrigida' }).waitFor() } },
  { name: 'conversa: começo', hash: '#/s/casa/s-relay', open: async page => { await page.getByRole('log').evaluate(node => { node.scrollTop = 0 }) } },
  { name: 'conversa pede permissão', hash: '#/s/casa/s-perm', open: async page => { await page.getByRole('article', { name: 'Executar comando' }).waitFor() } },
  { name: 'conversa tem pergunta', hash: '#/s/casa/s-perg', open: async page => { await page.getByRole('article', { name: 'Pergunta' }).waitFor() } },
  { name: 'conversa trabalhando', hash: '#/s/casa/s-fila', open: async page => { await page.getByRole('region', { name: 'Andamento' }).waitFor() } },
  { name: 'conversa impedida', hash: '#/s/casa/s-limite', open: async page => { await page.getByRole('region', { name: 'Impedida' }).waitFor() } },
  { name: 'conversa interrompida', hash: '#/s/casa/s-parada', open: async page => { await page.getByRole('region', { name: 'Interrompida' }).waitFor() } },
  { name: 'conversa que falhou', hash: '#/s/casa/s-erro', open: async page => { await page.getByRole('region', { name: 'Falhou' }).waitFor() } },
  { name: 'conversa parada, aberta no terminal', hash: '#/s/notebook/s-term', open: async page => { await composer(page).waitFor() } },
  { name: 'conversa com imagens', hash: '#/s/casa/s-direta', open: async page => { await page.getByRole('list', { name: 'Imagens da IA' }).waitFor() } },
  { name: 'conversa: imagem ampliada', hash: '#/s/casa/s-direta', open: async page => { await page.getByRole('list', { name: 'Imagens da IA' }).getByRole('button', { name: /^Ampliar: / }).first().click(); await page.getByRole('dialog').waitFor() }, layer: dialog() },
  { name: 'conversa: ações', hash: '#/s/casa/s-relay', open: chatMenu, layer: menu, arrows: true },
  { name: 'conversa: menu de anexar', hash: '#/s/casa/s-relay', open: async page => { await page.getByRole('form', { name: 'Mensagem' }).getByRole('button', { name: 'Anexar' }).click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'conversa: modelo e esforço', hash: '#/s/casa/s-relay', open: async page => { await page.getByRole('form', { name: 'Mensagem' }).getByRole('button', { name: /^Modelo: / }).click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'conversa: sugestão de arquivos', hash: '#/s/casa/s-relay', dirty: true, open: async page => { await page.getByRole('heading', { name: 'Reconexão corrigida' }).waitFor(); await composer(page).fill('Leia @src/re'); await page.getByRole('listbox', { name: 'Arquivos' }).waitFor() } },
  { name: 'conversa lado a lado', hash: '#/s/casa/s-relay?lado=casa~s-perm,notebook~s-site', only: wide, open: async page => { await page.getByRole('article', { name: 'Executar comando' }).waitFor() } },
  { name: 'conversa com o PC desligado', hash: '#/s/casa/s-fila', dirty: true, open: async page => { await page.getByRole('region', { name: 'Andamento' }).waitFor(); await mock(page, 'online', { pc: 'casa', online: false }); await page.getByText('O PC está desligado. O que você escrever fica guardado aqui', { exact: false }).waitFor({ timeout: 20_000 }) } },
  { name: 'conversa que não abriu', hash: '#/', dirty: true, open: async page => { await mock(page, 'online', { pc: 'casa', online: false }); await page.goto('/#/s/casa/s-longa'); await page.getByText('Não foi possível abrir a conversa').waitFor({ timeout: 20_000 }) } },
  // Anexos e fila.
  { name: 'anexos: enviando, com erro e prontos', hash: '#/s/casa/s-relay', dirty: true, open: async page => {
    await page.getByRole('heading', { name: 'Reconexão corrigida' }).waitFor()
    await mock(page, 'uploads', { fail: 1 })
    await page.getByLabel('Escolher arquivos').setInputFiles([{ name: 'com-erro.txt', mimeType: 'text/plain', buffer: Buffer.from('a') }])
    await page.getByRole('listitem', { name: 'com-erro.txt' }).getByRole('button', { name: /Tentar de novo/ }).waitFor()
    await page.getByLabel('Escolher arquivos').setInputFiles([{ name: 'medidas.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(90_000) }, { name: 'foto.png', mimeType: 'image/png', buffer: Buffer.alloc(40_000, 7) }])
    await page.getByRole('listitem', { name: 'medidas.pdf' }).waitFor()
    await composer(page).fill('Veja os arquivos')
  } },
  { name: 'fila de mensagens', hash: '#/s/casa/s-relay', dirty: true, open: async page => {
    await page.getByRole('heading', { name: 'Reconexão corrigida' }).waitFor()
    await composer(page).fill('devagar, teste a fila'); await page.getByRole('button', { name: 'Enviar', exact: true }).click()
    await page.getByRole('button', { name: 'Interromper', exact: true }).last().waitFor()
    for (const text of ['Depois atualize o README', 'E rode os testes']) { await composer(page).fill(text); await page.getByRole('button', { name: 'Colocar na fila' }).click() }
    await page.getByRole('region', { name: 'Fila de mensagens' }).getByRole('listitem').nth(1).waitFor()
    await page.getByRole('region', { name: 'Fila de mensagens' }).getByRole('button', { name: 'Editar mensagem' }).first().click()
  } },
  // Painéis: git, arquivos, plano, subagentes e terminal.
  { name: 'painel: mudanças (git)', hash: '#/s/casa/s-relay', open: async page => { await panelTab('Mudanças')(page); await panel(page).getByRole('button', { name: /^M relay\.ts/ }).click(); await panel(page).getByText('const novo = true').waitFor() }, layer: panel, beside: true },
  { name: 'painel: commits', hash: '#/s/casa/s-relay', open: async page => { await panelTab('Mudanças')(page); await panel(page).getByRole('tab', { name: 'Commits' }).click(); await panel(page).getByText('feat: eventos ao vivo').waitFor() }, layer: panel, beside: true },
  { name: 'painel: arquivos', hash: '#/s/casa/s-relay', open: async page => { await panelTab('Arquivos')(page); await panel(page).getByRole('button', { name: /README\.md/ }).click(); await panel(page).getByRole('button', { name: 'Editar' }).click(); await panel(page).getByRole('textbox').waitFor() }, layer: panel, beside: true },
  { name: 'painel: plano', hash: '#/s/casa/s-fila', open: panelTab('Plano'), layer: panel, beside: true },
  { name: 'painel: subagentes', hash: '#/s/casa/s-fila', open: panelTab('Subagentes'), layer: panel, beside: true },
  { name: 'painel: terminal pede a senha', hash: '#/s/casa/s-relay', open: async page => { await panelTab('Terminal')(page); await page.getByRole('button', { name: 'Confirmar senha' }).click(); await page.getByLabel('Senha do site').waitFor() }, layer: dialog('Confirme a sua senha') },
  { name: 'painel: terminal aberto', hash: '#/s/casa/s-relay', dirty: true, open: async page => { await panelTab('Terminal')(page); await elevate(page); await page.getByRole('button', { name: 'Abrir terminal' }).click(); await page.locator('.xterm-rows').getByText('demo@casa').first().waitFor(); await page.locator('.xterm').click(); await page.keyboard.type('ls'); await page.keyboard.press('Enter') }, layer: panel, beside: true, leave: 'F6' },
  // Nova sessão, comando e busca.
  { name: 'nova sessão', hash: '#/', open: async page => { const form = await newSession(page); await form.getByRole('textbox').fill('Leia @src/re'); await form.getByRole('listbox', { name: 'Arquivos' }).waitFor() }, layer: dialog('Nova sessão') },
  { name: 'nova sessão: agente', hash: '#/', open: async page => { await (await newSession(page)).getByRole('button', { name: /^Agente: / }).click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'comando rápido', hash: '#/', open: async page => { await page.goto('/#/nova'); await page.keyboard.press('Escape'); await page.keyboard.press('Control+k'); await page.getByRole('dialog', { name: 'Buscar e executar' }).getByRole('combobox').fill('comando'); await page.getByRole('option', { name: 'Comando rápido' }).click(); await page.getByRole('dialog', { name: 'Comando rápido' }).waitFor() }, layer: dialog('Comando rápido') },
  { name: 'comando rápido: o que foi entendido', hash: '#/', open: async page => {
    await page.keyboard.press('Control+k'); await page.getByRole('dialog', { name: 'Buscar e executar' }).getByRole('combobox').fill('comando'); await page.getByRole('option', { name: 'Comando rápido' }).click()
    const command = page.getByRole('dialog', { name: 'Comando rápido' })
    await command.getByRole('textbox', { name: 'O que você quer fazer?' }).fill('diga na conversa Corrigir a reconexão do relay: rode os testes de novo')
    await command.getByRole('button', { name: 'Interpretar' }).click()
    await command.getByRole('region', { name: 'O que foi entendido' }).waitFor()
  }, layer: dialog('Comando rápido') },
  { name: 'busca (Ctrl K)', hash: '#/', open: async page => { await page.keyboard.press('Control+k'); await page.getByRole('dialog', { name: 'Buscar e executar' }).waitFor() }, layer: dialog('Buscar e executar') },
  // Kanban.
  { name: 'kanban', hash: '#/kanban', open: async page => { await page.getByRole('article').first().waitFor() } },
  { name: 'kanban: filtros', hash: '#/kanban', open: async page => { await page.getByRole('button', { name: /^Filtros/ }).click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'kanban filtrado', hash: '#/kanban?situacao=needs', open: async page => { await page.getByRole('button', { name: /^Filtros/ }).waitFor() } },
  // Um card que ainda dá para mover: no celular a coluna aberta é a que está em andamento, e ali quem move é a automação.
  { name: 'kanban: mover card', hash: '#/kanban', open: async page => {
    const column = page.getByRole('tablist', { name: 'Colunas' }).getByRole('tab', { name: /^A fazer/ })
    if (await column.isVisible()) await column.click()
    await page.getByRole('button', { name: /^Mover para… \(está em (Ideias|A fazer)\)/ }).first().click(); await menu(page).waitFor()
  }, layer: menu, arrows: true },
  { name: 'kanban: parada geral', hash: '#/kanban', open: async page => { await page.getByRole('button', { name: 'Parada geral' }).first().click(); await page.getByRole('dialog').waitFor() }, layer: dialog() },
  { name: 'kanban sem banco', hash: '#/kanban', dirty: true, open: async page => { await mock(page, 'kanban', { off: true }); await page.reload(); await login(page); await page.getByText('Kanban ainda não configurado').waitFor() } },
  // Card aberto, em cada aba da linha do tempo e em cada situação.
  { name: 'card com testes que falharam', hash: card(11), open: async page => { await page.getByRole('dialog').getByRole('region', { name: 'Resumo' }).waitFor() }, layer: dialog() },
  { name: 'card pronto, aba Importantes', hash: card(7), open: async page => { await page.getByRole('dialog').getByRole('region', { name: 'Linha do tempo' }).waitFor() }, layer: dialog() },
  { name: 'card pronto, aba Tudo', hash: card(7), open: async page => { await page.getByRole('dialog').getByRole('tab', { name: 'Tudo' }).click(); await page.getByRole('dialog').getByText('Programação iniciada em casa.').waitFor() }, layer: dialog() },
  { name: 'card com pedido de permissão', hash: card(6), open: async page => { await page.getByRole('dialog').getByRole('article', { name: 'Executar comando' }).waitFor() }, layer: dialog() },
  { name: 'card de conversa, com prints', hash: card(10), open: async page => { await page.getByRole('dialog').getByRole('region', { name: 'Resumo' }).waitFor() }, layer: dialog() },
  { name: 'card para publicar', hash: card(8), open: async page => { await page.getByRole('dialog').getByRole('region', { name: 'Resumo' }).waitFor() }, layer: dialog() },
  { name: 'card: mais ações', hash: card(7), open: async page => { await page.getByRole('dialog').getByRole('button', { name: 'Mais ações' }).click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'card: comentário com print', hash: card(7), dirty: true, open: async page => {
    const box = page.getByRole('dialog')
    await box.getByLabel('Comentário').fill('Ficou ótimo, só falta o texto do botão.')
    await box.getByLabel('Escolher prints').setInputFiles([{ name: 'tela.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }])
    await box.getByRole('list', { name: 'Prints a enviar' }).getByRole('listitem').first().waitFor()
  }, layer: dialog() },
  { name: 'card: confirmar publicação', hash: card(8), open: async page => { await page.getByRole('dialog').getByRole('group', { name: 'Ações do card' }).getByRole('button', { name: 'Publicar' }).click(); await page.getByRole('dialog', { name: 'Publicar agora?' }).waitFor() }, layer: dialog('Publicar agora?') },
  // Formulário de card e ajustes do projeto.
  { name: 'novo card', hash: '#/kanban?novo=1', open: async page => { const form = page.getByRole('dialog', { name: 'Novo card' }); await form.getByLabel('Título').fill('Filtro por bairro'); await form.getByRole('button', { name: 'Adicionar critério' }).click(); await form.getByRole('textbox', { name: 'Critério 1' }).fill('Filtra na hora') }, layer: dialog('Novo card') },
  { name: 'editar card', hash: card(3), open: async page => { await page.getByRole('dialog').getByRole('button', { name: 'Editar', exact: true }).click(); await page.getByRole('dialog', { name: /^Editar card/ }).waitFor() }, layer: dialog(/^Editar card/) },
  { name: 'ajustes do projeto', hash: '#/kanban?ajustes=' + uid(901), open: async page => { await page.getByRole('dialog', { name: 'Ajustes do projeto' }).getByLabel('Branch de destino').waitFor() }, layer: dialog('Ajustes do projeto') },
  // O resto do console.
  { name: 'projetos', hash: '#/projetos', open: async page => { await page.getByRole('heading', { name: 'Projetos' }).waitFor(); await page.getByRole('link', { name: 'Issues' }).first().waitFor() } },
  { name: 'issues', hash: '#/projetos', open: async page => { await page.getByRole('link', { name: 'Issues' }).first().click(); await page.getByText('Terminal some ao girar o celular').waitFor() } },
  { name: 'quadro do GitHub', hash: '#/quadro', open: async page => { await page.getByRole('button', { name: 'Mover Publicar no hub de apps' }).waitFor() } },
  { name: 'servidores', hash: '#/servidores', open: async page => { await page.getByLabel('Porta local').waitFor() } },
  { name: 'servidores: logs', hash: '#/servidores', dirty: true, open: async page => { await page.getByRole('button', { name: 'Subir dev' }).click(); await page.getByRole('button', { name: 'Logs' }).first().click(); await page.getByRole('dialog').getByText('pronto na porta 5173').waitFor() }, layer: dialog() },
  { name: 'ajustes', hash: '#/ajustes', open: async page => { await page.getByLabel('Card automático das conversas').waitFor() } },
  { name: 'ajustes: aparelhos', hash: '#/ajustes', dirty: true, open: async page => { await elevate(page); await page.getByRole('listitem').filter({ hasText: 'Celular S23' }).waitFor() } },
  { name: 'ajustes: sair', hash: '#/ajustes', open: async page => { await page.getByRole('button', { name: 'Sair', exact: true }).click(); await page.getByRole('dialog', { name: 'Sair do OTG?' }).waitFor() }, layer: dialog('Sair do OTG?') },
  { name: 'conectar um PC', hash: '#/pcs/termux', dirty: true, open: async page => { await page.getByRole('button', { name: 'Gerar código seguro' }).click(); await page.getByText('Pronto para copiar').waitFor() } },
  { name: 'mais', hash: '#/mais', open: async page => { await page.getByRole('heading', { name: 'Mais' }).waitFor() } },
]

export async function login(page: Page) {
  await page.getByLabel('Senha de acesso').fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.getByLabel('Senha de acesso').waitFor({ state: 'hidden' })
}
