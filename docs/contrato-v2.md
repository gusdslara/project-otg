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
| upload | id, received, size, state |
| terminal | id, offset, data (base64) |
| terminal.closed | id |
| card | card (resumo) — vem do relay |
| card.event | card (id), event — vem do relay |

## Mensagens
`{sequence, role: user|assistant|tool|system, text, at, tool?, attachments?}`
- `tool`: `{id, name, kind: read|edit|command|search|web|agent|plan|other, title, input, output, state: running|done|error, startedAt, endedAt, truncated, diff?, todos?, parent?}`
  - `diff`: `[{path, added, removed, patch}]` (patch unificado). `todos`: `[{text, state: pending|in_progress|completed}]`.
- `attachments`: `[{id, name, mime, size, kind: image|audio|video|pdf|file}]`

`GET /v1/sessions/:id?full=1&before=<sequence>` devolve mensagens inteiras (até 60), com `sequence` e `before` igual à
primeira sequence quando há mais antigas. Sem `full=1` vale o formato antigo, em pedaços, usado pelos apps atuais.

Com `full=1`, a resposta ganha `queue`, `usage`, `mode`, `todos`, `cwd`, `branch`, `card` e mensagens com os campos acima.
`usage`: `{contextTokens, contextWindow, inputTokens, outputTokens, costUsd}` (campos ausentes quando o agente não informa).

## Sessões
- `POST /v1/start` e `/v1/message` aceitam `attachments: [id]`, `mode: default|acceptEdits|plan|auto`, `model`, `effort`.
- `POST /v1/message` com o agente ocupado entra na fila (202, `queued: true`). `now: true` interrompe e envia antes da fila.
- `POST /v1/queue {session, action: remove|move|edit, id, text?, before?}`
- `POST /v1/session {session, action: rename|archive|unarchive|pin|unpin, title?}`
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
- `POST /v1/terminal {action: open|input|resize|close|list|snapshot, id?, target?, data?, cols?, rows?}`. Exige aparelho liberado ou `POST /v1/elevate {password}` no web (sem PC no caminho; vale 1 h e renova com o uso). 403 pede a senha de novo.
- `GET /v1/devices` e `POST /v1/devices {action: terminal|revoke, device, allowed?}` também exigem `elevate`.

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
- `POST /v1/devices {action: create, name}` (com `elevate`) → `{token, id, machine}`, credencial própria do aparelho, revogável.
- Rotas do console: `#/` Entrada, `#/s/<sessão>?pc=<id>`, `#/kanban`, `#/kanban/<card>`.

## Repositórios e Kanban (respondidos pelo relay, com qualquer PC ligado ou não)
Base `/v1/kanban/...`, sem PC no caminho. Mesmo Bearer. `GET /v1/kanban/events?after=` segue o formato de eventos.
- Colunas (`column`): `ideas`, `todo`, `coding`, `ready`, `review`, `delivered`. Rótulos: Ideias, A fazer, Programando, Pronto, Review, Entregue.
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
- `POST /v1/kanban/projects/:id/domain {domain, name, ttl?}` cria o DNS só se o endereço estiver livre.
- `POST /v1/kanban/controls {paused, reason?}` é a parada geral.

Movimento permitido a pessoas: ideas↔todo; ready→review (autoriza review e merge); ready|review→todo (refazer); qualquer→ideas quando parado.
`coding`, `ready` e `delivered` só recebem cards pelo motor.

### Detalhes do Kanban
- Ação `start` libera um card em A fazer quando `autoStart` está desligado; `resume` e `retry` também liberam. Projeto descoberto começa com `enabled: false`.
- O quadro e os eventos trazem `excerpt` no lugar de `spec`; o texto completo só vem em `GET /cards/:id`.
- card também tem `hold`, `edited`, `inherits: {coder, reviewer, review, publish}` e `worktree`. `null` em `coder`, `reviewer` ou `automation.*` volta a herdar do projeto.
- projeto: `{id, name, repo, host, path, available, enabled, pausedReason, targetBranch, testCommand, detectedTestCommand, deployCommand, url, urlDetected, autoStart, autoReview, autoPublish, coder, reviewer, maxAttempts, maxMinutes, budgetUsd, failures}`.
- Em `needs_you`, `resume` aprova exatamente o que `flagReason` descreve; a tela mostra "Aprovar" quando `hold` não é pergunta.
- Eventos do fluxo: `card {card}`, `card.event {card, event}`, `project {project}`, `controls {controls}`, além de `hello` e `reset`.
- `version` só muda com edição, coluna, selo ou ação do dono.
- Agentes aceitos em cards: `claude` e `antigravity`. Sem banco configurado, tudo responde 503.
- Configurações novas do PC em `/v1/settings`: `transcription` (`off|gemini|openai`) e `autoResume` (`on|off`). O modo `auto` não existe no Antigravity.
