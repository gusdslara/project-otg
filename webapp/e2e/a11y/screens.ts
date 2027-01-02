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
  /** A camada fica ao lado do resto da tela, sem prender o foco (a lateral da conversa e o painel lateral em tela larga). */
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
const spotlight = (id: string) => (page: Page) => page.locator(`[data-spotlight="${id}"][data-ready]`)
const mock = (page: Page, action: string, data: object = {}) => page.request.post('/__mock/' + action, { data })
const composer = (page: Page) => page.getByRole('textbox', { name: 'Mensagem', exact: true })
const chatMenu = async (page: Page) => { await page.getByRole('button', { name: 'Ações da conversa' }).first().click(); await menu(page).waitFor() }
const panelTab = (name: string) => async (page: Page) => { await chatMenu(page); await page.getByRole('menuitem', { name, exact: true }).click(); await page.getByRole('complementary', { name: 'Lateral da conversa' }).waitFor() }
const panel = (page: Page) => page.getByRole('complementary', { name: 'Lateral da conversa' })
/** Pelo menu da conversa o terminal já pede a senha, por cima do painel. */
const askTerminal = async (page: Page) => { await chatMenu(page); await page.getByRole('menuitem', { name: 'Terminal', exact: true }).click(); await page.getByLabel('Senha do site').waitFor() }
export async function elevate(page: Page) {
  await page.getByRole('button', { name: 'Confirmar senha' }).click()
  await password(page)
}
async function password(page: Page) {
  await page.getByLabel('Senha do site').fill(PASSWORD)
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click()
  await page.getByRole('dialog', { name: 'Confirme a sua senha' }).waitFor({ state: 'hidden' })
}
/** O menu da conta, em qualquer idioma da tela. */
export async function openAccount(page: Page) { await page.getByRole('button', { name: /^((Conta|Cuenta|Account|Compte)\s*: |Mais opções|Más opciones|More options|Plus d'options)/ }).filter({ visible: true }).first().click(); await menu(page).waitFor() }
const wide = (view: View) => view.width >= 1024
/** O painel lateral (?lado=): por cima da página nas telas menores, ao lado dela nas largas. */
const sheet = (page: Page) => page.locator('[data-sheet]')
const sheetScreen = (name: string, hash: string, text: string | RegExp): Screen => ({ name: 'lateral: ' + name, hash, open: async page => { await sheet(page).getByText(text).first().waitFor() }, layer: sheet, beside: true })
const heading = (name: string) => async (page: Page) => { await page.getByRole('heading', { name }).first().waitFor() }
/** A primeira ação sensível pede a senha; as seguintes passam enquanto a confirmação vale. */
const confirm = async (page: Page) => { await page.getByLabel('Senha do site').fill(PASSWORD); await page.getByRole('button', { name: 'Confirmar', exact: true }).click(); await page.getByRole('dialog', { name: 'Confirme a sua senha' }).waitFor({ state: 'hidden' }) }

/** Abre "Nova sessão" e espera a lista de projetos: enquanto ela carrega o diálogo ainda muda, e a volta do Tab sairia pela metade. */
async function newSession(page: Page) {
  await page.getByRole('button', { name: 'Nova', exact: true }).first().click()
  const form = page.getByRole('dialog', { name: 'Nova sessão' })
  await form.getByRole('combobox', { name: 'Projeto' }).and(page.locator(':enabled')).waitFor()
  return form
}
/** Pede uma revisão e espera a conversa parar, com os achados na tela. */
async function review(page: Page) {
  await composer(page).fill('/code-review high '); await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await page.getByRole('region', { name: 'Resultado da revisão' }).waitFor(); await page.getByText('Este texto chega aos poucos, como numa resposta de verdade.').last().waitFor()
}
export const screens: Screen[] = [
  // Painel e o que precisa de você.
  { name: 'painel', hash: '#/', open: async page => { await page.getByRole('region', { name: 'Espera você' }).waitFor(); await page.getByRole('region', { name: 'Em andamento' }).filter({ visible: true }).first().waitFor() } },
  { name: 'painel: o comando inteiro', hash: '#/', open: async page => { await page.getByRole('button', { name: 'Ver o comando' }).click(); await page.getByRole('button', { name: 'Permitir desta vez', exact: true }).waitFor() } },
  { name: 'painel: pedir algo', hash: '#/', open: async page => { await page.getByRole('button', { name: /^Pedir algo: / }).click(); await page.getByRole('dialog', { name: 'Pedir algo' }).getByRole('textbox').fill('Atualizar o Node') }, layer: dialog('Pedir algo') },
  { name: 'projetos: menu de máquinas', hash: '#/projetos', open: async page => { await page.getByRole('button', { name: /^Máquina: / }).filter({ visible: true }).first().click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'todas as máquinas', hash: '#/maquinas' },
  { name: 'painel: menu da conta', hash: '#/', open: openAccount, layer: menu, arrows: true },
  { name: 'painel: projeto aberto', hash: '#/', open: async page => { await page.getByRole('main').getByRole('button', { name: 'Ver medidas e serviços de lojamodelo' }).filter({ visible: true }).first().click(); await page.getByText('Feito com').filter({ visible: true }).first().waitFor() } },
  { name: 'painel: menu da máquina', hash: '#/', open: async page => { await page.getByRole('main').getByRole('button', { name: /^Ações de (Desktop|VPS|Notebook)/ }).filter({ visible: true }).first().click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'painel: aviso rápido', hash: '#/s/casa/s-relay', open: async page => { await chatMenu(page); await page.getByRole('menuitem', { name: 'Copiar caminho da pasta' }).click(); await page.locator('[aria-live=polite] > [role=status], [aria-live=polite] > [role=alert]').first().waitFor() } },
  { name: 'painel sem máquina conectada', hash: '#/', dirty: true, open: async page => { for (const pc of ['casa', 'notebook', 'vps']) await mock(page, 'online', { pc, online: false }); await page.getByText('0 de 4 conectadas').waitFor({ timeout: 20_000 }) } },
  { name: 'atalhos do teclado', hash: '#/ajustes', open: async page => { await page.getByRole('button', { name: 'Ver os atalhos' }).click(); await page.getByRole('dialog', { name: 'Atalhos do teclado' }).waitFor() }, layer: dialog('Atalhos do teclado') },
  // Sessões.
  { name: 'sessões', hash: '#/sessoes', open: async page => { await page.getByRole('heading', { name: 'Sessões' }).waitFor() } },
  { name: 'sessões que esperam você', hash: '#/sessoes?situacao=voce', open: async page => { await page.getByRole('article', { name: 'Pergunta' }).waitFor() } },
  { name: 'sessões que pararam', hash: '#/sessoes?situacao=parou', open: async page => { await page.getByRole('region', { name: 'Pararam sem terminar' }).waitFor() } },
  { name: 'sessões: busca sem resultado', hash: '#/sessoes?busca=nadaparecido', open: async page => { await page.getByRole('heading', { name: 'Sessões' }).waitFor() } },
  { name: 'sessões: menu da linha', hash: '#/sessoes', open: async page => { await page.locator('main').getByRole('button', { name: /^Ações de / }).first().click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'sessões: renomear', hash: '#/sessoes', open: async page => { await page.locator('main').getByRole('button', { name: /^Ações de / }).first().click(); await page.getByRole('menuitem', { name: 'Renomear' }).click(); await page.getByRole('dialog').waitFor() }, layer: dialog() },
  // Conversa, em cada estado.
  { name: 'conversa concluída', hash: '#/s/casa/s-relay', open: async page => { await page.getByRole('heading', { name: 'Reconexão corrigida' }).waitFor() } },
  { name: 'conversa: começo', hash: '#/s/casa/s-relay', open: async page => { await page.getByRole('log').evaluate(node => { node.scrollTop = 0 }) } },
  { name: 'conversa pede permissão', hash: '#/s/casa/s-perm', open: async page => { await page.getByRole('article', { name: 'Claude quer usar Bash' }).waitFor() } },
  { name: 'conversa tem pergunta', hash: '#/s/casa/s-perg', open: async page => { await page.getByRole('article', { name: 'Pergunta' }).waitFor() } },
  { name: 'escritório', hash: '#/escritorio', open: async page => { await page.locator('[data-person]').first().waitFor() } },
  { name: 'escritório: detalhes de quem trabalha', hash: '#/escritorio', open: async page => { await page.locator('[data-person="casa/s-fila"] button').click(); await dialog()(page).getByText('Testar a fila no celular').waitFor() }, layer: dialog() },
  { name: 'conversa por voz sem microfone', hash: '#/s/casa/s-relay', dirty: true, open: async page => { await page.getByRole('button', { name: 'Conversar por voz' }).click(); await page.getByRole('region', { name: 'Conversa por voz' }).getByRole('button', { name: 'Tentar de novo' }).waitFor() } },
  { name: 'conversa por voz: ajustes', hash: '#/s/casa/s-relay', dirty: true, open: async page => { await page.getByRole('button', { name: 'Conversar por voz' }).click(); await page.getByRole('button', { name: 'Ajustes da conversa por voz' }).click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'conversa trabalhando', hash: '#/s/casa/s-fila', open: async page => { await page.getByRole('region', { name: 'Andamento' }).waitFor() } },
  { name: 'conversa impedida', hash: '#/s/casa/s-limite', open: async page => { await page.getByRole('region', { name: 'Impedida' }).waitFor() } },
  { name: 'conversa interrompida', hash: '#/s/casa/s-parada', open: async page => { await page.getByRole('region', { name: 'Interrompida' }).waitFor() } },
  { name: 'conversa que falhou', hash: '#/s/casa/s-erro', open: async page => { await page.getByRole('region', { name: 'Falhou' }).waitFor() } },
  { name: 'conversa parada, aberta no terminal', hash: '#/s/notebook/s-term', open: async page => { await composer(page).waitFor() } },
  { name: 'conversa com imagens', hash: '#/s/casa/s-direta', open: async page => { await page.getByRole('list', { name: 'Imagens da IA' }).waitFor() } },
  { name: 'conversa: imagem ampliada', hash: '#/s/casa/s-direta', open: async page => { await page.getByRole('list', { name: 'Imagens da IA' }).getByRole('button', { name: /^Ampliar: / }).first().click(); await page.getByRole('dialog').waitFor() }, layer: dialog() },
  { name: 'conversa: ações', hash: '#/s/casa/s-relay', open: chatMenu, layer: menu, arrows: true },
  { name: 'conversa: menu de anexar', hash: '#/s/casa/s-relay', open: async page => { await page.getByRole('form', { name: 'Mensagem' }).getByRole('button', { name: 'Anexar' }).click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'conversa: modelo e esforço', hash: '#/s/casa/s-relay', open: async page => { await page.getByRole('form', { name: 'Mensagem' }).getByRole('button', { name: /^Modelo: / }).click(); await dialog(/^Modelo/)(page).waitFor() }, layer: dialog(/^Modelo/) },
  { name: 'conversa: sugestão de arquivos', hash: '#/s/casa/s-relay', dirty: true, open: async page => { await page.getByRole('heading', { name: 'Reconexão corrigida' }).waitFor(); await composer(page).fill('Leia @src/re'); await page.getByRole('listbox', { name: 'Arquivos' }).waitFor() } },
  { name: 'conversa lado a lado', hash: '#/s/casa/s-relay?lado=casa~s-perm,notebook~s-site', only: wide, open: async page => { await page.getByRole('article', { name: 'Claude quer usar Bash' }).waitFor() } },
  { name: 'conversa com a máquina sem conexão', hash: '#/s/casa/s-fila', dirty: true, open: async page => { await page.getByRole('region', { name: 'Andamento' }).waitFor(); await mock(page, 'online', { pc: 'casa', online: false }); await page.getByText('A máquina está sem conexão. O que você escrever fica guardado aqui', { exact: false }).waitFor({ timeout: 20_000 }) } },
  { name: 'conversa de máquina fora do ar', hash: '#/', dirty: true, open: async page => { await mock(page, 'online', { pc: 'casa', online: false }); await page.goto('/#/s/casa/s-longa'); await page.getByText('A conversa abre quando a máquina ligar').waitFor({ timeout: 20_000 }) } },
  { name: 'conversa que não abriu', hash: '#/', dirty: true, open: async page => { await page.route('**/v1/sessions/s-longa*', route => route.fulfill({ status: 500, json: { error: 'Falha simulada' } })); await page.goto('/#/s/casa/s-longa'); await page.getByText('Não foi possível abrir a conversa').waitFor({ timeout: 20_000 }); await page.unroute('**/v1/sessions/s-longa*') } },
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
  { name: 'conversa: contexto aberto', hash: '#/s/casa/s-relay', open: async page => { await page.getByRole('button', { name: /^Uso: / }).click(); await page.getByRole('region', { name: 'Do que o contexto é feito' }).waitFor() }, layer: dialog() },
  { name: 'conversa: comandos do agente', hash: '#/s/casa/s-relay', dirty: true, open: async page => { await composer(page).fill('/help '); await page.getByRole('button', { name: 'Enviar', exact: true }).click(); await dialog(/^Comandos do/)(page).getByText('/ultrareview').waitFor() }, layer: dialog(/^Comandos do/) },
  { name: 'conversa: pergunta à parte', hash: '#/s/casa/s-relay', dirty: true, open: async page => {
    await page.getByRole('button', { name: 'Perguntar à parte', exact: true }).click()
    const aside = dialog('Perguntar à parte')(page)
    for (const [text, answer] of [['O que você está fazendo?', /soma do frete/], ['falha', 'A IA não respondeu.']] as const) { await aside.getByRole('textbox', { name: 'Pergunta' }).fill(text); await page.keyboard.press('Enter'); await aside.getByText(answer).waitFor() }
  }, layer: dialog('Perguntar à parte') },
  { name: 'conversa: resultado da revisão', hash: '#/s/casa/s-relay', dirty: true, open: async page => { await review(page); await page.getByRole('region', { name: 'Resultado da revisão' }).getByText('Cupom vencido ainda é aceito').click() } },
  { name: 'conversa: criar cards da revisão', hash: '#/s/casa/s-relay', dirty: true, open: async page => { await review(page); await page.getByRole('button', { name: 'Criar cards de todos' }).click(); await dialog('Criar cards')(page).getByText('Prioridade alta').first().waitFor() }, layer: dialog('Criar cards') },
  // Painéis: git, arquivos, plano, subagentes e terminal.
  { name: 'painel: mudanças (git)', hash: '#/s/casa/s-relay', open: async page => { await panelTab('Mudanças')(page); await panel(page).getByRole('button', { name: /^M relay\.ts/ }).click(); await panel(page).getByText('const novo = true').waitFor() }, layer: panel, beside: true },
  { name: 'painel: commits', hash: '#/s/casa/s-relay', open: async page => { await panelTab('Mudanças')(page); await panel(page).getByRole('tab', { name: 'Commits' }).click(); await panel(page).getByText('feat: eventos ao vivo').waitFor() }, layer: panel, beside: true },
  { name: 'painel: arquivos', hash: '#/s/casa/s-relay', open: async page => { await panelTab('Arquivos')(page); await panel(page).getByRole('button', { name: /README\.md/ }).click(); await panel(page).getByRole('button', { name: 'Editar' }).click(); await panel(page).getByRole('textbox').waitFor() }, layer: panel, beside: true },
  { name: 'painel: plano', hash: '#/s/casa/s-fila', open: panelTab('Plano'), layer: panel, beside: true },
  { name: 'painel: subagentes', hash: '#/s/casa/s-fila', open: panelTab('Subagentes'), layer: panel, beside: true },
  { name: 'painel: terminal pede a senha', hash: '#/s/casa/s-relay', open: askTerminal, layer: dialog('Confirme a sua senha') },
  { name: 'painel: terminal aberto', hash: '#/s/casa/s-relay', dirty: true, open: async page => { await askTerminal(page); await password(page); await page.locator('.xterm-rows').getByText('demo@casa').first().waitFor(); await page.locator('.xterm').click(); await page.keyboard.type('ls'); await page.keyboard.press('Enter') }, layer: panel, beside: true, leave: 'F6' },
  // Nova sessão, comando e busca.
  { name: 'nova sessão', hash: '#/', open: async page => { const form = await newSession(page); await form.getByRole('textbox').fill('Leia @src/re'); await form.getByRole('listbox', { name: 'Arquivos' }).waitFor() }, layer: dialog('Nova sessão') },
  { name: 'nova sessão: agente', hash: '#/', open: async page => { await (await newSession(page)).getByRole('button', { name: /^Agente: / }).click(); await dialog('Agente, modelo e esforço')(page).waitFor() }, layer: dialog('Agente, modelo e esforço') },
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
    await page.getByRole('article').first().waitFor()
    const column = page.getByRole('tablist', { name: 'Colunas' }).getByRole('tab', { name: /^A fazer/ })
    if (await column.isVisible()) await column.click()
    await page.getByRole('button', { name: /^Mover para… \(está em (Ideias|A fazer)\)/ }).first().click(); await menu(page).waitFor()
  }, layer: menu, arrows: true },
  { name: 'kanban: parada geral', hash: '#/kanban', open: async page => { await page.getByRole('button', { name: 'Parada geral' }).first().click(); await page.getByRole('dialog').waitFor() }, layer: dialog() },
  { name: 'kanban sem banco', hash: '#/kanban', dirty: true, open: async page => { await mock(page, 'kanban', { off: true }); await page.reload(); await page.getByText('Kanban ainda não configurado').waitFor() } },
  // Card aberto, em cada aba da linha do tempo e em cada situação.
  { name: 'card com testes que falharam', hash: card(11), open: async page => { await page.getByRole('dialog').getByRole('region', { name: 'Resumo' }).waitFor() }, layer: dialog() },
  { name: 'card pronto, aba Importantes', hash: card(7), open: async page => { await page.getByRole('dialog').getByRole('region', { name: 'Linha do tempo' }).waitFor() }, layer: dialog() },
  { name: 'card pronto, aba Tudo', hash: card(7), open: async page => { await page.getByRole('dialog').getByRole('tab', { name: 'Tudo' }).click(); await page.getByRole('dialog').getByText('Programação iniciada em casa.').waitFor() }, layer: dialog() },
  { name: 'card com pedido de permissão', hash: card(6), open: async page => { await page.getByRole('dialog').getByRole('article', { name: 'Claude quer usar Bash' }).waitFor() }, layer: dialog() },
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
  { name: 'projetos', hash: '#/projetos', open: async page => { await heading('Projetos')(page); await page.getByRole('button', { name: 'Ações de project-otg' }).waitFor() } },
  { name: 'issues', hash: '#/projetos', open: async page => { await page.getByRole('button', { name: 'Ações de project-otg' }).click(); await page.getByRole('menuitem', { name: 'Issues' }).click(); await page.getByText('Terminal some ao girar o celular').waitFor() } },
  { name: 'card que veio do GitHub', hash: card(2), open: async page => { await page.getByRole('link', { name: 'Abrir exemplo/lojamodelo #2 no GitHub' }).first().waitFor() } },
  { name: 'colunas do quadro do GitHub', hash: '#/quadro', open: async page => { await page.getByRole('button', { name: 'Ligar as colunas' }).click(); await page.getByLabel('Todo no Kanban').waitFor() }, layer: dialog('Colunas do quadro') },
  { name: 'quadro do GitHub sem permissão', hash: '#/quadro', open: async page => { await mock(page, 'github', { problem: 'scope' }); await page.reload(); await page.getByText('Falta autorizar os quadros do GitHub').waitFor() }, dirty: true },
  { name: 'entrada de issues', hash: '#/entrada', open: async page => { await page.getByRole('link', { name: 'Publicar no hub de apps' }).waitFor() } },
  sheetScreen('item do GitHub', '#/quadro?lado=github:exemplo/1/PVTI_12', 'Aconteceu no'),
  sheetScreen('issue', '#/entrada?lado=issue:' + uid(901) + '/I_12', 'Aconteceu no'),
  { name: 'quadro do GitHub', hash: '#/quadro', open: async page => { await page.getByRole('button', { name: 'Mover Publicar no hub de apps' }).waitFor() } },
  // Máquinas, aba por aba, e o que ocupa a tela toda.
  { name: 'máquina: visão geral', hash: '#/maquinas/vps', open: async page => { await page.getByRole('region', { name: 'No ar e rodando' }).getByRole('listitem').first().waitFor() } },
  { name: 'máquina: trocar', hash: '#/maquinas/vps', open: async page => { await page.getByRole('button', { name: /, trocar de máquina$/ }).click(); await menu(page).waitFor() }, layer: menu, arrows: true },
  { name: 'máquina: ferramentas', hash: '#/maquinas/vps?aba=ferramentas', open: async page => { await page.getByRole('region', { name: 'Agentes e contas' }).getByRole('listitem').first().waitFor() } },
  { name: 'máquina: segurança', hash: '#/maquinas/vps?aba=seguranca', open: async page => { await page.getByText('O ssh aceita senha.').first().waitFor() } },
  { name: 'máquina: rede', hash: '#/maquinas/casa?aba=rede', open: async page => { await page.getByLabel('Porta local').waitFor() } },
  { name: 'máquina: logs do servidor de dev', hash: '#/maquinas/casa?aba=rede', dirty: true, open: async page => { await page.getByRole('button', { name: 'Subir dev' }).click(); await confirm(page); await page.getByRole('button', { name: 'Logs' }).first().click(); await page.getByRole('dialog').getByText('pronto na porta 5173').waitFor() }, layer: dialog() },
  { name: 'máquina: ajustes', hash: '#/maquinas/vps?aba=ajustes', open: async page => { await page.getByRole('region', { name: 'Esta máquina' }).waitFor() } },
  { name: 'máquina com OTG antigo', hash: '#/maquinas/notebook', open: async page => { await page.getByRole('button', { name: 'Como atualizar' }).first().waitFor() } },
  { name: 'máquina sem conexão', hash: '#/maquinas/termux', open: async page => { await page.getByRole('button', { name: 'Como reconectar' }).first().waitFor() } },
  { name: 'área de trabalho', hash: '#/maquinas/vps/tela', open: async page => { await page.locator('main').getByRole('button').first().waitFor() } },
  { name: 'terminal da máquina', hash: '#/terminal/casa', open: async page => { await page.locator('main').getByRole('button').first().waitFor() } },
  // O painel lateral, um tipo por vez.
  sheetScreen('vez e recursos', '#/maquinas/casa?lado=recursos:casa', 'Priorizar quem trabalha'),
  { ...sheetScreen('vez e recursos, com os limites', '#/sessoes?lado=recursos:casa', 'Priorizar quem trabalha'), open: async page => { await sheet(page).getByRole('button', { name: 'Limites' }).click(); await sheet(page).getByRole('button', { name: 'Salvar limites' }).waitFor() } },
  sheetScreen('medida', '#/maquinas/vps?lado=medida:vps/ram', /GB/),
  sheetScreen('logs', '#/maquinas/vps?lado=logs:vps/docker:caddy', /^\d+ linhas$/),
  { ...sheetScreen('tarefa', '#/maquinas/vps?lado=tarefa:t-erro', 'Pedir a uma IA'), dirty: true, open: async page => {
    await mock(page, 'task', { pc: 'vps', task: { id: 't-erro', op: 'tool.install', title: { text: 'Instalar Go' }, state: 'failed', endedAt: Date.now(), output: 'sem espaço no disco\n', steps: [{ what: { text: 'Baixar' }, state: 'failed' }] } })
    await page.reload(); await sheet(page).getByText('Pedir a uma IA').waitFor()
  } },
  sheetScreen('conta da nuvem', '#/maquinas/vps?lado=nuvem:vps', 'Amazon EC2'),
  sheetScreen('avisos', '#/maquinas/vps?lado=avisos:vps', 'O ssh aceita senha.'),
  sheetScreen('projeto', '#/projetos?lado=projeto:vps/p-loja', 'Como roda'),
  sheetScreen('ferramenta', '#/maquinas/vps?aba=ferramentas&lado=ferramenta:vps/claude', 'Claude Code'),
  sheetScreen('grupo', '#/ajustes/usuarios?lado=grupo:g-loja', 'O que o grupo alcança'),
  sheetScreen('usuário', '#/ajustes/usuarios?lado=usuario:u-caio', 'Caio Reis'),
  sheetScreen('registro', '#/ajustes/usuarios?lado=registro:a-4', 'Ana Souza'),
  sheetScreen('conversas gerais', '#/?lado=gerais', 'Conversas gerais'),
  sheetScreen('comandos da conversa', '#/sessoes?lado=comandos:casa/s/s-relay', 'Já dentro da máquina'),
  sheetScreen('comandos do projeto', '#/projetos?lado=comandos:casa/p/p-otg', 'Codex: já dentro da máquina'),
  sheetScreen('adicionar máquina', '#/maquinas?lado=nova-maquina', 'Adicionar máquina'),
  { ...sheetScreen('conectar', '#/pcs/termux', 'Gerar código seguro'), dirty: true, open: async page => { await sheet(page).getByRole('button', { name: 'Gerar código seguro' }).click(); await confirm(page); await sheet(page).getByText('Pronto para copiar').waitFor(); await page.locator('[aria-live=polite] > *').first().waitFor({ state: 'detached' }) } },
  { name: 'financeiro', hash: '#/financeiro', open: async page => { await page.locator('main dl').first().waitFor() } },
  sheetScreen('custo', '#/financeiro?lado=custo:c-vps', 'Quando se paga'),
  { name: 'ajustes', hash: '#/ajustes', open: async page => { await page.getByRole('switch', { name: /^Ocultar endereços/ }).waitFor() } },
  { name: 'ajustes: máquinas', hash: '#/ajustes/maquinas', open: async page => { await page.getByLabel('Card automático das conversas').waitFor() } },
  { name: 'ajustes: contas', hash: '#/ajustes/contas', open: async page => { await page.getByRole('button', { name: /^Conectar Codex em / }).first().waitFor(); await page.getByLabel(/^App do Google/).waitFor() } },
  { name: 'ajustes: contas e Drive', hash: '#/ajustes/registro', dirty: true, open: async page => {
    await mock(page, 'drive', { on: true }); await page.evaluate(() => { location.hash = '#/ajustes/contas' })
    await page.getByRole('button', { name: 'Liberar espaço' }).first().click(); await page.getByRole('button', { name: 'Procurar o que é grande' }).click(); await page.getByRole('region', { name: 'O que mais ocupa' }).waitFor(); await page.getByRole('button', { name: 'Lançamentos' }).waitFor()
  } },
  { name: 'ajustes: aparelhos', hash: '#/ajustes/maquinas', dirty: true, open: async page => { await elevate(page); await page.getByRole('listitem').filter({ hasText: 'Celular S23' }).waitFor() } },
  { name: 'ajustes: usuários', hash: '#/ajustes/usuarios', open: async page => { await page.locator('main').getByText('Caio Reis').first().waitFor() } },
  { name: 'ajustes: sair', hash: '#/ajustes', open: async page => { await page.getByRole('button', { name: 'Sair', exact: true }).click(); await page.getByRole('dialog', { name: 'Sair do OTG?' }).waitFor() }, layer: dialog('Sair do OTG?') },
  // O destaque do tutorial: o fundo escuro, os recortes, as legendas (ou a lista numerada, no celular) e o cabeçalho, sobre dados de exemplo.
  { name: 'tutorial: destaque da Home', hash: '#/tutorial', open: async page => { await page.getByRole('button', { name: 'Conhecer as telas' }).click(); await spotlight('painel')(page).waitFor() }, layer: spotlight('painel') },
  ...(['sessoes.lista', 'kanban.quadro', 'maquinas.lista', 'projetos.lista'] as const).map((step): Screen => { const id = step.split('.')[0]!; return { name: 'tutorial: destaque de ' + id, hash: '#/tutorial/' + step, open: async page => { await page.getByRole('button', { name: 'Ver na tela' }).click(); await spotlight(id)(page).waitFor() }, layer: spotlight(id) } }),
]

export async function login(page: Page) {
  await page.getByLabel('Senha de acesso').fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.getByLabel('Senha de acesso').waitFor({ state: 'hidden' })
}
