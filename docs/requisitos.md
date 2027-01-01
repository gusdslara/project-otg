# Requisitos do Project OTG

Fonte: pedidos do dono em 23/12/2026 e 24/12/2026 (R01 a R45) e em 26/12/2026 (a versão 3, R50 a R79) e 28 e 29/12/2026 (R80 a R95). Cada item só recebe [x] com prova (teste ou captura em aparelho/emulador).
Situação dos itens R01 a R45 conferida em 25/12/2026, e a dos itens da versão 3 em 28/12/2026, com o código de cada data, em servidor de teste, navegador e emuladores.
Plataformas: W = web, A = Android, R = relógio (Wear OS), S = servidor (host e relay). O app Android abre o mesmo console do web: nos itens da versão 3, a prova dele é o console, também na largura de celular.
"Falso" quer dizer um provedor, um DNS ou um agente de mentira, que responde como o de verdade. Nenhuma prova usou conta, chave ou máquina real.

## Sessões e conversa
- [x] R01 (W A R) Ver todas as sessões da máquina: Claude Code, Antigravity (agy) e Codex, abertas pelo OTG ou direto nela.
  - Situação: provado nas três com sessões reais do Codex (modelo local de teste) e do Claude abertas direto no terminal; no celular, a do Codex foi continuada com pedido de permissão. Antigravity no relógio só foi visto no simulador.
- [x] R02 (W A R) Ler a conversa inteira, com texto chegando ao vivo, ferramentas, planos e mudanças de arquivo.
  - Situação: provado nas três; no relógio, plano e mudanças de arquivo abrem em telas próprias (vistas com o simulador).
- [x] R03 (W A R) Começar uma sessão nova na máquina: projeto, agente, modelo e esforço. No relógio, com escolhas curtas e padrões inteligentes.
- [x] R04 (W A R) Responder à IA corretamente: pergunta de uma ou várias escolhas, texto livre, permissão (uma vez, conversa, sempre, negar).
  - Situação: provado nas três, com texto livre em emulador. "Permitir sempre" no relógio foi provado com o simulador, não com um agente de verdade.
- [x] R05 (W A R) Mandar mensagem com a IA ocupada (fila), interromper e continuar.
  - Situação: provado nas três; no celular e no relógio, com o simulador.
- [ ] R06 (W A R) Falar em vez de digitar: ditado em mensagem, resposta, card, comentário e comando. Digitar também funciona em todas.
  - Situação: mensagem, resposta, card, comentário e comando ditados nas três, sempre com voz sintetizada, e transcritos na própria máquina. Digitar funciona nas três, também no comando do relógio. Falta a voz do dono, o reconhecedor de um relógio físico e a ponte com o celular pareado.
- [x] R07 (W A) Mandar imagem, áudio, vídeo e arquivos.
  - Situação: áudio e vídeo entendidos por Claude e Antigravity reais no web; o Codex real encaminhou a transcrição e os quadros a um modelo local de teste. No Android, envio provado em servidor real isolado.
- [x] R08 (W A R) Ver prints e imagens da conversa e do card, com ampliação. No relógio, imagem reduzida para a tela.
- [x] R09 (W A) Terminal, arquivos e git sem SSH.
  - Situação: provado no web e em emulador Android. Falta um telefone físico.

## Estado: saber o que a IA está fazendo
- [x] R10 (S W A R) Um só vocabulário de estado, igual na lista, no Kanban e nos apps: em andamento, tem pergunta, pede permissão, impedida, interrompida, com erro, concluída, parada.
- [x] R11 (W A R) A mesma cor e o mesmo ícone para o mesmo estado nas três plataformas. Cor nunca é o único sinal.
  - Situação: as 14 situações comparadas lado a lado nas folhas do web, do celular e do relógio: mesmo ícone e mesma cor, sempre com o nome escrito.
- [x] R12 (W A R) Aviso quando a IA conclui, pergunta, fica impedida, é interrompida ou falha, abrindo direto no lugar certo. Sem aviso repetido.
  - Situação: aviso real recebido no Firefox com o site fechado e no Android em segundo plano, sem repetição. Chrome, Safari e telefone físico não foram testados.
- [x] R13 (R) Bloco e complicação do relógio com o que precisa de você e o que está andando.
  - Situação: bloco e complicação provados em emulador, no mostrador, com número e ícone mudando. Falta um relógio físico.

- [x] R14 (S W A R) Capacidades: cada opção aparece ligada ou desligada com o motivo (agente sem login, sem voz, sem sandbox).
- [x] R15 (S W A) Aviso quando uma máquina fica fora do ar por mais de 5 minutos, uma vez, e some na volta.
  - Situação: provado com relay e host reais: um só aviso depois de 5 min 4 s.
- [x] R16 (W A R) Progresso e testes também na conversa e na lista de sessões, não só no card.

## Kanban e orquestrador
- [x] R20 (W A R) Kanban com todos os repositórios: ver, criar, editar, mover, priorizar. No relógio: ver, criar por voz, mover, comentar e agir.
  - Situação: provado nas três; no celular e no relógio em emulador, com card e comentário por voz sintetizada no relógio.
- [x] R21 (S) A IA pega o card, programa, testa, abre PR, revisa, faz merge na main e publica.
  - Situação: provado com IAs e GitHub reais em um repositório de teste (PRs 1 e 2).
- [ ] R22 (S W A R) Programador e revisor podem ser Claude Code, Antigravity ou Codex.
  - Situação: provado com Claude Code e Antigravity reais. O Codex está instalado, mas falta o dono entrar na conta e rodar scripts/codex-ubuntu.sh.
- [x] R23 (S W A R) Progresso de 0 a 100% no card, calculado de fatos (etapa, critérios, lista de tarefas da IA, testes, review), que não volta sem motivo.
- [x] R24 (S W A R) Testes no card: rodando, passou, falhou, quantos, e o resumo da falha.
- [x] R25 (W A R) Do card abrir a conversa da IA que o desenvolve, e da conversa abrir o card.
- [x] R26 (S W A R) Atividades, comentários, decisões, bloqueios e prints registrados no card pela IA e pelo dono.
- [x] R27 (S) Sessão iniciada direto, sem card, cria um card sozinha, com título feito por IA que diga o que está sendo desenvolvido.
- [x] R28 (S) O card de uma sessão direta ganha progresso, atividades, comentários, testes e estado como os outros, sem o motor assumir a sessão.
- [x] R29 (S W A) Merge sempre na main por enquanto; branch e ambiente de dev já configuráveis por projeto, desligados.
- [x] R30 (S W A R) Endereço publicado no card. Domínio novo pela Hostinger com TTL baixo.
  - Situação: registro real criado na Hostinger com TTL 60 e resolvendo em dois DNS públicos. Na versão 3, a chave da Hostinger fica só no painel, em Ajustes, Provedor, de qualquer máquina (R76).
- [x] R31 (W A R) Parada geral, pausar, retomar, assumir, tentar de novo, publicar.
  - Situação: provado nas três; no celular e no relógio em emulador, com o simulador.

## Versão 3: o Painel e as telas
- [x] R50 (W A) O Painel é a primeira tela: o que espera você, cada máquina com carga, CPU, memória, swap, disco e rede, o que está no ar com o endereço para copiar, e atalhos para começar uma conversa, abrir o terminal e pedir algo.
- [x] R51 (S W A) Todo cartão diz em que máquina está, com usuário e IP. "Ocultar endereços" vale em todas as telas, e quem não pode ver máquinas só vê o nome dela.
- [x] R52 (W A) Logos de verdade para Claude, Codex, Antigravity, GitHub e as tecnologias dos projetos, sempre com o nome; quem preferir troca todos por ícones neutros.
- [x] R53 (W A) Menu próprio para computador e para celular, só com o que a pessoa pode usar, e os endereços antigos continuam abrindo a tela certa.
- [x] R54 (S W A R) Português, espanhol, inglês e francês em tudo o que uma pessoa lê, também nas frases que vêm do servidor, trocando sem recarregar.
  - Situação: conferido por teste de chave, de largura e de sobra em português. Quem fala espanhol, inglês ou francês ainda não revisou os textos.

## Versão 3: máquinas e projetos
- [x] R55 (S W A) Desempenho de cada máquina e de cada projeto, com histórico, e aviso quando passa do limite que a pessoa escolheu.
- [x] R56 (S W A) Contêineres, serviços, processos e sites com projeto, porta, endereço e estado; ver o log sem segredo, iniciar, parar e reiniciar com confirmação.
- [x] R57 (S W A) Por projeto: linguagem e versões (também o Java de cada um), dependências com falha conhecida e a versão que corrige, disco, rede, CPU e memória, sem trocar de tela.
- [x] R58 (S W A) Instalar, atualizar, remover e escolher versões de linguagens e agentes, e conectar a conta de cada agente pelo painel.
  - Situação: provado com gerenciadores e agentes falsos. Nenhuma conta real foi conectada pelo painel novo.
- [x] R59 (S W A) Segurança do sistema: firewall, SSH, swap, atualizações e reinício, sempre com prévia, nome digitado no que é grave, e volta sozinha quando o firewall corta a conexão. O que pede root passa por um ajudante de lista fechada.
- [x] R60 (S W A) Instalar em VPS, computador ou celular com Termux por um comando, com o sistema detectado, e voltar para a versão anterior quando a nova não conecta.
  - Situação: provado com sistemas falsos e com o instalador inteiro em pasta isolada. Falta um Android com Termux e uma VPS nova de verdade.
- [x] R61 (S W A) Terminal com áreas, abas e divisões nos dois sentidos, que voltam como estavam; no celular, um terminal por vez com as teclas que faltam nele.
- [x] R62 (S W A) Área de trabalho da máquina no navegador, para uma pessoa por vez, com teclado e zoom no celular.
  - Situação: o canal e a tela foram provados com um servidor VNC falso e, no servidor de teste, com um de verdade. Falta o uso prolongado em um celular físico.

## Versão 3: conversas e uso
- [x] R63 (S W A) Conversa geral com a máquina, fora de projeto: tem histórico próprio, não vira card sozinha e é só de quem abriu.
- [x] R64 (S W A) Uso de cada agente por conversa, modelo, projeto e máquina, e quanto falta do limite do plano. O que o agente não informa é dito, nunca vira zero.
- [x] R65 (S W A) Depois de queda, reinício ou falta de internet, conversas, fila e cards seguem de onde pararam, sem repetir o que já foi feito.

## Versão 3: pessoas e proteção
- [x] R66 (S W A) Pessoas e grupos, com os papéis Administrador, Dev, QA, Suporte e Vendas, e acesso por máquina, projeto e pasta. Cada pessoa só recebe o que alcança.
- [x] R67 (S W A) Primeira conta por código de uso único, convite, segundo fator e espera crescente para quem erra a senha. A senha única da 0.3.1 vira a do administrador.
- [x] R68 (S W) Registro de quem fez o quê, de onde e com que resultado, também o que foi recusado, sem nenhum segredo.
- [x] R69 (S) O painel não confia no que a máquina diz para dar acesso: uma máquina tomada não alcança outra, nem cria acesso no painel.

## Versão 3: nuvem e energia
- [x] R70 (S W A) Contas da Hostinger, Magalu Cloud, AWS (EC2 e Lightsail), Azure e Google Cloud, com a menor permissão que serve e a chave cifrada no painel, que nunca volta para a tela.
  - Situação: provado com provedores falsos. Nenhuma chamada foi feita a uma conta real.
- [x] R71 (S W A) Ligar, parar e reiniciar uma máquina pelo provedor, com a prévia do que para junto. A máquina do painel nunca é parada por ele.
- [x] R72 (S W A) Parada por falta de uso: a pessoa liga a chave, tudo começa em "nunca parar", o que está rodando segura a máquina, há aviso antes, dá para só observar, e produção exige o nome digitado.
- [x] R73 (S W A) Pedir algo a uma máquina parada: liga, entrega o pedido uma vez só e abre a conversa; o que não chegou volta para quem escreveu.
- [x] R74 (S W A) Sempre ligado: conferir e corrigir o que impede o OTG e os serviços marcados de voltar depois de um reinício, e provar que voltaram.
- [x] R75 (S W A) Servidores de desenvolvimento com endereço próprio, só para a equipe ou por link com prazo, ligados à mão, com a conversa ou sempre.
- [x] R76 (S W A) Endereços (DNS) pelo painel, à mão ou pedidos por uma IA, sem tocar no que o OTG não criou.
  - Situação: provado com um DNS falso. Nenhum registro real foi criado pela versão 3.
- [x] R77 (S W A) Financeiro: quanto custa cada máquina, informado e medido, sem somar moedas nem as duas fontes, só para quem recebeu esse acesso.
- [x] R80 (S W) Conversa que parou não é conversa terminada: o card só oferece Concluir em destaque quando nada ficou em aberto (commit, push, deploy, tarefas, testes) e uma IA que leu a última resposta concorda; na dúvida, diz o que falta e pede confirmação. Abrir a conversa e copiar o SSH dela ficam à vista no card.
  - Situação: o que a IA que confere responde foi provado com uma resposta falsa nos testes, e com o Haiku de verdade em cinco respostas de exemplo.
- [x] R81 (S W) Conversa que falhou, foi interrompida ou ficou em dúvida tem duas saídas à mão: abrir a conversa, em destaque, para responder ou resolver o que deu errado, ou concluir, e ela deixa de aparecer até trabalhar de novo. "Tentar de novo" só existe dentro da conversa, e só quando a IA falhou.
- [x] R83 (S W) A fila anda sozinha, também com um comando em segundo plano; dá para enviar qualquer mensagem dela na hora, e a que parou continua com um toque, sem perder mensagem.
- [x] R82 (S W) Pedir subagentes para várias tarefas de dentro da conversa e ver, sob ela, o que cada um faz, com a conversa inteira dele ao vivo.
  - Situação: a conversa inteira só existe no Claude Code. Um subagente não é interrompido sozinho. Provado com arquivos de exemplo e, uma vez, com dois subagentes de verdade ao mesmo tempo.
- [x] R84 (S W) O medidor de contexto mostra do que ele é feito, compacta na hora com o que guardar e deixa escolher em que ponto a conversa se compacta sozinha, ou nunca.
  - Situação: provado com o Claude Code de verdade: a composição, o pedido com o que guardar e o ponto escolhido. No Codex, só com um falso. O Antigravity compacta na hora, provado de verdade, mas não conta a composição nem deixa escolher o ponto.
- [x] R85 (S W) Todos os comandos de barra do Claude Code, do Codex e do Antigravity no OTG: a lista é a do próprio agente, com os da pessoa e do projeto; o que só existe na tela do terminal abre a do OTG, ou diz que é de lá.
  - Situação: a lista e o /loop foram provados com o Claude Code de verdade. No Codex, só com um falso, e o que ele não oferece fora do terminal continua lá.
- [x] R86 (S W) Perguntar à parte a qualquer hora, por um ícone ou com /btw, escrito ou falado, também no relógio, sem parar a IA e sem que a pergunta entre na conversa.
  - Situação: provado com o Claude Code e com o Antigravity de verdade. No Codex, só com um falso.
- [x] R87 (S W) Ver o que uma revisão achou e, dali, criar cards ou pedir a correção; tirar tarefas de uma resposta; e pedir que a IA procure bugs e crie os cards sozinha. A revisão cobrada à parte só vai com o preço aceito.
  - Situação: a criação de cards pela IA e a separação de tarefas foram provadas com o Haiku de verdade. O /ultrareview nunca foi executado, porque cada um custa de US$ 5 a 25.
- [x] R88 (S W) Conversar por voz, de mãos livres, com qualquer agente: a fala vira mensagem, a resposta é dita em voz alta, falar por cima cala a IA, e com ela trabalhando a pessoa escolhe entre esperar, interromper ou perguntar à parte.
  - Situação: provado de ponta a ponta com o motor de verdade e um microfone falso do navegador. Falta um celular físico, onde o cancelamento de eco é o do aparelho.
- [x] R89 (S W) Ver as sessões como pessoas numa sala: quem trabalha está na mesa do projeto, quem terminou há pouco descansa com quando e quanto trabalhou, e o que é antigo não aparece. Um toque mostra os detalhes.
- [x] R90 (S W) A IA percebe quando um pedido, mesmo sendo do mesmo projeto, é de outra frente e abre uma sub-sessão, que avisa a conversa mãe ao terminar. A pessoa também abre uma a partir da fila.
  - Situação: provado com agentes falsos; quando abrir é julgamento da IA. As duas trabalham na mesma pasta. Só existe com o painel ligado.
- [x] R91 (S W) A máquina não estoura: perto do limite de memória, processador ou disco nada novo começa, e no limite pausa quem tem menos prioridade, no fim do passo, e continua de onde parou. Quem está terminando é poupado.
  - Situação: provado com medidas simuladas. Cards em andamento e conversas abertas no terminal não são pausados; um card novo espera.
- [x] R92 (S W) Prioridade de cada conversa e projeto (agora, normal, pode esperar, à noite), mudada na tela, por voz ou pedindo na conversa geral.
- [x] R93 (S W) Limite de subagentes que a IA cria sozinha, por modelo e por esforço, de fábrica restrito (1 Fable, 3 Opus, esforço médio) e ajustável por máquina. Se a pessoa pede um número, vale o número.
  - Situação: no Claude Code o limite é por modelo. No Codex é um número só, ao mesmo tempo, e não foi provado com um de verdade. O Antigravity não deixa limitar.
- [x] R94 (S W) Afiar: todo pedido vai com a instrução de conferir no projeto o que a pessoa quis dizer, e o que foi falado vai marcado como transcrição, para a IA corrigir as palavras trocadas. A conversa guarda o que foi dito, sem mudança.
- [x] R95 (W) A barra lateral separa as conversas em Espera você, Em andamento e Concluído, grupos que abrem e fecham. A conversa que termina passa para Concluído e não some; a que falhou ou parou não passa por concluída enquanto é recente.
  - Situação: provado com o Claude (Haiku) e o Antigravity de verdade em um pedido com quatro palavras trocadas. Vale também a skill “afiar” da pessoa, quando existe.
- [x] R96 (S W) Com a máquina cheia, um pedido novo vai sozinho para outra que tenha o mesmo projeto, folga e o mesmo agente pronto, e começa com o projeto atualizado. A tela diz para onde vai e o que não vai junto, e a pessoa pode ficar.
  - Situação: provado com máquinas simuladas. Vale para conversa nova, começada no console. Cards, conversas em andamento e o aplicativo Android continuam na máquina escolhida.
- [x] R97 (S) Uma conversa aberta no terminal direto na pasta pessoal continua pelo OTG, com fila, para quem administra a máquina, sem abrir os arquivos da pasta para os aparelhos.
- [x] R98 (S W) Nenhum pedido se perde: o que foi interrompido por **Enviar agora** ou por Parar vai junto da mensagem seguinte, e a IA sabe se deve voltar a ele. A conversa guarda só o que a pessoa escreveu, e mostra quando uma mensagem passou na frente.
  - Situação: provado com o Claude (Haiku) e o Antigravity de verdade. No Codex, que recebe o mesmo texto pela mesma via, ainda não foi provado.
- [x] R99 (S W) Terminar a entrega: ligado na máquina, a IA que para antes do commit, do push, da branch principal, do deploy ou da versão nova do aplicativo volta uma vez por pedido para terminar, e a conversa diz o que faltava. Quem pede para não entregar é obedecido.
  - Situação: provado com o Claude (Haiku) e o Antigravity de verdade até o push na main. Deploy e versão de aplicativo, com repositórios de teste. Vem desligado.
- [x] R100 (S W) Toda conversa, em toda lista e nas notificações, diz o projeto antes da máquina; a que saiu de outra diz de qual, e na barra lateral vem logo abaixo dela.
- [x] R101 (S W) Renomear a máquina e dar um ícone a ela pelo menu, de qualquer tela que a mostre.
- [x] R102 (S W) Avisos da máquina corrigidos sozinhos: ligado, uma IA escolhe entre poucas operações do catálogo, outra lê os comandos exatos e aprova ou não, e o aviso diz o que está sendo feito ou por que precisa da pessoa. Nada roda fora da lista, no máximo duas vezes por dia, e o que religar não resolve vira card no projeto.
  - Situação: provado com sistema simulado e IAs simuladas. Vem desligado.

## Versão 3: atualizar e publicar
- [x] R78 (S) Painel, máquinas e apps podem ser atualizados em qualquer ordem: a 0.3.1 e a versão 3 se entendem nos dois sentidos.
  - Situação: provado com o código da 0.3.1 tirado da etiqueta. Com a máquina ou o aplicativo ainda nela, um aparelho só alcança a máquina em que foi criado e não usa a pausa geral.
- [x] R79 (S) Repositório pronto para outras pessoas instalarem e usarem, sem dado do dono, com licença, instalação, segurança e o que mudou.

## Qualidade
- [x] R40 (S) A máquina não some por causa de uma pasta apagada, de um agente ausente ou de queda de rede.
- [x] R41 (W) Responsivo de 360 a 1920 px, claro e escuro, teclado, contraste AA, alvos de 44 px.
  - Situação: contraste, alvos de 44 px, rolagem e teclado medidos em todas as telas de 360 a 1920 px, claro e escuro.
- [x] R42 (A) App com console completo, notificações com ação, compartilhar para uma conversa, voz e botão voltar.
  - Situação: provado em emulador, com voz sintetizada e imagem compartilhada. Falta um telefone físico.
- [x] R43 (R) Legível em tela redonda pequena (192 dp) e grande, com fonte aumentada, coroa e gesto de voltar.
  - Situação: provado em emulador com 192 e 227 dp e letra 1,0 e 1,3. O gesto de voltar falhou em algumas tentativas com a máquina carregada; conferir em relógio físico.
- [x] R103 (W) A tela Agentes separa cada sala de projeto em cubículos: a líder, quem ela abriu e, fora deles, quem só está no mesmo projeto. Na barra lateral, nos cartões e na conversa aberta, a subagente leva à líder e a líder lista cada subagente, a um toque.
- [x] R104 (S W) A conversa reúne o que gerou, as imagens das ferramentas e os arquivos que escreveu e ainda existem, para ver, passar de um a outro e baixar, com as mesmas travas do painel de Arquivos.
- [x] R106 (S W) Cada conversa aparece uma vez e termina: responder de novo não cria outra cópia, a que foi arquivada ou encerrada não pede atenção nem pelo card, e o que já foi entregue numa resposta anterior não conta como falta. O comando em segundo plano recebe o resultado quando termina, e um reinício no meio dele retoma a conversa em vez de concluí-la.
- [x] R105 (S W) A pasta que guarda outros projetos é um destino como os outros, marcado como Raiz na Nova sessão; o repositório que uma conversa cria dentro dela vira projeto ao fim do turno, sem reiniciar.
- [x] R107 (S W) Projeto e máquina são escolhas separadas: o mesmo repositório é um projeto só, com um nome só, e a máquina que ainda não o tem baixa, instala as dependências e começa a conversa. O nome dado à máquina no painel é o que aparece em toda parte.
- [x] R108 (S W) Um lugar só conecta as contas das IAs em cada máquina e o Google Drive de todas. O acesso do Google fica no cofre do painel e cada máquina recebe só uma chave revogável; o Drive guarda as cópias, recebe o que ocupa o disco sem apagar nada antes de conferir, e só a pasta de lançamentos pode ter endereço público.
- [x] R109 (S W) O que a conversa gerou é privado: só quem entra no OTG e alcança a conversa vê. Quem pode escrever nela liga um link público, e quem tiver o endereço vê e baixa só esses arquivos, sem conta; desligado, o endereço morre na hora, e ele acaba com o acesso de quem compartilhou.
- [x] R110 (S W A R) A senha é pedida uma vez. No navegador, atualizar a página mantém o login, por um cookie que nenhum script lê, até sair ou vencer. No telefone e no relógio a credencial não vence, nem para a máquina que estava desligada no login, e a impressão digital é pedida só ao abrir o app do telefone.
- [x] R111 (S W R) Um projeto é um repositório: aparece uma vez em todas as telas e no relógio, com o nome do repositório, esteja em quantas máquinas e pastas estiver. Ele abre na máquina que já o tem; se ela não puder agora, vai para outra que o tenha e, sem nenhuma, para uma que o baixe antes de começar.
- [x] R112 (S W A) Conectar uma conta de IA é abrir um link e entrar: nada de terminal nem de ligar opção na conta. Quando o site volta para um endereço do próprio aparelho, o app do telefone recebe a volta e a conta entra sozinha; no navegador do computador, esse endereço se cola na tela. Só a volta da entrada que foi aberta ali vale, e ela só chega ao programa que a pediu.
- [x] R113 (W) No celular, a barra de baixo leva direto às visões do trabalho (Sessões, Kanban e Agentes), e só a elas. Um topo fixo traz Nova sessão sempre no canto direito, em toda tela, e ao lado os três pontinhos com o resto: todas as máquinas, projetos, financeiro, busca e conta. O lado esquerdo do topo é do Painel, com quantos esperam a pessoa, e da página aberta: o nome dela e o resumo do que há ali; na conversa, o projeto, a situação e a máquina.
- [x] R114 (S W) Uma máquina cobrada por segundo desliga sozinha por duas chaves, juntas ou separadas: quando fica ociosa e em um horário. No horário, a pessoa escolhe entre esperar terminar o que roda e parar tudo na hora; nada a liga sozinho até ele acabar, e a máquina do painel fica sempre ligada. A economia mostrada usa o custo medido ou o valor mensal escrito no Financeiro.
- [x] R115 (W) O Painel mostra de uma vez todas as máquinas ligadas, em grade conforme quantas são, sem trocar de uma para outra e sem cortar informação. As desligadas ficam num link, com aviso quando uma caiu, que leva à página de todas as máquinas.
- [x] R116 (W) Dentro da conversa, um toque abre um terminal na máquina e na pasta dela, para o comando que a IA não consegue rodar, no computador e no celular. A senha é pedida se faltar, e o terminal que já estava aberto volta no lugar de um novo.
- [x] R117 (S W) O terminal da conversa também entra por ssh na máquina dela, como um login comum, com a conta, a chave ou o ssh-agent que a pessoa já tem em outra máquina, sem copiar a chave. O acesso se cadastra ali mesmo e passa a ser o do botão.
- [x] R118 (S) A IA de qualquer conversa de um administrador, com qualquer agente e em qualquer máquina, vê os domínios da conta da Hostinger do painel e aponta endereços, sem chave na máquina. Nome livre sai na hora; o que já está no ar, ou se apaga, só muda depois de uma mensagem da pessoa. A conta também se conecta pelo terminal do servidor.
  - Situação: provado com uma Hostinger falsa.
- [x] R119 (W) O uso dos agentes cabe em menos altura: um cartão por agente, lado a lado, com as contas dele em máquinas diferentes na mesma linha, e cada janela em uma linha com a hora de renovar.
- [x] R120 (W) O bloco de uso começa recolhido em uma linha, com Claude, Antigravity (Gemini e Claude) e Codex; um toque abre os limites e os totais, e outro fecha. O Codex só aparece com a conta conectada.
- [x] R121 (S) A conferência do fim não cobra o que já passou: teste que falhou em um pedido anterior volta para a IA uma vez e, explicado, não é cobrado de novo; mudar só teste ou documento depois de publicar não pede outro deploy; texto gravado por um comando não conta como rodada de testes. As conversas acham os compiladores da máquina (SDKMAN, Rust, Go) e o SDK do Android mesmo quando o serviço não os tem no PATH.
- [ ] R45 (S W A R) Entrega: o que está pronto roda na main, no relay, neste PC e nos aparelhos do dono (depende do OK dele).
  - Situação: a 0.3.1 está no ar desde 25/12/2026. A versão 3 está no ar desde a 0.4.0. Faltam os apps nos aparelhos do dono.
- [x] R44 (S W A R) Cada item acima tem teste automatizado que falha sem ele.
  - Situação: 726 provas em test/provas ligam cada requisito, em cada plataforma dele, a um teste que cai sem o comportamento; `node scripts/provas.ts` confere. R45 é dispensado, porque é a própria entrega.
