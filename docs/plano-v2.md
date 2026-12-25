# Plano OTG v2

Pedido (2026-12-23): controlar os agentes de qualquer lugar (web, Android, Wear OS), sem SSH, com chat no nível do
Claude Desktop e um Kanban em que a IA programa, testa, revisa, faz merge e publica.

## Decisões do dono
- Merge sempre na `main` por enquanto; `target_branch` é configurável por projeto para ativar `develop` depois.
- Colunas: Ideias, A fazer, Programando, Pronto (PR aberto), Review, Entregue. "Precisa de você" é selo, não coluna.
- Manual: arrastar de Pronto para Review ativa a IA revisora e autoriza o merge se ela aprovar.
- Automático (por projeto): a revisora pega sozinha os cards em Pronto.
- Revisor com agente, modelo e esforço próprios (ex.: Opus 5.5), sempre em sessão nova.
- URL/domínio do projeto aparece no card e na modal.
- Hostinger configura o DNS de projetos novos com TTL baixo.

## Padrões adotados até o dono dizer o contrário
- Publicar por botão no card; automático opcional por projeto.
- 1 card por repositório e até 3 por PC; 3 tentativas por card.
- Cards em Postgres junto ao relay, espelhados no GitHub; host continua em SQLite (PC e Termux, offline).
- O agente nunca recebe credenciais de merge, deploy ou DNS: só o orquestrador as usa.
- Comprar domínio, apagar ou resetar DNS exige confirmação.
- Card editado depois de aprovado volta para aprovação; texto de terceiros no GitHub não entra no prompt.

## Fases
- [x] 0. Correções: reconexão sem perda, inventário grande, permissões longas, estado "esperando", modelos, DNS, erros de tela
- [x] 1. Tempo real (servidor): eventos com retomada, fila de mensagens, turno que continua após reinício
- [x] 1b. Avisos cifrados no navegador (Android usa o fluxo de eventos em primeiro plano)
- [x] 2. Chat: web em React, ferramentas, diffs, planos, subagentes, painéis
- [x] 3. Anexos (servidor): imagem, áudio, vídeo e arquivos com envio retomável
- [x] 4. Kanban assistido (servidor): repos, worktree, testes, PR, review, comentários, URL
- [x] 5. Sem SSH (servidor): terminal, arquivos e git
- [x] 6. Automático (servidor): merge, publicação, limites e parada geral
- [x] Android e Wear OS acompanham cada fase (o que falta provar em aparelho está em [requisitos.md](requisitos.md))
- [x] Produção: relay e casa-vps no ar desde 25/12/2026, pelo passo a passo de [implantacao-v2.md](implantacao-v2.md). Os outros PCs seguem o passo 5 de lá
