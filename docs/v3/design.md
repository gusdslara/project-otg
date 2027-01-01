# Design da v3: especificação de telas e componentes

Escrito em 26/12/2026 sobre o commit f7b8d94. É o que os programadores seguem; onde este arquivo e [analise-ux.md](analise-ux.md) divergirem, vale este. Limites técnicos em [mapa-servidor.md](mapa-servidor.md), bibliotecas em [pesquisa-libs.md](pesquisa-libs.md), permissões e dados em [arquitetura.md](arquitetura.md).

O Painel foi montado como protótipo com os componentes reais do console e fotografado em 360, 390, 768, 1280, 1440 e 1920 px, claro e escuro. O medidor de acessibilidade do projeto (`webapp/e2e/a11y/measure.ts`) não achou falha de contraste, de alvo de toque nem corte lateral em 360, 390, 768, 1280 e 1440 px. **As outras telas são só especificação: ninguém as viu desenhadas.** Nomes, endereços e números dos exemplos são inventados.

Abreviações: `C/` = `webapp/src/components/`, `F/` = `webapp/src/features/`. "Contêiner" em medidas de tela é a largura do bloco (`@container`), não a do Docker.

Arquivos que ainda não existem e a v3 cria: `webapp/src/lib/brands.ts`, `C/Brand.tsx`, `C/Origin.tsx`, `C/Meter.tsx`, `F/sessions/SessionCard.tsx`, `F/home/NeedCard.tsx`, `F/projects/ProjectRow.tsx`, `F/machines/MachineBlock.tsx`, `F/shell/SideSheet.tsx` e `F/tasks/`.

## 1. Decisões

| # | Decisão | Por quê |
|---|---|---|
| D1 | A tela inicial se chama **Painel** (`#/`) | Descreve máquinas e sessões; traduz bem (seção 15) |
| D2 | O Painel abre com **uma seção só das máquinas, uma linha cada**: endereço, custo, seis medidas, atalhos e um aviso. O trabalho de cada uma vem depois do que espera você | O bloco inteiro por máquina gastava 300 px antes de mostrar trabalho. O detalhe mora em `#/maquinas` |
| D3 | As sessões que rodam ficam **no bloco de trabalho da máquina** (`MachineWork`), como cartões. Não existe outra lista "Rodando agora" no Painel | Evita ver a mesma sessão em dois lugares |
| D4 | Em tela estreita, **uma máquina por vez, com abas** que mostram o estado de todas | No protótipo em 390 px, empilhar as máquinas dava uma página de 2.975 px; com abas, 1.945 |
| D5 | **Selo de origem em todo cartão**: ícone do papel da máquina, nome, usuário@IP copiável | Pedido literal. Nunca some; quando não cabe, desce de linha |
| D6 | **Um só painel lateral** para histórico, logs e detalhe, com endereço próprio (`?lado=`) | Nenhuma tela nova para o que é consulta |
| D7 | Projeto **abre no lugar**, dentro do bloco ou da lista. Não há tela de projeto | CPU, RAM, disco, rede, versões e contêineres sem trocar de tela |
| D8 | `#/maquinas` abre direto na última máquina vista. Não há índice de máquinas | O Painel já é o índice |
| D9 | **Conversa geral** nasce no compositor do Painel, não vira card e abre no painel lateral | Dá para pedir "configure o swap" e ver a medida mudar ao lado |
| D10 | **Cor só quando algo pede atenção.** Medida normal é cinza; âmbar e vermelho são só aviso | Num painel sempre aberto, cor em tudo vira ruído |
| D11 | Texto em fonte mono com o ícone de copiar **copia ao toque**, em toda a interface | Uma regra só para IP, URL, comando e código |
| D12 | Terminal: **áreas** (abas de cima), e dentro de cada uma divisões, cada divisão com as suas abas | É "aba dentro de aba" sem um segundo gerenciador de janelas |

## 2. Princípios para decidir o que não está escrito aqui

1. **Primeiro onde, depois o quê.** Nenhum botão que executa algo aparece sem a máquina à vista.
2. **Mostrar, abrir no lugar, abrir ao lado.** Resumo na linha; detalhe expande ali mesmo; histórico, logs e formulário longo vão para o painel lateral. Tela nova só para conversa, terminal e área de trabalho.
3. **Número com limite.** Nunca "5,2" sozinho: "5,2 de 8 núcleos". Sem limite (rede), número e traço.
4. **Desconhecido não é zero.** Falta de dado aparece como "–" e o motivo.
5. **A IA é o caminho longo, o botão é o curto.** Toda ação que o catálogo não cobre oferece "Pedir a uma IA" com o texto pronto.

## 3. Base visual

### 3.1 O que já existe e fica

Tokens de `webapp/src/index.css` (`bg, side, surface, surface-2, line, ink, muted, accent, warn, busy, danger` e os tons de `shared/situations.json`), Geist e Geist Mono, Lucide, e os componentes `Button, IconButton, Badge, Dot, Mono, Hint, Field, Select, Toggle, Tabs, Empty, Skeletons, PageHead, Section, Dialog, Menu, Popover, Splitter, SituationChip, SituationIcon, ProgressBar, TestsChip, Composer, MicButton, StopAll`. **Nenhuma cor nova.** Nenhum valor solto de cor em componente.

| Uso | Valor |
|---|---|
| Título de página | `h1` (22 px) |
| Nome de máquina, seção | `h2` (16 a 17 px) |
| Título dentro de bloco | `h3` (14 px) |
| Valor de medida | 16 px, 600, algarismos proporcionais |
| Rótulo, contexto | `text-xs` (12 px), `text-muted` |
| Endereço, comando, porta | Geist Mono, 12 px |
| Bloco de máquina | `rounded-2xl border bg-surface p-3.5 sm:p-4` |
| Cartão de sessão dentro do bloco | `rounded-xl bg-bg p-3`, sem borda |
| Linha de projeto | separador de 1 px, sem caixa |
| Espaço entre blocos, entre seções | 16 px, 24 px (20 no celular) |

### 3.2 Larguras

A casca muda só em **1024 px** (barra lateral ou barra inferior). Todo o conteúdo usa `@container`, porque o painel lateral encolhe a página sem mudar a janela.

| Largura do contêiner | O que muda |
|---|---|
| menos de 18rem | "Permitir na sessão" vai para o menu; o estado da sessão fica só com o ícone (até 22rem) |
| menos de 20rem | botões do bloco sem ícone |
| 30rem | "de 8" vira "de 8 núcleos"; botões do bloco deixam de dividir a linha em três |
| 42rem | "Precisa de você" com 2 colunas |
| 44rem | as seis medidas em uma linha |
| **56rem** | duas máquinas lado a lado, sem abas; "Precisa de você" com 3 colunas; título e compositor na mesma linha |

Página do Painel: `max-w-[92rem]`. As outras ficam em `max-w-6xl`. O terminal e a área de trabalho usam a tela toda.

### 3.3 Marcas

`webapp/src/lib/brands.ts` é o registro único: nome, arquivo ou traço, cor, origem, licença e link das regras. `C/Brand.tsx` desenha.

- **Logos** só para produto: Claude, Antigravity, Codex, GitHub, Docker, Caddy, sistemas, bancos, linguagens e frameworks. **Lucide** para o resto. Nunca emoji.
- Logo colorido entra como `<img>` de arquivo do próprio pacote (a CSP já aceita); logo de uma cor só entra como `<svg fill="currentColor">`.
- Não se altera a cor da marca. Se a oficial não chega a 3:1 sobre a placa em um dos temas, naquele tema usa a cor do texto. Medido no protótipo: Quarkus e Svelte só passam sobre `bg-surface`, por isso a placa é `border bg-surface`, não `surface-2`; Android fica na cor do texto no claro.
- Tamanhos: 16 px na linha, 20 na placa de 32 (agente e projeto), 20 na placa de 40 (máquina).
- O nome sempre está ao lado ou no nome acessível. Logo sozinho, só na barra lateral, com `aria-label`.
- Sem logo (SQL Server, systemd, desconhecido): ícone Lucide `Box` e o nome escrito. **Vue e Tauri entram aqui**: a licença dos desenhos deles no simple-icons não combina com a AGPL. O ajuste `neutral` do registro troca todos por Lucide de uma vez.

| Papel | Ícone Lucide | | Conceito | Ícone Lucide |
|---|---|---|---|---|
| Desenvolvimento | `Code` | | Conversa geral | `MessageCircle` |
| Deploy | `Rocket` | | Serviço ou processo direto na máquina | `Server` |
| Outra (PC, notebook) | `Laptop` | | Arquivos estáticos | `FolderGit2` |
| Celular (Termux) | `Smartphone` | | Vulnerável | `ShieldAlert` |

### 3.4 Movimento

Barra de medida: `transition-[width] 500ms`. Painel lateral: entra em 160 ms (`animate-pop`); no celular, `animate-sheet`. Números trocam sem animação. Nada pisca quando um valor chega. `prefers-reduced-motion` já zera tudo.

## 4. Componentes compartilhados

### 4.1 Selo de origem: `C/Origin.tsx`

~~~
[</>] vps-dev  devops@203.0.113.10 [copiar]
~~~

`<Origin machine={machine} />`. O logo do agente fica na placa à esquerda do cartão; o selo diz a máquina. O ícone do **papel** (não o logo do sistema) distingue dev de deploy sem ler.

Regra de encurtar, na ordem:

1. Cabe: tudo em uma linha.
2. Não cabe: usuário@IP **desce para a linha de baixo** (`flex-wrap`). Não some.
3. Nem sozinho na linha ele cabe: corta-se o **usuário** com reticências. O IP não é cortado.
4. IPv6: só os dois primeiros e o último grupo, `2001:db8:…:1a2b`; copiar leva o endereço inteiro.
5. O nome da máquina **nunca** é cortado: o cadastro limita a 20 caracteres.
6. Só o nome, sem endereço: barra lateral, abas de máquina, avisos do celular e relógio.

| Situação | O que mostra |
|---|---|
| Tocar no endereço | copia `devops@203.0.113.10`; o ícone de copiar vira o de certo e o texto pisca em verde, **sem mudar medida nenhuma**. "Copiado" só é dito ao leitor de tela (`aria-live`) |
| Menu da máquina | Copiar só o IP · Copiar `ssh devops@203.0.113.10` |
| Ajuste "Ocultar endereços" ligado | `devops@•••`; copiar continua funcionando |
| Perfil sem `machines.view` | só o nome |
| Endereço desconhecido | `devops@` e "endereço não informado", em cinza |
| Máquina sem conexão | ícone `Unplug` no lugar do papel e "sem conexão" depois do nome |

Copiar: `copyText` (`webapp/src/lib/utils.ts:39`) ganha alternativa com `textarea` e `execCommand`; se as duas falharem, seleciona o texto e avisa "Selecione e copie".

Dentro de um cartão clicável, o selo fica **abaixo da linha de contexto**, nunca colado ao título: a área de 44 px do botão de copiar cobriria o título.

### 4.2 Medida: `C/Meter.tsx`

~~~
Disco /!\
171 de 194 GB
[==============--]
~~~

É um `<button>` com nome acessível completo ("Disco: 171 de 194 GB, 88%, atenção"); a barra é decorativa. Toque abre o histórico no painel lateral. `data-tone` vai no botão.

| Medida | Valor | Atenção (`warn`) | Crítico (`danger`) |
|---|---|---|---|
| Carga | média de 1 min "de N núcleos"; a cor sai da média de 5 min | acima de N | acima de 2N |
| CPU | % | nunca: compilar a 100% é normal | nunca |
| RAM | usada (total menos `MemAvailable`) "de T GB" | 80% | 90% |
| Swap | "0,3 de 4 GB" ou "Sem swap" e "Configurar" | sem swap, sempre; ou 50% usada | 80% usada |
| Disco | partição do sistema, "de T GB" | 80% | 90% |
| Rede | recebendo e enviando em MB/s, com traço de 60 pontos | não tem | não tem |

Os limites são ponto de partida, sem medição em máquina real. **Vêm da máquina** (`MachineInfo.limits`) e mudam em Ajustes; a tela não tem limite próprio. Mais de um disco: mostra o mais cheio e "+1". Atualiza a cada 5 s com a página visível. Passados 15 s sem leitura, a linha de fatos mostra "há 40 s".

### 4.3 Cartão de sessão: `F/sessions/SessionCard.tsx`

~~~
[Claude]  Fila de mensagens editável           [Trabalhando]
          Project OTG · main · #5 · [GitHub] PR 41
          [</>] vps-dev  devops@203.0.113.10 [copiar]
          Rodando bun test · 19 s              ======---  60%
~~~

Substitui `Tile`, `CardRow` e a versão não compacta de `SessionRow`. Toque no cartão abre a conversa. Botão direito, toque longo ou o menu: Abrir ao lado, Fixar, Renomear, Transformar em card (só geral), Arquivar.

| Linha | Regra |
|---|---|
| 1 | título em até 2 linhas; estado com `SituationChip short`, só ícone abaixo de 22rem |
| 2 | projeto · branch · #card · PR; ou `MessageCircle` "Conversa geral" |
| 3 | selo de origem |
| 4 | trabalhando: atividade, tempo, barra e percentual. Parada: o motivo, em até 2 linhas. Concluída: não existe |
| extra | `TestsChip`, quando há testes |

### 4.4 Pedido curto: `F/home/NeedCard.tsx`

O que cabe de um pedido sem abrir a conversa. Borda âmbar só no que expira (permissão e pergunta); o resto tem borda comum. Usa a mesma lógica de resposta de `F/inbox/PendingCard.tsx`, que continua sendo a versão completa dentro da conversa e de Sessões.

~~~
[!] Pede permissão                     expira em 24:59
[Claude] Migrar o cadastro de lojas
         LojaModelo · lojas · #6
         [</>] vps-dev  devops@203.0.113.10 [copiar]
| bun run migrate --database teste                    |
[Permitir] [Negar]  Permitir na sessão
~~~

| Caso | Corpo | Botões |
|---|---|---|
| Permissão | comando em 1 linha; tocar mostra inteiro no lugar | Permitir, Negar, Permitir na sessão |
| Comando que não coube em 1 linha | idem | **Ver o comando** no lugar de Permitir, até ser aberto |
| Pergunta com até 3 opções curtas | a pergunta | as opções e "Outra resposta" |
| Pergunta longa, várias ou formulário | a primeira pergunta | Responder (abre a conversa) |
| Falhou, impedida | motivo | Tentar de novo, Abrir conversa |
| Revisar, publicar | "Pronto para sua review" | Abrir o card, Abrir o PR |

Em máquina de papel Deploy, o botão diz onde: **Permitir em vps-deploy**.

### 4.5 Linha de projeto: `F/projects/ProjectRow.tsx`

Fechada:

~~~
[Next]  LojaModelo  (o) no ar                       [abrir] [v]
        lojamodelo.exemplo.com [copiar]
        [Docker] 3 contêineres  CPU 4%  612 MB  8,1 GB  [!] 2 vulneráveis
~~~

Aberta, no mesmo lugar (`<details>` com `aria-expanded`; só uma aberta por bloco):

~~~
CPU         RAM               Disco                Rede MB/s
4%          612 MB limite 2   8,1 GB 5,2 refazível  0,12  0,04

Feito com      [TS] TypeScript 5.9  [Next] Next.js 16.1  [Node] Node 24.3
Dependências   [!] 2 vulneráveis (1 alta)  7 atrasadas   Pedir a correção
(o) [Docker] web  :3000 · no ar há 12 dias          [logs] [reiniciar]
(o) [Docker] db   postgres:18 · 3,4 GB em volume    [logs] [reiniciar]
[+ Sessão] [Terminal aqui] [Logs]  Histórico  [...]
~~~

- **Como roda:** `[Docker] 3 contêineres`, `[Server] Serviço` (systemd), `[Server] Processo` (iniciado à mão ou em dev), `[FolderGit2] Arquivos` (estático). Projeto misto soma: "2 contêineres + 1 serviço".
- **Disco:** total, e quanto se refaz (`node_modules`, `target`, `build`). A dica traz a hora da medida. Volumes do Docker entram na linha do contêiner.
- **Rede:** no serviço de usuário é estimativa: valor com "~" e, na dica, a origem.
- **CPU e RAM** somam contêineres, serviços e processos do projeto. Sem dado: "–".
- **Vulneráveis** em vermelho com a pior gravidade; **atrasadas** em cinza, sem ícone: dependência atrasada não é alarme.
- **Pedir a correção** abre uma sessão no projeto, na máquina de desenvolvimento, com o texto pronto. O OTG não atualiza pacote sozinho.
- Menu: Abrir no GitHub, Issues, Kanban do projeto, Copiar caminho, Parar, Domínio, Ajustes do projeto.
- **O mesmo projeto em duas máquinas** é um projeto só, com duas origens: "Código em vps-dev" e "No ar em vps-deploy". O vínculo vem do repositório; quando não há, o menu oferece "É o mesmo projeto que…".

### 4.6 Bloco de máquina: `F/machines/MachineBlock.tsx`

No Painel o bloco são duas peças. `MachineStrip`, no topo: um cartão por máquina, em grade (um por linha no celular, dois a partir de 42rem, três ou quatro no computador). O nome e as ações ficam na mesma altura: as ações só com ícone e dica, à direita, 44 px no toque; a Área de trabalho sai da fileira e fica só no menu quando o cartão tem menos de 28rem. Embaixo, o endereço numa linha só (encurtado onde não cabe) e o custo; depois, na largura toda, as seis medidas compactas (`<Meter compact>`, em % onde há total), com as barras na mesma altura; aviso, tarefa e linha da volta entram só quando existem. `MachineWork`, depois de "Precisa de você": as duas listas do papel. O sistema, o tempo ligada e os botões com nome ficam na página da máquina, à direita do nome ou, abaixo de 58rem, numa fileira só embaixo dele. O esboço abaixo é o dela.

Ordem fixa: cabeçalho, ações, medidas, **um** aviso, listas.

~~~
[Ubuntu]  vps-dev  [</> Desenvolvimento]   [+ Sessão] [Pedir algo] [Terminal] [...]
          Ubuntu 24.04 · ligada há 14 dias
          devops@203.0.113.10 [copiar]  R$ 89,90 por mês
-------------------------------------------------------------
Carga | CPU | RAM | Swap | Disco | Rede
-------------------------------------------------------------
/!\ 2 correções de segurança esperam. Falta reiniciar.   [Ver]
Rodando agora 3                             Todas as sessões >
  (cartões de sessão)
Projetos 8                                          Ver os 8 >
  (linhas de projeto)
~~~

| Papel | Primeira lista | Segunda |
|---|---|---|
| Desenvolvimento, Outra | Rodando agora | Projetos (rodando primeiro) |
| Deploy | No ar (URL primeiro, depois o que não é de projeto: Caddy, Postgres) | Rodando agora |

- Até 4 itens por lista; 3 abaixo de 56rem. Lista vazia vira uma linha cinza, sem moldura.
- **Sessão** abre Nova com a máquina escolhida. **Pedir algo** leva o foco ao compositor do Painel já nesta máquina. **Terminal** abre `#/terminal/:pc`.
- Quarto botão, **Área de trabalho**, só se estiver instalada.
- Menu: Abrir a máquina, Copiar só o IP, Copiar `ssh`, Ferramentas, Segurança, Atualizar o OTG, Reiniciar a máquina.
- Arrastar um arquivo sobre o bloco abre "Pedir algo" nesta máquina com ele anexado.

**Aviso:** só o mais grave, com "e mais 2" que abre a lista no painel lateral. Prioridade: disco ou RAM crítico; algo que estava no ar caiu; correção de segurança; reinício pendente; disco ou RAM em atenção; OTG antigo; agente sem login; sem swap. Cada aviso tem "Está certo assim", que o esconde naquela máquina até mudar de valor.

### 4.7 Painel lateral: `F/shell/SideSheet.tsx`

Um por vez, com endereço em `?lado=tipo:id`: o voltar do Android e do navegador fecha; o link pode ser guardado.

| Janela | Comportamento |
|---|---|
| 1280 px ou mais | encaixado à direita, 432 px, ajustável de 352 a 640 com `Splitter`; a página encolhe e continua utilizável |
| 768 a 1279 | por cima, 448 px, com véu |
| menos de 768 | tela inteira, com o voltar no topo |

Cabeçalho (título, selo de origem, fechar), corpo que rola, rodapé com até 2 ações. Foco entra no título e volta a quem abriu (`useReturnFocus`, `useTopLayer`). Esc fecha.

| `lado=` | Conteúdo | Rodapé |
|---|---|---|
| `medida:pc/ram` | 1 h, 24 h, 7 dias, 30 dias, 1 ano; agora, média e pico com hora; gráfico; **quem usa agora** | Ver em tabela, Perguntar a uma IA |
| `conversa:pc/id` | a conversa inteira (`ChatView`) | o compositor |
| `gerais` | histórico das conversas gerais, com busca | Nova conversa geral |
| `logs:pc/unidade` | últimas 500 linhas, seguir, buscar, quebrar linha | Copiar, Perguntar a uma IA |
| `projeto:pc/id` | abas Resumo, Dependências, Serviços, Sessões, Histórico | Nova sessão |
| `avisos:pc` | todos os avisos, com a ação de cada um | |
| `ferramenta:pc/codex` | instalar, conectar, atualizar, versões, quem usa | a ação principal |
| `tarefa:id` | passos, saída ao vivo, resultado | Cancelar ou Fechar |
| `nova-maquina`, `conectar:pc` | instalar o OTG (6.10) | |
| `usuario:id`, `grupo:id` | perfil, máquinas, projetos (6.11) | Salvar |
| `registro:id` | quem, de onde, quando, o quê, resultado | |

O painel da conversa que já existe (Mudanças, Arquivos, Terminal, Plano, Subagentes) passa a se chamar **Lateral da conversa** no rótulo de acessibilidade.

### 4.8 Compositor

`F/chat/Composer.tsx` fica. Muda o que está em volta dele.

**No Painel** é uma barra de uma linha. Focada, cresce para 3 linhas (no celular, abre a folha de Nova já em "Geral").

~~~
Pedir algo: instalar, verificar, configurar...  [Geral em vps-dev v] [Claude v] [clipe] [mic] [histórico] [enviar]
~~~

| Parte | Comportamento |
|---|---|
| **Destino** (`TargetPicker`) | menu com busca, por máquina: "Conversa geral" primeiro, depois os projetos. Máquina sem conexão aparece desligada, com o motivo. Lembra o último destino, separado para geral e projeto |
| Aviso do destino | "Conversa geral: não vira card. Fica em Sessões, Gerais." |
| **Agente, modelo e esforço** | um botão só (`F/chat/RunPicker.tsx`): agentes em abas, modelos e esforço do escolhido embaixo. Painel no computador, folha no celular. Sem login, a aba traz o motivo e "Conectar". Cada agente lembra o último modelo e esforço |
| Lista de modelos | nunca fica só com "Padrão": carregando, a última lista boa ou a conhecida, com o motivo e "Tentar de novo" |
| **Anexar** | Foto ou vídeo · Câmera (toque) · Arquivo · Gravar áudio · Colar · Arquivo do projeto (`@`) |
| **Ditar** | vira texto no campo. "Gravar áudio" anexa o som. São nomes diferentes de propósito |
| Colar e arrastar | imagem, vídeo, áudio e arquivo, em qualquer ponto do Painel ou da conversa |
| Enviar | Enter envia no Painel; Shift+Enter quebra linha; no toque, só o botão |
| Sem conversa geral ainda | três sugestões que preenchem o campo, sem enviar: "Verificar se o Java está instalado", "Configurar swap", "Ver o que ocupa o disco" |

O que o agente não aceita fica de fora com o motivo, como hoje. Vídeo e áudio mostram o que o agente vai receber: "Claude recebe 8 quadros e a fala".

**No celular, dentro da conversa:** modelo, esforço e modo viram um botão só, com o logo do agente ("Opus · Alto"), que abre uma folha. Sobram anexar, ditar, esse botão e enviar, em uma linha.

### 4.9 Tarefa demorada: `F/tasks/`

Instalar, atualizar e reiniciar passam do limite de 22 s de um pedido. A ação responde com um id e segue por eventos.

- Ao começar: o botão vira "Instalando…" com o anel; clicar abre `lado=tarefa:id`.
- Aparece em "Em andamento" na barra lateral, com `Wrench`, e na máquina.
- Continua se a tela fechar. Ao terminar, avisa como uma sessão.
- Falhou: a última linha de erro, "Tentar de novo" e "Pedir a uma IA", que leva a saída (sem segredos) para uma conversa geral naquela máquina.

### 4.10 Confirmação

Na seção 9.

## 5. Casca, menu e rotas

### 5.1 Desktop (1024 px ou mais)

~~~
+-------------------------------+
| [logo] Project OTG            |
| (o) Todas as máquinas 2/3  v  |   filtro global: estado, carga e usuário@IP em cada opção
| [Buscar    Ctrl K] [+ Nova]   |
|                               |
| Painel                    (8) |   único selo com cor: o que espera você
| Sessões             3 rodando |   texto cinza, sem alarme
| Kanban                        |
| Projetos                      |   marcado também em Issues e Quadro GitHub
| Máquinas                  /!\ |   só quando uma cai ou fica crítica
| ----------------------------- |
| v Espera você               2 |   três grupos que abrem e fecham; a escolha fica guardada
| [Cl] Migrar o cadastro        |
|      (!) vps-dev              |
| [Cx] Formato dos relatórios   |
|      (?) vps-dev              |
| ----------------------------- |
| (AS) Ana Souza      [sol][||] |   conta, tema, Parada geral
|      Administrador            |
+-------------------------------+
~~~

272 px, recolhível para 64 px (só ícones, com nome na dica). Recolhe sozinha no terminal e na área de trabalho. Os grupos são **Espera você**, **Em andamento** e **Concluído** (`Lanes.tsx`): toda conversa não arquivada está em um deles, a mais recente primeiro, de 8 em 8. A que falhou ou foi interrompida só vai para Concluído depois de 72 h, com o ícone do que houve.

### 5.2 Celular e tablet (menos de 1024 px)

Barra inferior: **Painel** (selo), **Sessões**, **Nova** (botão central), **Projetos**, **Máquinas** (ponto quando há aviso). Topo de toda página: título, Buscar e a conta. A barra some na conversa, no terminal e na área de trabalho.

- **Kanban** vira o seletor **Lista | Quadro | Sala** dentro de Sessões e lembra a última escolha. No computador o seletor aparece também, no topo das três. `#/kanban` abre direto no Quadro e marca Sessões.
- Página interna marca o item pai: conversa marca Sessões; issues marca Projetos; terminal marca Máquinas.
- A tela "Mais" deixa de existir.

### 5.3 Menu da conta

Ajustes · Idioma · Tema · Quadro GitHub · Comando rápido · Ajustes deste aparelho (só no app) · Trocar de usuário · Sair · **Parada geral** (vermelho, com confirmação).

### 5.4 Rotas

| Rota | O que abre |
|---|---|
| `#/` | Painel |
| `#/sessoes?situacao=&maquina=&agente=&tipo=geral` | Sessões, com o filtro |
| `#/kanban/:card?` | Kanban; no celular, Sessões em Quadro |
| `#/s/:pc/:id` | conversa |
| `#/nova?pc=&projeto=&tipo=geral` | diálogo Nova sobre o Painel |
| `#/projetos`, `#/projetos/:pc/:id` | lista; o segundo já abre a linha e o painel lateral do projeto |
| `#/maquinas`, `#/maquinas/:pc?aba=ferramentas` | última máquina vista; máquina e aba |
| `#/terminal/:pc` | terminal |
| `#/maquinas/:pc/tela` | área de trabalho |
| `#/ajustes/:secao?` | ajustes |
| `#/issues/...`, `#/quadro`, `#/pcs/:pc` | como hoje; `#/pcs/:pc` abre `lado=conectar:pc` |
| `#/servidores` | redireciona para `#/maquinas` |
| `#/mais` | redireciona para `#/ajustes` |

Rota desconhecida cai no Painel sem erro (`webapp/src/app.tsx`), então cada redirecionamento precisa de teste. Avisos do Android e do relógio usam `#/s/...` e `#/kanban/...`: não mudam.

### 5.5 Rótulos nos quatro idiomas

| pt-BR | es | en | fr |
|---|---|---|---|
| Painel | Panel | Dashboard | Tableau |
| Sessões | Sesiones | Sessions | Sessions |
| Nova | Nueva | New | Nouvelle |
| Projetos | Proyectos | Projects | Projets |
| Máquinas | Máquinas | Machines | Machines |
| Ajustes | Ajustes | Settings | Réglages |
| Kanban | Kanban | Kanban | Kanban |

Todos têm até 9 letras. A conferir desenhado, em 360 px, com 11 px de texto.

### 5.6 O que muda de lugar

| Hoje | v3 |
|---|---|
| `F/inbox/InboxPage.tsx` | Painel; os quatro contadores saem |
| `F/servers/ServersPage.tsx` | contêineres e processos vão para dentro do projeto; o resto, para a máquina; `DnsSection`, para a aba Rede |
| `F/settings/ConnectPcPage.tsx` | painel lateral `conectar:pc` |
| `F/shell/MorePage.tsx` | menu da conta |
| Ajustes, seção "PCs" | Máquinas, aba Ajustes |

"PC" vira **máquina** em todo texto da interface. O código e a API podem manter `pc`.

## 6. Telas

Legenda dos esboços: `[c]` copiar, `[Q]` buscar, `[AS]` conta, `[Cl] [Cx] [Ag] [Gh] [Dk]` logos, `</>` papel desenvolvimento, `/^` papel deploy, `(o)` no ar, `(~)` trabalhando, `/!\` atenção, `v ^` recebendo e enviando, `[...]` menu, `[<]` voltar, `[x]` fechar.

### 6.1 Painel

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| Painel                    [Q] [AS] |  | Painel                                              [Q] [AS] |
| 3 rodando · 2 de 3 conectadas      |  | 3 rodando · 2 de 3 conectadas                                |
| (Pedir algo em vps-dev..  [c][m])  |  | (Pedir algo..  [Geral em vps-dev v][Claude v][c][m][h][>])   |
+------------------------------------+  +--------------------------------------------------------------+
| (!) Precisa de você 8  Ver os 8 >  |  | (!) Precisa de você 8                             Ver os 8 > |
|   Pede permissão    expira 24:59   |  | Pede permissão  expira 24:59 | Tem pergunta    expira 39:59  |
|   [Cl] Migrar o cadastro de lojas  |  | [Cl] Migrar o cadastro       | [Cx] Formato dos relatórios   |
|   </> vps-dev devops@203.0.113.10  |  | LojaModelo · lojas · #6      | API de preços · main · #18    |
|   bun run migrate --database te…   |  | </> vps-dev                  | </> vps-dev                   |
|   [Permitir] [Negar] Na sessão     |  |     devops@203.0.113.10 [c]  |     devops@203.0.113.10 [c]   |
+------------------------------------+  | bun run migrate --database…  | Qual o formato?               |
| [vps-dev !|vps-deploy !|notebook]  |  | [Permitir] [Negar] [...]     | [CSV] [PDF] Outra resposta    |
|  3 rodando|6 no ar     |offline    |  +--------------------------------------------------------------+
+------------------------------------+  | [ vps-dev !       ][ vps-deploy !    ][ notebook        ]    |
| [Ub] vps-dev </> Desenvolv. [...]  |  |   3 rodando         6 no ar            sem conexão           |
|      devops@203.0.113.10 [c]       |  +--------------------------------------------------------------+
| [ Sessão ][Pedir algo][Terminal]   |  | [Ub] vps-dev  </> Desenvolvimento                      [...] |
| Carga     CPU       RAM            |  |      Ubuntu 24.04 · 14 dias  devops@203.0.113.10 [c]         |
| 5,2 de 8  61%       16,1 de 32     |  | [+ Sessão] [Pedir algo] [Terminal]                           |
| Swap /!\  Disco     Rede MB/s      |  | Carga              CPU               RAM                     |
| Sem swap  142/194   v2,1 ^0,4      |  | 5,2 de 8 núcleos   61%               16,1 de 32 GB           |
| /!\ 2 correções esperam     [Ver]  |  | Swap /!\           Disco             Rede MB/s               |
| Rodando agora 3    Todas >         |  | Sem swap           142 de 194 GB     v 2,1  ^ 0,4            |
|  (cartões de sessão, até 3)        |  | /!\ 2 correções de segurança esperam.                  [Ver] |
| Projetos 8         Ver os 8 >      |  | Rodando agora 3                          Todas as sessões >  |
|  (linhas de projeto, até 3)        |  |  (cartões de sessão, até 3)                                  |
+------------------------------------+  | Projetos 8                                       Ver os 8 >  |
| Terminou hoje 3    Ver todas >     |  |  (linhas de projeto, até 3)                                  |
| Conversas gerais   Ver todas >     |  +--------------------------------------------------------------+
+------------------------------------+  | Terminou hoje  ·  Conversas gerais                           |
| Painel Sessões (+) Projetos Máq.   |  +--------------------------------------------------------------+
+------------------------------------+  | Painel     Sessões     (+) Nova     Projetos     Máquinas    |
                                        +--------------------------------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| Painel               (Pedir algo: instalar, verificar..  [Geral em vps-dev v][Claude v][c][m][h][>]) |
| 3 rodando · 2 de 3 conectadas                                                                        |
+------------------------------------------------------------------------------------------------------+
| (!) Precisa de você 8                                                                     Ver os 8 > |
| Pede permissão     expira 24:59 | Tem pergunta       expira 39:59 | Falhou                           |
| [Cl] Migrar o cadastro de lojas | [Cx] Formato dos relatórios     | [Ag] Atualizar dependências      |
| LojaModelo · lojas · #6         | API de preços · main · #18      | API de preços · main             |
| </> vps-dev devops@203.0.113.10 | </> vps-dev devops@203.0.113.10 | /^vps-deploy deploy@203.0.113.20 |
| bun run migrate --database tes… | Qual o formato do relatório?    | O agente foi fechado no meio.    |
| [Permitir] [Negar] Na sessão    | [CSV] [PDF] Outra resposta      | [Tentar de novo] Abrir conversa  |
+------------------------------------------------------------------------------------------------------+
| [Ub] vps-dev  </> Desenvolvimento          [...] | [Ub] vps-deploy  /^ Deploy                  [...] |
|      Ubuntu 24.04 · devops@203.0.113.10 [c]      |      Ubuntu 24.04 · deploy@203.0.113.20 [c]       |
| [+ Sessão] [Pedir algo] [Terminal]               | [+ Sessão] [Pedir algo] [Terminal]                |
| Carga 5,2 de 8   CPU 61%   RAM 16,1 de 32 GB     | Carga 0,9 de 8   CPU 12%   RAM 19,4 de 32 GB      |
| Sem swap /!\     Disco 142 de 194   v2,1 ^0,4    | Swap 0,3 de 4    Disco 171 de 194 /!\  v0,8 ^3,6  |
| /!\ 2 correções de segurança esperam.      [Ver] | /!\ Disco em 88%. Dá para liberar 30 GB [Liberar] |
| Rodando agora 3               Todas as sessões > | No ar 6                                Ver os 6 > |
| [Cl] Fila de mensagens editável    [Trabalhando] | [Nx] LojaModelo (o) no ar             [abrir] [v] |
|      Project OTG · main · #5 · PR 41             |      lojamodelo.exemplo.com [c]                   |
|      </> vps-dev  devops@203.0.113.10 [c]        |      3 contêineres  CPU 4%  612 MB  2 vulneráveis |
|      Rodando bun test · 19 s     =====---  60%   | [Qk] API de preços (o) no ar          [abrir] [v] |
| Projetos 8                            Ver os 8 > | Nenhuma sessão rodando aqui.                      |
+------------------------------------------------------------------------------------------------------+
| Terminou hoje 3                      Ver todas > | Conversas gerais 12                   Ver todas > |
+------------------------------------------------------------------------------------------------------+
~~~

**Hierarquia:** 1) o que espera você; 2) a máquina que pede atenção; 3) o que roda e o que está no ar; 4) o que terminou.

- **Compositor** primeiro, porque pedir algo é a ação mais curta. No celular é uma linha.
- **Precisa de você:** uma linha de itens, por prazo. 3, 2 ou 1 item conforme a largura; "Ver os 8" abre `#/sessoes?situacao=voce`. Responder tira o cartão e traz o próximo, sem mover o que está embaixo. Vazia: "Nada depende de você agora", em uma linha.
- **Máquinas:** ordem Desenvolvimento, Deploy, Outras; pares à esquerda, ímpares à direita. O filtro global de máquina esconde os outros blocos.
- **Abas de máquina** (abaixo de 56rem): nome, ícone de aviso e um resumo ("3 rodando", "6 no ar", "sem conexão"). Lembra a última. Com 4 ou mais, rolam de lado.
- **Terminou hoje** e **Conversas gerais:** 3 linhas cada, uma coluna cada quando há largura.
- O que não cabe no Painel não entra: sem gráfico, sem contador, sem saudação.

Textos: "Pedir algo: instalar, verificar, configurar…" · "Precisa de você" · "Rodando agora" · "No ar" · "Projetos" · "Terminou hoje" · "Conversas gerais" · "3 rodando · 2 de 3 conectadas".

Primeira vez, sem máquina: `Empty` "Conecte a primeira máquina" com **Adicionar máquina**. Com máquina e sem sessão: o compositor com as três sugestões e os blocos.

### 6.2 Sessões e Quadro

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| Sessões                   [Q] [AS] |  | Sessões                                             [Q] [AS] |
| [ Lista | Quadro ]     [Filtros 1] |  | [ Lista | Quadro ]  [Buscar sessão ou projeto  ]  [Filtros]  |
| [ Tudo | Projetos | Gerais ]       |  | [ Tudo | Projetos | Gerais ]                                 |
+------------------------------------+  +--------------------------------------------------------------+
| (!) Precisa de você 8              |  | (!) Precisa de você 8                                        |
|   (pedido curto, com botões)       |  |   (pedidos curtos, em 2 colunas)                             |
|   (pedido curto, com botões)       |  | Rodando 3                                                    |
| Rodando 3                          |  |   [Cl] Fila de mensagens editável            [Trabalhando]   |
|   [Cl] Fila de mensagens      (~)  |  |        Project OTG · main · #5 · PR 41                       |
|        Project OTG · main · #5     |  |        </> vps-dev  devops@203.0.113.10 [c]                  |
|        </> vps-dev                 |  |        Rodando bun test · 19 s           =====---  60%       |
|            devops@203.0.113.10 [c] |  | Parou sem terminar 2                                         |
|        Rodando bun test  === 60%   |  | > Concluídas 143                                             |
| Parou sem terminar 2               |  +--------------------------------------------------------------+
| > Concluídas 143                   |  | Painel     Sessões     (+) Nova     Projetos     Máquinas    |
+------------------------------------+  +--------------------------------------------------------------+
| Painel Sessões (+) Projetos Máq.   |
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| Sessões                                                                              [+ Nova sessão] |
| 156 conversas em 2 máquinas                                                                          |
| [Buscar sessão ou projeto        ] [Tudo | Projetos | Gerais] [Máquina v] [Agente v] [Agrupar v]     |
+------------------------------------------------------------------------------------------------------+
| (!) Precisa de você 8                                                                                |
| Pede permissão                      expira 24:59 | Tem pergunta                         expira 39:59 |
| [Cl] Migrar o cadastro de lojas                  | [Cx] Formato dos relatórios                       |
|      </> vps-dev  devops@203.0.113.10 [c]        |      </> vps-dev  devops@203.0.113.10 [c]         |
| bun run migrate --database teste                 | Qual o formato do relatório?                      |
| [Permitir] [Negar] Permitir na sessão            | [CSV] [PDF] Outra resposta                        |
| Rodando 3                                                                                            |
|   [Cl] Fila de mensagens editável                                              [Trabalhando] [...]   |
|        Project OTG · main · #5 · PR 41                                                               |
|        </> vps-dev  devops@203.0.113.10 [c]                                                          |
|        Rodando bun test · 19 s                                                  =======---   60%     |
| Parou sem terminar 2                                                                                 |
| > Concluídas 143                                                                                     |
+------------------------------------------------------------------------------------------------------+
~~~

Grupos, nesta ordem: **Precisa de você**, **Rodando**, **Parou sem terminar**, **Concluídas** (recolhida, 30 por vez). Fixadas ficam no topo do próprio grupo. "Agrupar" troca para Projeto ou Máquina e lembra.

- **Gerais** é o histórico das conversas que não viram card. A linha traz `MessageCircle` "Conversa geral" no lugar do projeto e a ação **Transformar em card** (pede o projeto).
- **Filtros** no celular é uma folha: Máquina, Agente (com logo), Projeto, Arquivadas. O botão mostra quantos estão ligados.
- Na lista, "Precisa de você" usa o pedido curto; o cartão completo (`PendingCard`) abre na conversa.
- Vazio: "Nenhuma conversa ainda". Vazio por filtro: "Nada com esses filtros" e **Limpar filtros**.

Quadro:

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| Sessões                   [Q] [AS] |  | Sessões                                             [Q] [AS] |
| [ Lista | Quadro ]     [Filtros 1] |  | [ Lista | Quadro ]                     [Projeto v] [Filtros] |
| [Programando 3|Pronto 2|Rev.|>]    |  +--------------------------------------------------------------+
+------------------------------------+  | A fazer 4                    | Programando 3                 |
| #5 Fila de mensagens editável  (~) |  | #21 Filtro por cidade        | #5 Fila de mensagens     (~)  |
|    [Cl] </> vps-dev                |  |     sem sessão               |    [Cl] </> vps-dev           |
|            devops@203.0.113.10 [c] |  |     [Começar]                |    devops@203.0.113.10 [c]    |
|    Project OTG · PR 41    === 60%  |  | #22 Exportar CSV             |    PR 41           === 60%    |
| #16 Trocar a galeria           (~) |  |     sem sessão               | #16 Trocar a galeria     (~)  |
|    [Ag] </> vps-dev                |  |     [Começar]                |    [Ag] </> vps-dev           |
|            devops@203.0.113.10 [c] |  +--------------------------------------------------------------+
+------------------------------------+  | Painel     Sessões     (+) Nova     Projetos     Máquinas    |
| Painel Sessões (+) Projetos Máq.   |  +--------------------------------------------------------------+
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| Kanban                                          [Projeto v] [Máquina v] [Agente v]     [+ Novo card] |
+------------------------------------------------------------------------------------------------------+
| A fazer 4              | Programando 3            | Pronto 2                 | Review 1              |
| #21 Filtro por cidade  | #5 Fila de mensagens (~) | #18 Relatórios      (?)  | #4 Login com código   |
|   sem sessão           |   [Cl] </> vps-dev       |   [Cx] </> vps-dev       |   [Cl] /^ vps-deploy  |
|   [Começar]            |   devops@203.0.113.10    |   devops@203.0.113.10    |   deploy@203.0.113.20 |
|                        |   PR 41        === 60%   |   CI passou              |                       |
| (as seis colunas de hoje; Ideias e Entregue continuam nas pontas, com rolagem lateral)               |
+------------------------------------------------------------------------------------------------------+
~~~

As seis colunas e as regras de hoje ficam (`F/kanban/model.ts`). Muda o cartão: logo do agente e selo de origem em linha própria. Card sem sessão mostra "sem sessão" e, no cartão aberto, a máquina onde vai rodar. No celular, uma coluna por vez, abrindo na primeira com pedido.

### 6.3 Conversa

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| [<] Fila de mensagens… [|][...]    |  | [<] [Cl] Fila de mensagens editável  [Trabalhando] [|][...]  |
|     [Cl] </> vps-dev               |  |     </> vps-dev devops@203.0.113.10 [c]  Project OTG · main  |
|          devops@203.0.113.10 [c]   |  | (~) Rodando bun test · 19 s     2 de 4 tarefas  ===--  60%   |
| (~) Rodando bun test  ==--  60%    |  +--------------------------------------------------------------+
+------------------------------------+  |                               Deixe editar as mensagens      |
|              Deixe editar as       |  | A fila já aceita editar. Vou rodar a suíte antes do PR.      |
|              mensagens da fila     |  | (~) bun test                                       19 s >    |
| A fila já aceita editar. Vou       |  |                                                              |
| rodar a suíte antes do PR.         |  +--------------------------------------------------------------+
| (~) bun test             19 s >    |  | (Mensagem para Claude                                     )  |
|                                    |  | ([clip] [mic] [Opus · Alto v] [Aceitar edições v] 31%  [>])  |
+------------------------------------+  +--------------------------------------------------------------+
| (Mensagem para Claude            ) |
| ([+] [mic] [Cl Opus · Alto v] [>]) |
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| [Cl] Fila de mensagens editável              [Trabalhando]   | [Mudanças] [Arq] [Term] [Plano] [Sub] |
|      </> vps-dev  devops@203.0.113.10 [c]                    |                                       |
|      Project OTG · main · #5 · [Gh] PR 41                    | src/queue.ts              +42  -8     |
| (~) Rodando bun test · 19 s   2 de 4 tarefas  =====---  60%  | src/queue.test.ts         +60  -0     |
|                                                              |                                       |
|                                 Deixe editar as mensagens    | (lateral da conversa: só a aba        |
| A fila já aceita editar. Vou rodar a suíte antes do PR.      | escolhida mostra o nome; as outras    |
| (~) bun test                                         19 s >  | mostram o ícone)                      |
|                                                              |                                       |
| (Mensagem para Claude                                     )  |                                       |
| ([clip][mic] [Opus · Alto v] [Aceitar edições v]  31%   [>]) |                                       |
+------------------------------------------------------------------------------------------------------+
~~~

- O cabeçalho ganha a linha de origem com usuário e IP; em 360 px o endereço desce. Rolando a conversa para baixo, ele encolhe para título, estado e nome da máquina.
- A Lateral da conversa fica como está (`F/chat/SidePanel.tsx`).
- Pedido de permissão: `PendingCard` completo no fim da conversa, com a origem **acima** do comando.
- Conversa geral: "Conversa geral · não vira card" no lugar do projeto. As abas Mudanças e Plano somem quando não há git.
- Aberta pelo Painel no desktop, é a mesma tela dentro de `lado=conversa:…`, com **Abrir inteira**.

### 6.4 Nova

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| Nova                          [x]  |  | Nova                                                     [x] |
| [ Projeto | Geral ]                |  | [ Projeto | Geral ]                                          |
| Onde [</> vps-dev · LojaModelo v]  |  | Onde [ </> vps-dev  devops@203.0.113.10 · LojaModelo     v]  |
|      devops@203.0.113.10           |  | (O que vamos fazer?                                       )  |
| (O que vamos fazer?              ) |  | (                                                         )  |
| (                                ) |  | ([clip][mic] [Cl Claude · Opus · Alto v] [Pedir v]      [>]) |
| ([+] [mic] [Cl Opus · Alto v] [>]) |  | Vira card no Kanban. [Não criar card desta vez]              |
| Vira card no Kanban.               |  +--------------------------------------------------------------+
+------------------------------------+  | Ou abrir: [Terminal em vps-dev] [Novo card]                  |
| Ou: [Terminal] [Novo card]         |  +--------------------------------------------------------------+
+------------------------------------+
~~~

1440 px (diálogo centralizado de 768 px):

~~~
+------------------------------------------------------------------------------------------------------+
| Nova sessão                                                                                      [x] |
| [ Projeto | Geral ]    Onde [ </> vps-dev  devops@203.0.113.10 · LojaModelo                       v] |
| (O que vamos fazer? Descreva a tarefa, bug ou feature                                              ) |
| (                                                                                                  ) |
| ([clip] [mic] [Cl Claude · Opus · Alto v] [Pedir permissão v]                                   [>]) |
| Vira card no Kanban. [Não criar card desta vez]         Ou abrir: [Terminal em vps-dev] [Novo card]  |
+------------------------------------------------------------------------------------------------------+
~~~

Um diálogo só (`F/sessions/NewSession.tsx`); folha no celular. **Projeto | Geral** é a primeira escolha e muda o aviso embaixo: "Vira card no Kanban" ou "Não vira card. Fica em Sessões, Gerais".

- **Onde** lembra o último destino por tipo. A lista é por máquina, com estado; busca aparece a partir de 8 projetos. Traz "Outro repositório" e "Pasta desta máquina".
- Agente não instalado naquela máquina: aparece com **Instalar**; sem login, com **Conectar**. O texto digitado não se perde.
- Aberta por um bloco de máquina, já vem com ela; por um projeto, com o projeto.

### 6.5 Projetos

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| Projetos                  [Q] [AS] |  | Projetos                                            [Q] [AS] |
| [Buscar projeto   ] [Filtros] [+]  |  | [Buscar projeto      ] [Máquina v] [Linguagem v] [+ Projeto] |
+------------------------------------+  +--------------------------------------------------------------+
| No ar 6                            |  | No ar 6                                                      |
|   [Nx] LojaModelo (o)  [abrir][^]  |  |   [Nx] LojaModelo (o) no ar                      [abrir] [v] |
|        lojamodelo.exemplo.com [c]  |  |        lojamodelo.exemplo.com [c]                            |
|        /^ vps-deploy               |  |        /^ vps-deploy  deploy@203.0.113.20 [c]                |
|           deploy@203.0.113.20 [c]  |  |        3 contêineres  CPU 4%  612 MB  8,1 GB  2 vulneráveis  |
|        3 contêineres  CPU 4%       |  | Em desenvolvimento 8                                         |
|        612 MB  8,1 GB              |  |   [Sv] Site novo (o) rodando :5173               [abrir] [v] |
|        /!\ 2 vulneráveis           |  |        </> vps-dev  devops@203.0.113.10 [c]                  |
|      (aberta: medidas, versões,    |  |        Processo  CPU 2%  240 MB  1,2 GB                      |
|       dependências, serviços)      |  +--------------------------------------------------------------+
| Em desenvolvimento 8               |  | Painel     Sessões     (+) Nova     Projetos     Máquinas    |
|   [Sv] Site novo (o) rodando  [v]  |  +--------------------------------------------------------------+
|        </> vps-dev                 |
|            devops@203.0.113.10 [c] |
+------------------------------------+
| Painel Sessões (+) Projetos Máq.   |
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| Projetos                                                                                 [+ Projeto] |
| 11 projetos em 2 máquinas                                                                            |
| [Buscar projeto            ] [Máquina v] [Linguagem v] [Só com aviso]              [Ordenar: uso v]  |
+------------------------------------------------------------------------------------------------------+
| Projeto                         Onde                       CPU  RAM    Disco  Rede Avisos            |
| [Nx] LojaModelo (o) no ar       /^ vps-deploy              4%   612 MB 8,1 GB 0,16 2 vulner.   [v]   |
|      lojamodelo.exemplo.com [c]    deploy@203.0.113.20 [c]                                           |
|      Next.js 16.1 · Node 24.3      3 contêineres                                                     |
| [Qk] API de preços (o) no ar    /^ vps-deploy              2%   388 MB 2,4 GB 0,02             [v]   |
|      precos.exemplo.com [c]        deploy@203.0.113.20 [c]                                           |
|      Quarkus 3.30 · Java 25        2 contêineres                                                     |
| [Sv] Site novo (o) rodando      </> vps-dev                2%   240 MB 1,2 GB 0,00 4 atrasadas [v]   |
|      localhost:5173 [c]            devops@203.0.113.10 [c]                                           |
|      SvelteKit 2 · Node 24.3       Processo                                                          |
+------------------------------------------------------------------------------------------------------+
~~~

Lista única das duas situações: **No ar** e **Em desenvolvimento**, com "Parados" recolhido. No desktop é uma tabela com cabeçalho de verdade (`<table>`), ordenável por uso; abaixo de 56rem, linhas de projeto (4.5). A linha aberta é a mesma do Painel.

- **Filtros:** máquina, linguagem ou framework, "Só com aviso".
- **+ Projeto:** clonar do GitHub, pasta que já existe, projeto novo. Um diálogo.
- Detalhe em `lado=projeto:…`. **Dependências:** vulneráveis primeiro, com gravidade, versão que corrige e **Pedir a correção**; depois atrasadas, por tamanho do salto. Diz quando foi conferido e se só o arquivo de trava foi lido. **Histórico:** as quatro medidas no tempo.
- Linguagem desconhecida: "Linguagem não reconhecida", sem adivinhar.
- Vazio: "Nenhum projeto nesta máquina" com **Clonar do GitHub** e **Usar uma pasta**.

### 6.6 Máquina

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| [</> vps-dev v]           [Q] [AS] |  | [</> vps-dev v]                                     [Q] [AS] |
| [Visão geral|Ferram.|Segurança|>]  |  | [Visão geral | Ferramentas | Segurança | Rede | Ajustes]     |
+------------------------------------+  +--------------------------------------------------------------+
| [Ub] Ubuntu 24.04 · 14 dias [...]  |  | [Ub] Ubuntu 24.04 · ligada há 14 dias                  [...] |
|      devops@203.0.113.10 [c]       |  |      devops@203.0.113.10 [c]                                 |
| [ Sessão ][Pedir algo][Terminal]   |  | [+ Sessão] [Pedir algo] [Terminal] [Área de trabalho]        |
| [ Área de trabalho ]               |  | (seis medidas em uma linha)                                  |
| (seis medidas, 3 x 2)              |  | /!\ 2 correções de segurança esperam. Falta reiniciar. [Ver] |
| /!\ 2 correções esperam     [Ver]  |  | /!\ Sem swap.                                   [Configurar] |
| /!\ Sem swap         [Configurar]  |  | Rodando agora 3                                              |
| Rodando agora 3                    |  |  (cartões de sessão)                                         |
| No ar e rodando 11                 |  | No ar e rodando 11  [Tudo | Contêineres | Serviços | Portas] |
|   [Dk] Contêineres 4 · Serviços 5  |  |  (linhas)                                                    |
| Quem usa agora                     |  +--------------------------------------------------------------+
|   [Cl] Claude, 2 sessões   4,1 GB  |  | Painel     Sessões     (+) Nova     Projetos     Máquinas    |
|   [Dk] Postgres            1,3 GB  |  +--------------------------------------------------------------+
+------------------------------------+
| Painel Sessões (+) Projetos Máq.   |
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| [</> vps-dev v] devops@203.0.113.10 [c]  [+ Sessão] [Pedir algo] [Terminal] [Área de trabalho] [...] |
| [Visão geral | Ferramentas | Segurança | Rede | Ajustes]                     Ubuntu 24.04 · 14 dias  |
+------------------------------------------------------------------------------------------------------+
| Carga 5,2 de 8    CPU 61%    RAM 16,1 de 32 GB    Sem swap /!\    Disco 142 de 194 GB    v 2,1 ^ 0,4 |
+------------------------------------------------------------------------------------------------------+
| /!\ 2 correções de segurança esperam. Falta reiniciar. [Ver] | Quem usa agora     [RAM | CPU | Rede] |
| /!\ Sem swap: se a RAM acabar, programas fecham [Configurar] | [Cl] Claude, 2 sessões       4,1 GB   |
| Rodando agora 3                          Todas as sessões >  | [Qk] API de preços           2,2 GB   |
|  (cartões de sessão)                                         | [Dk] Postgres                1,3 GB   |
| No ar e rodando 11   [Tudo|Contêineres|Serviços|Portas]      | Discos                                |
| (o) [Dk] postgres:18   :5432     1,3 GB   [logs][reiniciar]  | /        142 de 194 GB  ======--      |
| (o) [Sv] otg-host      serviço   410 MB   [logs][reiniciar]  | O que ocupa espaço        [Medir]     |
|                                                              | Dependências 31 GB · Docker 12 GB     |
+------------------------------------------------------------------------------------------------------+
~~~

O título é o seletor de máquina (lista com estado e, no fim, **Adicionar máquina**). Abas: Visão geral, Ferramentas, Segurança, Rede, Ajustes.

**Visão geral:** o bloco do Painel sem corte: todos os avisos, todas as sessões, tudo que roda. **No ar e rodando** junta contêineres, serviços e portas em uma lista, por projeto, com "Sem projeto" no fim (Caddy, Postgres, `otg-host`). Quem não tem a máquina inteira não vê o que é "Sem projeto". Ações na linha: **Logs** e **Reiniciar**; no menu, Parar e Copiar id. Contêiner ou serviço que o OTG não pode controlar mostra o cadeado e o porquê.

**Segurança:**

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| [</> vps-dev v]           [Q] [AS] |  | [</> vps-dev v]                                     [Q] [AS] |
| [<|Ferram.|Segurança|Rede|Ajustes] |  | [Visão geral | Ferramentas | Segurança | Rede | Ajustes]     |
+------------------------------------+  +--------------------------------------------------------------+
| /!\ 2 de 7 itens pedem atenção     |  | /!\ 2 de 7 itens pedem atenção.      Conferido há 12 min [r] |
| Atualizações                       |  | Atualizações                                                 |
|  2 de segurança, 14 comuns         |  |   2 de segurança, 14 comuns             [Ver e instalar]     |
|  [Ver e instalar]                  |  |   /!\ Falta reiniciar para o núcleo novo      [Reiniciar]    |
|  /!\ Falta reiniciar               |  | Acesso                                                       |
|  [Reiniciar a máquina]             |  |   (v) ssh só por chave · root não entra                      |
| Acesso                             |  |   /!\ Firewall desligado                        [Revisar]    |
|  (v) ssh só por chave              |  |   2 chaves autorizadas                                  >    |
|  (v) root não entra por ssh        |  | Proteção                                                     |
|  /!\ Firewall desligado [Revisar]  |  |   /!\ Sem swap                              [Configurar]     |
|  2 chaves autorizadas         >    |  |   (v) Cópia de segurança hoje, 03:00                    >    |
| Proteção                           |  +--------------------------------------------------------------+
|  /!\ Sem swap      [Configurar]    |  | Painel     Sessões     (+) Nova     Projetos     Máquinas    |
|  (v) Cópia de segurança hoje       |  +--------------------------------------------------------------+
+------------------------------------+
| Painel Sessões (+) Projetos Máq.   |
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| [</> vps-dev v]  devops@203.0.113.10 [c]                                                             |
| [Visão geral | Ferramentas | Segurança | Rede | Ajustes]                    Conferido há 12 min [r]  |
+------------------------------------------------------------------------------------------------------+
| /!\ 2 de 7 itens pedem atenção                                                                       |
+------------------------------------------------------------------------------------------------------+
| Atualizações                                     | Acesso                                            |
|   2 de segurança, 14 comuns   [Ver e instalar]   |   (v) ssh só por chave                            |
|   /!\ Falta reiniciar              [Reiniciar]   |   (v) root não entra por ssh                      |
|   Automáticas: só segurança            [Mudar]   |   /!\ Firewall desligado               [Revisar]  |
|                                                  |   2 chaves autorizadas                         >  |
| Proteção                                         | Portas abertas para a internet 3                  |
|   /!\ Sem swap                    [Configurar]   |   22 ssh · 80 e 443 Caddy                      >  |
|   (v) Cópia de segurança hoje, 03:00         >   |                                                   |
+------------------------------------------------------------------------------------------------------+
~~~

Uma lista de conferência, não uma nota de 0 a 100. Cada item tem estado, uma frase e, no máximo, um botão. Itens: atualizações, reinício pendente, ssh por senha, root por ssh, firewall, portas abertas, swap, cópia de segurança. O que não deu para conferir fica "não conferido", com o motivo, e não conta como certo.

**Rede:** túneis, domínios do Caddy, DNS (`DnsSection`), portas. **Ajustes:** nome (até 20 caracteres), papel, endereço que aparece no selo (a máquina tem vários; dá para corrigir à mão), limites de aviso, pastas de projeto, atualizar o OTG, remover.

### 6.7 Ferramentas

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| [</> vps-dev v]           [Q] [AS] |  | [</> vps-dev v]                                     [Q] [AS] |
| [Visão geral|Ferram.|Segurança|>]  |  | [Visão geral | Ferramentas | Segurança | Rede | Ajustes]     |
| [Buscar ferramenta              ]  |  | [Buscar ferramenta       ]                  [Atualizar 3]    |
+------------------------------------+  +--------------------------------------------------------------+
| Agentes                            |  | Agentes                                                      |
| [Cl] Claude Code   2.1.300    [v]  |  | [Cl] Claude Code    2.1.300   conectado               [...]  |
|      conectado como ana@exemplo…   |  | [Cx] Codex          0.140.0   /!\ falta entrar    [Conectar] |
| [Cx] Codex         0.140.0    [v]  |  | [Ag] Antigravity    -         não instalado       [Instalar] |
|      /!\ falta entrar  [Conectar]  |  | Código                                                       |
| [Ag] Antigravity                   |  | [Gh] GitHub         2.86      conectado               [...]  |
|      não instalado     [Instalar]  |  | [Dk] Docker         29.1      4 contêineres           [...]  |
| Código                             |  | Linguagens                                                   |
| [Gh] GitHub  conectado        [v]  |  | [Jv] Java           25, 21    2 projetos  [+ Versão]  [...]  |
| [Gt] Git     2.51             [v]  |  +--------------------------------------------------------------+
| Linguagens                         |  | Painel     Sessões     (+) Nova     Projetos     Máquinas    |
| [Jv] Java    25, 21           [v]  |  +--------------------------------------------------------------+
|      usado por 2 projetos          |
+------------------------------------+
| Painel Sessões (+) Projetos Máq.   |
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| [</> vps-dev v]  devops@203.0.113.10 [c]             [Buscar ferramenta        ]       [Atualizar 3] |
| [Visão geral | Ferramentas | Segurança | Rede | Ajustes]                                             |
+------------------------------------------------------------------------------------------------------+
| Ferramenta            Aqui      Nova      Situação             Outras máquinas                       |
| Agentes                                                                                              |
| [Cl] Claude Code      2.1.300   2.1.310   conectado            vps-deploy: 2.1.300       [Atualizar] |
| [Cx] Codex            0.140.0   -         /!\ falta entrar     vps-deploy: não tem       [Conectar]  |
| [Ag] Antigravity      -         1.9.2     não instalado        vps-deploy: não tem       [Instalar]  |
| Código                                                                                               |
| [Gh] GitHub           2.86      -         conectado            vps-deploy: falta entrar  [...]       |
| [Dk] Docker           29.1      -         4 contêineres        vps-deploy: 29.1          [...]       |
| Linguagens                                                                                           |
| [Jv] Java             25, 21    25.0.3    2 projetos           vps-deploy: 25            [+ Versão]  |
| [Nd] Node             24.3      24.6      5 projetos           vps-deploy: 24.3          [+ Versão]  |
+------------------------------------------------------------------------------------------------------+
~~~

Grupos: **Agentes** (Claude Code, Codex, Antigravity), **Código** (GitHub, Git, Docker), **Linguagens** (Java, Node, Go, Python, Rust, Bun, PHP…), **Bancos**. Só aparece o que está instalado, os três agentes e o que algum projeto da máquina pede e falta.

Toque na linha abre `lado=ferramenta:…`:

| Situação | Painel lateral | Ação |
|---|---|---|
| Não instalado | o que é, tamanho, de onde vem | **Instalar** |
| Falta entrar | as formas de entrar: conta (código e link, para copiar ou abrir) ou chave de API | **Conectar** |
| Conectado | conta, versão, uso do plano quando o agente informa, projetos que usam | Trocar conta, Sair |
| Há versão nova | de qual para qual, notas | **Atualizar** |
| Linguagem | versões instaladas, a padrão, **quais projetos usam cada uma** | + Versão, Tornar padrão, Remover |

- Chave de API: campo de senha, "Salva nesta máquina. Não dá para ver de novo depois." Depois de salva, mostra só "Chave salva em 26/12".
- **Remover** uma versão usada por projeto lista os projetos e pede o nome digitado.
- Conectar serve para um agente em uma máquina. "Conectar também em vps-deploy" aparece ao terminar.
- Quem já usa SDKMAN ou nvm vê a origem ("por SDKMAN") e continua com ele.
- **Atualizar 3** abre a lista marcada; a pessoa desmarca o que não quer.

### 6.8 Terminal

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| [<] vps-dev      [Terminal 2 de 5] |  | [<] vps-dev  devops@203.0.113.10 [c]   [Terminal 2 de 5] [+] |
|     devops@203.0.113.10 [c]        |  +--------------------------------------------------------------+
+------------------------------------+  | bash · lojamodelo             | logs · api                   |
| devops@vps-dev:~/dev/lojamodelo$   |  | $ bun test                    | GET /precos 200 12 ms        |
| bun test                           |  |   142 pass                    | GET /precos 200 9 ms         |
|   142 pass                         |  |   0 fail                      |                              |
|   0 fail                           |  | $                             |                              |
| devops@vps-dev:~/dev/lojamodelo$   |  |                               |                              |
|                                    |  |                               |                              |
|                                    |  |                               |                              |
|                                    |  +--------------------------------------------------------------+
|                                    |  | [Esc][Tab][Ctrl][Alt][<][>][^][v][|][/][-][~] [Colar] [Aa] |
+------------------------------------+  +--------------------------------------------------------------+
| [Esc][Tab][Ctrl][Alt][<][>][^][v]  |
| [|][/][-][~]   [Colar] [Aa]        |
| (teclado do aparelho)              |
+------------------------------------+
~~~

1440 px (tela toda; a barra lateral recolhe):

~~~
+------------------------------------------------------------------------------------------------------+
| [<] </> vps-dev v  devops@203.0.113.10 [c]                   [Dividir ||] [Dividir =] [Buscar] [...] |
| [ LojaModelo x | Servidor x | + Área ]                                                               |
+------------------------------------------------------------------------------------------------------+
| [ bash x | bun dev x | + ]                  [||]  | [ logs x | + ]                             [||]  |
| devops@vps-dev:~/dev/lojamodelo$ bun test         | GET /precos 200 12 ms                            |
|   142 pass                                        | GET /precos 200 9 ms                             |
|   0 fail                                          |                                                  |
| devops@vps-dev:~/dev/lojamodelo$                  | -----------------------------------------------  |
|                                                   | [ psql x | htop x | + ]                    [||]  |
|                                                   | loja=# select count(*) from pedidos;             |
|                                                   |   1204                                           |
|                                                   | loja=#                                           |
|                                                   |                                                  |
+------------------------------------------------------------------------------------------------------+
~~~

**Dois níveis, sem mais:** **áreas** são as abas do topo (uma por assunto ou projeto). Dentro da área, um `dockview` com divisões, cada divisão com as suas abas. É a "aba dentro de aba" pedida; a pesquisa de bibliotecas sugeria um dockview dentro do outro, e aqui se troca por áreas nossas, porque só uma área fica montada e o celular lê o mesmo arranjo.

| Ação | Desktop | Celular |
|---|---|---|
| Novo terminal | `+` da divisão | `+` na lista |
| Dividir | botões **Dividir ao lado** e **Dividir abaixo**, ou arrastar a aba para a borda | girar o aparelho ou "Ver dois" na lista: até 2 |
| Trocar | clicar, ou `Alt+Shift+setas` | "Terminal 2 de 5" abre a lista por área |
| Tamanho da divisão | arrastar, ou "Aumentar" e "Diminuir" no menu | metade a metade |
| Renomear, fechar | menu da aba, duplo clique | menu na lista |
| Outra máquina | "Nova aba em…" lista as cadastradas, por ssh | igual |

- Aba de outra máquina mostra o nome dela e a borda superior na cor `--accent`; em máquina de Deploy, a aba leva `Rocket` e o nome sempre visível.
- **Barra de teclas** (toque): Esc, Tab, Ctrl e Alt que ficam presos até a próxima tecla, setas, `| / - ~`, Colar, tamanho da letra. Alvos de 44 px, rola de lado.
- Com o teclado aberto, só o terminal focado aparece.
- **Colar várias linhas** pede confirmação com o texto à vista: "Colar 6 linhas em vps-deploy?".
- O arranjo é guardado no host, por pessoa. Fechar a aba do navegador não encerra nada: "Seus terminais continuam abertos em vps-dev".
- Limite atingido: "12 terminais abertos. Feche um para abrir outro."
- Pede a senha ao abrir. Aviso 5 min antes de vencer: "O acesso ao terminal vence em 5 min" e **Renovar**.
- Fora do tamanho de toque, as abas do dockview têm 35 px; no toque precisam de 44 px por CSS nosso. O divisor precisa de papel e foco de teclado (falta de fábrica).

### 6.9 Área de trabalho

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| [<] vps-dev                  [...] |  | [<] vps-dev  devops@203.0.113.10 [c]           (o) conectada |
|     devops@203.0.113.10 [c]        |  +--------------------------------------------------------------+
+------------------------------------+  |                                                              |
|                                    |  |                                                              |
|                                    |  |             (área de trabalho remota)                        |
|     (área de trabalho remota,      |  |                                                              |
|      ajustada à largura;           |  |                                                              |
|      dois dedos dão zoom)          |  |                                                              |
|                                    |  |                                                              |
|                                    |  +--------------------------------------------------------------+
|                                    |  | [Teclado] [Botão direito] [Zoom 100%] [Ctrl+Alt+Del] [Sair]  |
+------------------------------------+  +--------------------------------------------------------------+
| [Teclado] [Direito] [Zoom] [Sair]  |
+------------------------------------+
~~~

1440 px (tela toda; a barra lateral recolhe):

~~~
+------------------------------------------------------------------------------------------------------+
| [<] </> vps-dev  devops@203.0.113.10 [c]   (o) conectada · 24 ms      [Ajustar v] [Tela cheia] [...] |
+------------------------------------------------------------------------------------------------------+
|                                                                                                      |
|                                                                                                      |
|                                                                                                      |
|                                 (área de trabalho remota)                                            |
|                                                                                                      |
|                                                                                                      |
|                                                                                                      |
|                                                                                                      |
| Só você está vendo. Encerra depois de 15 min sem uso.              Área de transferência: desligada  |
+------------------------------------------------------------------------------------------------------+
~~~

| Situação | Tela |
|---|---|
| Não instalada | `Empty` "vps-dev não tem área de trabalho": o que instala (XFCE e TigerVNC), quanto baixa, quanto usa de RAM, e **Instalar**. Sem swap, avisa antes |
| Desligada | "Desligada para poupar memória" e **Ligar** |
| Conectando | `Skeletons` e "Abrindo a área de trabalho…"; depois de 15 s, **Tentar de novo** e **Ver logs** |
| Conectada | barra fina no topo; no toque, barra embaixo |
| Outra pessoa conectada | "Bruno está usando agora. Assumir encerra a conexão dele." e **Assumir** |
| Caiu | última imagem escurecida, "A conexão caiu" e **Reconectar** |
| Sem uso | encerra em 15 min, com aviso 1 min antes |

Toque: um dedo move o ponteiro, toque clica, dois dedos rolam e dão zoom, **Direito** arma o próximo toque. **Área de transferência** começa desligada, com chave no menu e o aviso do que libera. Arquivo não passa por aqui: vai pelo compositor.

### 6.10 Adicionar e conectar máquina

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| [<] Adicionar máquina              |  | (página atrás do véu)     | [x] Adicionar máquina            |
+------------------------------------+  +--------------------------------------------------------------+
| 1 Onde                             |  |              | 1 Onde      [Por ssh | Copiar comando]        |
| [Por ssh | Copiar comando]         |  |              |   Instalar a partir de  [</> vps-dev v]       |
| Instalar a partir de               |  |              |   Endereço [203.0.113.20    ] Porta [22]      |
| [</> vps-dev v]                    |  |              |   Usuário  [deploy          ]                 |
| Endereço  [203.0.113.20        ]   |  |              |   [Testar conexão]                            |
| Usuário   [deploy              ]   |  |              | 2 O que é   [Desenvolvimento|Deploy|Outra]    |
| Porta     [22                  ]   |  |              |   Nome     [vps-deploy      ]                 |
| [Testar conexão]                   |  |              | 3 O que instalar                              |
| 2 O que é                          |  |              |   [x] OTG  [x] Claude Code  [ ] Codex         |
| [Desenvolvimento|Deploy|Outra]     |  |              |            [Ver o que será feito]             |
| Nome [vps-deploy               ]   |  +--------------------------------------------------------------+
| 3 O que instalar                   |
| [x] OTG   [x] Claude Code          |
| [ ] Codex [ ] Antigravity          |
+------------------------------------+
| [Ver o que será feito]             |
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| Painel                                                     | Adicionar máquina                   [x] |
| (a página continua visível e utilizável)                   | 1 Onde    [Por ssh | Copiar comando]    |
|                                                            |   A partir de  [</> vps-dev v]          |
|                                                            |   Endereço [203.0.113.20 ] Porta [22]   |
|                                                            |   Usuário  [deploy       ]              |
|                                                            |   [Testar conexão]                      |
|                                                            |   (v) Ubuntu 24.04, 8 núcleos, 32 GB    |
|                                                            |       impressão digital SHA256:3f…9a    |
|                                                            | 2 O que é [Desenv. | Deploy | Outra]    |
|                                                            |   Nome [vps-deploy       ]              |
|                                                            | 3 O que instalar                        |
|                                                            |   [x] OTG   [x] Claude Code             |
|                                                            |   [ ] Codex [ ] Antigravity             |
|                                                            | -----------------------------------     |
|                                                            |             [Ver o que será feito]      |
+------------------------------------------------------------------------------------------------------+
~~~

Painel lateral, três passos à vista, sem assistente de várias telas.

1. **Por ssh:** a partir de uma máquina já conectada, usando a chave que ela já tem. **Testar conexão** mostra o sistema achado e a impressão digital do servidor, que a pessoa confirma: "É a primeira conexão com esta máquina. Confira a impressão digital." O OTG nunca pede nem guarda a senha do ssh.
2. **Copiar comando:** o comando com versão fixa e código que vence em 10 min; a tela espera e avança sozinha: "Esperando vps-deploy…".
3. **Ver o que será feito** lista cada passo (usuário que será criado, pacotes, serviço, portas) antes de **Instalar**. Depois vira `lado=tarefa:id`.

Sistema sem suporte: "Ainda não instalamos em FreeBSD 14. Dá para acompanhar por ssh, sem medidas nem sessões." com **Só terminal**. Papel Deploy explica: "O OTG roda com usuário próprio, sem mexer no que está no ar".

**Permissões do OTG nesta máquina**, no passo 3, duas chaves desligadas, cada uma com a lista do que libera: **Ver contêineres, sites e logs** ("Sem isto, o que está no ar pode não aparecer") e **Mudar a máquina** (atualizações, swap, firewall, reinício). No comando copiado, o instalador faz as mesmas duas perguntas. Usuário próprio e essas permissões precisam que a conta do ssh vire root; quando ela não vira, ficam desligadas com o motivo.

### 6.11 Ajustes, usuários e grupos

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| [<] Usuários e grupos              |  | Ajustes · Usuários e grupos                         [Q] [AS] |
| [ Pessoas 5 | Grupos 2 ]  [Buscar] |  | [ Pessoas 5 | Grupos 2 ]  [Buscar            ]  [+ Convidar] |
+------------------------------------+  +--------------------------------------------------------------+
| [AS] Ana Souza            você     |  | [AS] Ana Souza          Administrador   3 máquinas      você |
|      Administrador · 3 máquinas    |  | [BL] Bruno Lima         Desenvolvedor   vps-dev          [>] |
| [BL] Bruno Lima                    |  | [CR] Carla Reis         Qualidade       2 projetos       [>] |
|      Desenvolvedor · vps-dev       |  |      convite enviado, vence em 2 dias                        |
| [CR] Carla Reis        convidada   |  +--------------------------------------------------------------+
|      Qualidade · 2 projetos        |  | Painel     Sessões     (+) Nova     Projetos     Máquinas    |
+------------------------------------+  +--------------------------------------------------------------+
| [+ Convidar pessoa]                |
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| Ajustes            | Usuários e grupos          [+ Convidar] | Bruno Lima                        [x] |
|                    | [ Pessoas 5 | Grupos 2 ] [Buscar      ] | Papel     [Desenvolvedor v]           |
| Este aparelho      |                                         | Grupos    [Time loja x] [+]           |
| Minha conta        | [AS] Ana Souza           Administrador  | Máquinas  [x] vps-dev  [ ] vps-deploy |
| Voz e avisos       |      3 máquinas                   você  | Projetos  [Todos do grupo v]          |
| GitHub e DNS       | [BL] Bruno Lima          Desenvolvedor  | Pastas    ~/dev/loja                  |
| Usuários e grupos  |      vps-dev                            | Extras    [ ] Terminal                |
| Registro           | [CR] Carla Reis              Qualidade  |           [ ] Área de trabalho        |
| Sobre              |      convite vence em 2 dias            | Usuário Linux em vps-dev  [bruno v]   |
|                    |                                         | [Remover]            [Salvar]         |
+------------------------------------------------------------------------------------------------------+
~~~

| Seção | Conteúdo |
|---|---|
| Este aparelho | tema, idioma, tamanho da letra do terminal, ocultar endereços, avisos |
| Minha conta | nome, idioma, senha, código de verificação (ligar com QR, códigos de reserva, desligar), aparelhos e sessões abertas com **Encerrar** |
| Voz e avisos, GitHub e DNS | as seções de hoje |
| Usuários e grupos | só com `users.manage` |
| Registro | auditoria: quem, de onde, quando, o quê, resultado; filtro por pessoa, máquina e resultado |
| Sobre | versão, licenças, créditos das marcas |

No celular, Ajustes é uma lista e cada seção abre inteira; no desktop, a lista fica à esquerda.

- **Convidar:** nome, e-mail, papel, grupos. Gera um link de uso único que vence em 3 dias, para copiar e mandar por onde quiser.
- **Grupo** junta pessoas, máquinas, projetos e pastas. A pessoa soma o que os grupos dão; o painel mostra "De onde vem: Time loja".
- **Aviso fixo no formulário:** "Papel não separa arquivos. Quem usa o mesmo usuário Linux lê tudo que ele lê. Para separar, dê um usuário próprio em cada máquina."
- Sessões têm dono. Administrador vê todas as de projeto, com filtro **Pessoa** e avatar na linha do contexto. Os outros veem as dos projetos que alcançam. **Conversa geral só aparece para quem abriu**, nem para outro administrador.
- **Aparelho esperando aprovação:** com mais de uma conta ativa, o aparelho pareado por código fica em "Esperando você", nos aparelhos da máquina, com **Aprovar** e **Remover**. O administrador recebe um aviso que leva até lá.
- Ninguém muda o próprio papel; o último administrador não pode ser removido: o botão fica desligado com esse motivo.
- **Trocar de usuário** encerra a sessão atual e volta para Entrar.

### 6.12 Entrar e primeira conta

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
|                                    |  |                                                              |
|           Project OTG              |  |                      Project OTG                             |
|                                    |  |           Entrar                                             |
| Entrar                             |  |           E-mail  [                              ]           |
| E-mail  [                      ]   |  |           Senha   [                              ]           |
| Senha   [                      ]   |  |           Código  [      ]                                   |
| Código  [      ]                   |  |           [Entrar]                    Português v            |
| [Entrar]                           |  +--------------------------------------------------------------+
|                                    |
| Português v                        |
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
|                                          Project OTG                                                 |
|                           Entrar                                                                     |
|                           E-mail  [                              ]                                   |
|                           Senha   [                              ]                                   |
|                           Código  [      ]                                                           |
|                           [Entrar]                    Português v                                    |
+------------------------------------------------------------------------------------------------------+
~~~

O idioma troca antes de entrar. **Código** só aparece quando a conta pede: a senha confere e o servidor responde que falta. Ali vale também um código de reserva. Enquanto não houver contas, só o campo Senha. Primeira vez: "Crie a conta do administrador", com nome, e-mail, senha (medidor e recusa de senha fraca) e, na sequência, o código de verificação: QR para o aplicativo autenticador, a chave escrita com copiar, um código para confirmar e os códigos de reserva para baixar. Erro único para e-mail ou senha errados: "E-mail ou senha não conferem". Convite vencido: "Este convite venceu. Peça outro a quem convidou."

### Vez e recursos (`?lado=recursos:<máquina>`)

- Um painel só, aberto do medidor em Sessões, da Sala, do Painel e do aviso na conversa. Mostra as medidas com os dois pontos (segurar e pausar), a ordem de quem trabalha e espera, as prioridades dos projetos e, fechados, os limites.
- **Prioridade normal não aparece** nos cartões: só o que foge dela, com ícone e nome. A faixa da máquina só existe quando ela está apertada ou alguém espera.
- Conversa pausada não é falha nem fila parada: diz o motivo e se volta sozinha, com **Continuar agora** à mão.

## 7. Histórico no painel lateral

360 px e 768 px:

~~~
+------------------------------------+  +--------------------------------------------------------------+
| [<] Memória RAM                    |  | (página atrás do véu)     | [x] Memória RAM                  |
|     </> vps-dev                    |  +--------------------------------------------------------------+
|         devops@203.0.113.10 [c]    |  |              | </> vps-dev  devops@203.0.113.10 [c]          |
| [1 h|24 h|7 dias|30 dias|1 ano]    |  |              | [1 h | 24 h | 7 dias | 30 dias | 1 ano]       |
| Agora    Média    Pico, 17:20      |  |              | Agora 16,1   Média 14,8   Pico 27,9 às 17:20  |
| 16,1 GB  14,8 GB  27,9 GB          |  |              |   32 |          /\                            |
|   32 |        /\                   |  |              |   16 |--/\-----/  \---/--                     |
|   16 |--/\---/  \--/--             |  |              |    0 +---------------------                   |
|    0 +----------------             |  |              | Quem usa agora                                |
|      21:00   03:00   15:00         |  |              | [Cl] Claude, 2 sessões           4,1 GB       |
| Quem usa agora                     |  |              | [Qk] API de preços               2,2 GB       |
| [Cl] Claude, 2 sessões  4,1 GB     |  |              | [Ver em tabela]       [Perguntar a uma IA]    |
| [Qk] API de preços      2,2 GB     |  +--------------------------------------------------------------+
| /!\ Sem swap       [Configurar]    |
+------------------------------------+
| [Ver em tabela] [Perguntar a IA]   |
+------------------------------------+
~~~

1440 px (sem a barra lateral de 272 px):

~~~
+------------------------------------------------------------------------------------------------------+
| Painel                                                     | Memória RAM                         [x] |
| (blocos em uma coluna, com abas de máquina;                | </> vps-dev  devops@203.0.113.10 [c]    |
| a medida aberta fica marcada)                              | [1 h | 24 h | 7 dias | 30 dias | 1 ano] |
|                                                            | Agora 16,1  Média 14,8  Pico 27,9       |
|                                                            |   32 |          /\                      |
|                                                            |   16 |--/\-----/  \---/--               |
|                                                            |    0 +---------------------             |
|                                                            | Quem usa agora                          |
|                                                            | [Cl] Claude, 2 sessões      4,1 GB      |
|                                                            | [Qk] API de preços          2,2 GB      |
|                                                            | /!\ Sem swap          [Configurar]      |
|                                                            | [Ver em tabela]  [Perguntar a uma IA]   |
+------------------------------------------------------------------------------------------------------+
~~~

- **Uma linha por gráfico**, 2 px, com área clara embaixo; sem dois eixos. Rede tem duas linhas (recebendo e enviando) com nome na ponta. Média em linha cheia, pico do intervalo em faixa mais clara.
- Eixo começa em zero e vai até o limite da máquina. Sem dado, a linha **quebra**; não liga os pontos nem desce a zero.
- Ponteiro ou dedo mostra hora, valor e pico; setas do teclado andam de ponto em ponto. **Ver em tabela** troca o gráfico por `<table>`.
- Marcas no tempo **só do que o OTG executou**: "Reinício do Postgres", "Swap criado".
- Em `lado=projeto`, a aba Histórico usa o mesmo gráfico para CPU, RAM, disco e rede do projeto, em 1 h, 24 h, 7 dias e 30 dias: por projeto não se guarda 1 ano.
- O que está fora do alcance de quem olha vira uma linha "Outros", sem nome.
- **Quem usa agora** é o que transforma número em decisão: até 5, por projeto ou agente, com o menu da linha.
- Guarda 24 h em minutos, 7 dias em 10 min, 30 dias em horas, 1 ano em 6 h. Antes disso: "Medindo desde 26/12".
- uPlot só é baixado ao abrir um histórico. No cartão, SVG próprio.

## 8. Papéis na interface

Quem decide é o servidor, a cada pedido ([arquitetura.md](arquitetura.md), seção 4). A tela só reflete.

| O que aparece | Administrador | Desenvolvedor | Qualidade | Suporte | Vendas |
|---|---|---|---|---|---|
| Itens do menu | todos | todos | Painel, Sessões, Kanban, Projetos | Painel, Sessões, Kanban | Painel, Kanban |
| Usuário e IP no selo | sim | nas suas máquinas | só o nome | só o nome | só o nome |
| Medidas da máquina | sim | nas suas máquinas | não | não | não |
| O que está no ar, com URL | sim | sim | sim | sim | sim |
| Ler conversas de projeto | todas | dos seus projetos | dos seus projetos | dos seus projetos | não |
| Pedir, responder permissão | sim | nos seus projetos | não | não | não |
| Conversa geral | as suas | as suas, por concessão | não | não | não |
| Rodar testes, comentar em card | sim | sim | sim | comentar | comentar |
| Botão **Nova** | tudo | sessão, card | card | card | pedido (vira card em Ideias) |
| Terminal, área de trabalho | sim | por concessão | não | não | não |
| Reiniciar, instalar, atualizar | sim | por concessão | não | não | não |
| Usuários, registro | sim | não | não | não | não |

| Código | pt-BR | es | en | fr |
|---|---|---|---|---|
| `admin` | Administrador | Administrador | Admin | Administrateur |
| `dev` | Desenvolvedor | Desarrollador | Developer | Développeur |
| `qa` | Qualidade | Calidad | QA | Qualité |
| `support` | Suporte | Soporte | Support | Support |
| `sales` | Vendas | Ventas | Sales | Ventes |

**Esconder ou desligar:** esconda o que o papel nunca terá (o menu Máquinas para Vendas). Desligue, com o motivo na dica e no leitor de tela, o que depende de concessão, de conexão ou de instalação: "Peça a um administrador para liberar o terminal". Bloco de máquina sem permissão mostra só o que está no ar.

O Painel de cada papel é o mesmo componente com menos blocos. Vendas vê "No ar" e "Seus pedidos"; Suporte e Qualidade veem também "Rodando agora" dos seus projetos.

## 9. Confirmação de ações perigosas

| Nível | Quando | O que pede |
|---|---|---|
| 0 | copiar, abrir, ver logs, expandir; arquivar e esconder aviso (com **Desfazer**) | nada |
| 1 | parar sessão, Parada geral | diálogo com verbo, alvo e origem |
| 2 | iniciar, reiniciar ou parar serviço ou contêiner; instalar, atualizar, conectar agente, criar swap, mudar ajuste da máquina | prévia do que muda, e a senha se a última confirmação passou de 5 min |
| 3 | remover versão em uso; firewall; ssh; reiniciar a máquina; criar usuário Linux; remover pessoa ou máquina | tudo do nível 2 e **digitar o nome do alvo** |

~~~
+------------------------------------------------+
| Reiniciar vps-deploy?                          |
| /^ vps-deploy  deploy@203.0.113.20             |
|                                                |
| 6 projetos saem do ar por cerca de 1 min.      |
| 1 sessão está rodando e vai parar:             |
|   [Cl] Migrar o cadastro de lojas              |
|                                                |
| Digite vps-deploy para confirmar               |
| [                                            ] |
|                        [Cancelar] [Reiniciar]  |
+------------------------------------------------+
~~~

- O botão repete o verbo, nunca "OK" ou "Sim". O foco começa em **Cancelar** no nível 1 e no campo no nível 3.
- Sempre diz **onde** e **quantas sessões param**. "Esperar terminarem" aparece quando há sessão rodando.
- O tempo fora do ar só aparece se já foi medido naquela máquina; senão, "ficam fora do ar até ela voltar".
- **Firewall:** a prévia lista toda porta que hoje responde de fora, com o processo e uma chave para manter aberta; a do ssh vem marcada e travada. As que o **Docker** publica ficam em um grupo próprio, sem chave: "O Docker abre estas por fora do firewall. Elas continuam abertas."
- **Firewall e ssh** entram com volta automática: "Você ainda está conectado? Desfazendo em 58 s" com **Manter** e **Desfazer agora**. Fechar a tela desfaz.
- Dá para desfazer (arquivar, esconder aviso): sem diálogo, com aviso "Arquivada" e **Desfazer** por 8 s.
- O diálogo de senha é o mesmo que já existe (`F/auth/elevate.ts`). O prazo de 5 min vale para toda ação na máquina; o do terminal continua em 1 h, com teto.
- **Máquina travada** (`remote` no `host.json`): o botão fica desligado com "Travado nesta máquina. Só se libera no terminal dela", também para administrador.
- Agente pedindo ação perigosa continua no fluxo de permissão, com a origem à vista.

## 10. Estados

| Estado | Bloco de máquina | Listas | Painel lateral | Texto |
|---|---|---|---|---|
| Carregando | cabeçalho real se já conhecido; esqueleto nas medidas e em 2 linhas | 3 esqueletos na altura real | título real, esqueleto no corpo | nenhum; `aria-busy` |
| Vazio | uma linha cinza por lista | `Empty` com uma ação | idem | "Nenhuma sessão rodando aqui." |
| Erro | mantém o último valor e avisa | faixa no topo da lista | mensagem e botão | "Não deu para ler os contêineres." **Tentar de novo** |
| Sem permissão | nome e o que está no ar | item não aparece | "Seu perfil não abre isto" | **Pedir acesso** avisa os administradores |
| Sem conexão | medidas saem; uma linha com os últimos valores e a hora | itens em cinza, copiar funciona | leitura, ações desligadas | "sem conexão desde 18:42" **Como reconectar** |
| Sem OTG | só cabeçalho e convite | não aparece | `nova-maquina` | **Instalar por vps-dev** · **Copiar o comando** |
| OTG antigo | bloco sem medidas | funcionam | `ferramenta:pc/otg` | "Atualize o OTG para ver o uso" **Atualizar** |
| Sistema que não informa | a medida mostra "–" e "não informado" | funcionam | "O Android não deixa ler a carga" | |
| Sistema sem suporte | cabeçalho, Terminal | não aparece | o que funciona e o que não | "Só terminal nesta máquina" |
| Sem Docker | nada; não é erro | só serviços e processos | Ferramentas oferece instalar | |
| Sem acesso ao Docker | aviso na lista | não aparece | como liberar a leitura, com o comando para copiar | "O OTG não pode ver os contêineres" |
| Só leitura | igual | cadeado na linha: vê e lê logs, não reinicia | como liberar o resto | "O OTG só pode ver nesta máquina" |
| Tarefa em andamento | anel no botão | linha em "Em andamento" | passos ao vivo | "Instalando Codex… 40 s" |

Regras: esqueleto só depois de 300 ms; erro em uma parte não derruba o bloco; valor velho sempre com a hora; nenhum estado muda a altura do cabeçalho.

## 11. Idiomas e textos

- Automático pelo navegador; troca no menu da conta e em Entrar, sem recarregar. Cada idioma com o próprio nome: Português, Español, English, Français. Vale por pessoa e segue para os avisos.
- O texto em português é a chave ([pesquisa-libs.md](pesquisa-libs.md), seção 12). Texto de agente, título de sessão, log e comando não se traduzem.
- Espanhol e francês crescem: nada de largura fixa em botão; testar em 360 px. `<html lang>` muda junto.
- Números, datas e bytes por `Intl`: "5,2" em pt-BR, es e fr; "5.2" em en. GB na base que o sistema mostra, a mesma em toda a tela.

**Voz:** frase curta, sentence case, verbo no botão, sem exclamação. Diz o que houve e o que fazer: "Disco em 88%. Dá para liberar 30 GB de imagens e cache." Palavras fixas: **máquina** (nunca PC, servidor ou host), **sessão** (trabalho de um agente), **conversa geral** (nunca "pedido"), **no ar** (publicado), **contêiner**, **atrasada** (dependência), **entrar** (login). "Terminal", "Kanban", "swap" e "firewall" ficam.

## 12. Toques por tarefa

A partir do Painel, no celular, com a última máquina já aberta. Senha não conta.

| Tarefa | Caminho | Toques |
|---|---|---|
| Responder permissão | Permitir no cartão | 1 |
| Ver carga, RAM, swap e disco | nada, com rolagem curta | 0 |
| Ver a outra máquina | aba | 1 |
| Copiar usuário@IP | o selo | 1 |
| Copiar ou abrir a URL do que está no ar | aba, URL ou Abrir | 2 |
| Ver CPU, RAM, disco, versões e contêineres de um projeto | aba, abrir a linha | 2 |
| Logs de um projeto; reiniciar | + Logs; + Reiniciar e confirmar | 3; 4 e senha |
| Abrir sessão que roda | o cartão | 1 |
| Nova sessão naquela máquina, no último projeto | Sessão, enviar | 2 e texto |
| Conversa geral | tocar no campo, enviar | 2 e texto |
| Anexar foto | clipe, Foto ou vídeo | 2 |
| Histórico de uma medida | a medida | 1 |
| Terminal | Terminal | 1 e senha |
| Dividir o terminal no desktop | Dividir ao lado | 1 |
| Área de trabalho já instalada | Área de trabalho no bloco | 1 e senha |
| Instalar ou conectar um agente | Máquinas, Ferramentas, Instalar | 3 e senha |
| Ver e instalar correções | Ver, Instalar | 2 e senha |
| Kanban | Sessões, Quadro | 2; depois 1 |
| Trocar idioma | conta, Idioma, escolher | 3 |
| Convidar pessoa | conta, Ajustes, Usuários, Convidar | 4 |
| Parada geral | conta, Parada geral, confirmar | 3 |

## 13. Dados que a tela precisa

Os tipos estão em [shared/contract.ts](../../shared/contract.ts), que o console lê por `@/lib/contract`. O que cada parte consome:

| Parte da tela | Tipos | De onde vem |
|---|---|---|
| Selo de origem, abas e seletor de máquina | `Machine` | `GET machines`; também com a máquina fora do ar |
| Medida e bloco | `Metrics`, `MachineInfo.limits`, `MachineAlert` | `GET machine` e o evento `machine.live` |
| Histórico e "Quem usa agora" | `History`, `HISTORY`, `Consumer` | `GET machine/history`, `machine/consumers` |
| No ar e rodando, logs | `Unit`, `LogPage` | `GET machine/units`, `machine/logs` |
| Projeto | `ProjectInfo`, `ProjectDetail`, `ProjectUsage` | `GET projects`, `projects/:id` |
| Ferramentas, segurança, espaço | `Tool`, `SecurityCheck`, `PublicPort`, `SpaceItem` | `GET tools`, `machine/security`, `machine/space` |
| Confirmação e tarefa | `OPERATIONS`, `Plan`, `Task` | `POST ops`, `tasks` |
| Pessoas e registro | `User`, `Group`, `Grant`, `Me`, `AuditEntry` | rotas do relay |

- Medida que falta é `{ unknown, why }`, nunca zero (`Known<T>`).
- A sessão ganha `kind: 'project' | 'general'` e `owner`. Cada sessão, card e pedido traz a máquina; a origem é resolvida na tela por `Machine`, sem repetir usuário e IP em cada item.
- Com a máquina fora do ar, o relay responde com o último `Machine` e as últimas medidas.
- O que mostrar ou desligar sai de `Machine.can`, `Me.can` e `MachineInfo.features`, nunca do nome do papel ou do sistema.
- Texto do servidor chega como `Text`: português com `params`, para traduzir.

## 14. Pronto quando

Conferido em 28/12/2026, no código da 0.4.0. Cada item diz o teste que falha sem ele.

1. **Feito.** Em 390 px, com 9 pedidos abertos, o primeiro pedido mostra a máquina e o bloco da máquina começa na primeira tela. `webapp/e2e/painel.spec.ts`, "em 390 px, com 9 pedidos abertos".
2. **Feito.** Nenhum cartão aparece sem a máquina; com permissão, nenhum sem usuário e IP. `webapp/src/components/Origin.test.tsx` monta cada tipo de cartão e procura o selo; um tipo novo entra na lista dele.
3. **Feito.** `measure.ts` sem achados em 360, 390, 768, 1280 e 1440 px, claro e escuro, em todas as telas da seção 6, nos quatro idiomas para Painel e menu. `webapp/e2e/a11y.spec.ts` mede todas, e também em 1024 e 1920 px; o que tem muitas situações é medido de novo no arquivo dele (`painel`, `casca`, `maquina`, `projetos`, `ferramentas`, `energia`, `nuvem`, `dev`, `financeiro`).
4. **Feito.** Alvos de 44 px no toque; ordem de Tab igual à visual; todo painel fecha com Esc e devolve o foco. `a11y.spec.ts` percorre cada tela pelo teclado, na largura do celular e na do computador; `webapp/src/app.test.tsx`, "painel lateral", e `webapp/e2e/casca.spec.ts` conferem o Esc e para onde o foco volta.
5. **Feito.** Cada rota da 5.4 abre o destino certo, inclusive as antigas. `webapp/src/app.test.tsx`, "endereços".
6. **Feito.** Cada linha da seção 10 tem teste de tela, no bloco da máquina: `webapp/src/features/machines/machines.test.tsx`. Nas outras colunas, só parte: `app.test.tsx` abre painéis laterais sem conexão e com OTG antigo, e `tools.test.tsx` e `security.test.tsx` conferem o "Pedir acesso". **Pendente:** um teste para cada casa da tabela; nem toda lista e todo painel foi montado nos treze estados.
7. **Feito.** Nenhum texto fora do i18n: `webapp/src/lib/i18n.test.ts`, e `servidor.test.ts` para as frases que vêm do servidor. Nenhuma cor fora dos tokens, a não ser nas marcas: `webapp/src/lib/tones.test.ts`, que lista as exceções com o motivo.

**Pendente, porque depende de gente ou de aparelho:** uso com leitor de tela de verdade, com um celular na mão, e revisão dos textos por quem fala espanhol, inglês e francês.

**Teclado:** `Ctrl K` busca · `N` nova · `/` foca o compositor do Painel · `?` lista os atalhos. Letras sozinhas não valem dentro de campo ou terminal e podem ser desligadas.

**Leitor de tela:** o bloco é `<section>` com o nome da máquina; medidas não anunciam mudança; só pedido novo e fim de tarefa usam `role="status"`. **Diferente na 0.4.0:** o bloco é `<article>`, também com o nome da máquina; pedido novo e fim de tarefa são ditos pelo aviso que aparece na tela, e `role="status"` ficou também nas linhas que mudam por causa do que a pessoa fez (copiado, resultado de busca, passo da tarefa) e nas de conexão.

**Ordem de construção:** 1) `brands.ts`, `Brand`, `Origin` e dados da máquina, em todos os cartões atuais; 2) menu, rotas e i18n; 3) Painel com bloco, medida e painel lateral; 4) conversa geral e destino do compositor; 5) projeto, ferramentas e segurança; 6) usuários e papéis; 7) terminal; 8) área de trabalho. O item 1 vale sozinho.

**Android e relógio:** o app Android abre este console, então herda tudo. As telas nativas de aviso e o relógio mostram só o nome da máquina.

## 15. Decidido

Pelo coordenador, em 26/12/2026. O dono ainda pode trocar qualquer uma.

| Pergunta | Decisão | Alternativa |
|---|---|---|
| Nome da tela inicial | Painel | Início, Agora |
| Kanban fora da barra do celular | sim, em Sessões, Lista ou Quadro | trocar por Projetos |
| Quem vê usuário e IP | quem tem `machines.view`, em todo cartão; os outros, só o nome da máquina | liberar por papel |
| Logos de marca | os reais, com o ajuste `neutral` à mão | Lucide em tudo |

**Fora da v3:** passkey, transferência de arquivo na área de trabalho, exportar o registro, reordenar blocos do Painel, atalhos de duas teclas, marca de deploy que o OTG não executou, apagar volume e apagar projeto do disco.

## 16. Protótipo

O Painel foi montado com os componentes reais do console e dados inventados, só para conferir medidas e quebras; as conclusões estão nas seções 1, 3 e 4. Ele não faz parte do produto nem do repositório.
