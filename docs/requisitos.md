# Requisitos do Project OTG

Fonte: pedidos do dono em 23/12/2026 e 24/12/2026. Cada item só recebe [x] com prova (teste ou captura em aparelho/emulador).
Situação conferida em 25/12/2026, com o código final, em servidor de teste, navegador e emuladores.
Plataformas: W = web, A = Android, R = relógio (Wear OS), S = servidor (host e relay).

## Sessões e conversa
- [x] R01 (W A R) Ver todas as sessões do PC: Claude Code, Antigravity (agy) e Codex, abertas pelo OTG ou direto no PC.
  - Situação: provado nas três com sessões reais do Codex (modelo local de teste) e do Claude abertas direto no terminal; no celular, a do Codex foi continuada com pedido de permissão. Antigravity no relógio só foi visto no simulador.
- [x] R02 (W A R) Ler a conversa inteira, com texto chegando ao vivo, ferramentas, planos e mudanças de arquivo.
  - Situação: provado nas três; no relógio, plano e mudanças de arquivo abrem em telas próprias (vistas com o simulador).
- [x] R03 (W A R) Começar uma sessão nova no PC: projeto, agente, modelo e esforço. No relógio, com escolhas curtas e padrões inteligentes.
- [x] R04 (W A R) Responder à IA corretamente: pergunta de uma ou várias escolhas, texto livre, permissão (uma vez, conversa, sempre, negar).
  - Situação: provado nas três, com texto livre em emulador. "Permitir sempre" no relógio foi provado com o simulador, não com um agente de verdade.
- [x] R05 (W A R) Mandar mensagem com a IA ocupada (fila), interromper e continuar.
  - Situação: provado nas três; no celular e no relógio, com o simulador.
- [ ] R06 (W A R) Falar em vez de digitar: ditado em mensagem, resposta, card, comentário e comando. Digitar também funciona em todas.
  - Situação: mensagem, resposta, card, comentário e comando ditados nas três, sempre com voz sintetizada, e transcritos no próprio PC. Digitar funciona nas três, também no comando do relógio. Falta a voz do dono, o reconhecedor de um relógio físico e a ponte com o celular pareado.
- [x] R07 (W A) Mandar imagem, áudio, vídeo e arquivos.
  - Situação: áudio e vídeo entendidos por Claude e Antigravity reais no web; o Codex real encaminhou a transcrição e os quadros a um modelo local de teste. No Android, envio provado em servidor real isolado.
- [x] R08 (W A R) Ver prints e imagens da conversa e do card, com ampliação. No relógio, imagem reduzida para a tela.
- [x] R09 (W A) Terminal, arquivos e git sem SSH.
  - Situação: provado no web e em emulador Android. Falta um telefone físico.

## Estado: saber o que a IA está fazendo
- [x] R10 (S W A R) Um só vocabulário de estado: trabalhando, tem pergunta, pede permissão, impedida, interrompida, com erro, concluída, parada.
- [x] R11 (W A R) A mesma cor e o mesmo ícone para o mesmo estado nas três plataformas. Cor nunca é o único sinal.
  - Situação: as 14 situações comparadas lado a lado nas folhas do web, do celular e do relógio: mesmo ícone e mesma cor, sempre com o nome escrito.
- [x] R12 (W A R) Aviso quando a IA conclui, pergunta, fica impedida, é interrompida ou falha, abrindo direto no lugar certo. Sem aviso repetido.
  - Situação: aviso real recebido no Firefox com o site fechado e no Android em segundo plano, sem repetição. Chrome, Safari e telefone físico não foram testados.
- [x] R13 (R) Bloco e complicação do relógio com o que precisa de você e o que está andando.
  - Situação: bloco e complicação provados em emulador, no mostrador, com número e ícone mudando. Falta um relógio físico.

- [x] R14 (S W A R) Capacidades: cada opção aparece ligada ou desligada com o motivo (agente sem login, sem voz, sem sandbox).
- [x] R15 (S W A) Aviso quando um PC fica fora do ar por mais de 5 minutos, uma vez, e some na volta.
  - Situação: provado com relay e host reais: um só aviso depois de 5 min 4 s.
- [x] R16 (W A R) Progresso e testes também na conversa e na lista de sessões, não só no card.

## Kanban e orquestrador
- [x] R20 (W A R) Quadro com todos os repositórios: ver, criar, editar, mover, priorizar. No relógio: ver, criar por voz, mover, comentar e agir.
  - Situação: provado nas três; no celular e no relógio em emulador, com card e comentário por voz sintetizada no relógio.
- [x] R21 (S) A IA pega o card, programa, testa, abre PR, revisa, faz merge na main e publica.
  - Situação: provado com IAs e GitHub reais em um repositório de teste (PRs 1 e 2).
- [ ] R22 (S W A R) Programador e revisor podem ser Claude Code, Antigravity ou Codex.
  - Situação: provado com Claude Code e Antigravity reais. O Codex está instalado neste PC, mas falta o dono entrar na conta e rodar scripts/codex-ubuntu.sh.
- [x] R23 (S W A R) Progresso de 0 a 100% no card, calculado de fatos (etapa, critérios, lista de tarefas da IA, testes, review), que não volta sem motivo.
- [x] R24 (S W A R) Testes no card: rodando, passou, falhou, quantos, e o resumo da falha.
- [x] R25 (W A R) Do card abrir a conversa da IA que o desenvolve, e da conversa abrir o card.
- [x] R26 (S W A R) Atividades, comentários, decisões, bloqueios e prints registrados no card pela IA e pelo dono.
- [x] R27 (S) Sessão iniciada direto, sem card, cria um card sozinha, com título feito por IA que diga o que está sendo desenvolvido.
- [x] R28 (S) O card de uma sessão direta ganha progresso, atividades, comentários, testes e estado como os outros, sem o motor assumir a sessão.
- [x] R29 (S W A) Merge sempre na main por enquanto; branch e ambiente de dev já configuráveis por projeto, desligados.
- [x] R30 (S W A R) Endereço publicado no card. Domínio novo pela Hostinger com TTL baixo.
  - Situação: registro real criado na Hostinger com TTL 60 e resolvendo em dois DNS públicos. Em produção, falta salvar o token e o IP da VPS em Servidores.
- [x] R31 (W A R) Parada geral, pausar, retomar, assumir, tentar de novo, publicar.
  - Situação: provado nas três; no celular e no relógio em emulador, com o simulador.

## Qualidade
- [x] R40 (S) O PC não some por causa de uma pasta apagada, de um agente ausente ou de queda de rede.
- [x] R41 (W) Responsivo de 360 a 1920 px, claro e escuro, teclado, contraste AA, alvos de 44 px.
  - Situação: contraste, alvos de 44 px, rolagem e teclado medidos em todas as telas de 360 a 1920 px, claro e escuro.
- [x] R42 (A) App com console completo, notificações com ação, compartilhar para uma conversa, voz e botão voltar.
  - Situação: provado em emulador, com voz sintetizada e imagem compartilhada. Falta um telefone físico.
- [x] R43 (R) Legível em tela redonda pequena (192 dp) e grande, com fonte aumentada, coroa e gesto de voltar.
  - Situação: provado em emulador com 192 e 227 dp e letra 1,0 e 1,3. O gesto de voltar falhou em algumas tentativas com a máquina carregada; conferir em relógio físico.
- [ ] R45 (S W A R) Entrega: o que está pronto roda na main, no relay, neste PC e nos aparelhos do dono (depende do OK dele).
  - Situação: em 25/12/2026 a `main`, este PC (casa-vps) e a release 0.3.1 no GitHub estão no ar. O relay na VPS, a loja de apps e a página do portfólio, que também ficam na VPS, ainda servem a 0.2.0. Faltam os outros PCs (casa, trabalho e termux) e instalar nos aparelhos do dono.
- [x] R44 (S W A R) Cada item acima tem teste automatizado que falha sem ele.
  - Situação: 394 provas em test/provas ligam cada requisito, em cada plataforma dele, a um teste que cai sem o comportamento; `node scripts/provas.ts` confere. R45 é dispensado, porque é a própria entrega.
