# Mapa do servidor (base da v3)

Levantamento feito por leitura do código em 26/12/2026, no commit f7b8d94 (0.3.1). Nada foi executado: nem testes, nem typecheck, nem o app.
As citações são `arquivo:linha` deste commit. Itens marcados com **Inferência** são conclusão do autor, não algo escrito no código.

Não existe `src/capabilities.ts`. As capacidades estão em `src/host.ts:1057` (o que o PC sabe fazer) e `src/agents.ts:291` (o que cada agente sabe fazer); o teste é `test/capabilities.test.ts`.

## 1. Processos e como falam entre si

~~~
navegador / Android / relógio
      | HTTPS: pedidos JSON e SSE
      v
relay (1 processo, na VPS de deploy) ---- Postgres (só o quadro)
      ^ o host sempre inicia: /host/{id}/poll, /events, /result, /kanban/*
      |
host (1 por máquina, usuário comum) ---- SQLite + pasta .anexos
      |-- Claude (SDK), Codex (app-server), Antigravity (ACP)
      |-- tmux -L otg            (terminais, sobrevivem ao host)
      |-- MCP dos cards          (127.0.0.1, porta livre)
      |-- git, gh, docker, ss, ssh, ffmpeg, dev-proxy
      ^
gancho do Claude: processo curto que escreve no mesmo SQLite
~~~

| Peça | Onde | O que importa |
|---|---|---|
| Entrada | `src/main.ts:117` | Um executável com modos: host, relay, setup, pair, devices, allow-terminal, deny-terminal, revoke, revoke-all, claude-hook, hook-settings, host-token. A configuração precisa ser chmod 600. |
| Relay | `src/main.ts:127`, `src/relay.ts:279` | Estado em JSON em `$OTG_STATE_DIR`: hosts, push, devices, machines, access. Sobe mesmo com o Postgres fora e tenta de novo (`src/main.ts:50`). |
| Host | `src/main.ts:242`, `src/host.ts:116` | `createHost` concentra quase tudo (1664 linhas). Motor e cards de conversa ligam em `src/main.ts:259`. |
| Conexão host-relay | `src/relay.ts:502` | Long poll de 12 s; cada pedido do cliente vira um job com limite de 22 s; PC fora do ar após 28 s (`src/relay.ts:46`). Máximo de 24 jobs por PC (`src/relay.ts:482`). |
| Gancho do Claude | `src/main.ts:204`, `src/claude-hook.ts:143` | Conversas abertas fora do OTG. O host lê a tabela a cada 1,5 s (`src/host.ts:1600`). |
| Motor dos cards | `src/automation.ts:136`, `src/engine/index.ts:930` | A cada 5 s: renova reservas, lê ordens, reserva cards. Diário próprio para retomar após queda. |
| MCP dos cards | `src/engine/mcp.ts:46`, `src/engine/mcp.ts:91` | Só loopback; um token por card e papel, derivado por HMAC. |
| Órfãos | `src/orphans.ts`, `src/host.ts:232` | Agentes marcados com OTG_HOST_OF são encerrados após reinício. |
| WearPhone | `src/wearphone-relay.ts:178` | WebSocket `/wearphone/ws` entre celular e relógio, pendurado no relay. Independente do resto. |

Servidor HTTP comum: `src/common.ts:127`. Serve `webapp/dist`, `/install.sh`, JSON e SSE, com CSP restrita (`connect-src 'self'`) e corpo padrão de 512 KB. O único WebSocket é o do WearPhone: **não há canal binário bidirecional para terminal ou desktop remoto**.

## 2. Rotas HTTP

### 2.1 Relay

| Rota | Linha em src/relay.ts | Exige |
|---|---|---|
| GET /health | 281 | nada |
| GET /v1/access | 284 | nada |
| POST /v1/login | 285 | senha do site; devolve token de 8 h e a lista de máquinas |
| POST /v1/logout | 292 | token |
| POST /v1/elevate | 298 | login e a senha de novo |
| GET, POST /v1/push | 303 | login por senha (aparelho pareado não serve) |
| /v1/kanban/* | 308 | login ou aparelho, com escopo |
| POST, DELETE /v1/hosts/{id}/enrollment | 313 | login; não pede elevação |
| POST /host/{id}/enroll | 352 | código de 10 min |
| POST /host/{id}/kanban/{ação} | 388 | credencial da máquina |
| POST /host/{id}/poll, /events, /result | 393, 407, 423 | credencial da máquina |
| /pc/{id}/v1/* | 447 | login ou aparelho daquele PC |

**Toda rota nova do host precisa entrar na lista de `src/relay.ts:447` e 448.** Sem isso funciona em conexão direta e dá 404 pela VPS.

Duas exceções não chegam ao host: `/pc/{id}/v1/events` sai do espelho de eventos do relay (`src/relay.ts:461`) e os quadros do GitHub sem projeto são respondidos pelo relay (`src/relay.ts:453`, `src/github-api.ts:17`).

### 2.2 Host

Leituras e ações diretas, em `src/host.ts:1428`:

| Rota | Linha | Observação |
|---|---|---|
| GET /health, GET /v1/access, POST /v1/pair | 1430, 1431, 1432 | antes da autenticação |
| GET /v1/runtime | 1437 | servidores, contêineres, túneis |
| GET /v1/dns | 1438 | estado, sem os tokens |
| GET /v1/events | 1439 | SSE |
| GET /v1/search | 1444 | conversas |
| GET /v1/devices | 1454 | elevado |
| GET /v1/uploads/{id}[/content] | 1458 | `?size=thumb`, `?part=` |
| GET /v1/inventory | 1463 | carga principal das telas |
| GET /v1/sessions/{id}[/before/n] | 1488 | `?full=1` usa `fullDetail` (1398) |
| POST /v1/runtime | 1521 | start-dev, stop-process, logs, container, tunnel-open, tunnel-close (`src/runtime.ts:713`) |
| POST /v1/uploads[/{id}/part, complete, cancel] | 1526 | |
| POST /v1/terminal | 1532 | elevado ou aparelho liberado |
| POST /v1/git e /v1/files, leitura | 1536 | |
| POST /v1/dns | 1539 | configure, list-domains, list-records, upsert-record, provision, verify, local-expose, local-unexpose (`src/dns.ts:817`). **Sem elevação e sem idempotência** |
| POST /v1/command, /v1/transcribe, /v1/revoke | 1541, 1544, 1549 | |

As demais passam por `once` (`src/host.ts:1560`, mesmo Idempotency-Key recebe a mesma resposta) e chegam a `mutate` (`src/host.ts:1233`):

| Rota | Linha |
|---|---|
| /v1/settings (lista fixa de chaves) | 1235 |
| /v1/github | 1246 |
| /v1/start | 1247 |
| /v1/resume | 1269 |
| /v1/message | 1320 |
| /v1/queue | 1348 |
| /v1/session (renomear, arquivar, fixar) | 1361 |
| /v1/git, /v1/files, escrita | 1369, 1370 |
| /v1/devices (elevado) | 1371 |
| /v1/decision | 1383 |
| /v1/interrupt | 1387 |

O inventário (`src/host.ts:1476`) devolve agents, capabilities, projects, sessions, pending, settings e `machine {id, name}`. **`machine` (`src/host.ts:190`) não tem usuário, IP nem sistema**: é o que falta para mostrar onde cada sessão roda.

### 2.3 Quadro

Cliente (`src/kanban/index.ts:215`): GET /board, /projects, /events, /evidence/{id}, /cards/{id}; PATCH /cards/{id}, /projects/{id}; POST /cards, /controls, /projects/{id}/domain, /cards/{id}/evidence, /cards/{id}/move, /comment, /action.
Máquina (`src/kanban/index.ts:383`): register, claim, lease, commands, report, resume, history, session, messages, evidence, image. O cliente do lado do PC é `src/engine/api.ts:5`.

## 3. Eventos

**Por máquina.** `src/events.ts`: anel de 4000 itens ou 8 MB, com epoch e seq; o cliente retoma por `after` ou recebe `reset`. O host envia lotes ao relay, que espelha.

| Tipo | Publicado em |
|---|---|
| session, session.removed | `src/host.ts:258`, `src/host.ts:582` |
| message, message.update | `src/host.ts:270` |
| draft (só com alguém olhando) | `src/host.ts:284` |
| activity | `src/host.ts:296` |
| queue | `src/host.ts:301` |
| usage | `src/host.ts:876` |
| pending, pending.done | `src/host.ts:677`, 682, 710, 723 |
| upload | `src/host.ts:207` |
| terminal, terminal.closed (só com alguém olhando) | `src/terminal.ts:62`, `src/terminal.ts:82` |

Eventos cujo tipo começa com `terminal` só vão a quem pode usar o terminal: `src/relay.ts:470` e `src/host.ts:1442`. Um tipo novo e sensível precisa de filtro nos **dois** lugares.

**Quadro.** `src/kanban-routes.ts:9`: hello, reset, card, card.event, project, controls (gravados na tabela feed, `src/kanban/repository.ts:381`) e card.live (nunca gravado, `src/kanban/index.ts:122`).

**Avisos push.** `src/push.ts`. Sessão sem card avisa por `src/relay.ts:185`; card avisa por `src/kanban-routes.ts:60`.

Os estados e rótulos vêm de `shared/situations.json`, usado por servidor, web, Android e relógio. Os rótulos estão só em português: i18n precisa mexer aqui e nas mensagens de HttpError, que também são texto fixo em português.

## 4. Autenticação

Hoje **não existe usuário, grupo, papel nem auditoria**. Há quatro credenciais:

1. **Aparelho.** Token de 32 bytes; o banco guarda só o SHA-256 (`src/store.ts:353`). Nasce do código de pareamento (12 hex, 10 min, uso único, 20 tentativas por minuto). Coluna `terminal` libera o terminal (`src/store.ts:247`).
2. **Senha do site.** Única e compartilhada, scrypt, 15 tentativas por minuto por IP e 300 no total (`src/relay.ts:256`). Sessão de 8 h (288).
3. **Elevação.** A senha de novo; dura 1 h e se renova com uso do terminal (`src/relay.ts:82`, `src/relay.ts:472`). Só vale para login por senha (`src/relay.ts:242`).
4. **Credencial da máquina.** Um token por PC, hash no relay; ativar com código gera outra (`src/relay.ts:352`).

**Alcance.** Aparelho criado com senha entra em `owners` e vê o quadro de todos os PCs; pareado por código só vê o seu (`src/relay.ts:249`, `src/relay.ts:435`, `src/kanban-scope.ts:23`). Mudar comando de teste ou publicação exige a mesma permissão do terminal (`src/kanban-scope.ts:56`).

**Quem confere o quê.** Login por senha: o relay valida e o host confia (`src/main.ts:253`, `src/host.ts:1436`). Aparelho: relay e host conferem.

**Cofre.** Existe só no navegador: `webapp/src/features/auth/vault.ts:9` cifra os tokens dos aparelhos pareados (PBKDF2 de 600 mil voltas e AES-GCM) no localStorage; `webapp/src/features/auth/access.ts:75` usa. **No servidor não há cofre**: claudeKey, geminiKey, openaiKey, githubToken e tokens de DNS ficam em texto claro na tabela settings (`src/store.ts:135`, `src/dns.ts:304`), protegidos só pelo arquivo 0600. As respostas dizem apenas quais estão configurados.

**Limites que existem.** Arquivos confinados ao projeto e credenciais bloqueadas (`src/workspace.ts:79`); pasta pessoal só para leitura de conversas (`src/host.ts:171`); cards rodam com ambiente limpo (`src/engine/guard.ts:9`) e lista de comandos (`src/policy.ts`).

**Inferência:** a trava do terminal não isola um aparelho pareado. Ele pode iniciar agentes, escrever arquivos, controlar contêineres e mudar DNS sem elevação. Papéis como suporte e vendas exigem trava em cada rota, não só na tela.

## 5. Bancos e migrations

| Banco | Onde | Migrations |
|---|---|---|
| Host, SQLite WAL | `src/store.ts:14` | Lista em ordem por user_version, hoje 4 passos. Só acrescentar. Banco mais novo que o código não abre. |
| Diário do motor, `<banco>.kanban` | `src/engine/diary.ts:7` | 1 passo, mesma regra. |
| Anexos, `<banco>.anexos` | `src/host.ts:206` | arquivos |
| Quadro, Postgres | `src/kanban/migrations/` | 3 arquivos SQL; checksum conferido, arquivo aplicado não pode mudar (`src/kanban/migrate.ts:18`). |
| Relay sem Postgres | JSON em OTG_STATE_DIR (`src/main.ts:163`) | nenhuma |

Tabelas do host: settings, sessions, messages, pairing, pairing_limits, devices, operations, hook_requests, queue, uploads, card_refs. `patch` só aceita os campos listados em `src/store.ts:191`.
Tabelas do quadro: tenants, projects, cards, events, feed, commands, operations, evidence. Todas com tenant_id e RLS forçada; o tenant é fixo (`src/kanban/index.ts:29`).

Atenção: as migrations do quadro proíbem voltar o relay para uma versão antiga depois de aplicadas (`src/kanban/migrate.ts:25`).

## 6. Como sessão vira card

1. Toda mudança de conversa chega aos ouvintes por `onSession` (`src/host.ts:1639`, formato em `src/contract.ts:27`).
2. `heard` decide (`src/session-cards.ts:114`). Ignora conversa do motor, autoCards em off, ou conversa de terminal com autoCards em otg. Sem card ainda, exige estado ativo.
3. `tell` envia `session` ao relay (`src/session-cards.ts:169`); `conversation` cria ou atualiza (`src/kanban/index.ts:552`); a referência volta por `setCardRef` (`src/host.ts:1586`).
4. Comentário no card vira mensagem na conversa em `deliver` (`src/session-cards.ts:226`).

`autoCards` (all, otg, off; padrão all, `src/session-cards.ts:101`) vale para o PC inteiro. Não há escolha por conversa.
Caminho inverso: card do quadro cria sessão com `card` preenchido, em worktree próprio (`src/automation.ts:51`, `src/host.ts:1607`).

### Onde marcar uma conversa geral, sem card

Recomendação: coluna nova em sessions, passo 5 em `src/store.ts:14`, por exemplo `kind TEXT NOT NULL DEFAULT 'project'`, com o valor `general`.

| Ponto | Mudança |
|---|---|
| `src/host.ts:1247` e `src/store.ts:254` | aceitar e gravar kind antes de `run`: o primeiro evento já pode criar o card |
| `src/session-cards.ts:117` | sair cedo quando kind for general. É a linha que decide |
| `src/host.ts:1182` | nada a fazer: `decorate` já expõe colunas novas |
| `src/host.ts:1248` e `src/host.ts:794` | hoje todo início exige projeto e pasta dentro dele |
| `src/host.ts:1471`, 1446, 1493, 1095 | inventário, busca, detalhe e retomada filtram por projeto cadastrado |
| `src/host.ts:633` | conversa aberta fora do OTG não tem linha própria; marcar uma delas pede outra memória |

Pasta da conversa geral: criar uma dedicada (projeto interno com id reservado) em vez de abrir a pasta pessoal, fechada de propósito em `src/host.ts:168`. Os avisos funcionam sem mudança, pois `src/relay.ts:185` avisa sessões sem card.

## 7. Terminal hoje

Tudo em `src/terminal.ts`, 140 linhas:

- Servidor tmux próprio (`-L otg`), uma sessão tmux por terminal, no máximo 12 (`src/terminal.ts:100`). Criado com systemd-run para sobreviver ao reinício do host (105).
- Um cliente tmux em modo controle por terminal (51). A saída vira evento a cada 30 ms (57 a 74); a tela inicial vem de capture-pane com 2000 linhas (112).
- Ações: list, open, snapshot, close, resize, input (116). Pasta inicial sempre de um projeto ou sessão (`src/host.ts:1123`).
- **Não há** nome, dono, abas, divisões nem ordem salvos. O tamanho é um só para quem estiver olhando.
- O id do painel em `%output` é descartado (70 a 72): dois painéis na mesma sessão tmux se misturariam.
- Pela VPS, cada bloco digitado é um job HTTP; digitação rápida disputa o limite de 24 jobs.

## 8. Como os anexos chegam a cada agente

Envio em partes de 1 MB, até 200 MB por arquivo, 5 GB no total e 10 por mensagem; o tipo é lido dos bytes (`src/uploads.ts:10`, 23, 132). `src/host.ts:928` prepara e entrega:

| Tipo | Claude (`src/uploads.ts:182`) | Codex (195) | Antigravity (202) |
|---|---|---|---|
| Imagem | base64 até 5 MB | caminho local | bloco, se o agente aceitar |
| PDF | documento até 20 MB | caminho no texto | recurso ou link |
| Vídeo | até 8 quadros e a fala | quadros e a fala | quadros e a fala |
| Áudio | transcrição | transcrição | bloco de áudio ou transcrição |
| Outro arquivo | caminho no texto | caminho no texto | recurso ou link |

Quadros e transcrição saem de `hear` (`src/uploads.ts:165`), com ffmpeg. A transcrição pode ser local, Gemini ou OpenAI (`src/host.ts:1012`, `src/voice.ts:19`) e, sem escolha salva, **só acontece se o motor local estiver instalado**; senão a mensagem diz que o áudio não foi transcrito. O Codex anuncia só imagem e arquivo (`src/agents.ts:299`).

## 9. Instalação e atualização do host

- `scripts/install-host.sh`, também em `/install.sh`: exige git e Node 24 ou mais novo, clona e chama `setup`. Não instala Node nem os agentes no Linux.
- `src/setup.ts:483`: detecta termux, linux, macos ou outro (`src/setup.ts:29`), acha projetos, grava host.json com cópia, troca o código de ativação por credencial (`src/setup.ts:455`).
- Serviço: unit systemd do usuário (`src/setup.ts:189`), serviço do Termux (301) ou script (219). macOS não ganha serviço nativo.
- Atualização: só por `scripts/atualizar-pc.sh`, à mão. Recusa árvore suja, faz cópia, reinicia, espera a conexão e desfaz se falhar. **Não há rota nem botão de atualizar.**
- Relay: `deploy/Dockerfile.relay` e `deploy/compose.yaml` (disco só leitura, sem privilégios, Postgres em rede interna, cópia diária).

Impedimentos para outras pessoas usarem:

- O endereço padrão do relay é fixo em `src/setup.ts:427` e `src/setup.ts:506`. Quem esquecer `--relay` envia o código de ativação a um servidor que não é o seu.
- Máquina nova precisa ser cadastrada à mão em relay.json; não há rota para criar (`src/relay.ts:318`).
- O setup não trata de linger. Sem ele, o serviço de usuário para quando a pessoa sai da VPS.

## 10. Pontos de extensão

### 10.1 Métricas da máquina

- Módulo novo ao lado de `createRuntime` (`src/host.ts:191`), lendo /proc e statfs. Load, RAM, swap, disco e rede não pedem root. Em Termux e macOS, declarar o que falta em `abilities`.
- Rota nova GET (ex.: /v1/machine) em `src/host.ts:1437` e na lista de `src/relay.ts:447`.
- Tempo real: evento no hub só quando `watched()` (`src/host.ts:202`). Não usar o anel como histórico, pois ele guarda o que as conversas precisam para retomar.
- Histórico: tabela nova no SQLite com médias e expurgo; amostragem em `timers` (`src/host.ts:1596`).
- Identidade (usuário, IP, sistema): `machine` em `src/host.ts:190`. Para aparecer com o PC desligado, também em `MachineRecord` (`src/relay.ts:15`), no que o poll recebe (linha 404) e na resposta do login (linha 290).

### 10.2 Serviços e contêineres

- Base pronta: `src/runtime.ts:388` junta portas, contêineres, túneis e processos; `matchProject` (115) liga pasta a projeto.
- Falta: unidades systemd, sites do Caddy, docker stats, imagens, volumes, disco por projeto, linguagem e versões. `src/engine/discover.ts:16` já reconhece alguns tipos de projeto e `manifestUrl` (32) já lê a URL publicada.
- Limites: `ss` não mostra o processo de outros usuários (`src/runtime.ts:271`); controlar contêiner exige que a pasta do compose seja de um projeto cadastrado ou dockerAll (339, 373). Na VPS de deploy é preciso cadastrar as pastas ou usar dockerAll.
- Disco por projeto é caro: calcular em segundo plano e guardar. Rede por projeto só sai fácil para contêineres; em bare metal exige cgroup por serviço (**Inferência**).

### 10.3 Ações administrativas

- Trava: repetir `src/host.ts:1533`. Hoje /v1/runtime, /v1/dns e /v1/settings não têm trava.
- Ações demoradas (instalar, atualizar) passam dos 22 s do job. Precisam responder com um id e seguir por eventos; o padrão de repetir com a mesma chave já existe em `src/host.ts:1544`.
- Privilégio: o host é usuário comum. A unit gerada pelo setup permite sudo; `deploy/otg-host.service:15` tem NoNewPrivileges, que impede. Sugestão: catálogo fechado de ações, nunca texto livre com sudo, com ajudante privilegiado pequeno.
- Criar tabela de auditoria: quem, o quê, quando, resultado.
- O host atualizar a si mesmo mata o próprio job: o processo de atualização precisa ficar fora do serviço (como em `src/terminal.ts:105`).

### 10.4 Multiusuário com papéis

- Lugar natural: relay, que já é a porta de todos. Trocar `checkPassword` e o login (`src/relay.ts:256`, 285) por usuários e fazer `scopeOf` (249) devolver papel e máquinas.
- O papel precisa seguir no job (`src/relay.ts:493`) até `Request` (`src/common.ts:11`); hoje só vão elevated e webLogin.
- O host precisa filtrar inventário (1463), busca (1444), detalhe (1488), eventos (1439) e ações, e sessions precisa de dono. O relay filtra o próprio espelho em `src/relay.ts:470`.
- Onde guardar: o Postgres é opcional e só atende o quadro; access.json não serve para usuários e grupos. Decidir se o Postgres passa a ser obrigatório. O tenant do quadro é da instalação, não da pessoa.
- Conexão direta ao host (rede local) não passa pelo relay: definir se mantém só o dono.
- Separação real entre pessoas na mesma máquina exige usuários diferentes do sistema: agentes e terminais rodam com o usuário do host e leem tudo dele (**Inferência**).
- Compatibilidade: Android e relógio usam as rotas e os tokens atuais; aparelho antigo deve virar dono.

### 10.5 Terminal com várias sessões

- Caminho de menor risco: manter uma sessão tmux por painel e guardar só o desenho (abas, abas internas, divisões, nomes, dono) em tabela nova. O protocolo atual já aceita vários ids ao mesmo tempo e cada painel tem tamanho próprio.
- Usar painéis do tmux exigiria ler o id em `src/terminal.ts:70` e endereçar entrada e tamanho por painel.
- Rever o limite de 12 (100), pois cada divisão conta.
- Novas ações entram em `src/terminal.ts:116`; nenhuma rota nova é necessária.
- SSH para outra máquina: abrir com um comando inicial escolhido de uma lista salva. A pasta inicial hoje exige projeto (`src/host.ts:1534`).
- Desktop remoto não cabe neste canal: precisa de WebSocket no relay e no host, e a conexão do host hoje é só long poll.

## 11. Testes

`bun run check` roda `node --test` em `test/**/*.test.ts`. Apoio: `test/host-app.ts` (host com agentes falsos) e `test/kanban/support.ts`.

| Área | Arquivos |
|---|---|
| Acesso e escopo | test/access.test.ts, test/otg.test.ts |
| Host, turnos, eventos | test/host.test.ts, test/turns.test.ts, test/live.test.ts, test/reliability.test.ts |
| Agentes | test/agents/, test/capabilities.test.ts |
| Servidores e DNS | test/runtime.test.ts, test/dns.test.ts |
| Isolamento, banco | test/isolation.test.ts |
| Instalação | test/setup.test.ts |
| Quadro e motor | test/kanban/ |
| Provas dos requisitos | test/provas.test.ts confere que as provas citadas em docs/requisitos.md existem: renomear teste ou trecho citado quebra |
