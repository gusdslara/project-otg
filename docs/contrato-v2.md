# Contrato v2 (web, Android, Wear, host e relay)

Base: `/pc/<pc>/v1/...` pelo relay, ou `/v1/...` direto no host. `Authorization: Bearer`. POST leva `Idempotency-Key`;
repetir a mesma chave devolve a mesma resposta. Erros: `{error}` com status HTTP. Datas em ms desde a época.
O que já existe em `src/host.ts` continua válido; este arquivo descreve o que é novo.

## Eventos
`GET /v1/events?after=<seq>&epoch=<epoch>` responde `text/event-stream` (ler com fetch, por causa do cabeçalho).
Cada item: `id: <seq>` e `data: {"seq","type","at",...}`. Comentário `: ping` a cada 15 s.
O primeiro item é `{"type":"hello","epoch","seq"}`. Se a época mudou ou o histórico não alcança `after`, vem
`{"type":"reset"}`: buscar inventário e conversa de novo. Sem eventos por 40 s, reconectar.

| type | campos |
|---|---|
| session | session (linha do inventário) |
| session.removed | id |
| pending | pending (mesmo formato do inventário) |
| pending.done | id, session |
| message | session, message |
| message.update | session, message (mesma sequence, ferramenta que terminou) |
| draft | session, offset, text (substitui o rascunho a partir de offset; offset 0 e text vazio limpam) |
| activity | session, activity ou null |
| queue | session, queue |
| usage | session, usage |
| aside | session, aside (uma pergunta à parte: feita, respondida ou com erro) |
| upload | id, received, size, state |
| terminal | id, offset, data (base64) |
| terminal.closed | id |
| card | card (resumo) — vem do relay |
| card.event | card (id), event — vem do relay |

## Mensagens
`{sequence, role: user|assistant|tool|system, text, at, tool?, attachments?}`
- `cards`, numa mensagem `system`: `[{id, number, title}]`, os cards que saíram da conversa ali.
- `tool`: `{id, name, kind: read|edit|command|search|web|agent|plan|other, title, input, output, state: running|done|error, startedAt, endedAt, truncated, diff?, todos?, parent?}`
  - `review`, no resultado de uma revisão: `{level?, findings: [{title, detail?, file?, line?, scenario?, category?, severity?: important|pre_existing|nit, verdict?: CONFIRMED|PLAUSIBLE, outcome?: fixed|skipped|no_change_needed, card?: {id, number}}]}`. `card` aparece quando o achado virou card.
  - `diff`: `[{path, added, removed, patch}]` (patch unificado). `todos`: `[{text, state: pending|in_progress|completed}]`.
- `attachments`: `[{id, name, mime, size, kind: image|audio|video|pdf|file}]`

`GET /v1/sessions/:id?full=1&before=<sequence>` devolve mensagens inteiras (até 60), com `sequence` e `before` igual à
primeira sequence quando há mais antigas. Sem `full=1` vale o formato antigo, em pedaços, usado pelos apps atuais.

Com `full=1`, a resposta ganha `queue`, `usage`, `mode`, `todos`, `cwd`, `branch`, `card` e mensagens com os campos acima.
`usage`: `{contextTokens, contextWindow, inputTokens, outputTokens, costUsd}` (campos ausentes quando o agente não informa).

## Sessões
- `POST /v1/start` e `/v1/message` aceitam `attachments: [id]`, `mode: default|acceptEdits|plan|auto|bypassPermissions` (sem `mode`, vale o `usualMode` das capacidades do agente), `model`, `effort`.
- `POST /v1/message` com o agente ocupado entra na fila (202, `queued: true`). `now: true` interrompe e envia antes da fila.
- `POST /v1/queue {session, action: remove|move|edit|send|continue, id, text?, before?}`
  - `send`: a mensagem `id` passa na frente das outras e vai agora, também com a IA trabalhando (o turno para, e o resto da fila segue depois dela). `continue`, sem `id`: solta a fila que parou com um erro ou com a pessoa. Os dois devolvem `{queue, session}`; com a fila vazia, ou a mensagem já fora dela, 409.
  - Quando a IA do Claude Code já respondeu e só espera o que deixou em segundo plano (`activity.phase: "waiting"`), a fila segue no mesmo programa, sem encerrar o que roda. A conversa só fica concluída quando isso termina.
- `POST /v1/session {session, action: rename|archive|unarchive|pin|unpin|dismiss|restore, title?}`
  - `dismiss`: o dono diz que a conversa já terminou. Ela passa a `situation: "idle"` com `dismissed: true`, desiste de continuar sozinha e deixa de pedir atenção, até a IA trabalhar de novo ou vir um `restore`. Vale também para conversa de terminal. Trabalhando, responde 409.
  - `compact {keep?}`: a IA troca a conversa por um resumo, guardando o que `keep` pede (só o Claude Code). Trabalhando, entra na fila (202, `queued: true`), uma vez só (409).
  - `compact-at {at}`: em quantos tokens a conversa se compacta sozinha. Um número a partir de 67000, `"off"` para nunca (só o Claude Code), ou `null` para o padrão do agente. Vale já no turno aberto. O Antigravity compacta, mas responde 409 a este.
  - `ask {question, after?}`: pergunta à parte, respondida por quem conhece a conversa sem entrar nela, também com a IA trabalhando. Responde 202 com `{aside}`, e a resposta chega pelo evento `aside`. `after` é o `id` de uma pergunta anterior: a nova leva as respostas daquele assunto. Até 3 ao mesmo tempo (409).
  - `forget-asides {thread}`: apaga um assunto inteiro.
  - `suggest-cards {message}`: separa as tarefas em aberto de uma resposta da IA, com um modelo pequeno do Claude Code da máquina. Devolve `{cards: [{title, spec, acceptance?, priority?}]}` e não cria nada. Exige `cards.create`.
  - `make-cards {message?, project?, cards: [{title, spec, acceptance?, priority?: low|normal|high, finding?}]}`: cria até 30 cards em Ideias e devolve `{cards: [{id, number, title}]}`. `finding` é a posição do achado na revisão de `message`; o que já tem card é pulado, e repetir o pedido não duplica. Numa conversa geral `project` é obrigatório. Exige `cards.create`.
- `start`, `resume` e `message` com uma revisão cobrada fora do plano (`/ultrareview` ou `/code-review ultra`, no Claude Code) respondem 409 sem `paid: true`, que a tela só manda depois de mostrar o preço.
- `GET /v1/sessions/:id?context=1` → `SessionContext` (`shared/usage.ts`): `{known, why?, total, window, parts: [{id: messages|system|mcp|memory|skills, tokens, items?}], later?, auto, chosen, compactedAt?, can: {now, keep, off, at?: {min, max}, why?}}`. A conta não gasta resposta nem muda a conversa. `known: false` quando o agente não conta do que o contexto é feito; o que não dá para fazer vem em `can.why`. Uma máquina anterior ignora a consulta e responde com a conversa.
- `GET /v1/sessions/:id?commands=1` e `GET /v1/sessions/commands?agent=&project=` → `SlashReport` (`shared/slash.ts`): `{agent, known, items: [{name, description?, hint?, aliases?, own?}]}`. São os comandos de barra que o agente diz ter naquela pasta; `own` marca os da pessoa ou do projeto. `known: false`: ele não respondeu, e a lista é a que o OTG conhece.
- `GET /v1/sessions/:id?asides=1` → `{items: [{id, session, thread, question, answer, state: asking|done|error, reason?, at, endedAt?}]}`. Uma máquina anterior ignora as três consultas e responde outra coisa.
- `GET /v1/sessions/:id?agents=1` → `{known, items: [{id, role, type?, model?, status: running|done|stopped, summary?, tool?, startedAt?, endedAt?, actions}], now}`. `known: false` quando o agente não guarda a conversa de cada subagente (só o Claude Code guarda).
- `GET /v1/sessions/:id?agent=<id>` → `{agent, messages, cut, now}`, com as mensagens no formato acima. `cut: true` quando parte do meio não coube. Uma máquina anterior ignora as duas consultas e responde com a conversa.
- `GET /v1/search?q=` → `{items:[{session, title, project, agent, at, snippet}]}`

## Anexos (partes de 1 MiB, até 4 em paralelo, retomável)
- `POST /v1/uploads {name, size, mime, sha256?}` → `{id, chunkSize, parts, received: []}`
- `POST /v1/uploads/:id/part {index, data: base64}` → `{received}` (repetir uma parte é seguro)
- `GET /v1/uploads/:id` → `{id, state: open|ready, parts, received, size, name, mime, kind}`
- `POST /v1/uploads/:id/complete` → anexo pronto; `POST /v1/uploads/:id/cancel`
- `GET /v1/uploads/:id/content?part=n` → `{data: base64, part, parts, mime}`
Limite: 200 MB por arquivo, 10 por mensagem.

## Pasta do projeto
`target` é `{project}` ou `{session}` (usa a pasta da sessão).
- `POST /v1/git {target, action: status|diff|log|stage|unstage|discard|commit|push|pull|branches, path?, staged?, message?, confirm?}`
  - status → `{branch, upstream, ahead, behind, files:[{path, index, worktree, added, removed}]}`; diff → `{files:[{path, added, removed, patch}]}`
- `POST /v1/files {target, action: list|read|write, path, content?, hash?}`; read → `{text, hash, truncated, binary}`, write exige o hash lido (409 se mudou)
- `POST /v1/terminal {action: open|input|resize|close|list|snapshot, id?, target?, data?, cols?, rows?}`. Exige aparelho liberado ou `POST /v1/elevate {password}` no web (sem máquina no caminho; vale 1 h e renova com o uso). 403 pede a senha de novo.
- `GET /v1/devices` e `POST /v1/devices {action: terminal|revoke, device, allowed?}` também exigem `elevate`.
- `GET /v1/devices/adb` e `POST /v1/devices/adb {action: pair|open|resume|close, device, …}` são outra coisa: aparelhos Android ligados à máquina por adb. Ver [Aparelhos por adb](aparelhos-adb.md#5-contrato).

## Avisos no navegador
- `GET /v1/push` → `{publicKey}` (VAPID, base64url); 503 sem armazenamento no relay.
- `POST /v1/push {action: subscribe, subscription}` (o `PushSubscription.toJSON()`) e `{action: unsubscribe, endpoint}`. Exige login com senha.
- O service worker recebe `{title, body, tag, hash}`. O texto nunca leva comando nem conteúdo da conversa.

## App Android
- O app abre o console em `/?app=android` numa WebView e oferece `window.OtgNative` (objeto com métodos síncronos que devolvem texto):
  `session()` → JSON `{pcs:[{id, name, prefix: "/pc/<id>", token}], theme}`; `expired(pcId)`; `back()` (o console avisa que não há mais para onde voltar);
  `openExternal(url)`; `haptic(kind: tick|success|error)`; `setBadge(texto)`.
- Com `OtgNative` presente, o console usa essas credenciais, sem tela de login nem cofre, e esconde a instalação do PWA.
- O app chama `window.otgBack()` no botão voltar (devolve true se tratou), `window.otgOpen(hash)` ao tocar numa notificação e `window.otgShare(files)` ao receber um compartilhamento.
- `POST /v1/devices {action: create, name, direct: true}` (com `elevate`) → `{token, id, machine, direct}`, credencial própria do aparelho, revogável. `direct: true` é o app dizendo
  que na rede local manda à máquina o nome recebido em `direct`, e nunca o token; `direct: null` na resposta diz que a máquina não conhece o aparelho, e tudo passa pelo relay. Sem isso, como no
  app 0.3.1, o token só vale na máquina em que foi criado (`limited: true`), e quem não é administrador recebe 409.
- Rotas do console: `#/` Entrada, `#/s/<sessão>?pc=<id>`, `#/kanban`, `#/kanban/<card>`.

## Repositórios e Kanban (respondidos pelo relay, com qualquer máquina ligada ou não)
Base `/v1/kanban/...`, sem máquina no caminho. Mesmo Bearer. `GET /v1/kanban/events?after=` segue o formato de eventos.
- Colunas (`column`): `ideas`, `todo`, `coding`, `ready`, `review`, `delivered`. Rótulos: Ideias, A fazer, Em andamento, Pronto, Review, Concluído.
  A tela tem mais uma, **Espera você**, que não existe no contrato: os cards de `coding` com `situation` de pergunta, permissão, impedida, falha, interrompida ou pausada.
- `stage` (o que está acontecendo): `idle, queued, preparing, coding, testing, opening_pr, waiting_review, reviewing, merging, waiting_publish, publishing, checking, done`.
- `flag`: `null | needs_you | paused | failed`, com `flagReason`.
- card: `{id, number, version, title, spec, acceptance:[{text, done}], priority: low|normal|high, column, stage, flag, flagReason, position,
  project:{id, name, repo, host, path}, coder:{agent, model, effort}, reviewer:{agent, model, effort}, automation:{review, publish},
  attempt, maxAttempts, session:{host, id}, reviewSession, branch, pr:{number, url, state}, tests:{state, summary}, review:{state, summary},
  deployment:{state, url, sha, healthy, checkedAt}, url, costUsd, createdAt, updatedAt}`
- event: `{seq, card, author: user|coder|reviewer|system, kind: comment|plan|decision|blocker|state|pr|tests|review|merge|publish, text, url?, at, important}`
- `GET /v1/kanban/board` → `{cards, projects, controls:{paused, running, perHost}}`
- `POST /v1/kanban/cards {title, spec, acceptance, project, priority, column?, coder?, reviewer?, automation?}`
- `PATCH /v1/kanban/cards/:id {version, ...campos}` (409 com o card atual se a versão mudou)
- `POST /v1/kanban/cards/:id/move {column, before?, version}`; `GET /v1/kanban/cards/:id` → `{card, events}`
- `POST /v1/kanban/cards/:id/comment {text, toSession}`
- `POST /v1/kanban/cards/:id/action {action: pause|resume|take_over|retry|cancel|publish|archive}`
- `GET /v1/kanban/projects`; `PATCH /v1/kanban/projects/:id {enabled, targetBranch, testCommand, deployCommand, url, autoStart, autoReview, autoPublish, coder, reviewer, maxAttempts, maxMinutes, budgetUsd}`
- `POST /v1/kanban/projects/:id/domain {domain, name, ttl?}` cria o DNS só se o endereço estiver livre. `created: false` quer dizer que ele já existia e já apontava para a VPS. Sem credencial no relay responde 503 com `setup: true`, e o cliente pede à máquina: `POST /v1/dns {action: 'provision', domain, name, ttl?}` usa o token da Hostinger e o IP padrão salvos na aba Rede da máquina, em Credenciais DNS, com as mesmas regras; depois grava o endereço com `PATCH /v1/kanban/projects/:id {url}`.
- `POST /v1/kanban/controls {paused, reason?}` é a parada geral.

Movimento permitido a pessoas: ideas↔todo; ready→review (autoriza review e merge); ready|review→todo (refazer); qualquer→ideas quando parado.
`coding`, `ready` e `delivered` só recebem cards pelo motor.

### Detalhes do Kanban
- `after` (fila de cards, `shared/sequence.ts`): o card que vem antes, `{id, number, title, column, situation, project: {id, name, host, path}}`, enquanto este está em Ideias ou A fazer;
  depois, e sem ninguém antes, `null`. `title` e `project` são `null` para quem não alcança aquele projeto. Só `column: 'delivered'` solta. Os arquivados sem concluir já vêm pulados.
- `release`, em A fazer: `turn` (começa sozinho na vez dele), `now` (a pessoa mandou começar já) ou `null` (espera liberar: os que estavam lá antes da fila).
  Relay antigo não manda `after` nem `release`: a tela esconde a sequência.
- `POST cards` e `PATCH cards/:id` aceitam `after: id | null`; sem o campo, nada muda. 404 para card que a pessoa não alcança; 409, com o motivo, para o próprio card, a volta (direta ou
  não), um arquivado, um card de conversa ou um que já começou. Na rota da máquina, `POST /host/:pc/kanban/card` aceita `after` só de um card dos projetos dela, e a resposta repete `after`
  quando a ordem foi guardada (sem ele, o relay é antigo).
- Mover de Ideias para A fazer, ou criar lá, libera o card: ele começa na vez dele, com `enabled` ligado. Quem fica antes segura também `start` e `resume`.
- Ação `start` libera um card que já estava em A fazer sem liberar, e dispensa esperar o limite de uso; `resume` e `retry` também liberam. Projeto descoberto começa com `enabled: false`.
- O quadro e os eventos trazem `excerpt` no lugar de `spec`; o texto completo só vem em `GET /cards/:id`.
- card também tem `hold`, `edited`, `inherits: {coder, reviewer, review, publish}` e `worktree`. `null` em `coder`, `reviewer` ou `automation.*` volta a herdar do projeto.
- projeto: `{id, name, repo, host, path, available, enabled, pausedReason, targetBranch, testCommand, detectedTestCommand, deployCommand, url, urlDetected, check?: {ok, at, status?, why?}, autoStart, autoReview, autoPublish, coder, reviewer, maxAttempts, maxMinutes, budgetUsd, failures}`. `check` é a última conferência de `url` feita pelo painel; chega também em um evento `project` sem `id`, que não fica guardado.
- Em `needs_you`, `resume` aprova exatamente o que `flagReason` descreve; a tela mostra "Aprovar" quando `hold` não é pergunta.
- Eventos do fluxo: `card {card}`, `card.event {card, event}`, `project {project}`, `controls {controls}`, além de `hello` e `reset`.
- `version` só muda com edição, coluna, selo ou ação do dono.
- Agentes aceitos em cards: `claude` e `antigravity`. Sem banco configurado, tudo responde 503.
- Configurações novas da máquina em `/v1/settings`: `transcription` (`off|local|gemini|openai`) e `autoResume` (`on|off`). O modo `auto` não existe no Antigravity.

# Contrato v2.1 (24/12/2026)

Vale por cima do texto acima. Os campos antigos (`status`, `state`, `live`) continuam iguais para os apps já instalados;
**telas novas leem só `situation`**.

## Estado único
`shared/situations.json` é a única fonte de rótulo, tom, cor, ícone Lucide, ordem de urgência (`rank`), se precisa do dono (`needsYou`) e se o aviso
toca (`sound`). Servidor (`src/contract.ts`), web e Android leem esse arquivo; nenhum texto ou cor de estado é repetido no código.
Um teste em cada plataforma confere que todo valor tem ícone. Cor nunca é o único sinal.

Toda linha de sessão (inventário, evento `session`, detalhe) traz:
- `situation`: `working | question | permission | blocked | interrupted | error | done | idle`
- `situationText`: frase curta em português ("Pergunta: qual banco usar?", "Limite de uso até 14:30", "Executando bun test"), mascarada, até 140 caracteres
- `situationAt`: quando entrou nesse estado
- `progress`: `{percent, done, total, label}`. Vem da lista de tarefas da IA; `percent` é null sem lista. `label` é a tarefa atual
- `tests`: último resultado visto na conversa (`TestReport`, `source: agent`) ou null
- `cardRef`: `{id, number, title, titleBy}` do card ligado, do motor ou automático, ou null. `titleBy`: `auto` (provisório), `ai` ou `user`

Regras: pergunta e permissão vêm do pedido aberto; recusa, limite de uso ou de tokens e login vencido são `blocked` com motivo; fim sem resultado ou
processo morto é `error`; interrupção é `interrupted`; conversa sem turno é `idle`. Entre dois itens da fila continua `working`.
Sessões do terminal seguem o mesmo vocabulário, com verificação própria da máquina a cada 10 a 15 s, sem depender de tela aberta.

## Avisos
Quem avisa: o relay no navegador e o app Android no aparelho, sempre na **mudança** para um estado com `needsYou`, `interrupted` (só se não foi o dono),
`done` ou `delivered`. Etiqueta por sessão ou card. Sessão ligada a card avisa uma vez só: pelo pedido da sessão enquanto ele existir, senão pelo card.
Lote reenviado ou reinício não toca de novo. Máquina fora do ar por mais de 5 minutos gera um aviso único ("Casa saiu do ar"), que some na volta.

## Capacidades
Cada item de `inventory.agents` ganha `capabilities`: `{ready, reason, modes: [], attachments: [], questions, plan, cards: {coder, reviewer, reason}}`.

Desde a 0.23.0 cada um traz também `listing`: `{from, asking, at, error}`, que diz de onde veio a lista de modelos (`agent`: o agente disse; `saved`: a última que ele disse, guardada em `modelos.json` na pasta de dados da máquina; `known`: ele nunca disse, e vão os modelos que o OTG conhece). `POST agents` com `{action: 'models', agent}` pergunta de novo.
O inventário ganha `capabilities`: `{command, transcription, terminal, images}`, cada um `{ready, reason}`. As telas mostram desabilitado com o motivo.
`inventory.projects[]` ganha `available` e `reason`: uma pasta ruim nunca derruba o host.
Conversas abertas na própria pasta pessoal da máquina (`~`), fora de qualquer projeto, vêm com `project: "pasta-pessoal"`, um projeto com `available: false`: dá para ler, ver o card e responder pedidos do hook; quem alcança a máquina inteira e pode abrir conversa geral também continua a conversa e usa a fila dela, e os outros recebem 403. Arquivos, git e terminal dessa pasta respondem 403 para todos. Quem quiser abri-los inclui a pasta em `projects` no `host.json`.

## Imagens
- Imagens que a IA abre ou produz em ferramentas viram `attachments` da mensagem da ferramenta.
- `GET /v1/uploads/:id/content?size=thumb` devolve `{data, mime, width, height}` com até 320 px e 60 KB. Sem `size`, como antes.
- Card: evento `kind: 'evidence'` com `images: [{id, width, height, caption, mime}]`. `GET /v1/kanban/evidence/:id?size=thumb|full` → `{data, mime, width, height, host}`; imagem de card de outra máquina responde 404.
- `POST /v1/kanban/cards/:id/evidence {name, mime, data, caption?}` (até 1,5 MB): print enviado pelo dono. Funciona com a máquina desligada.
- Anexo desconhecido em comentário é recusado com 400, nunca descartado calado.

## Card
Campos novos em todo card: `situation`, `situationText`, `situationAt` (mesma tabela), `progress`, `now` (o que a IA faz agora, curto), `origin`,
`tests` como `TestReport` ou null, `environment: 'main' | 'dev'`.
- `progress.percent` é calculado no relay a partir de fatos e **nunca diminui na mesma rodada**: preparando 3; em andamento 5 + 50 × f; testando 60; testes
  aprovados 70; PR 73; em review 80; aprovada 88; mesclado 94; publicando 96; conferindo 98; Concluído 100. f junta tarefas da IA (peso 0,7) e critérios
  (peso 0,3); com um só, ele vale tudo. Zera apenas ao refazer, tentar de novo ou começar de novo.
- Evento `card.live {card, percent, now, situation, situationText, tests}` chega sem `id:`, não move o cursor e não fica gravado. O `GET /board` já traz o valor atual.
- Motivos de `situation`: `offline` quando a reserva venceu porque a máquina sumiu; `queued` quando espera vaga; `review` e `publish` quando esperam o dono.
- Comentário para a IA responde `delivered: 'now' | 'next_round' | 'reopened'`, ou 409 com o motivo. Nunca é aceito para se perder.

### Card automático de sessão (`origin: 'session'`)
Sessão sem card vira card na hora, com título provisório e depois com o título feito por IA. O motor **nunca** assume esses cards.
- máquina → relay: `POST /host/:pc/kanban/session {session, path, title, titleBy: 'auto'|'ai', agent, situation, situationText, progress, tests, now, costUsd, startedAt,
  events: [{key, author, kind, text, important, images?}]}` → `{card: CardRef, archived}`. Repetível: a chave é a sessão.
- Colunas: trabalhando, pergunta, permissão, impedida, falha → `coding`; terminou, com o fim provado → `delivered`, uma vez por fim: depois de `reopen` ele fica em `ready` e o mesmo fim não o conclui de novo; terminou sem a prova → `coding`, `situation: blocked`. A ação `conclude` também leva a `delivered`. Nova mensagem na
  conversa volta para `coding`. Progresso até 90 sem a prova e 95 com ela, enquanto não for concluído.
- `check: {state: 'checking' | 'complete' | 'pending' | 'unsure', items: string[], at, owner?: true}` vai com `situation: done`, da máquina ao relay e no card, e está também em `session.check` do inventário (só com `situation: done`; `null` quando não há o que dizer ou a pessoa já concluiu). `owner` diz que o que falta só a pessoa pode fazer. `items` diz, em português, o que
  ficou em aberto (até 6). `checking` aparece como trabalhando. Máquina que não manda `check` segue indo para `ready`, mas concluir pede confirmação.
- `POST /host/:pc/kanban/messages` responde também `concluded`: as conversas da máquina cujo card foi concluído há pouco, para a lista delas parar de dizer que algo está em aberto.
- Ações aceitas: `conclude`, `reopen`, `archive`. As outras respondem 409. `conclude` com a IA trabalhando responde 409; com pergunta ou permissão aberta, ou sem `check.state: 'complete'` numa conversa que terminou, responde
  `409 {error, force: true}`, e a tela pode repetir com `{action: 'conclude', force: true}` depois de o dono confirmar. Concluir não responde o pedido. Comentário vira mensagem para a sessão. Editar título ou descrição é do dono e vale para sempre.
- Título: `summary` do Claude, título do agy, nome do Codex; sem isso, uma chamada curta e barata; sempre em português, até 60 caracteres, dizendo o que está sendo feito.
- `POST /v1/start` e `/v1/message` aceitam `voice: true` (o texto é uma transcrição); a mensagem fica com `how: "voice"`. `start` aceita também `parent` (a conversa que a abriu) e `priority`.
- `GET /v1/resources`: medidas, nível (`ok | tight | critical`), regras e quem trabalha ou espera, na ordem. `POST /v1/resources {action: priority | pause | continue | rules}`; `rules` pede `machines.manage`. A forma está em `shared/resources.ts`, e o evento `resources` traz o resumo que vai no inventário.
- Ajuste por máquina em `/v1/settings`: `sharpen: all | voice | off` (padrão `all`).
- Ajuste por máquina em `/v1/settings`: `delivery: on | off` (padrão `off`). Ligado, a máquina confere a entrega ao fim do turno e, faltando algo, manda a IA terminar, uma vez por pedido. Fica na conversa como mensagem de sistema com `resumed: true`.
- `PATCH /machines/:id` e `configure` em `/v1/machine` aceitam `icon` (a lista está em `MACHINE_ICONS`; `null` volta ao do papel), e a máquina passa a trazer `icon`.
- Uma mensagem que interrompeu a IA traz `over`: o número da primeira mensagem que ficou pela metade. A IA recebe esses pedidos junto dela.
- Ajuste por máquina em `/v1/settings`: `autoCards: all | otg | off` (padrão `all`: também as abertas no terminal, só as que trabalharem depois da ativação).
- Parado em `ready` por 7 dias: arquiva sozinho, com registro.

### Ambiente de dev (desligado por padrão)
`project.dev`: `{enabled: false, branch: 'dev', deployCommand, url}`. Só liga com os três preenchidos, branch e endereço diferentes dos de produção. Ligado, o card nasce da
branch de dev, faz merge nela e publica com o comando de dev; levar para a main é passo separado, ainda não automático. Desligado, tudo segue na main.

### Codex em cards
Aceito em `coder` e `reviewer` quando `capabilities.cards` da máquina permitir. Ambiente limpo, revisor em `read-only`, MCP do card. O sandbox é provado antes; se falhar, a tela explica.

## Codex: sair do isolamento
Pedido do Codex com `reason`, ou repetido depois de falhar no isolamento (`approvalId` de `sandbox-retry`), é outra permissão: título próprio (“fora do isolamento”) e “permitir nesta conversa” que não se
mistura com a do mesmo comando dentro do isolamento. “Permitir sempre” grava a regra do próprio Codex, que roda o comando fora do isolamento, e o rótulo diz isso.

## Voz
- `POST /v1/transcribe {upload}` → `{text}`; sem provedor, 503 com `setup: true` e o que fazer em `error`. `text` vazio quer dizer que ninguém falou: a tela avisa e não escreve nada.
  Pode levar mais que os 22 s do relay (504): repetir com a mesma `Idempotency-Key` espera a transcrição em andamento.
- Quem transcreve: `settings.transcription` é `local | gemini | openai | off` (vazio volta ao automático). `local` é o motor da própria máquina, instalado por `scripts/install-voice.sh` em
  `~/.local/share/otg-voz`: sem chave, o áudio não sai da máquina, roda em processo separado, um por vez, com até 30 minutos de som. Sem escolha salva, o motor local, quando instalado, atende o ditado
  e os anexos de áudio e vídeo; sem ele, o ditado usa a primeira chave salva e os anexos não são transcritos. `off` desliga tudo.
- `settings.voiceKind`: `gemini | openai | claude`. `claude` usa sempre o Claude da máquina. Gemini e OpenAI só valem com chave e modelo; sem um dos dois, responde o Claude.
- `POST /v1/voice {action}`: a conversa por voz, uma frase por pedido. Pede `sessions.write`. Corpo de até 1,5 MB.
  - `open`: abre o motor antes da primeira frase, que assim não espera os modelos. Responde `{ok: true}` na hora.
  - `hear {audio}`: PCM de 16 bits, 16 kHz, mono, sem cabeçalho, em base64, com até 30 s (413 acima disso) → `{text}`; vazio quando ninguém falou. Quem ouve é quem faz o ditado.
  - `say {text, lang?, voice?}`: até 600 letras; `lang` é `pt | en | es | fr`; `voice` vai de 0 a 9 → `{audio, mime}`, um MP3 em base64. Só o motor da máquina fala: sem ele, 503 com `setup: true`.
  - O som nunca fica no disco além do tempo do pedido. Uma máquina sem `settings.effective.speech` não conhece a rota.
- O inventário traz `settings.effective: {local, transcription, dictation, command, speech}`, o que vale de verdade agora, já descontado o que falta. `local`: o motor de voz da máquina está instalado (`true | false`). `transcription`: quem transcreve os áudios anexados
  (`local | gemini | openai | null`); `dictation`: quem transcreve a fala do dono (sem escolha salva, o motor local ou a primeira chave que houver); `command`: quem interpreta o comando (`gemini | openai | claude | null`); `speech`: quem fala em voz alta (`local | null`).
  `settings.transcription` e `settings.voiceKind` continuam sendo a escolha salva.
- `POST /v1/command {text, names?: {projects?, sessions?, cards?}}` sem Gemini nem OpenAI usa o Claude Haiku da própria máquina. `names` são os nomes que a tela conhece (até 60 por lista, 100 letras cada):
  com eles, um nome dito pela metade ou mal ouvido volta como está na tela. Só o Claude da máquina os recebe; Gemini e OpenAI recebem apenas a frase. A resposta é sempre uma proposta; quem executa é a tela, depois de confirmar.
- Ponte Android: `OtgNative.dictate(id)` e `OtgNative.stopDictation(id)`; o app chama `window.otgDictation({id, state: 'listening'|'partial'|'final'|'error'|'unavailable', text})`.
  `unavailable`: o reconhecedor do aparelho falta, não responde ou não tem português, e nada foi ouvido. O console então grava e pede a transcrição à máquina.
- `window.otgShare(files, text)`: o console pergunta o destino (conversa atual, recente, card ou nova).

## Interrupção
`POST /v1/interrupt` em sessão de card para o motor: o card fica `interrupted` com "Você interrompeu a IA" e só volta com `resume` ou mensagem do dono.

## Detalhes que valem para todas as telas

### Mensagens e ferramentas
- `tool.unfinished: true`: a ferramenta não rodou ou não chegou ao fim (recusada, cancelada, cortada). A tela não a mostra como falha do comando; ela não conta como
  resultado de testes nem em "rodou N comandos".
- `interrupted: true` numa mensagem da IA: o texto foi cortado no meio.
- `final: true` numa mensagem da IA: resposta completa. Se o serviço cair logo depois, a conversa fecha como concluída e nada é repetido.
- Resposta de várias escolhas em `POST /v1/decision`: cabem todas as opções da pergunta mais o texto livre (e nunca menos de 8 itens).

### Card
- `costUsd` é `null` enquanto nenhuma IA informou quanto gastou; `0` quer dizer que informou zero. Antigravity e Codex não informam. Com IAs misturadas no mesmo card, é a soma só do
  que foi informado. O mesmo vale para `card.live` e `usage.costUsd`.
- `tests.previous` e `review.previous`: `true` quando o resultado é da tentativa anterior à que está em andamento. Mostrar apagado, nunca como o estado atual.
- Título: até 200 caracteres; acima disso, 400 com o tamanho e o limite na mensagem.
- `testCommand`, `deployCommand` e `dev.deployCommand` rodam sem shell. `bash -c`, `sh -lc`, `python -c` e parecidos são recusados com 400, também atrás de `env` ou `timeout`: use um script do projeto.
- Mudar um desses comandos exige senha confirmada há pouco ou aparelho com terminal liberado: `403 {error, elevate: true}`. No web, `POST /v1/elevate` e repetir. Salvar sem mudar o comando não pede nada.
- Ação da máquina `POST /host/:pc/kanban/history {card}` → `{events}`: o que já foi dito no card, para o motor informar a IA.

### Quem vê o quê
- Um aparelho pareado por código vê só o quadro das máquinas em que está pareado: listas e eventos vêm filtrados, o resto responde 404, e a parada geral (`/controls`), 403.
  Quem entra com a senha do site vê tudo, e também os aparelhos criados por quem entrou com ela. Na v3, os que uma máquina 0.3.1 ou o app 0.3.1 criou veem só o quadro da máquina deles, e a resposta diz `limited: true`.
- O relay guarda em `access.json`, na pasta de estado, só resumos (hash) dos logins, das confirmações de senha e dos aparelhos do dono. Login vale 8 h, também depois de reiniciar; a confirmação,
  1 h desde o último uso. Trocar a senha do site encerra todos os logins.
- Túnel: só abre para o `tunnel.target` do `host.json`. Sem ele, 409; pedido com outro destino, 403.

### Avisos
- Aviso: `{title, body, tag, hash, clear?, silent?}`. `silent: true` aparece sem som nem vibração. `clear: true` quer dizer que o motivo passou: a tela tira o aviso daquele `tag`. Como o navegador
  exige mostrar algo quando o console não está à vista, ali o texto novo troca o antigo, sem som. Um service worker antigo só mostra o texto.
- Título provisório (`titleBy: 'auto'`) é um pedaço do que o dono escreveu e nunca vai no aviso: card aparece como "Card #7"; conversa, pelo nome do projeto ou da máquina.

### Rotas do console e ponte do app
- `#/nova` abre a janela de nova sessão por cima da Entrada. `#/s/<pc>/<sessão>` abre a conversa; `?lado=<pc>~<sessão>,…` abre outras ao lado. `#/s/<sessão>?pc=<pc>` continua valendo.
- `OtgNative.settings()` abre os ajustes do app (avisos, som, vibração). Pode faltar num app antigo: conferir antes de mostrar o botão.
- `window.otgSession(json)`: o app chama quando uma máquina é pareada, removida ou troca de credencial. O console passa a usar a lista nova sem recarregar a página; se a função não existir, o app recarrega.
