# Análise de UI/UX (base da v3)

Feita em 26/12/2026 sobre o commit f7b8d94. É a entrada do chefe de design e do chefe de engenharia: decide menu, nomes, lugares e ordem do trabalho. Não muda código.

**Como foi feita.** Console compilado e servido por `webapp/mock/server.ts`; 70 telas em 1440 px e 69 em 390 px, claro e escuro (278 fotos, mais versões altas das páginas principais), com a lista de `webapp/e2e/a11y/screens.ts`. Cada tela foi olhada em pelo menos um tamanho e um tema: as principais em tamanho real, os diálogos e menus em folhas de contato. Nem todas as 278 fotos foram abertas uma a uma. Os toques foram contados pelo código e pelas fotos, não medidos com pessoas.

**O que não foi testado.** Os apps Android e Wear foram só lidos, não rodados. Nenhum teste, typecheck ou lint foi executado. Os dados são os do simulador, não os das máquinas reais.

Caminhos abreviados: `F/` = `webapp/src/features/`; `A/` = `android/src/`. O que o servidor já faz está em [mapa-servidor.md](mapa-servidor.md).

## 1. Decisões em resumo

1. **"Entrada" vira "Painel"**: a página inicial mostra o que espera o dono, as máquinas com seu uso, o que está rodando e o que está publicado.
2. **Sessões é o destino principal de trabalho**, agrupada por situação, com filtro de máquina, agente e tipo.
3. **"Servidores" vira "Máquinas"**, com uma página por máquina. "PC" sai dos textos da interface.
4. **Projeto ganha página própria**: hoje ela não existe.
5. **Conversa geral** (sem projeto e sem card) é um tipo de sessão. Começa no Painel, na máquina ou em Sessões; não é item de menu.
6. **Celular: Painel, Sessões, Nova, Projetos, Máquinas.** O "Mais" acaba; Kanban vira a vista "Quadro" dentro de Sessões; Ajustes vai para o menu da conta.
7. **Um só bloco "onde roda"** (logo do agente, máquina, usuário@IP) em todos os cards, sem nunca ser a parte cortada.
8. **As rotas atuais continuam valendo**, porque os apps instalados e os avisos apontam para elas.

## 2. Achados priorizados

P0 = engana ou impede o que o dono pediu. P1 = custa tempo todo dia. P2 = acabamento.

### P0

| # | Achado | Prova |
|---|---|---|
| U01 | **No celular se aprova um comando sem saber em que máquina, projeto ou agente ele roda.** O pedido mostra só "Migrar o cadastro de lojas · ..." e os botões Permitir e Negar. Título, projeto, agente e máquina dividem uma linha cortada, com a máquina no fim. Em 1440 px ela também sai cortada ("Deskto...") e, no pedido ao lado, até o agente é cortado. | `F/inbox/PendingCard.tsx:51`, `F/inbox/InboxPage.tsx:110`; fotos entrada.m, entrada.d |
| U02 | **Nem abrindo a conversa se descobre a máquina em 390 px.** A linha do cabeçalho é estado, agente, projeto, máquina, branch, nesta ordem, e corta no projeto. O menu de ações também não diz. | `F/chat/ChatView.tsx:167`, `:174`; fotos conversa-*.m |
| U03 | **Card do Kanban não diz a máquina em lugar nenhum**, nem no quadro, nem aberto, nem com pedido de permissão dentro. O dado já chega (`project.host`, `session.host`) e não é usado. | `F/kanban/CardTile.tsx:66`, `F/kanban/CardDialog.tsx:130`; `webapp/src/lib/types.ts:130`, `:136` |
| U04 | **O usuário da máquina não aparece em tela nenhuma, e o IP só dentro de "Domínios e DNS"**, no meio de Servidores. Nos dados de cada sessão, `machine` tem só id e nome. | `webapp/src/lib/types.ts:73`, `src/host.ts:190`, `F/servers/DnsSection.tsx:33` |
| U05 | **Não há visão das máquinas.** Carga, RAM, swap, disco, sistema e tempo ligada não são coletados; a página inicial não cita máquina além de um filtro. | `F/servers/ServersPage.tsx:51`, `F/shell/Shell.tsx:32` |
| U06 | **Não há visão do que está publicado.** A URL só aparece em um card entregue ou no detalhe do card. | `F/kanban/CardTile.tsx:75`, `F/kanban/CardDialog.tsx:135` |
| U07 | **Conversa geral é impossível.** O campo Projeto é obrigatório e, por padrão, toda conversa nova vira card. | `F/sessions/StartComposer.tsx:42`, `:66`; `F/settings/SettingsPage.tsx:92` |
| U08 | **O que está rodando fica longe.** Na página inicial, "Trabalhando" começa em cerca de 1445 px no desktop (tela de 900) e em 2060 px no celular (tela de 844), depois de duas telas e meia de rolagem. | `F/inbox/InboxPage.tsx:145`; fotos entrada.d-alto, entrada.m-alto |

### P1

| # | Achado | Prova |
|---|---|---|
| U09 | **Em Sessões, o que espera o dono não vem primeiro.** Os grupos são máquina e projeto por recência; a urgência só ordena dentro do grupo. No topo aparece uma fixada concluída, e as sessões que pedem resposta começam em cerca de 950 px. | `F/sessions/SessionsPage.tsx:44`, `:63`, `:67` |
| U10 | **Não dá para filtrar sessões por situação nem por máquina na própria página.** Há busca, agente e ativas ou arquivadas. | `F/sessions/SessionsPage.tsx:57` |
| U11 | **Nenhuma marca real.** O agente é "Cl", "An", "Co" ou um robô igual para todos; GitHub usa ícone genérico; Docker e linguagens não têm marca. | `F/sessions/SessionRow.tsx:22`, `F/kanban/CardTile.tsx:70` |
| U12 | **Metade do produto fica atrás de "Mais" no celular, e a barra apaga a localização.** Em Projetos, Servidores, Ajustes, Issues e Quadro GitHub nenhum item fica marcado. | `F/shell/MorePage.tsx:22`, `F/shell/Shell.tsx:144`; fotos projetos.m, servidores.m |
| U13 | **Dois selos contam a mesma coisa** (Entrada 8, Kanban 6) e Sessões não tem nenhum. | `F/shell/Shell.tsx:101` |
| U14 | **A barra lateral repete a página.** Os mesmos pedidos aparecem nela e na Entrada; o resto são até 40 linhas, quase todas "Concluída", sem agente nem máquina. | `F/shell/Shell.tsx:103`, `F/sessions/SessionRow.tsx:40` |
| U15 | **Servidores mostra uma máquina por vez, com formulários no meio.** No celular, os containers ficam a cerca de 2045 px, depois de túnel e DNS, que são de uso raro. | `F/servers/ServersPage.tsx:51`, `:97`, `:111`, `:127`; foto servidores.m-alto |
| U16 | **Projeto não tem página.** Clicar no nome leva a uma busca em Sessões; na paleta, abre uma nova sessão. Não há linguagem, versões, disco, containers nem URL. | `F/projects/ProjectsPage.tsx:46`, `F/shell/Palette.tsx:94` |
| U17 | **Terminal só existe dentro de uma conversa**, atrás de menu e senha, com abas simples. Uma máquina sem conversa não tem terminal. | `F/chat/TerminalPanel.tsx:20`, `F/chat/ChatView.tsx:175` |
| U18 | **Instalar ou atualizar é copiar comandos**; não há como instalar nem conectar Claude, Codex ou Antigravity pela tela. O ambiente é escolhido à mão entre "Linux / PC" e "Termux". | `F/settings/ConnectPcPage.tsx:60` |
| U19 | **Ajustes mistura três donos em uma coluna de cerca de 2000 px**: este navegador, a conta e uma máquina escolhida em um seletor no meio. | `F/settings/SettingsPage.tsx:39`, `:58`, `:77` |
| U20 | **Copiar falha sem alternativa.** Usa só `navigator.clipboard`; nas fotos deu "Não foi possível copiar" (navegador de teste, talvez só por permissão). Copiar usuário@IP e URL será ação central. | `webapp/src/lib/utils.ts:39` |

### P2

| # | Achado | Prova |
|---|---|---|
| U21 | "PC desligado" e "PC" não servem para uma VPS. São 212 linhas do console, 168 do servidor e 162 do Android com a palavra, comentários incluídos. | `shared/situations.json:98` |
| U22 | Os oito cards de "Precisa de você" têm o mesmo fundo amarelo: permissão que expira em 25 min pesa igual a uma review. No claro, o bege escurece a página inteira. | foto entrada.d-alto claro |
| U23 | Grade de duas colunas com alturas diferentes deixa um buraco ao lado do pedido de permissão. | foto entrada.d |
| U24 | A linha da sessão repete o projeto que já é o título do grupo e, por isso, corta o que importa. | `F/sessions/SessionRow.tsx:42` |
| U25 | Abas do painel da conversa estouram em 390 px ("Mudanças" passa da borda, "Subagentes" é cortado). | `F/chat/SidePanel.tsx:38`; fotos painel-*.m |
| U26 | Conversa no celular: cabeçalho, progresso e compositor somam cerca de 300 dos 844 px; com o teclado aberto sobra pouco texto. | fotos conversa-*.m |
| U27 | Um valor desconhecido em `?situacao=` conta como filtro ativo e mostra tudo ("18 de 18"). O teste de acessibilidade usa um desses (`needs`; o certo é `voce`), então nunca mediu o quadro filtrado. | `F/kanban/KanbanPage.tsx:61`, `:97`; `webapp/e2e/a11y/screens.ts:120` |
| U28 | O aviso rápido cobre botões no topo do celular ("Verificar agora"). | foto conectar-um-pc.m |

**O que está bom e deve ficar:** responder permissão e pergunta sem abrir a conversa; as 14 situações com cor, ícone e nome iguais em toda parte; anexar por arquivo, câmera, áudio, arrastar e colar; conversas lado a lado; estados vazios com motivo e próximo passo; alvos de 44 px no toque.

## 3. O que é a tela Entrada e como chamar

Hoje ela é uma caixa de pendências: contadores, o que precisa do dono, o que parou, um compositor, o que trabalha e as últimas respostas (`F/inbox/InboxPage.tsx:126`). "Entrada" traduz "Inbox", mas em português lembra porta, login ou entrada de dados. E a tela da v3 será maior que uma caixa de pendências.

| Nome | A favor | Contra |
|---|---|---|
| **Painel** (recomendado) | É a palavra do pedido; descreve máquinas mais sessões; vale mesmo sem nada pendente; traduz direto: Panel, Dashboard, Tableau de bord | O painel lateral da conversa já usa a palavra; em francês não cabe na barra do celular (usar "Tableau") |
| Início | Curto e universal: Inicio, Home, Accueil | Não diz o que há na tela |
| Agora | Passa a ideia de ao vivo | Estranho quando nada está rodando; tradução fraca em francês |

**Usar Painel**, com ícone `LayoutDashboard`. O painel lateral passa a se chamar "Lateral da conversa" no rótulo de acessibilidade (`F/chat/SidePanel.tsx:36`), para os dois não se confundirem no leitor de tela nem nos testes. "Precisa de você" vira a primeira faixa do Painel e um filtro de Sessões.

## 4. Arquitetura da informação

Regra: **cada coisa tem um lugar só**; o Painel resume e leva até lá.

| Assunto | Lugar | Também aparece em |
|---|---|---|
| Pedidos da IA, falhas, reviews | Sessões, grupo "Precisa de você" | Painel (até 3), avisos, relógio |
| Conversas e trabalho | Sessões | Painel (rodando agora), Máquina, Projeto |
| Quadro de cards | `#/kanban` | No celular, vista "Quadro" de Sessões |
| Conversa geral | Sessões, tipo "Geral" | Compositor do Painel, botão "Pedir algo" da máquina |
| Uso, containers, serviços, Caddy, atualizações, agentes instalados | Máquina | Painel (resumo) |
| Linguagem, versões, dependências, disco, rede, URL | Projeto | Máquina (lista de projetos) |
| Terminal e desktop remoto | Máquina | Atalho no Painel, na conversa e em Nova |
| Issues e Quadro GitHub | Projetos | Página do projeto |
| Aparência, idioma, avisos, conta, usuários, aparelhos | Ajustes | |
| Chaves dos agentes e comportamento por máquina | Máquina, seção Agentes | Ajustes leva até lá |

**Cuidado com a palavra "pedido"**: o código e a tela já a usam para a permissão ou pergunta da IA (`F/kanban/CardSummary.tsx:80`). O chat sem projeto deve se chamar **conversa geral**, nunca "pedidos".

## 5. Menu

### Desktop (1024 px ou mais): barra lateral

~~~
[logo] Project OTG
[Todas as máquinas v]
[Buscar  Ctrl K]  [+ Nova v]     Sessão | Conversa geral | Card | Terminal
---------------------------
Painel                  8        único selo: o que espera o dono
Sessões                 3        em azul, sem alarme: rodando agora
Kanban
Projetos                         marcado também em Issues e Quadro GitHub
Máquinas                !        só quando uma cai ou passa do limite
---------------------------
Em andamento                     só esperando, rodando e fixadas; no máximo 12
 [Claude] Migrar o cadastro
          Pede permissão · vps-dev
---------------------------
[conta v]  Ao vivo   [Parada geral]
~~~

- Ajustes sai da lista e fica no menu da conta, já preparado para vários usuários.
- As antigas "Concluída" saem da barra: estão em Sessões.
- O filtro de máquina ganha estado, carga e usuário@IP em cada opção.

### Celular (menos de 1024 px): barra inferior

~~~
[Painel 8]  [Sessões]  (+ Nova)  [Projetos]  [Máquinas]
~~~

- Topo de toda página: título, Buscar e conta. No menu da conta: Ajustes, Comando rápido, Quadro GitHub, Ajustes deste aparelho (só no app) e Parada geral.
- Sessões tem o seletor **Lista | Quadro**, que lembra a última escolha. `#/kanban` abre direto no Quadro e marca Sessões.
- Marcar o item pai nas páginas internas: conversa marca Sessões, issues marca Projetos.
- A barra continua escondida dentro da conversa e do terminal.

**Por que tirar o Kanban da barra:** o pedido coloca sessões, máquinas e projetos no centro e não cita o quadro; por padrão cada sessão já é um card, então o quadro é outra vista do mesmo trabalho. O custo é honesto: de 1 para 2 toques na primeira vez. Se o dono usar o quadro todo dia no celular, a troca a reconsiderar é por Projetos.

### Rotas

| Rota | v3 |
|---|---|
| `#/`, `#/sessoes`, `#/s/:pc/:id`, `#/kanban/:card?`, `#/nova`, `#/projetos`, `#/ajustes`, `#/pcs/:pc`, `#/quadro`, `#/issues/...` | Mantidas |
| `#/servidores` | Redireciona para `#/maquinas` |
| `#/mais` | Redireciona para `#/ajustes` |
| `#/maquinas`, `#/maquinas/:pc`, `#/projetos/:pc/:id`, `#/terminal/:pc` | Novas |
| `#/nova?pc=...&tipo=geral`, `#/sessoes?situacao=voce&maquina=...&tipo=geral` | Parâmetros novos |

Rota desconhecida cai no Painel (`webapp/src/app.tsx:72`): esquecer um redirecionamento não dá erro, só leva ao lugar errado. Precisa de teste.

## 6. Painel

~~~
Desktop 1440 x 900                              Celular 390 x 844
+-----------------------------------------+     +--------------------------+
| [Pedir algo...]  em: vps-dev · Geral  > |     | Precisa de você        8 |
+-----------------------------------------+     |  pedido 1, com botões    |
| Precisa de você 8            Ver todas  |     |  Ver os outros 7         |
|  pedido | pedido | falhou               |     +--------------------------+
+--------------------+--------------------+     | vps-dev        2 rodando |
| vps-dev            | vps-deploy         |     | devops@203.0.113.10   [c]|
| devops@203.0.113.10| deploy@203.0.113.20|     | CPU RAM Swap Disco       |
| Carga RAM Swap Disco| Carga RAM Swap Disco|    +--------------------------+
| agentes, 2 rodando | 6 no ar: URL [abrir]|    | vps-deploy     6 no ar   |
| [Sessão][Terminal] | [Sessão][Terminal]  |    +--------------------------+
+--------------------+--------------------+     | Rodando agora          3 |
| Rodando agora 3      | Terminou hoje 3  |     | Terminou hoje          3 |
+-----------------------------------------+     +--------------------------+
~~~

- **Limite de altura.** "Precisa de você" ocupa uma linha no desktop (3 itens) e um item no celular, por ordem de prazo. Sem esse limite, os 8 pedidos do simulador empurrariam as máquinas para fora da tela, como hoje fazem com o que está rodando. Vazia, vira uma linha: "Nada depende de você agora".
- **Os quatro contadores saem**: repetem os títulos logo abaixo e gastam 120 px no celular.
- **Cartão de máquina:** nome, logo do sistema, usuário@IP com copiar, ligada há quanto tempo; carga (com o número de núcleos ao lado, senão o número não diz nada), RAM, swap e disco; agentes instalados; sessões rodando; publicados (3 e "ver todos"), cada um com Abrir e Copiar; ações Nova sessão, Pedir algo e Terminal. Tocar em uma medida abre o histórico em painel lateral, ou folha inteira no celular.
- **Limites sugeridos, a confirmar:** atenção com disco ou RAM acima de 80%, perigo acima de 90%, carga acima do número de núcleos, e "sem swap" escrito por extenso. Usar os tons de `situations.json`, sempre com número e texto.
- **Estados obrigatórios:** carregando; sem conexão (últimos valores com a hora); OTG antigo ("Atualize para ver o uso"); ainda sem OTG ("Instalar aqui", que é o caso de hoje da máquina de deploy); sem permissão; medida que o sistema não oferece, como no Termux.
- Reaproveitar: `UrlActions` (`F/servers/ServersPage.tsx:28`), respostas de `PendingCard` e o painel lateral da conversa.

## 7. Sessões, Máquina e Projeto

**Sessões.** Agrupar por situação: Precisa de você, Rodando, Parou sem terminar, Concluídas (recolhida). O relógio já faz assim (`A/wear/kotlin/otg/Talks.kt:58`). Alternar para por projeto ou por máquina, com a escolha lembrada. Filtros: máquina, agente com logo, tipo (Tudo, Projetos, Gerais), arquivadas. No celular, busca e um botão Filtros em uma linha: hoje são quatro, e a primeira sessão só aparece em 370 px. Fixadas ficam no topo do próprio grupo.

**Conversa geral.** Escolher "Geral" no campo de destino, com a máquina; a tela avisa "Não vira card". Tem histórico, anexos, voz e troca de agente como as outras. Leva uma ação "Transformar em card". O servidor precisa marcar a conversa antes do primeiro evento (mapa-servidor.md, seção 6).

**Máquina**, em ordem de uso: resumo e medidas; sessões daqui; projetos e publicados, com containers e processos **dentro do projeto a que pertencem**; o que não é de projeto nenhum (Caddy, Postgres, systemd); agentes (instalar, conectar, atualizar, chaves); atualizações e segurança; terminal e desktop remoto; rede avançada (túneis e DNS) recolhida no fim.

**Projeto:** onde roda, URL, linguagem e versões, dependências desatualizadas, disco, CPU, RAM e rede, containers ou bare metal, sessões, cards e issues. Na lista, uma ação visível (Nova sessão) e o resto no menu: hoje cada projeto gasta 190 px no celular com quatro botões.

**Ajustes** dividido em Este aparelho, Conta e usuários, Avisos, Segurança. O que é da máquina muda para a página dela.

## 8. O card de sessão

Um componente só, para o que hoje são cinco desenhos (`Tile`, `CardRow`, `PendingCard`, `SessionRow`, `CardTile`):

~~~
[logo] Migrar o cadastro de lojas              [Pede permissão]
[srv]  vps-dev · devops@203.0.113.10
       LojaModelo · main · #6 · [GitHub] PR 41
       Aplicar no banco de testes  =====------ 22%       19 s
~~~

1. A linha "onde roda" é só dela e nunca disputa espaço com projeto ou texto da IA. Se faltar largura, corta-se o usuário@IP no meio, nunca o nome da máquina.
2. Usuário@IP em fonte mono, copiável; o menu oferece também `ssh usuario@ip`.
3. Logo do agente com nome acessível; ao lado dele, modelo quando houver espaço.
4. Com uma máquina só, a linha continua: o dono pediu em todos os cards.
5. Opção "Ocultar endereços" para gravar a tela. O IP não vai em avisos nem no relógio, só o nome da máquina.

| Onde | Falta hoje | v3 |
|---|---|---|
| Pedido (permissão, pergunta) | máquina cortada, usuário, IP, logo | linha completa, acima do comando |
| Entrada, item que é card | máquina e agente | linha completa |
| Linha de Sessões | logo, usuário, IP; máquina só no grupo | linha completa |
| Card do Kanban, fechado e aberto | tudo, menos o nome do agente | nome da máquina e IP em linha própria; completa no aberto |
| Cabeçalho da conversa | usuário, IP, logo; máquina some em 390 px | segunda linha é "onde roda"; o estado vira selo |
| Barra lateral | agente e máquina | logo e nome da máquina |
| Aviso de card no Android | máquina (`A/main/kotlin/otg/AlertBook.kt:464`) | nome da máquina |
| Relógio, linha de pedido | máquina (`A/wear/kotlin/otg/WearApp.kt:165`) | nome, se houver mais de uma |

**Dados que o servidor precisa mandar** em `machine`: usuário do sistema, endereços e o principal, sistema e versão, arquitetura, núcleos, ligada desde, medidas, e agentes com versão e situação do login. O endereço principal deve poder ser corrigido à mão, porque uma máquina tem vários (rede local, VPN, público). Para valer com a máquina fora do ar, o relay também precisa guardar.

**Marcas:** logos oficiais só para Claude, Antigravity, Codex, GitHub, Docker, sistemas e linguagens; Lucide para o resto. Cada logo precisa de versão clara e escura, e a licença de uso deve ser conferida antes de entrar no repositório.

## 9. Toques por tarefa

No celular, a partir da página inicial. "Senha" é a confirmação pedida uma vez por hora.

| Tarefa | Hoje | Meta |
|---|---|---|
| Responder permissão | 1, sem saber a máquina | 1, com a máquina à vista |
| Ver o que está rodando | 0 e 2,5 telas de rolagem | 0 e até 1 tela |
| Abrir uma sessão que está rodando | 2 por Sessões, ou 1 depois da rolagem | 1 |
| Nova sessão no último projeto | 2 e texto | 2 e texto |
| Nova sessão em outra máquina, com outro agente | 6 e texto | 4 e texto; 2 com o último agente |
| Conversa geral, sem card | impossível | 2 e texto |
| Ver carga, RAM, swap e disco | impossível | 0 |
| Ver o que está publicado; abrir ou copiar a URL | impossível | 0; 1 |
| Copiar usuário@IP | impossível | 1 |
| Abrir terminal em uma máquina | 7 e senha; exige uma conversa | 2 e senha |
| Ver containers de outra máquina | 4 e 2,5 telas | 1 e rolagem curta |
| Ver tudo de um projeto | impossível | 2 |
| Projetos ou Máquinas | 2 | 1 |
| Ajustes | 2 | 2 |
| Kanban | 1 | 2 na primeira vez, depois 1 toque em Sessões |
| Instalar ou atualizar um agente | impossível pela tela | 3 e senha |
| Anexar foto | 2 | 2 |
| Parada geral | 3 | 3 |

## 10. O que muda no Android e no relógio

O celular é uma casca com o mesmo console; o menu novo chega com o site. O que está preso no app:

| Ponto | Onde | O que fazer |
|---|---|---|
| Links dos avisos e atalhos (`#/`, `#/s/`, `#/kanban`, `#/nova`, `#/sessoes`) | `A/main/kotlin/otg/AlertBook.kt:524` | Manter as rotas: há app instalado que não se atualiza junto |
| Faixa "Avisos, bloqueio e PCs deste aparelho" em `#/ajustes` e `#/mais` | `A/phone/kotlin/otg/Screens.kt:341` | Com `#/mais` indo para `#/ajustes`, continua aparecendo |
| Faixa do Kanban | `A/phone/kotlin/otg/Screens.kt:334` | Nada, a rota fica |
| Atalhos do ícone e textos ("Conversas") | `A/phone/res/xml/shortcuts.xml`, `A/phone/res/values/strings.xml` | Trocar para "Sessões"; incluir Painel |
| Título e texto dos avisos | `A/main/kotlin/otg/AlertBook.kt:325`, `:367`, `:464` | "Máquina" no lugar de "PC"; máquina também no aviso de card |
| Testes presos a rotas | `A/androidTestPhone/kotlin/otg/ConsoleTest.kt:160`, `:212` | Revisar junto |
| Relógio: menu próprio em Compose | `A/wear/kotlin/otg/WearApp.kt:93`, `:189` | Não depende do menu do console; só rótulos e máquina nos pedidos. Medidas no relógio ficam para depois |
| `shared/situations.json` ("PC desligado") | web, servidor, Android e relógio | Trocar para "Sem conexão" nos quatro de uma vez, já com i18n |

No console, "Entrada" está presa em testes e2e (`webapp/e2e/console.spec.ts`, `chat.spec.ts`, `kanban.spec.ts`, `estados.spec.ts`), em `webapp/e2e/a11y/screens.ts:49`, em `docs/contrato-v2.md:78` e em `test/provas/A.json:721`. A conferência de provas falha se um trecho citado mudar: atualizar junto.

## 11. O que outros painéis ensinam

| Referência | O que aproveitar |
|---|---|
| Claude Code, agent view | Grupos por situação, resposta sem abrir a sessão, alternar entre situação e pasta |
| Claude Code, desktop | Barra lateral é a lista de sessões; seletor de ambiente e cartão que diz onde a sessão roda |
| Coolify, guia de design | "The dashboard is a compact overview, not a metrics wall"; destino do menu não se repete em aba |
| Portainer, página inicial | Um cartão por ambiente com estado, containers, CPU e memória |
| Cockpit | Saúde e uso na primeira página; histórico atrás de um link |
| Beszel | CPU, memória, disco, carga e rede por máquina em uma linha; gráfico só no detalhe |
| Docker Desktop | Containers agrupados pelo projeto Compose; abrir a porta no navegador |
| VS Code Remote SSH | O host conectado fica sempre visível |
| GitHub Agent HQ | Lista global de sessões e outra por repositório |
| Material 3 e Apple HIG | Barra inferior com 3 a 5 destinos, sempre com rótulo; evitar "Mais" |

Fontes: code.claude.com/docs (agent-view e desktop), DESIGN.md do repositório do Coolify, docs.portainer.io/user/home e a documentação dos demais. As páginas do Material 3, da Apple e do Cockpit não abriram por inteiro: o que se cita delas vem do resumo da busca.

**Desvio consciente:** a Apple recomenda não pôr ação na barra. "Nova" fica porque já existe, é a ação mais comum e está ao alcance do polegar.

## 12. Ordem sugerida

1. **Onde roda** (U01 a U04, U11): dados da máquina, componente único, logos. Vale sozinho e corrige o risco de aprovar às cegas.
2. **Menu, nomes e rotas** (U12, U13, U14, U21), com i18n desde o primeiro texto novo.
3. **Painel** (U05, U06, U08) e página da máquina (U15).
4. **Sessões por situação e conversa geral** (U07, U09, U10).
5. **Página do projeto, terminal próprio, agentes e ajustes** (U16 a U19).
6. Acabamento (U20, U22 a U28). U20 sobe se a cópia falhar no app Android.

**Como saber que ficou pronto:** em 390 px, com 8 pedidos abertos, a página inicial mostra a máquina de cada pedido visível e pelo menos um cartão de máquina em até uma tela de rolagem; nenhum card aparece sem o nome da máquina; toda rota da tabela da seção 5 abre o destino certo; os rótulos cabem na barra em pt-BR, espanhol, inglês e francês em 360 px.

## 13. Perguntas para o dono

1. "Painel" está aprovado como nome?
2. O Kanban pode sair da barra do celular?
3. O IP deve ficar sempre visível, ou oculto até tocar?
