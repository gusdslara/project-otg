# Project OTG

Encontre, inicie e controle sessões de **Claude Code, Codex e Google Antigravity que executam no seu PC**, de casa ou do trabalho. Android e Wear OS oferecem as mesmas ações principais por botão ou comando de voz em português. O console web complementar pode ser aberto no endereço do host ou da VPS.

## Instalar e adicionar um novo host (Linux, Trabalho ou Termux no Android)

### Forma rápida (1 comando)

Com o host já cadastrado no `relay.json` da VPS (ou gerando um token novo automaticamente), rode na máquina ou no Termux:

```bash
curl -fsSL https://projetos.gustavolara.pro/install.sh | bash -s -- \
  --id trabalho \
  --name "PC Trabalho" \
  --token "SEU_TOKEN_AQUI"
```

- **Termux (Android)** — mesmo sem Claude Code, funciona direto com **Antigravity (`agy`)** sem precisar instalar `@anthropic-ai/claude-agent-sdk`:
  ```bash
  curl -fsSL https://projetos.gustavolara.pro/install.sh | bash -s -- \
    --id termux \
    --name "Celular (Termux)" \
    --token "SEU_TOKEN_AQUI"
  ```
  O instalador detecta o Termux, instala `git` e `nodejs` se faltarem, pula o SDK opcional do Claude, cria `~/.config/project-otg/host.json` (`chmod 600`) e registra o comando `otg-host` (`start | stop | restart | status | logs`), além de integrar com `termux-services` (`sv`) ou `~/.termux/boot` quando presentes.
- **Linux (systemd)** — cria e ativa `~/.config/systemd/user/otg-host.service` automaticamente com o `PATH` real das CLIs encontradas.
- Para escolher pastas específicas, passe `--dir ~/caminho/do/projeto` (pode repetir). Se omitir `--token`, o assistente gera um novo e imprime o hash para colar em `hosts` no `relay.json`.
- **Rodar de novo é seguro**: o token e os projetos já configurados são mantidos, `--dir` só soma pastas e a versão anterior fica em `host.json.bak`. Se o `host.json` estiver ilegível, o assistente usa essa cópia ou para sem alterar nada. `--prune` tira da lista os projetos cuja pasta não existe mais.

### Forma manual

1. No segundo PC, faça o clone ou atualize a branch `main` e execute `bun install --production` com Node.js 24 ou superior (em máquinas só com `agy`/`codex` esse passo é opcional; sem Bun, use `npm install --omit=dev --no-package-lock`).
2. Copie por um canal privado o arquivo de credencial preparado para esse PC. Para o cadastro `casa`, o arquivo deve ter `id` igual a `casa` e o token correspondente ao hash da VPS. No Linux, salve-o em `~/.config/project-otg/host.json` com permissão `600`.
3. Em `projects`, informe o ID, o nome e a pasta real de cada projeto nesse computador. Inclua a pasta em que o Codex Desktop ou Claude foi aberto. Configure `database` com um caminho absoluto gravável pelo usuário do host.
4. Execute `node src/main.ts host ~/.config/project-otg/host.json` no repositório. Confirme no console web que o PC aparece online e abra uma sessão. Para iniciar após o login no Linux, adapte `deploy/otg-host.service` ao caminho do clone, ao Node e ao PATH das CLIs instaladas.

O console web usa a largura toda: à esquerda ficam o PC, a busca, o filtro por agente e as sessões agrupadas por projeto; à direita, a **Visão geral** ou a conversa aberta. No celular as mesmas áreas viram uma coluna. A lista atualiza sozinha (a cada 5 s, ou 2,5 s quando há algo em andamento) e o rodapé mostra quando foi a última sincronização. **Nova** abre uma sessão em qualquer projeto cadastrado, com Claude, Codex ou Antigravity. **Ajustes** reúne integrações, notificações e o acesso (Sair, Bloquear, Desparear).

A **Visão geral** começa por **Precisa de você**: perguntas e pedidos de permissão de qualquer sessão do PC podem ser respondidos ali, sem abrir a conversa. Depois vêm **Em andamento** (o que cada agente está fazendo agora: pensando, executando uma ferramenta, escrevendo, com o tempo decorrido), **Últimas respostas** (com a hora em que o agente respondeu e o aviso “Acabou de terminar” nos dois primeiros minutos) e os projetos.

A sessão abre como um chat: mensagens com horário, texto do agente chegando ao vivo, as ferramentas usadas agrupadas em uma linha expansível e uma linha de atividade enquanto o agente trabalha. Perguntas aparecem como botões: uma pergunta de escolha única é respondida com um toque. Pedidos de permissão oferecem, para os três agentes, **Permitir desta vez**, **Permitir nesta conversa**, **Permitir sempre** e **Negar**:

| Agente | Nesta conversa | Sempre |
| --- | --- | --- |
| Claude Code | Regra de sessão do SDK; o host a reaplica nos próximos turnos da mesma conversa. | Regra gravada em `.claude/settings.local.json` do projeto (a sugestão do próprio Claude Code). |
| Codex | `acceptForSession`; o host repete a aprovação para o mesmo comando nos próximos turnos. | Emenda de execpolicy proposta pelo Codex. A opção só aparece quando o Codex a propõe. |
| Antigravity | A opção do próprio agente; se ele não oferecer, o host lembra a aprovação para a mesma ação. | A opção `allow_always` do agente. |

Uma conversa do Claude Code **aberta no terminal do PC** não é retomada em paralelo: enviar dali cria uma **cópia** (fork) da conversa, que segue pelo OTG sem disputar o processo original. Ao continuar uma conversa local cuja atividade é desconhecida, confirme que o turno anterior terminou na IDE.

### Como saber o que está acontecendo

Toda conversa, no OTG ou aberta no terminal do PC, traz uma situação só: trabalhando, pergunta, permissão, impedida (limite de uso, login vencido ou recusa), interrompida (com quem parou), erro, concluída ou parada. Rótulo, cor e ícone vêm de [`shared/situations.json`](shared/situations.json), lido pelo servidor, pelo web e pelos apps. **Concluída** só aparece quando a IA respondeu até o fim e não há mais nada na fila. A linha também mostra o progresso da lista de tarefas da IA, o último resultado de testes visto na conversa e o card ligado.

Uma conversa que começa a trabalhar sem card ganha um sozinha, com nome dado pela IA, e o card acompanha a conversa: pedidos, plano, testes, imagens e progresso. O ajuste `autoCards` de cada PC define quais: `all` (padrão, inclui as abertas no terminal), `otg` ou `off`.

O PC confere os terminais a cada 12 segundos, mesmo sem nenhuma tela aberta. O Claude Code informa trabalho, espera e fim; com `claudeHooks` ligado, o próprio Claude conta cada mudança na hora. Do Antigravity e do Codex abertos no terminal o OTG lê o que cada um grava no PC: o Antigravity não diz se a espera é pergunta ou permissão, e o Codex não registra a espera. Tarefas e testes de uma conversa de terminal aparecem só para o Claude Code, lidos do histórico que ele grava.

Os avisos no navegador tocam quando a situação muda para algo que precisa de você, para concluída ou para interrompida por outro motivo que não você. Um lote reenviado ou um reinício não toca de novo. Um PC fora do ar por mais de cinco minutos gera um único aviso.

### GitHub

O **Quadro GitHub** é o GitHub Projects da conta do `gh` do PC e vale para todos os projetos; ele abre pelo menu lateral, sem escolher projeto, e os cards podem ser filtrados por repositório. Organizações donas de algum repositório cadastrado também têm seus quadros listados. As **issues** são do repositório `origin` do projeto; uma pasta que só agrupa clones usa os repositórios das subpastas, e uma pasta sem GitHub mostra apenas o quadro. O token do `gh` precisa do escopo `project`: rode `gh auth refresh -s project` no PC, ou salve em Ajustes um token com `repo` e `project`.

Com `githubToken` no `relay.json` da VPS (token com escopos `project` e `repo`), o próprio intermediador atende o quadro pela API do GitHub: ver, mover e criar cards funciona pelo web, Android e Wear OS com qualquer PC selecionado, inclusive com todos desligados. As issues continuam sendo atendidas pelo PC que tem a pasta do projeto. No acesso direto pela LAN, sem passar pela VPS, o quadro usa o `gh` do PC.

O host consulta `claude agents --json` uma única vez para todos os projetos e indexa o histórico local em cache; o Antigravity é atualizado em segundo plano a cada 5 minutos. Assim nenhuma ação remota espera a varredura completa, e o host atende vários pedidos do intermediador ao mesmo tempo.

## Onde a sessão roda

O OTG inicia o processo do agente no PC escolhido, dentro da pasta local do projeto. O processo usa os arquivos, ferramentas e configurações disponíveis naquele PC e continua trabalhando se o celular ou relógio desconectar. Uma máquina desligada ou suspensa aparece como indisponível.

O OTG só oferece criação e retomada de sessões com execução local. As APIs de modelo usadas pelos agentes e a API opcional para interpretar comandos de voz podem fazer inferência pela internet. No app, cada sessão mostra **PC · projeto · agente** para deixar o destino visível antes de enviar uma ação.

## Encontrar sessões existentes

O serviço OTG roda sob o usuário que usa as CLIs ou o IDE. Ele reúne sessões próprias, registros de execução disponíveis e histórico local dos projetos autorizados. A busca filtra por máquina, projeto, agente, título e estado. O inventário distingue três coisas: uma sessão ativa com controle ao vivo, uma sessão ativa detectada cujo controle ainda não está disponível e um histórico que pode ser retomado no PC. Atividade em um arquivo de histórico, por si só, não prova que a sessão está ativa ou aguardando resposta.

| Origem | Descoberta e histórico | Controle da mesma sessão em andamento |
| --- | --- | --- |
| Claude Code iniciado pelo OTG | Registrar o ID local assim que o processo começar. O Agent SDK oferece listagem, leitura de histórico e retomada. | Usar o SDK para mensagens, eventos, `AskUserQuestion` e permissões. Validar a autenticação e a experiência com a CLI local. |
| Claude Code aberto no terminal ou em segundo plano | `claude agents --json` anuncia sessões interativas e de segundo plano. Cruzar o resultado com o histórico local pelos IDs disponíveis. | `claude attach` é documentado para sessões de segundo plano. Com o hook opcional `PermissionRequest`, uma sessão iniciada no terminal pode entregar perguntas e permissões ao OTG e receber a decisão no mesmo processo. Anexar a sessões que já estavam abertas sem o hook e cobrir o Claude Desktop Code continuam em validação. |
| Antigravity iniciado pelo OTG | `agy acp`: abrir com `session/new`, acompanhar `session/update` e usar os métodos de histórico conforme as capacidades negociadas. | Usar `session/prompt` e o fluxo de permissão do ACP. Validar como o Antigravity entrega perguntas interativas ao cliente. |
| Antigravity aberto na CLI ou no IDE | Comparar `session/list` com sessões abertas fora do OTG. Medir a cobertura em CLI e IDE separadamente. | O Remote Control oficial oferece sincronização com a CLI interativa. Acesso ao mesmo processo por um cliente OTG ainda precisa ser provado. Retomar um histórico via ACP é uma operação distinta. |
| Claude Cowork local legado | Tratar como uma origem distinta do Claude Code. O modo Dispatch local está em beta limitado a usuários existentes. | Integração direta com o OTG ainda não identificada. Em Pro, Max e Ultra, a Anthropic informa que novas tarefas do Cowork rodam na nuvem desde 6 de outubro de 2026, inclusive quando abertas no desktop. Tarefas locais iniciadas antes da mudança podem permanecer no computador. |

O fluxo desejado é começar no PC e continuar do relógio na **mesma sessão**. O primeiro teste de integração deve começar fora do OTG, com uma pergunta ou permissão já pendente, e verificar se a resposta remota chega ao processo original. Para as origens em que isso ainda estiver indisponível, exibir o estado e oferecer um atalho oficial quando houver. Uma sessão comprovadamente ativa nunca deve ser retomada em paralelo em outro processo.

**Verificado em 24/11/2026.** A CLI local do Claude Code é `2.1.322` e `claude agents --json` retornou uma lista válida, vazia no ambiente de teste. O Antigravity CLI é `1.5.11` e a negociação ACP v1 anunciou listagem, carregamento e retomada em um diretório temporário. Esses testes não enviaram prompts aos modelos, nem validaram anexar ou responder em uma sessão ativa. [CLI do Claude Code](https://code.claude.com/docs/en/cli-reference) · [Sessões no Agent SDK](https://code.claude.com/docs/en/agent-sdk/sessions) · [Perguntas e aprovações no Agent SDK](https://code.claude.com/docs/en/agent-sdk/user-input) · [Antigravity ACP](https://antigravity.google/docs/cli/acp/) · [Antigravity Remote Control](https://antigravity.google/docs/remote-control/) · [Onde o Cowork roda](https://support.claude.com/en/articles/15520349-use-claude-cowork-on-web-desktop-and-mobile) · [Cowork Dispatch](https://support.claude.com/en/articles/13947068-assign-tasks-from-anywhere-in-claude-cowork)

## Voz e botões

Há dois campos de entrada. **Mensagem** recebe o texto digitado ou ditado pelo teclado do sistema e envia o que você escreveu à sessão selecionada. **Comando** recebe texto pelo mesmo mecanismo de entrada e interpreta uma intenção do OTG. No Wear OS, abrir a entrada nativa com ditado disponível no aparelho. O app recebe texto do sistema, sem implementar gravação ou transcrição própria. [Entrada no Wear OS](https://developer.android.com/training/wearables/user-input/wear-ime) · [Ditado no Wear OS](https://developer.android.com/training/wearables/user-input/voice)

| Você diz | Você também pode tocar em | Resultado |
| --- | --- | --- |
| “Abra o Project OTG no PC de casa” | Projetos → Project OTG → Casa | Abre o projeto e mostra as sessões dele. |
| “Inicie um Claude no Project OTG e peça para revisar os testes” | Nova sessão → Claude Code | Mostra o PC, o projeto e a mensagem inicial para envio. |
| “No Project OTG, diga ao Antigravity para revisar o login” | Sessão → Mensagem | Mostra a sessão e preserva o texto a enviar. Se houver duas sessões possíveis, pede para escolher. |
| “Quais projetos estão esperando resposta ou permissão?” | Pendências | Lista as pendências conhecidas por máquina e projeto, indicando PCs sem conexão. |
| “Responda opção dois no OTG” | Pergunta → opção | Mostra a pergunta e a opção escolhida antes de enviar. |
| “Aprove a permissão no Antigravity do trabalho” | Pendência → Aprovar ou Negar | Abre o pedido específico para revisar e confirmar. |
| “Retome a sessão de testes” ou “Pare esta execução” | Sessão → Retomar ou Interromper | Mostra o destino e pede confirmação antes de retomar ou interromper a sessão. |

O áudio, quando usado, fica a cargo do mecanismo de ditado do sistema. O interpretador recebe a frase transcrita e devolve uma ação de um conjunto fechado. O OTG valida o destino contra o inventário real e executa a mesma operação usada pelos botões. Consultas de status podem abrir o resultado direto. Para iniciar, enviar, responder, decidir uma permissão ou interromper, o app mostra o destino e a ação que será aplicada. Pedidos de permissão continuam vinculados ao ID da solicitação emitida pelo agente. Em caso de ambiguidade ou indisponibilidade da API de voz, os botões continuam operando.

| Interpretador | Conta e configuração |
| --- | --- |
| **Gemini Developer API** | Primeira opção para testar com conta Google gratuita e um projeto elegível ao Free Tier, sujeito ao modelo e à cota. Aceitar chave de projeto pago também. Para Google AI Plus, Pro ou Ultra, mostrar o que a chave realmente habilita no AI Studio. A disponibilidade de determinados modelos pode depender do plano. [Preços e camada gratuita](https://ai.google.dev/gemini-api/docs/pricing) · [Faturamento no AI Studio](https://aistudio.google.com/docs/billing) · [Benefícios e restrições dos planos Google](https://support.google.com/googleone/answer/16105039?hl=en) · [Saída estruturada](https://aistudio.google.com/docs/structured-output) |
| **OpenAI Responses API** | Aceitar chave de projeto da API. Contas ChatGPT Pro e Business elegíveis podem ativar créditos na organização da API. ChatGPT Free, Go e Plus ficam fora desse benefício. [Créditos para assinantes](https://developers.openai.com/api/docs/guides/chatgpt-api-credits) · [Saída estruturada](https://developers.openai.com/api/docs/guides/structured-outputs) |

Configurar o provedor de comandos uma vez no serviço OTG, com teste de conexão e indicação de erro de chave, cota ou indisponibilidade. Guardar a chave no PC. Para identificar a ação, enviar apenas o texto necessário à API escolhida. Buscar destinos, aliases, estado e permissões no OTG. No modo Mensagem, enviar o texto direto ao agente selecionado. Autenticação e consumo do agente de código são independentes da chave do interpretador. Na integração pelo Claude Agent SDK, validar as opções de API autorizadas pela Anthropic antes de oferecer reaproveitamento de assinatura. [Autenticação do Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)

## Experiência no celular e no relógio

- **Android** — abrir em Pendências quando houver algo para responder. Mostrar Sessões e Projetos com busca, filtros de máquina e favoritos. Ao abrir uma sessão, mostrar estado, histórico e a ação pendente. Ações de mensagem, comando e nova sessão ficam acessíveis sem navegar pelas configurações.
- **Wear OS** — tela inicial com Pendências, Favoritos e Comando. Cada cartão contém nome do projeto, máquina e estado, com alvos grandes e texto legível em tela redonda. Uma notificação abre a pendência correspondente. Perguntas curtas podem ser resolvidas no relógio. Quando o comando, diff ou plano exigir mais espaço, abrir a mesma pendência no celular.
- **Resultado da ação** — mostrar enviando, enviado, sem conexão ou pendência expirada. Se o celular e o relógio responderem juntos, o PC aceita a primeira decisão válida e os dois exibem o resultado. Usar retorno tátil no relógio para confirmar o envio aceito.

## Parear uma vez e conectar automaticamente

1. Abrir o OTG no PC. O assistente encontra as CLIs instaladas e pede as pastas que podem aparecer no celular.
2. No Android, tocar em **Adicionar PC**. Encontrar o serviço na LAN ou escanear o QR code mostrado no PC. Confirmar o nome da máquina e trocar o código de uso único por uma credencial revogável. O QR code associa a identidade do PC, seu endereço de acesso remoto e a chave pública usada para verificar o endpoint local.
3. O app tenta primeiro o HTTPS direto na LAN para a máquina selecionada. Quando ela está em outra rede, usa o endereço fixo da VPS. Wi-Fi, mudança de IP e troca para dados móveis usam o mesmo cadastro do PC. O caminho LAN funciona independentemente da VPS quando o celular consegue alcançar e autenticar o PC local. [Descoberta LAN no Android](https://developer.android.com/reference/android/net/nsd/NsdManager)
4. No Android, tocar em **Permitir relógio pareado**. No Wear OS, tocar em **Usar celular pareado** para carregar os PCs pelo Data Layer. Para usar o relógio em modo independente, gerar outro código de uso único e pareá-lo diretamente com a VPS. [Wear OS Data Layer](https://developer.android.com/training/wearables/data/client-types) · [Rede no Wear OS](https://developer.android.com/training/wearables/data/network-communication)

## Acesso remoto pela própria VPS

A VPS executa um serviço de intermediação do OTG, com um endereço como `otg.seudominio.com`. Cada PC abre uma conexão **de saída** por HTTPS na porta 443, com consultas longas para receber operações. O celular se conecta à VPS por HTTPS e escolhe o PC pelo ID cadastrado, sem depender do IP residencial, do IP do trabalho ou de redirecionamento de portas nessas redes. O Android e o relógio usam o próprio app para esse acesso. No trabalho, a conexão de saída precisa ser permitida pela rede e pela empresa.

Na VPS, usar um proxy como Caddy para TLS no domínio e encaminhamento ao serviço OTG, que escuta apenas localmente. Cadastrar cada PC com uma credencial própria. O acesso de um celular é revogável e limitado aos PCs pareados. Encaminhar apenas as operações do OTG. O processo do agente, o histórico persistente e as chaves de modelo ficam no PC. Na primeira versão proposta, a VPS termina TLS e é um componente de confiança, com acesso potencial ao conteúdo durante o encaminhamento. Guardar só cadastro e presença na VPS, sem gravar mensagens, perguntas ou comandos nos logs. Se o ambiente de trabalho exigir confidencialidade também em relação à VPS, definir transporte ponta a ponta ou uma rede privada aprovada antes de conectá-lo. [Proxy reverso no Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) · [HTTPS automático no Caddy](https://caddyserver.com/docs/automatic-https)

| Quando acontece | Comportamento do OTG |
| --- | --- |
| O IP do PC muda ou a rede cai | O serviço detecta a perda pelos sinais de atividade e reconecta com espera progressiva. A VPS reaproveita o mesmo ID do PC. Se o agente local continuou rodando, o celular recupera os eventos que perdeu. |
| O PC desliga ou suspende | O app indica **Offline** depois do tempo limite e mostra quando viu a máquina pela última vez. Novas sessões, respostas e aprovações exigem conexão ativa. |
| O PC volta a ligar | O serviço inicia automaticamente no contexto do usuário configurado. Ao reconectar, republica inventário e estado. Conversas salvas podem ser retomadas. Pendências cujo processo terminou expiram. |
| A VPS fica indisponível | O acesso remoto fica indisponível. A LAN entre celular e PC continua funcionando quando alcançável, e os agentes locais continuam conforme a conectividade deles com o provedor de modelo. |

No Linux, usar um serviço de usuário do systemd e habilitar início no boot quando permitido. Em qualquer sistema, testar se a CLI consegue acessar suas credenciais antes do login. Para ligar um PC remotamente, Wake-on-LAN é uma extensão separada. Depende da máquina, da configuração de energia e de um equipamento ou roteador que consiga enviar o pacote na rede local. [Inicialização de serviços de usuário no Linux](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html) · [Comportamento do Wake-on-LAN no Windows](https://learn.microsoft.com/en-us/troubleshoot/windows-client/setup-upgrade-and-drivers/wake-on-lan-feature)

## Arquitetura proposta

```mermaid
flowchart LR
    W[Wear OS] <-->|Data Layer| A[Android]
    W <-->|HTTPS direto opcional| V[Intermediador OTG na VPS]
    A <-->|HTTPS direto na LAN| P[OTG no PC selecionado]
    A <-->|HTTPS remoto| V
    P -->|HTTPS de saída| V
    B[Navegador] <-->|HTTPS| V
    P <--> C[Claude Code local]
    P <--> G[Antigravity CLI local]
    P --- DB[(Inventário e estado local)]
    P -->|Texto de comando opcional| I[Gemini API ou OpenAI API]
```

Um serviço por PC, em TypeScript/Node.js, com SQLite para inventário, histórico e estado, e operações HTTPS. Apps nativos em Java. O build completo usa Gradle e Google Play Services para a ponte com o relógio. Há também um build independente usando apenas o SDK do Android. Os apps atualizam o inventário e a sessão enquanto estão abertos. Primeiro host de teste em Linux. Alertas em segundo plano continuam no plano com FCM e um identificador opaco, consultando o conteúdo pelo canal autenticado. Projetos no MVP são diretórios locais. Issues e boards do GitHub Projects vêm depois. [Entrega de mensagens no Android](https://firebase.google.com/docs/cloud-messaging/android/receive-messages)

## Ordem de implementação e critérios de aceite

1. **Descoberta e controle local.** Montar uma matriz por origem de sessão. Testar sessão já aberta, pergunta pendente, retomada e sessão nova. Conferir identidade do processo, ID da conversa e pasta local. Priorizar Claude Code local em segundo plano e Antigravity via ACP. Registrar a cobertura de terminal em primeiro plano, IDE e Cowork legado antes de anunciar suporte.
2. **Serviço OTG e conexão.** Provar primeiro a comunicação via VPS com dois serviços OTG, um por PC. Verificar descoberta e pareamento, troca de Wi-Fi para dados móveis, mudança de IP, desligamento e retorno automático após boot. Derrubar a VPS durante uma sessão e verificar o caminho LAN. Validar que a troca de caminho preserva o ID da máquina e que uma operação reenviada após perda da confirmação não é aplicada duas vezes.
3. **Fluxos por botão.** Entregar inventário, busca, favoritos, pendências e detalhe da sessão no Android e no Wear OS. Testar início, acompanhamento, pergunta, permissão e interrupção, incluindo usuário sem chave de interpretação de comandos.
4. **Comandos em português.** Usar Gemini e OpenAI com o mesmo contrato de ações. Testar ditado nativo em telefone e relógio físico. Cobrir projetos com nomes parecidos, dois PCs com o mesmo projeto, sessão desconectada e transcrição ambígua. Conferir que o texto ditado como mensagem chega intacto ao agente.
5. **Teste de ponta a ponta.** Iniciar novas sessões locais e encontrar sessões pré-existentes para as origens suportadas. Responder a uma pergunta e a uma permissão no mesmo processo pelo celular e pelo relógio, na LAN e fora de casa. Repetir o cenário com voz e com botões. Exibir pendência expirada ou já resolvida quando o outro dispositivo responder primeiro.

O primeiro marco exige pelo menos um fluxo comprovado de continuidade de uma sessão **iniciada no PC fora do OTG**. A descoberta e o controle dos demais tipos de sessão são medidos separadamente antes de prometer cobertura na interface.

## Primeira implementação

O repositório contém o host, o intermediador, scripts de implantação e dois APKs de depuração compiláveis. O fluxo do Antigravity usa a CLI local via ACP. O do Claude Code usa o Agent SDK e pode encaminhar pendências de uma sessão iniciada pelo terminal com um hook opt-in. A aprovação é sempre associada à pendência específica. Caminhos de projeto são configurados no host. O telefone e o relógio escolhem projetos por ID e nunca enviam um caminho do sistema para execução.

### VPS e PC

1. Instale Node.js 24 ou superior na VPS e em cada PC. Na VPS, copie o repositório para `/opt/project-otg` e instale o Caddy. Aponte um domínio ou subdomínio para a VPS. Use o [Caddyfile](deploy/Caddyfile) com `OTG_DOMAIN` definido no serviço do Caddy ou substitua a variável pelo domínio. O processo Node fica em `127.0.0.1:8787`. Na VPS, o Caddy publica HTTPS e usa a porta 80 se o método de validação do certificado precisar.
2. Para cada PC, rode `node src/main.ts host-token` uma vez. No [arquivo de exemplo do intermediador](deploy/relay.example.json), coloque o **hash** gerado em `hosts.casa` ou `hosts.trabalho`. No [arquivo de exemplo do PC](deploy/host.example.json), coloque o **token** gerado em `relay.token`. Use IDs iguais nos dois lados, configuração modo `600` e um token diferente por PC.
3. Na VPS, rode `node src/main.ts relay /etc/project-otg/relay.json`. Para iniciar no boot, o [serviço do intermediador](deploy/otg-relay.service) é um exemplo com usuário de sistema `otg`. O arquivo deve ser legível por esse usuário.
4. Em cada PC, execute `bun install --production` no repositório para instalar o SDK do Claude. Confirme `claude --version`, `agy acp --help` e a autenticação dos agentes sob o mesmo usuário do serviço. Ajuste `database`, `projects` e `relay.url` no JSON do PC, crie a pasta do banco e rode `node src/main.ts host /caminho/host.json`. Para iniciar no boot no Linux, adapte o [serviço de usuário](deploy/otg-host.service) ao caminho do repositório e ao Node instalado. Se o Node vier do NVM, use o caminho absoluto no serviço. Verifique que os binários dos agentes estejam no PATH do serviço. Quando permitido, habilite o serviço para o usuário e configure `loginctl enable-linger` para iniciar antes do login.
5. No Android ou Wear OS, instale o APK correspondente e toque em **Entrar com a senha do site**. Confira o endereço exibido e use a mesma senha do console web. A lista de PCs vem da VPS. Para usar outro servidor, toque no endereço na tela de login. Também é possível usar **Usar celular pareado** no relógio. Para acesso direto pela LAN, escolha **Parear por código** e gere o link no PC com `node src/main.ts pair /caminho/host.json --qr`. Cada código vale por dez minutos e para um dispositivo.

Para acesso direto na LAN, configure `bind`, `localUrl`, `tls.key` e `tls.cert` no JSON do PC. Use um certificado próprio e persistente. O app confirma sua impressão digital a partir do link de pareamento. Com Avahi instalado, `advertiseLan: true` ajuda a redescobrir o PC quando o IP local muda. O cadastro manual com somente a URL da VPS não inclui o endereço LAN nem a impressão digital. Para usar a LAN, pareie pelo link completo.

Para responder pelo OTG um **Claude Code aberto no terminal**, há um caminho só. O OTG nunca altera a configuração do Claude sozinho; os passos 2 e 3 são seus:

1. Deixe `"claudeHooks": true` no JSON do PC (o setup já grava assim quando encontra o Claude) e reinicie o host se mudou o valor.
2. Gere o arquivo do hook: `node src/main.ts hook-settings /caminho/host.json > /caminho/otg-claude-hook.json`. O setup termina mostrando este comando com os caminhos do seu PC.
3. Abra o Claude com `claude --settings /caminho/otg-claude-hook.json`. Para valer em todo terminal, copie você mesmo o conteúdo de `hooks` desse arquivo para o seu `~/.claude/settings.json`.

Para desligar, abra o Claude sem esse arquivo ou tire os hooks que copiou. Quando o Claude pedir uma permissão nessa sessão, o hook publica a pendência localmente e espera a decisão pelo prazo de `pendingHours` (12 horas por padrão); a primeira resposta vale, no terminal ou no OTG. Os outros eventos do hook só anotam o que mudou. Se você já usava o hook, gere o arquivo de novo para receber esses eventos. O teste automatizado valida a troca entre o processo do hook e o OTG. A compatibilidade com cada tipo de pergunta em uma execução real do Claude ainda precisa de validação.

### O que um aparelho pareado pode fazer

**Trate um aparelho pareado, ou a senha do site, como acesso total aos projetos do PC.** Quem está conectado pede qualquer coisa à IA, que roda comandos e altera arquivos com o seu usuário, e também edita arquivos dos projetos, inicia servidores de desenvolvimento e vê a lista de programas que escutam portas no PC, com a linha de comando (o que parece credencial é escondido). O bloqueio do terminal evita o uso por engano; ele não é uma barreira contra alguém com um aparelho pareado. Perdeu um aparelho? Remova o acesso em Ajustes ou com `node src/main.ts revoke`.

O que ainda pede mais do que o pareamento:

- **Terminal**: confirmar a senha do site, ou liberar o aparelho no PC com `allow-terminal`.
- **Comandos de teste e de publicação de um projeto** no quadro: a mesma exigência do terminal, porque eles rodam no PC sem passar pela IA. Código dentro do comando (`bash -c`, `python -c`) é recusado.
- **Túnel SSH**: só abre para o `tunnel.target` escrito no `host.json`. O endereço nunca vem do pedido.
- **Quadro**: um aparelho vê os projetos e cards dos PCs em que está pareado; quem entra com a senha do site vê todos.

### Provedor de voz

Defina `voice.kind` como `gemini` ou `openai` e `voice.model` como o nome de um modelo com suporte a saída estruturada. Configure `OTG_GEMINI_API_KEY` ou `OTG_OPENAI_API_KEY` no ambiente do processo OTG. O serviço de usuário pode ler `~/.config/project-otg/voice.env` com modo `600`. Mensagens redigidas ou ditadas no campo **Mensagem** seguem para o agente selecionado. Só **Comando de voz** passa pelo interpretador. O interpretador propõe uma operação e o usuário confirma no app. Sem chave ou sem modelo do Gemini e da OpenAI, ou com o provedor `claude` escolhido em Ajustes, o comando é interpretado pelo Claude Code do próprio PC. O inventário diz quem está valendo de verdade em `settings.effective`.

Para transcrever a fala sem chave e sem mandar o áudio para fora, rode `scripts/install-voice.sh` no PC (Linux x86_64, com `ffmpeg` e cerca de 700 MB livres). Ele baixa o [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) e o modelo Parakeet Ultra (Moondream, sobre o parakeet-tdt-0.6b-v3 da NVIDIA, licença CC-BY-4.0) para `~/.local/share/otg-voz`, confere o SHA-256 de cada arquivo e pode ser repetido. Depois disso o ditado e os áudios e vídeos anexados são transcritos no próprio PC. Sem o motor, a transcrição usa uma chave do Gemini ou da OpenAI; sem nenhum dos dois, o inventário informa o que fazer.

### Quando algo falha

Uma parte com defeito não derruba o resto:

| O que falhou | O que acontece |
| --- | --- |
| Pasta de um projeto sumiu, ou a entrada no `host.json` é inválida | O projeto aparece fora de uso com o motivo e volta sozinho quando a pasta volta. |
| Conversa com dados ilegíveis no banco local | A linha aparece com o aviso; as outras continuam. |
| O serviço reiniciou no meio de um turno | A conversa continua sozinha, com novas tentativas. Se não der, ela mostra por que parou. Se a resposta final já estava gravada, o turno fecha como concluído e nada é repetido. |
| O serviço foi morto e o agente ficou rodando | Ao voltar, o OTG encerra o agente que ele mesmo tinha iniciado antes de continuar a conversa (Linux e Termux). Servidores que o agente deixou em segundo plano não são tocados. |
| Hash inválido em `hosts` no `relay.json` | Só aquele PC fica de fora, com registro no log. |
| Postgres do Kanban fora do ar | O intermediador sobe, as conversas funcionam e a conexão é tentada de novo. Uma migration que falha, essa sim, impede o início. |
| Arquivos de estado do intermediador estragados | São ignorados ou recriados, com registro no log. |

Os serviços do systemd usam `RestartSteps` e `RestartMaxDelaySec` (systemd 254 ou mais novo): a espera entre tentativas cresce de 3 segundos a 5 minutos, sem desistir.

### Compilar e verificar

- `android/build.sh --companion` compila com Gradle, Android SDK 37 e Google Play Services. Sem `--companion`, o script usa o JDK, o Android SDK e `zip` para gerar uma versão com acesso direto. Ambos produzem `android/build/project-otg-android.apk` e `android/build/project-otg-wear.apk`, assinados com a chave de depuração local.
- `bun run check` verifica pareamento, revogação, isolamento entre os PCs, a troca com o hook do Claude e uma sessão Antigravity simulada. `OTG_TEST_LOOPBACK=1 bun run check` também abre um servidor restrito a loopback e exercita o intermediador por HTTP.
- O controle ao vivo de uma sessão Antigravity aberta antes do OTG, o Claude Desktop Code e as sessões locais antigas do Cowork continuam pendentes. A primeira versão entrega o fluxo das sessões gerenciadas e a ponte opt-in para perguntas e permissões do Claude no terminal. Os APKs atuais usam consultas em primeiro plano. Notificações remotas em segundo plano ainda precisam da integração com FCM. A ponte Wear OS Data Layer foi compilada, mas ainda precisa de teste em um celular e um relógio pareados.

### Acesso publicado e integrações

Para levar a v2 a uma instalação que já existe, siga [docs/implantacao-v2.md](docs/implantacao-v2.md).

O relay em Docker usa o arquivo deploy/compose.yaml e participa da rede externa caddy-net. No Caddy que já atende outros sites, o upstream desse serviço é project-otg-relay:8787. Gere uma credencial separada para cada PC. Configure behindProxy como true no relay quando o HTTPS terminar no Caddy. A VPS pode ler o tráfego encaminhado, inclusive durante o cadastro das chaves.

Em **Integrações e aprovações**, escolha o PC, cadastre as chaves e selecione o provedor e o modelo da interpretação de comandos. O navegador oferece os mesmos campos em **Integrações e aprovação**. Os valores ficam no SQLite do usuário no PC. Um segundo dispositivo pareado usa as mesmas configurações. O Codex utiliza o login da CLI no PC. A chave OpenAI cadastrada para voz atende as chamadas à API de interpretação. O GitHub usa o token configurado ou a autenticação local do gh.

Abra um projeto com origin no github.com para consultar issues e quadros do proprietário. O kanban web consulta o GitHub a cada oito segundos enquanto está aberto. Cards podem iniciar uma sessão com a mensagem inicial revisada. O inventário externo do Codex lê até 100 sessões locais por projeto usando o índice state_5.sqlite. O modo de aprovação de uma sessão indexada vem do próprio Codex.

O console da VPS aceita uma senha de acesso compartilhada pela instalação. O relay armazena em webPassword um salt aleatório e o hash hexadecimal scrypt de 32 bytes. Após o login, o navegador recebe a lista de PCs cadastrados. A sessão web vale por até oito horas, também depois de o intermediador reiniciar, e pode ser encerrada em Sair. Em `access.json`, na pasta de estado, ficam só o resumo (hash) de cada sessão e a validade dela; trocar a senha do site encerra todas. O modo de pareamento por navegador continua disponível em instalações sem login central. Android e Wear OS solicitam a credencial de bloqueio do aparelho. O login central nos apps usa a mesma validade do navegador. Quando a sessão expirar, toque em **Entrar novamente**.
