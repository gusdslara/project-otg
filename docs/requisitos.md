# Requisitos do Project OTG

Fonte: pedidos do dono em 23/12/2026 e 24/12/2026. Cada item só recebe [x] com prova (teste ou captura em aparelho/emulador).
Situação conferida em 25/12/2026, com o código final, em servidor de teste, navegador e emuladores.
Plataformas: W = web, A = Android, R = relógio (Wear OS), S = servidor (host e relay).

## Sessões e conversa
- [ ] R01 (W A R) Ver todas as sessões do PC: Claude Code, Antigravity (agy) e Codex, abertas pelo OTG ou direto no PC.
  - Situação: provado no web e no Android; falta ver Codex real (não instalado neste PC) e uma conversa aberta direto no terminal.
- [ ] R02 (W A R) Ler a conversa inteira, com texto chegando ao vivo, ferramentas, planos e mudanças de arquivo.
  - Situação: provado no web e no celular; no relógio o plano e as mudanças de arquivo aparecem só como linha resumida.
- [x] R03 (W A R) Começar uma sessão nova no PC: projeto, agente, modelo e esforço. No relógio, com escolhas curtas e padrões inteligentes.
- [ ] R04 (W A R) Responder à IA corretamente: pergunta de uma ou várias escolhas, texto livre, permissão (uma vez, conversa, sempre, negar).
  - Situação: provado no web. No Android e no relógio, escolhas, permissão e negar foram provados com o simulador; falta o texto livre em aparelho. O relógio não oferece "sempre".
- [ ] R05 (W A R) Mandar mensagem com a IA ocupada (fila), interromper e continuar.
  - Situação: provado no web. Interromper e continuar provados nos apps com o simulador; falta mandar mensagem com a IA ocupada pelo relógio.
- [ ] R06 (W A R) Falar em vez de digitar: ditado em mensagem, resposta, card, comentário e comando. Digitar também funciona em todas.
  - Situação: digitar provado em todas. O ditado abre nas três, mas nenhuma fala real foi transcrita (ambiente de teste sem áudio nem chave de voz).
- [ ] R07 (W A) Mandar imagem, áudio, vídeo e arquivos.
  - Situação: imagem e arquivo provados no web, arquivo no Android. Faltam áudio e vídeo reais.
- [x] R08 (W A R) Ver prints e imagens da conversa e do card, com ampliação. No relógio, imagem reduzida para a tela.
- [ ] R09 (W A) Terminal, arquivos e git sem SSH.
  - Situação: provado no web; no Android, terminal real provado e git só visto. Falta commit, pull e push pelo celular.

## Estado: saber o que a IA está fazendo
- [x] R10 (S W A R) Um só vocabulário de estado: trabalhando, tem pergunta, pede permissão, impedida, interrompida, com erro, concluída, parada.
- [ ] R11 (W A R) A mesma cor e o mesmo ícone para o mesmo estado nas três plataformas. Cor nunca é o único sinal.
  - Situação: mesma tabela gera as três (shared/situations.json). Falta comparar estado por estado em aparelho.
- [ ] R12 (W A R) Aviso quando a IA conclui, pergunta, fica impedida, é interrompida ou falha, abrindo direto no lugar certo. Sem aviso repetido.
  - Situação: provado no Android com o app em segundo plano. Falta receber um aviso real em navegador fechado.
- [ ] R13 (R) Bloco e complicação do relógio com o que precisa de você e o que está andando.
  - Situação: bloco provado em emulador. Falta a complicação no mostrador.

- [x] R14 (S W A R) Capacidades: cada opção aparece ligada ou desligada com o motivo (agente sem login, sem voz, sem sandbox).
- [ ] R15 (S W A) Aviso quando um PC fica fora do ar por mais de 5 minutos, uma vez, e some na volta.
  - Situação: coberto por teste automatizado; falta esperar os 5 minutos com um PC real desligado.
- [x] R16 (W A R) Progresso e testes também na conversa e na lista de sessões, não só no card.

## Kanban e orquestrador
- [ ] R20 (W A R) Quadro com todos os repositórios: ver, criar, editar, mover, priorizar. No relógio: ver, criar por voz, mover, comentar e agir.
  - Situação: provado no web. No Android falta editar e priorizar; no relógio, criar por voz e comentar.
- [ ] R21 (S) A IA pega o card, programa, testa, abre PR, revisa, faz merge na main e publica.
  - Situação: provado do início ao Entregue com IAs reais, GitHub falso e publicação local. Falta o primeiro card real no GitHub.
- [ ] R22 (S W A R) Programador e revisor podem ser Claude Code, Antigravity ou Codex.
  - Situação: provado com Claude Code e Antigravity reais. Codex só em teste automatizado: falta instalar e entrar na conta.
- [x] R23 (S W A R) Progresso de 0 a 100% no card, calculado de fatos (etapa, critérios, lista de tarefas da IA, testes, review), que não volta sem motivo.
- [x] R24 (S W A R) Testes no card: rodando, passou, falhou, quantos, e o resumo da falha.
- [x] R25 (W A R) Do card abrir a conversa da IA que o desenvolve, e da conversa abrir o card.
- [x] R26 (S W A R) Atividades, comentários, decisões, bloqueios e prints registrados no card pela IA e pelo dono.
- [x] R27 (S) Sessão iniciada direto, sem card, cria um card sozinha, com título feito por IA que diga o que está sendo desenvolvido.
- [x] R28 (S) O card de uma sessão direta ganha progresso, atividades, comentários, testes e estado como os outros, sem o motor assumir a sessão.
- [x] R29 (S W A) Merge sempre na main por enquanto; branch e ambiente de dev já configuráveis por projeto, desligados.
- [ ] R30 (S W A R) Endereço publicado no card. Domínio novo pela Hostinger com TTL baixo.
  - Situação: endereço no card provado. Falta criar um domínio de verdade pela Hostinger.
- [ ] R31 (W A R) Parada geral, pausar, retomar, assumir, tentar de novo, publicar.
  - Situação: provado no web. No Android faltam pausar, retomar e assumir; no relógio, parada geral e tentar de novo.

## Qualidade
- [x] R40 (S) O PC não some por causa de uma pasta apagada, de um agente ausente ou de queda de rede.
- [ ] R41 (W) Responsivo de 360 a 1920 px, claro e escuro, teclado, contraste AA, alvos de 44 px.
  - Situação: telas revisadas de 360 a 1920 px, claro e escuro. Falta medir contraste e alvos em todas elas.
- [ ] R42 (A) App com console completo, notificações com ação, compartilhar para uma conversa, voz e botão voltar.
  - Situação: console, avisos com ação, compartilhar texto e botão voltar provados. Falta voz real e compartilhar imagem.
- [ ] R43 (R) Legível em tela redonda pequena (192 dp) e grande, com fonte aumentada, coroa e gesto de voltar.
  - Situação: lido em 227 e 192 dp com fonte 1,3. Em 192 dp a primeira linha de "esperam você" fica em parte sob o botão Falar.
- [ ] R45 (S W A R) Entrega: o que está pronto roda na main, no relay, neste PC e nos aparelhos do dono (depende do OK dele).
  - Situação: em 25/12/2026 a `main`, o relay na VPS, este PC (casa-vps), a release 0.2.0, a loja de apps e a página do portfólio estão no ar. Faltam os outros PCs (casa, trabalho e termux) e instalar nos aparelhos do dono.
- [ ] R44 (S W A R) Cada item acima tem teste automatizado que falha sem ele.
  - Situação: as correções têm teste que falha sem elas; não há ligação item a item entre requisito e teste.
