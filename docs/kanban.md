# Kanban automático

Um card bem escrito vira branch, código, testes, PR (no GitLab, MR), review, merge e publicação. O formato da API está em
[contrato-v2.md](contrato-v2.md); este arquivo explica as peças, as regras e os limites.

## Peças

| Pasta | Onde roda | Papel |
|---|---|---|
| `src/kanban/` | relay | Quadro em Postgres, regras, reservas e eventos. `domain.ts` é puro; `repository.ts` é o único com SQL. |
| `src/engine/` | máquina | Executa os cards. `ports.ts` define o que ele usa: relay, sessões, GitHub e GitLab, publicação e relógio. |
| `src/session-cards.ts` | máquina | Mantém o card de cada conversa iniciada sem card e leva os comentários dele para a conversa. |
| `src/tests-report.ts` | máquina | Lê a saída dos testes: contagem e nomes das falhas. |

O motor fala com o relay por `/v1/host/<pc>/kanban/<ação>`. As ações estão em `Api`, em `src/engine/ports.ts`. A `history` traz o que já foi dito no
card, e a `resume` leva para ele o que o dono escreveu na conversa.

O relay decide **o que pode** acontecer; a máquina faz. As regras de merge são conferidas nos dois lados: um motor com defeito não
consegue marcar merge ou entrega sem testes e review do mesmo commit.

## Ajustes do projeto

Cada projeto tem os seus, na tela **Ajustes do projeto** do quadro. A máquina e a pasta não são ajuste: vêm do repositório achado na máquina.

| Ajuste | O que faz |
|---|---|
| Automação ligada | `enabled`. Desligada, a IA não pega nenhum card do projeto, nem os já liberados. A tela diz isso no card, na linha do projeto e ao mover para A fazer, com o botão **Ligar automação** para quem cuida dos cards. |
| Programador e revisor | IA (Claude Code, Antigravity ou Codex), modelo e esforço de cada papel. O card pode trocar os dois só para ele. |
| Branch de destino | De onde o card sai e onde é mesclado. |
| Comando de testes | Vazio, o motor procura um no projeto. Sem nenhum, o card para e pede. |
| Publicação, endereço e DNS | Comando que publica, endereço conferido depois e criação do nome. |
| Automático | `autoStart`, `autoReview` e `autoPublish`. O card pode mudar os dois últimos só para ele. `autoStart` (**Pegar cards sozinha**) só faz diferença para o card que já estava em A fazer, sem liberar, antes de existir a fila: os outros começam sozinhos com ou sem ele. |
| Limites | Tentativas por card, minutos por tentativa e custo em dólares. |
| Documentação | `docs`: `card` (o padrão, também nos projetos que já existiam) ou `off`. Veja [Documentação](#documentação). |
| Ambiente de dev | Branch, publicação e endereço próprios. Veja [Ambiente de dev](#ambiente-de-dev). |

O endereço **do card** é só o que ele mesmo publicou (`deployment.url`). Antes disso, `url` traz o endereço do projeto, e a tela o mostra com esse nome:
card sem publicação não aparece como publicado.

## Caminho de um card

1. **A fazer.** Mover para cá, ou criar aqui, já libera: a máquina pega o card sozinha quando chega a vez dele. Quem estava em A fazer antes de isso
   existir continua esperando a ação `start` (ou `autoStart`): atualizar o OTG não começa nada. `start`, `resume` e devolver de Pronto ou Review também
   dispensam esperar o limite de uso passar. Com um card antes dele na [sequência](#sequência-um-card-depois-do-outro), espera aquele ser concluído.
2. **Em andamento.** Worktree próprio, branch `feature/<número>-<título>` a partir da branch de destino atualizada. A pasta de trabalho do dono não é
   tocada. A IA programa; o motor faz o commit e roda o comando de testes nesse commit. Só o resultado do motor conta.
3. **Pronto.** Branch enviada e PR aberto.
4. **Review.** Uma pessoa move o card, ou `autoReview`. Antes, a branch recebe o que mudou no destino e é testada de novo. Outra sessão, em
   outra pasta e só leitura, dá o veredito para o commit exato. Reprovou: volta para Em andamento com os achados. O revisor recebe o texto do card, o que
   o dono disse e, como dado não confiável, o que as IAs registraram e as reviews anteriores. Só a palavra do dono amplia o pedido.
5. **Merge.** Só com testes e review aprovados no mesmo commit, destino já contido nele e verificações do GitHub, ou pipeline do GitLab, verdes, quando existem.
   No GitLab, falta de aprovação ou passo manual para o card e pede a pessoa. Veja [GitLab](gitlab.md#o-que-o-kanban-faz-com-cada-resposta-do-gitlab).
6. **Publicação.** Com `deployCommand`: automática (`autoPublish`) ou pelo botão. Publica a ponta da branch de destino, para nunca desfazer um card
   publicado depois. O endereço só é dado como saudável depois de responder por HTTP. Sem comando, o card vai direto para Concluído.

### Estado e progresso

- **Espera você** é uma coluna só da tela: tira de "Em andamento" o que parou e só segue com a pessoa (pergunta, permissão, falha, interrompido, pausado ou com algo
  em aberto). Para o servidor esses cards continuam em `coding`.

- Todo card tem um estado só (`situation`): em andamento, na fila, pergunta, permissão, impedido, interrompido, erro, pausado ou concluído. A lista
  e os nomes estão em `src/contract.ts`; a conta, em `situationOf`.
- O progresso vai de 0 a 100 e nunca diminui na mesma rodada. A lista de tarefas da IA preenche de 5 a 60; daí em diante contam testes, PR, review, merge
  e publicação. Só Concluído vale 100. Uma rodada nova (comentário depois de Pronto, por exemplo) recomeça a conta.
- O percentual não volta quando os testes ou a review reprovam: o rótulo diz o que está sendo corrigido e, a partir da segunda, qual é a tentativa. O
  resultado que ficou da tentativa anterior vem com `previous: true`.
- Só falha do trabalho da própria IA gasta tentativa. Se os testes quebram depois de juntar a branch de destino, commits de fora ou mudanças feitas na
  pasta, o card volta para a IA corrigir sem gastar.
- Card de conversa sem lista de tarefas não tem percentual: mostra "Em andamento". Com lista, vai até 90 enquanto o fim não está provado e 95 quando está; os
  100 são de quando o card é concluído.
- A IA parar não quer dizer que terminou. No fim de cada turno a máquina confere (`src/finish.ts`): arquivo sem commit, commit sem push, tarefa aberta, teste
  vermelho, comando em segundo plano, deploy pedido (ou projeto com `vps-deploy.json`) sem deploy visto depois da última mudança. Depois o Haiku lê os pedidos e a
  última resposta, e o Sonnet entra quando o Haiku não tem certeza. A IA só pode tirar: o que o git mostra aberto continua aberto, diga ela o que disser.
- Só com tudo em ordem o card vai sozinho para Concluído. Senão fica em Espera você, como **Falta terminar**, **Depende de você** (o que falta só a pessoa pode
  fazer) ou **Confira antes de concluir**, com a lista do que falta. A máquina olha de novo a cada minuto, por um dia: feito o commit, o card se conclui.
  **Reabrir** o deixa em Pronto, e o mesmo fim não o conclui outra vez.
- Com **Terminar a entrega** em Sempre, o que a conferência acha volta para a IA terminar, até duas vezes por pedido, menos o que depende da pessoa.
- A lista de Sessões, a barra lateral, o celular e o relógio leem a mesma conferência: uma conversa só aparece como **Concluída** depois dela.
- Se nenhuma IA puder conferir, o card fica em **Confira antes de concluir**. Concluir sem a prova sempre mostra o motivo e pede confirmação.
- Máquina sem chamar há 30 segundos aparece como desligado, mesmo antes de a reserva vencer.
- O que muda a cada segundo (atividade e tarefas) vai com a renovação da reserva, como evento `card.live`, sem entrar no histórico.
- `tests` mostra quando estão rodando, a contagem e até cinco nomes de falhas. Quem decide é o código de saída; a contagem só explica. No Gradle ela vem
  dos arquivos JUnit daquela execução.

### Sequência: um card depois do outro

Um card pode vir depois de outro (`after`): 82, 83, 84, 85. É ordem, não hierarquia. Ele só começa quando o de antes chega a **Concluído**: mesclado e ainda por
publicar não basta. A conversa do card só nasce nessa hora.

- Põe-se e desfaz-se no próprio card, em **Sequência**, ou ao criar, em **Vem depois de**. Muda enquanto a IA não começou (Ideias e A fazer).
- O card que espera diz por qual (número e título) e por quê: em andamento, na fila, parado, falhou, precisa de você, sem conexão, ainda em Ideias. Se o de
  antes para, os seguintes esperam; `start` não passa à frente.
- **Arquivado sem concluir** não segura ninguém: vale o que vinha antes dele. Apagado, também não segura. Concluído e depois arquivado conta como concluído.
  **Devolvido para Ideias** segura, e a tela diz isso.
- A volta é recusada com o motivo, direta (A depois de B e B depois de A) ou por outros cards, contando os arquivados, que podem voltar.
- Vários cards podem vir depois do mesmo. Os que ele solta juntos seguem as regras de sempre: prioridade, posição e um por repositório.
- **Entre projetos pode**, também de máquinas diferentes: o card do site pode esperar o da API. Quem não alcança o outro projeto vê só o número e não consegue
  apontar para ele.
- Um card de conversa pode vir **antes** (solta quando a conversa é concluída), nunca depois: ele já nasce trabalhando.
- Quem decide é o relay, na hora de reservar (`claimable`, em `src/kanban/domain.ts`, e a consulta de `repository.ts`). Uma máquina de versão antiga não fura a
  fila, porque nunca recebe o card.

### Trabalho contínuo

Ao terminar um card a máquina pega o próximo liberado de A fazer sozinha, sem nenhuma tela aberta, e continua depois de um reinício e depois do
limite de uso. Uma pergunta da IA para só o card dela. Um pedido de permissão em aberto mantém a conversa com a vez na pasta: a fila daquele repositório
espera a resposta. O OTG não inventa tarefas: sem card em A fazer, a fila acabou.

O quadro e o Painel dizem, em uma linha por projeto, se ele anda e, quando não, por quê, com o botão que leva aonde se resolve: parada geral, máquina
desligada ou sem conexão, automação desligada, pasta que sumiu, pedido ou pergunta sem resposta, limite de uso (com a hora, também quando quem o achou foi um card
de outro projeto com a mesma máquina e a mesma IA), card parado, publicação ou
review à espera, fila que só espera outro card (qual e por quê), card que espera ser liberado, fila vazia. A conta é da tela (`standingOf`, em `webapp/src/features/kanban/standing.ts`), só com o que o
quadro e a lista de máquinas já trazem. No Painel entram os projetos com a automação ligada ou com card do quadro em aberto.

### Falar com a IA pelo card

- Um comentário para a IA chega na hora se ela trabalha, e responde a uma pergunta. Em Pronto ou Review, devolve o card para Em andamento.
- Escrever na conversa do card vale o mesmo que comentar: a mensagem, ou a resposta a uma pergunta da IA, fica registrada no card e solta a pergunta que ele
  esperava. Aprovações (limite, custo, arquivo protegido) continuam só no card.
- `delivered` diz a verdade: com um pedido aberto na conversa ou a máquina desligada, a mensagem é `next_round`, porque a IA só a lê depois.
- Interromper a IA na conversa para o card. Ele continua ao retomar, ao comentar ou ao escrever na própria conversa. Um corte por reinício continua sozinho.
- Se a IA termina sem mudar nada, a resposta dela vira pergunta ao dono antes de contar como falha.
- Mudanças feitas na pasta depois dos testes entram no card e passam por testes e review de novo; o merge nunca as deixa para trás.

### Imagens

- A IA salva prints em `.otg-prints/`, fora do commit, e anexa com `card_add_evidence`: até 12 por rodada. O revisor recebe os mesmos arquivos. O dono anexa
  pela tela e pode mandar imagens em um comentário; elas chegam à pasta da IA.
- O relay guarda até 200 imagens por card, com uma miniatura para o relógio quando o `ffmpeg` existe.
- **Texto é mascarado; imagem não.** Um print com senha ou dado de cliente aparece como está.

### Quando o card para

- `needs_you`: pergunta da IA, permissão, limite de tempo ou custo, arquivo protegido, possível credencial, card editado, projeto sem testes,
  conflito com commits de fora, publicação incerta ou endereço fora do ar. **Retomar** aprova apenas o que o motivo descreve: se o conteúdo
  mudar, pergunta de novo.
- `failed`: tentativas esgotadas ou publicação com erro. **Tentar de novo** zera as tentativas e aplica o texto atual do card.
- Limite de uso da IA: o card espera a hora informada (ou meia hora) e tenta de novo sozinho. Até lá, nenhum card da fila que precise do mesmo agente e
  modelo naquela máquina começa: ele só bateria no mesmo limite. Os que usam outro agente ou modelo seguem. Login vencido chama o dono.
- `paused`: pausado, assumido ou interrompido na conversa. Assumir interrompe a IA e mantém sessão, branch e pasta.
- Três cards diferentes com falha em sequência desativam o projeto (`enabled: false`, com `pausedReason`).

Editar um card em execução não muda o que está sendo feito: as IAs usam a cópia tirada no início. O merge espera a decisão do dono.

## Documentação

Com `docs: 'card'`, a instrução de quem programa pede a documentação do que mudou na mesma branch, para passar pela mesma review: `README` e `docs/` para
pessoas, `docs/ia/` para IA e `docs/README.md` como índice, ou a organização que o projeto já tiver. Uma correção registra a causa. Se a mudança não precisa
de documentação, a IA diz o motivo com a ferramenta `card_docs_not_needed` ou com uma linha `Sem documentação: motivo` na resposta final.

Antes dos testes o motor confere o diff, sem abrir outra conversa, e o card guarda um de três resultados (`docs`):

| `state` | O que quer dizer |
|---|---|
| `updated` | Algum arquivo de documentação mudou; `files` traz quais. Linha em branco não conta. |
| `waived` | A IA dispensou; `reason` traz o motivo. |
| `missing` | Nem uma coisa nem outra. |

Faltando, o card volta para a IA **uma vez por rodada**, sem gastar tentativa. Se continuar faltando, ele segue e o aviso fica no card e no PR: falta de
documentação não impede testes, review nem merge. O revisor recebe o resultado e confere se o que foi escrito é verdade; documentação que mente reprova.

- A instrução proíbe senha, token, dado pessoal, endereço IP e conteúdo de `.env`. O motor barra só o que a conferência de credenciais reconhece (a mesma de
  todo card, antes do push); dado pessoal e IP dependem da IA e da review.
- `AGENTS.md`, `CLAUDE.md` e `.claude/` continuam protegidos e não contam como documentação. A IA pode sugerir no card a linha que aponta para `docs/ia/`.
- **Completar a documentação do projeto**, nos ajustes, cria um card comum em Ideias. Nada começa por causa do botão, e sim ao mover para A fazer; com um igual em aberto não nasce outro.
- Conversas comuns não recebem instrução nenhuma. **Pedir documentação do que foi feito**, no menu da conversa, põe um texto pronto no campo para a pessoa
  revisar e enviar.
- Máquina antiga com relay novo: o card segue sem conferência (`docs: null`). Relay antigo com máquina nova: ela não pede nada.

## Conversas sem card

Uma conversa que começa a trabalhar sem card ganha um (`origin: 'session'`). O motor nunca pega esse card: quem conduz é a conversa.

- O nome começa com o pedido e é trocado uma vez pelo que a IA escreve. Depois só o dono muda. Enquanto o pedido de uma conversa do terminal não é
  conhecido, o card se chama "Conversa em" e a pasta.
- O card registra pedidos, plano, resumo do que foi mexido, resposta final, testes, imagens, perguntas e interrupções.
- Quando a IA termina, o card vai para Pronto e espera a ação `conclude`. Com pergunta ou permissão aberta, concluir é recusado com o motivo, a não ser que o dono confirme (`force: true`). Se a conversa continua, o mesmo card volta. Depois de 7 dias parado é arquivado, e
  volta se a conversa continuar; se foi o dono quem arquivou, não volta.
- Comentário no card vira mensagem na conversa, uma vez só. Conversa aberta no terminal da máquina não recebe: responda lá ou continue pelo OTG.
- A opção `autoCards` aceita `all`, `otg` (sem os terminais da máquina) ou `off`. Sem rede, o card é criado quando ela volta.

## Cards que saem de uma conversa

Uma conversa de projeto cria cards em Ideias de três jeitos: os achados de uma revisão, as tarefas em aberto de uma resposta, ou a própria IA, pela ferramenta `create_cards`. Ela só recebe a ferramenta quando quem escreveu pode criar cards, e só enquanto trabalha; não recebe em conversa geral nem na conversa de um card.

- São até 30 por vez, com a origem no histórico e o endereço da conversa na descrição. Segredos são cortados antes.
- Pedir de novo depois de uma falha não repete os que já entraram.
- O motor não pega nenhum deles: em Ideias, quem manda executar é o dono.
- Com `in_sequence`, `create_cards` já os cria em [sequência](#sequência-um-card-depois-do-outro), na ordem da lista. Continuam em Ideias: ao mover todos para A fazer,
  um começa quando o anterior é concluído. Sem o campo, nada muda. Com um painel antigo, que não guarda a ordem, a IA recebe o aviso de que os cards ficaram soltos.

## Cards que vêm do GitHub

Um item do GitHub Projects ou uma issue pode virar card, pelo quadro do GitHub ou pela **Entrada**. Ele entra uma vez só e parado: nada começa até alguém liberar. O card guarda o link de origem, e a IA recebe o texto como de terceiros, nunca como instrução. As regras de colunas e de sincronia estão em [GitHub Projects e issues](github.md).

## Ambiente de dev

Vem desligado, e desligado nada muda. Ligado no projeto (`dev.enabled`), os cards novos saem da branch de dev, são mesclados nela e publicados com o comando e
o endereço de dev. O relay exige os três, diferentes dos de produção. O card guarda o ambiente em que nasceu, e mudar o ajuste não muda cards já criados. Não há promoção automática de dev para a branch principal.

## Arquivos protegidos

Pedem aprovação mesmo no automático: `.github/` e outras pastas de CI, hooks, `.claude/` e instruções de agentes, arquivos de publicação, `.env*`,
migrations que já existem e scripts de teste ou de instalação do `package.json`. A lista está em `src/engine/guard.ts`.

## Quedas e concorrência

- A reserva dura 60 s e é renovada. Cada reserva tem um número (cerca) que só cresce; relatório com número antigo é recusado.
- Pausar, assumir e cancelar trocam a cerca na hora, mesmo com a máquina sem resposta.
- O diário local (SQLite) guarda a intenção antes de cada efeito. Na volta, o motor procura o que já existe: commit, branch, PR, comentário e merge
  não são repetidos. Uma publicação interrompida não tem como ser conferida, então o motor pergunta.
- Um card por repositório, somando todas as máquinas, e até três por máquina. Review e publicação também ocupam a vaga do repositório.

## Segurança: o que é garantido e o que não é

**Garantido pelo código**
- O ambiente das IAs e dos testes é montado por lista de permitidos: sem tokens, agente SSH, banco ou DNS. `git`, `gh` e `glab` recebem ordem de não usar
  logins salvos.
- Commit, push, PR, merge e publicação são do motor. Não existe push forçado, e o motor só envia `feature/*`.
- O git do motor ignora hooks do repositório. Se a configuração do git mudar durante o card, ele para antes de usar credenciais.
- Saída de testes, achados da review e nomes vindos do GitHub ou do GitLab entram no prompt cercados como dados não confiáveis.
- O acesso MCP vale para um card, um papel e enquanto a execução durar.
- Comandos configurados rodam sem shell. `&&`, aspas e `NOME=valor` funcionam; para o resto, use um script do projeto.
  Código dentro do comando (`bash -c`, `python -c`) é recusado ao salvar, porque seria um shell de novo.
- Mudar o comando de testes ou de publicação pede a senha outra vez, ou um aparelho com terminal liberado.
- Um aparelho pareado por código, ou criado na 0.3.1 ou pelo aplicativo 0.3.1, só vê cards, eventos e imagens da máquina dele.

**Não garantido: a IA roda com o mesmo usuário do sistema que o host**
- Ela consegue ler o que esse usuário lê: `~/.ssh`, `~/.config/gh`, `~/.config/glab-cli`, a configuração do host e outros projetos. Limpar o ambiente evita uso
  acidental, não um agente mal-intencionado ou enganado por um texto malicioso. Com isso ele poderia enviar código por fora do motor.
- Ela também poderia ler o diário e forjar chamadas ao MCP de outro card, ou trocar programas que o motor executa.
- "Só leitura" do revisor depende do modo do agente. O motor confere se a pasta mudou e descarta o veredito, mas não vê mudanças em outro lugar.
- O comando de publicação roda com o ambiente completo do host e executa código do repositório já mesclado.

**Quando exigir um usuário ou container separado:** repositório que aceita código ou issues de terceiros; dependências pouco confiáveis; máquina com
credenciais de clientes ou de produção que o projeto não usa; mais de uma pessoa criando cards. Nesses casos, rode os agentes e os testes em outro
usuário ou container que só enxergue a pasta dos worktrees, e proteja a branch de destino no GitHub ou no GitLab. O automático completo só é indicado para
repositórios do próprio dono.

## Limites conhecidos

- Entre a última conferência e o merge, a branch de destino pode mudar; o GitHub e o GitLab só garantem o commit do PR. O motor compara o resultado e, se for
  diferente do que foi testado, avisa no card e não publica sozinho.
- O worktree não tem arquivos ignorados pelo git (`node_modules`, `.env`). Inclua a instalação no comando: `bun install && bun run test`.
- Como hooks não rodam, repositórios com Git LFS não têm os objetos enviados pelo motor.
- Depois da entrega a pasta do card é removida se estiver limpa; a branch fica. A conversa continua legível, mas sem pasta para continuar.
- Programador e revisor podem ser Claude Code, Antigravity ou Codex. O Codex só é aceito quando o isolamento dele funciona na máquina; sem isso o quadro recusa e diz
  o motivo.
- O custo depende de o agente informar. O Antigravity e o Codex não informam em dólares: o card mostra custo desconhecido (`costUsd: null`), nunca zero, e com eles só
  valem os limites de tempo e de tentativas.
- O Antigravity guarda os esquemas das ferramentas do card numa pasta dele, fora da pasta do card. A orientação da IA já traz os argumentos e manda não ir lá. O OTG não
  libera essa pasta: se o agy pedir permissão, o pedido é aceito (programador; com **Permissões dos agentes** em **Pedir permissão**, vai para o dono) ou negado (revisor). Um arquivo de lá o próprio agy abre sem perguntar.

## Configuração

O banco é um Postgres 17 ou mais novo, acessado só pelo relay. As migrations de `src/kanban/migrations/` rodam no início, com trava, antes de abrir a
porta; se falharem, o relay não sobe. Nunca edite uma migration aplicada: a soma dela é conferida. Aquela pasta está fechada: a versão 0.3.1 não sobe
sobre um arquivo que não conhece, e o painel tem de poder voltar para ela. Migration nova vai para `src/kanban/later/`, com registro próprio
(`kanban_later.schema_migrations`), e só acrescenta o que a versão antiga pode ignorar. Se o usuário do banco for superusuário, cada
transação troca para o papel `otg_kanban_app`, sem poder de ignorar o isolamento por tenant.

Para levar a produção, com cópia, ordem e volta atrás: [implantacao-v2.md](implantacao-v2.md).

Testes: `node --test test/kanban/*.test.ts`. Usam git real e Postgres real, pelo pacote `embedded-postgres` ou por `KANBAN_TEST_DATABASE_URL`
(superusuário de um servidor descartável). Sem nenhum dos dois, os que precisam de banco são pulados com o motivo.
