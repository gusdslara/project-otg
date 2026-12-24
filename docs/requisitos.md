# Requisitos do Project OTG

Fonte: pedidos do dono em 23/12/2026 e 24/12/2026. Cada item só recebe [x] com prova (teste ou captura em aparelho/emulador).
Plataformas: W = web, A = Android, R = relógio (Wear OS), S = servidor (host e relay).

## Sessões e conversa
- [ ] R01 (W A R) Ver todas as sessões do PC: Claude Code, Antigravity (agy) e Codex, abertas pelo OTG ou direto no PC.
- [ ] R02 (W A R) Ler a conversa inteira, com texto chegando ao vivo, ferramentas, planos e mudanças de arquivo.
- [ ] R03 (W A R) Começar uma sessão nova no PC: projeto, agente, modelo e esforço. No relógio, com escolhas curtas e padrões inteligentes.
- [ ] R04 (W A R) Responder à IA corretamente: pergunta de uma ou várias escolhas, texto livre, permissão (uma vez, conversa, sempre, negar).
- [ ] R05 (W A R) Mandar mensagem com a IA ocupada (fila), interromper e continuar.
- [ ] R06 (W A R) Falar em vez de digitar: ditado em mensagem, resposta, card, comentário e comando. Digitar também funciona em todas.
- [ ] R07 (W A) Mandar imagem, áudio, vídeo e arquivos.
- [ ] R08 (W A R) Ver prints e imagens da conversa e do card, com ampliação. No relógio, imagem reduzida para a tela.
- [ ] R09 (W A) Terminal, arquivos e git sem SSH.

## Estado: saber o que a IA está fazendo
- [ ] R10 (S W A R) Um só vocabulário de estado: trabalhando, tem pergunta, pede permissão, impedida, interrompida, com erro, concluída, parada.
- [ ] R11 (W A R) A mesma cor e o mesmo ícone para o mesmo estado nas três plataformas. Cor nunca é o único sinal.
- [ ] R12 (W A R) Aviso quando a IA conclui, pergunta, fica impedida, é interrompida ou falha, abrindo direto no lugar certo. Sem aviso repetido.
- [ ] R13 (R) Bloco e complicação do relógio com o que precisa de você e o que está andando.

- [ ] R14 (S W A R) Capacidades: cada opção aparece ligada ou desligada com o motivo (agente sem login, sem voz, sem sandbox).
- [ ] R15 (S W A) Aviso quando um PC fica fora do ar por mais de 5 minutos, uma vez, e some na volta.
- [ ] R16 (W A R) Progresso e testes também na conversa e na lista de sessões, não só no card.

## Kanban e orquestrador
- [ ] R20 (W A R) Quadro com todos os repositórios: ver, criar, editar, mover, priorizar. No relógio: ver, criar por voz, mover, comentar e agir.
- [ ] R21 (S) A IA pega o card, programa, testa, abre PR, revisa, faz merge na main e publica.
- [ ] R22 (S W A R) Programador e revisor podem ser Claude Code, Antigravity ou Codex.
- [ ] R23 (S W A R) Progresso de 0 a 100% no card, calculado de fatos (etapa, critérios, lista de tarefas da IA, testes, review), que não volta sem motivo.
- [ ] R24 (S W A R) Testes no card: rodando, passou, falhou, quantos, e o resumo da falha.
- [ ] R25 (W A R) Do card abrir a conversa da IA que o desenvolve, e da conversa abrir o card.
- [ ] R26 (S W A R) Atividades, comentários, decisões, bloqueios e prints registrados no card pela IA e pelo dono.
- [ ] R27 (S) Sessão iniciada direto, sem card, cria um card sozinha, com título feito por IA que diga o que está sendo desenvolvido.
- [ ] R28 (S) O card de uma sessão direta ganha progresso, atividades, comentários, testes e estado como os outros, sem o motor assumir a sessão.
- [ ] R29 (S W A) Merge sempre na main por enquanto; branch e ambiente de dev já configuráveis por projeto, desligados.
- [ ] R30 (S W A R) Endereço publicado no card. Domínio novo pela Hostinger com TTL baixo.
- [ ] R31 (W A R) Parada geral, pausar, retomar, assumir, tentar de novo, publicar.

## Qualidade
- [ ] R40 (S) O PC não some por causa de uma pasta apagada, de um agente ausente ou de queda de rede.
- [ ] R41 (W) Responsivo de 360 a 1920 px, claro e escuro, teclado, contraste AA, alvos de 44 px.
- [ ] R42 (A) App com console completo, notificações com ação, compartilhar para uma conversa, voz e botão voltar.
- [ ] R43 (R) Legível em tela redonda pequena (192 dp) e grande, com fonte aumentada, coroa e gesto de voltar.
- [ ] R45 (S W A R) Entrega: o que está pronto roda na main, no relay, neste PC e nos aparelhos do dono (depende do OK dele).
- [ ] R44 (S W A R) Cada item acima tem teste automatizado que falha sem ele.
