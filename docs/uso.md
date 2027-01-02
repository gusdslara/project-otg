# Uso do Project OTG

Como o painel se comporta por dentro das telas. A instalação está em [instalacao.md](instalacao.md) e o quadro em [kanban.md](kanban.md).

## Permissões que o agente pede

**Por padrão, os agentes não pedem permissão.** Uma conversa em que ninguém escolheu um modo começa em **Sem pedir permissão**: o agente edita e executa tudo com o usuário da máquina. Isso vale também para a IA que programa os cards. O que continua chegando a você:

- as perguntas do agente, e o plano de uma conversa no modo **Planejar**;
- no Claude Code, os poucos comandos que ele mesmo trata como desastre, e o que uma regra `ask` sua mandar perguntar;
- quem revisa um card continua só lendo: o que ele não pode fazer é negado, sem esperar ninguém.

Para voltar a ser perguntado, escolha outro modo na conversa ou mude **Ajustes** da máquina, **Permissões dos agentes**, para **Pedir permissão**. Com a **Aprovação do Codex** em **Revisar cada comando**, o Codex continua pedindo.

| Agente | Como ele segue sem pedir |
| --- | --- |
| Claude Code | `bypassPermissions`. Como root o Claude Code não aceita esse modo, e o OTG responde aos pedidos. |
| Codex | `approvalPolicy: never` com acesso total, fora do isolamento. Em um card ele continua isolado, e o OTG responde aos pedidos. |
| Antigravity | Aceita edições, e o OTG responde aos outros pedidos. Uma regra `deny` sua continua valendo. |

Quando pedem, os três agentes oferecem **Permitir desta vez**, **Permitir nesta conversa**, **Permitir sempre** e **Negar**:

| Agente | Nesta conversa | Sempre |
| --- | --- | --- |
| Claude Code | Regra de sessão do SDK; o host a reaplica nos próximos turnos da mesma conversa. | Regra gravada em `.claude/settings.local.json` do projeto (a sugestão do próprio Claude Code). |
| Codex | `acceptForSession`; o host repete a aprovação para o mesmo comando nos próximos turnos. | Emenda de execpolicy proposta pelo Codex. A opção só aparece quando o Codex a propõe. |
| Antigravity | A opção do próprio agente; se ele não oferecer, o host lembra a aprovação para a mesma ação. | A opção `allow_always` do agente. |

Uma conversa **aberta no terminal da máquina** continua pelo OTG nela mesma, sem cópia: enviar fecha o programa de lá, como fechar a janela, e a mensagem segue na mesma conversa. Se a IA estiver trabalhando no terminal, o OTG pergunta antes de interromper. O que estava digitado lá e não foi enviado se perde. Para voltar ao terminal, use o comando de [Ir e voltar do terminal](#ir-e-voltar-do-terminal). Quando quiser mesmo uma cópia, use `/fork`, no Claude Code.

## Como saber o que está acontecendo

Toda conversa, no OTG ou aberta no terminal da máquina, traz uma situação só: em andamento, pergunta, permissão, impedida (limite de uso, login vencido ou recusa), interrompida (com quem parou), erro, concluída ou parada. Rótulo, cor e ícone vêm de [`shared/situations.json`](../shared/situations.json), lido pelo servidor, pelo web e pelos apps. **Concluída** só aparece quando a IA respondeu até o fim, não há mais nada na fila e a máquina conferiu commit, push, deploy, tarefas e testes, com uma IA lendo a última resposta. Até lá ela diz **Conferindo**; com algo em aberto, **Falta terminar**, **Depende de você** ou **Conferir**, o mesmo que o card diz no Kanban ([como](kanban.md#estado-e-progresso)). A linha também mostra o progresso da lista de tarefas da IA, o último resultado de testes visto na conversa e o card ligado.

Uma conversa que começa a trabalhar sem card ganha um sozinha, com nome dado pela IA, e o card acompanha a conversa: pedidos, plano, testes, imagens e progresso. O ajuste `autoCards` de cada máquina define quais: `all` (padrão, inclui as abertas no terminal), `otg` ou `off`.

A máquina confere os terminais a cada 12 segundos, mesmo sem nenhuma tela aberta. O Claude Code informa trabalho, espera e fim; com `claudeHooks` ligado, o próprio Claude conta cada mudança na hora. Do Antigravity e do Codex abertos no terminal o OTG lê o que cada um grava na máquina: o Antigravity não diz se a espera é pergunta ou permissão, e o Codex não registra a espera. Tarefas e testes de uma conversa de terminal aparecem só para o Claude Code, lidos do histórico que ele grava.

Os avisos no navegador tocam quando a situação muda para algo que precisa de você, para concluída ou para interrompida por outro motivo que não você. Um lote reenviado ou um reinício não toca de novo. Uma máquina fora do ar por mais de cinco minutos gera um único aviso.

### As máquinas na Home

A **Home** mostra juntas todas as máquinas ligadas, com as medidas, o custo e os atalhos de cada uma. As que não estão ligadas ficam no link **desligadas**, que avisa quando uma caiu de verdade e leva a **Máquinas**: a lista de todas, para ver, ligar e ajustar.

### Conversa que parou: abrir ou concluir

Uma conversa que falhou, foi interrompida ou ficou impedida traz duas saídas, na Home, em Sessões e no card:

- **Abrir conversa**: para ler, responder ou resolver o que deu errado. Lá dentro, um toque faz a IA seguir: **Continuar**, se foi interrompida; **Tentar de novo**, se falhou; **Terminar o que falta**, quando ela encerrou e a conferência achou algo em aberto, e o pedido já leva a lista.
- **Concluir**: a conversa deixa de pedir atenção e o card dela é concluído. Se a conferência achou algo em aberto, a tela mostra o que é e pede confirmação. Dá para desfazer no aviso ou, depois, em **Voltar a avisar desta conversa**, no menu dela. Se a IA voltar a trabalhar, ela reaparece sozinha.

Em Sessões, **Encerrar as que pararam** faz isso com todas de uma vez. As que têm algo em aberto ficam de fora.

### Lista, Kanban e Agentes

**Sessões**, **Kanban** e **Agentes** mostram o mesmo trabalho de três formas. No computador estão no menu da esquerda, e no seletor do topo de cada uma. No celular estão na barra de baixo, depois da **Home**, que mostra quantos precisam de você. O topo do celular não rola com a página: à esquerda, o resumo do que está aberto; à direita, os três pontinhos (**⋯**) e, no canto, **Nova** sessão. Em **⋯** estão **Todas as máquinas**, **Projetos**, **Financeiro**, a busca, os ajustes e a sua conta.

- **Lista**: todas as conversas, com busca e filtros.
- **Kanban**: os cards, por coluna. **Espera você** junta o que parou e precisa de você para seguir.
- **Agentes**: quem está trabalhando agora, separado por máquina. Cada uma mostra as medidas dela e se está com folga, apertada ou no limite; os projetos em que há alguém, com o processador e a memória que os agentes e os serviços de cada um usam; a **Fila**, numerada na ordem em que as conversas e os cards vão começar; os projetos que rodam sem agentes; e quem terminou há pouco. Mão levantada é quem espera você.

Em Agentes, eles chegam quando um pedido começa e vão para **Terminaram há pouco** quando ele acaba, com há quanto tempo foi e quanto trabalharam no último pedido. Ali você escolhe ver 30 minutos, 2 horas ou o dia de hoje. Quem espera resposta fica por um dia. O que é mais antigo, foi arquivado ou encerrado está na Lista. Toque em um agente para ver os detalhes, continuar o que parou ou abrir a conversa. **Novo agente** começa uma sessão.

Quando uma conversa abre outras, a sala do projeto ganha um **cubículo** para a equipe: a **Líder** primeiro, com o selo, e ao lado cada **Subagente de…** dela. A líder fica no cubículo enquanto alguém da equipe trabalha, mesmo depois de terminar o pedido dela. Quem está no mesmo projeto sem ser de nenhuma equipe fica fora dos cubículos, em **No mesmo projeto, sem equipe**.

### Líder e subagentes

Em toda lista, a conversa que foi aberta por outra diz **Subagente de…**, e o nome leva à líder. A líder mostra um selo com quantos são: um toque lista as conversas que ela abriu e os subagentes de dentro dela, cada um a um toque. Na conversa aberta, a faixa **Líder e subagentes** tem os mesmos atalhos.

### O que a conversa gerou

No painel ao lado da conversa, a aba **Gerados** reúne as imagens que a IA produziu (capturas e provas do trabalho) e os arquivos que ela escreveu e ainda existem na pasta. As imagens abrem na galeria; documentos e arquivos abrem com prévia de texto, passam ao vizinho com as setas e podem ser baixados (até 64 MB). PDF, som e vídeo abrem em outra aba. A lista segue as mesmas regras do painel **Arquivos**: nada fora da pasta da conversa, nenhuma credencial e nada que o `.otgignore` esconde.

**Os gerados são privados.** Só quem entra no OTG e alcança a conversa vê essa aba. Para mostrar os arquivos a alguém de fora, quem pode escrever na conversa usa **Compartilhar** e **Criar link público**: quem tiver o endereço vê e baixa os arquivos gerados, sem conta. As mensagens e o resto da pasta não aparecem, e o link só abre o que está na lista. **Desligar o link** apaga o endereço na hora; ligar de novo cria outro.

O painel não guarda cópia dos arquivos: cada abertura do link é lida da máquina, em nome de quem compartilhou e só para leitura. Por isso o link não responde com a máquina desligada, e para de funcionar se essa pessoa perder o acesso à conversa ou a conta. Precisa do Postgres do painel.

### Escolher o projeto e a máquina

Na **Nova sessão**, **Projeto** e **Máquina** são escolhas separadas. Um projeto é um repositório: tem o nome dele e aparece uma vez só, no painel inteiro e no relógio, mesmo que esteja em várias máquinas ou em duas pastas da mesma. Ao escolhê-lo, a conversa vai para uma máquina ligada que já o tenha. Se nenhuma puder agora, vai para uma que possa baixá-lo, e a tela diz qual. Se a máquina escolhida ainda não tem o projeto, o OTG pede a senha do site, baixa o repositório, instala as dependências pelo arquivo de versões dele (Bun, npm, pnpm, Yarn, Go, Cargo, uv, Poetry, Composer ou Bundler) e começa a conversa. O andamento aparece na tela e em **Tarefas** da máquina, e segue sem ninguém olhando.

- Uma dependência que não instalou não impede o começo: a IA é avisada do que faltou.
- O que não foi enviado ao GitHub ou ao GitLab não vai junto. Repositório privado precisa da conta dele conectada naquela máquina.
- A IA escolhida precisa estar conectada na máquina, em **Ferramentas**.
- Uma pasta sem repositório no GitHub nem no GitLab fica com o nome dado a ela e só abre nas máquinas que já a têm. A segunda cópia de um repositório na mesma máquina diz também a pasta, por exemplo `loja (testes)`.

### Pasta raiz: vários projetos ou um projeto novo

A pasta que guarda outros projetos (por exemplo `~/dev`) pode ser um projeto da máquina, e na **Nova sessão** ela aparece marcada como **Raiz**, no fim da lista; em **Projetos**, fica em **Pastas**. Comece nela a conversa que mexe em vários projetos de uma vez, ou a que cria um projeto novo: quando a IA termina, o repositório Git que ela criou ali dentro entra sozinho na lista de projetos, sem reiniciar o OTG. Para a raiz aparecer, inclua a pasta nos projetos da máquina.

### O que está em produção

Em **Projetos**, o grupo **Em produção** junta o que tem endereço na web, tenha sido publicado pelo Kanban ou não. Cada projeto diz como está, quem disse e quando:

| Estado | De onde vem |
| --- | --- |
| **no ar** | O endereço respondeu. Página, pedido de senha (401), recusa (403) e desvio contam: o servidor está de pé. |
| **fora do ar** | O endereço não respondeu, e a tela diz por quê: erro 5xx, certificado, domínio que não existe no DNS, conexão recusada ou demora. Uma falha só é conferida de novo antes de virar "fora do ar". |
| **parado** | A máquina que serve o projeto diz que ele está parado, e o endereço ainda não foi conferido. |
| **sem conferência** | Há endereço, mas ainda ninguém conseguiu conferir. |

Cada máquina confere os endereços dos projetos dela, e o painel confere os que estão no quadro: a cada 5 minutos o que responde, a cada minuto o que não responde. **Conferir agora**, no painel do projeto, não espera. O pedido vai só a endereços públicos de `http` e `https`, nas portas de sempre, não segue desvio e não baixa a página. Um domínio que leva à rede interna não é alcançado.

O endereço vem do arquivo de publicação do projeto (`vps-deploy.json`, na raiz ou em uma pasta de dentro), do `compose`, da página do repositório no GitHub, do que a máquina serve, ou do campo **Endereço publicado** nos ajustes do projeto no Kanban. Um endereço só citado no texto precisa ter o nome do projeto e levar a um servidor que já é seu.

A máquina só conta os serviços de um projeto quando a pasta dele está nos projetos dela e o OTG pode ver os contêineres. Um OTG instalado em um usuário sem acesso ao Docker não vê o que outro usuário publicou, mas confere se o endereço responde.

### Celular, relógio, computador, jogos e o que é de terceiros

As abas de **Projetos** separam por tipo: **Web**, **Celular**, **Relógio**, **TV**, **Computador**, **Jogo** e **Biblioteca**. Um projeto pode estar em mais de uma. O OTG descobre o tipo pelos arquivos dele e pelo que ele publica.

No painel do projeto, **Onde está publicado** lista todos os lugares: domínios, GitHub Pages, GitHub Releases, centrais de aplicativos e lojas citadas na apresentação do projeto. Cada um diz a versão, a data, para que aparelho é, e se ficou **atrasado** em relação ao código. O que só baixa com senha aparece com o cadeado, e quem não tem permissão para ver a máquina não fica sabendo dele. O que só se baixa fica em **Publicados para baixar**.

**De terceiros** é o repositório em que a conta do GitHub desta máquina não pode escrever. Ele continua na lista, mas não conta como seu em produção, a menos que uma máquina sua o sirva ou que você escreva o endereço dele no Kanban. Uma cópia sua (fork) só conta o que você mesmo publicou: o site do original não vale. Sem conta do GitHub na máquina, ninguém é dado como terceiro.

Uma central de aplicativos é um site com `/v1/index.json` e `/v1/<app>/<canal>.json`, de onde os próprios aplicativos se atualizam. No `host.json` dá para completar o que o OTG descobre, ou desligar tudo o que sai à rede por causa disto:

```json
{ "published": { "domains": ["exemplo.com"], "owners": ["time-exemplo"], "hubs": ["https://apps.exemplo.com"] } }
```

`"published": false` desliga a busca e a conferência feitas pela máquina. `"watchSites": false`, na configuração do relay, desliga a conferência feita pelo painel.

### Fila de mensagens

Uma mensagem enviada com a IA trabalhando entra na fila, e a próxima sai sozinha quando a IA responde.

- **Enviar agora**, em cada mensagem da fila, passa essa na frente: a IA para o que faz, lê a escolhida, e o resto da fila segue depois. O pedido interrompido não se perde: ele vai junto, e a IA volta a ele depois, a não ser que a mensagem nova o cancele. A mensagem mostra **Depois volta ao pedido anterior**.
- Depois de **Parar**, a sua mensagem seguinte lembra à IA o que ficou parado. Ela só retoma se você pedir; senão, diz no fim o que faltou.
- **Parar**, ou um erro, segura a fila sem perder nada. Ela mostra **Fila parada** e segue com **Continuar a fila**, ou depois da próxima mensagem que você enviar.
- No Claude Code, um comando deixado em segundo plano não segura a fila: as mensagens seguem enquanto ele roda, e ele não é encerrado. A conversa só aparece como concluída quando ele termina. **Parar** encerra também o que roda em segundo plano.

### Terminar a entrega

Em **Ajustes** da máquina, **Terminar a entrega** vem em **Só quando eu pedir**. Em **Sempre**, o OTG olha o que ficou ao fim de cada pedido que mudou arquivos: mudança sem commit, commit sem push, commit fora da branch principal, projeto com `vps-deploy.json` (ou com deploy pedido) sem deploy depois da última mudança, e aplicativo Android, iOS, Wear ou Tauri mudado sem versão nova publicada.

- Faltando algo, a IA volta para terminar, e a conversa diz o que faltava. O que o git mostra volta **uma vez por pedido**; o que a conferência do fim acha (um teste vermelho, um CI ou deploy ainda rodando, um passo esquecido), até duas. Se ainda faltar, a conversa mostra o que é e espera você. O que só você pode fazer não volta para a IA: aparece como **Depende de você**. Um teste que falhou em um pedido anterior volta uma vez; depois que a IA explica (por exemplo, que o CI passou), não é cobrado de novo. Mudar só teste ou documento depois de publicar não pede outro deploy.
- Um turno que para com erro do programa continua sozinho de onde parou, até duas vezes seguidas.
- Todo pedido já vai com a instrução de levar o trabalho até o fim, inclusive publicar a versão nova onde o projeto publica.
- Pedidos com “sem commit”, “não faça o deploy” e parecidos são respeitados. Conversa em modo de plano, card do Kanban e sub-sessão não entram: os dois últimos têm quem os entregue.
- Ligar autoriza commit, push, merge e publicação sem perguntar, em todos os projetos da máquina. Apagar dados, `push --force` e segredos continuam pedindo você.
- Vale para conversas do OTG. Uma aberta no terminal só passa a valer quando continua por ele.

### Pouco espaço em disco

Com **menos de 10 GB livres** em um disco de 40 GB ou mais, a máquina mostra um aviso crítico com quanto resta, seja qual for a porcentagem de uso. Uma **notificação** chega uma vez só a quem pode ver a máquina: no navegador, para quem ligou as notificações, e no aplicativo do celular e do relógio. Ela sai quando o espaço volta ou alguém toca em **Está certo assim**. No aplicativo, tocar nela abre os avisos da máquina.

### Corrigir avisos sozinho

Em **Avisos** da máquina, ou nos **Ajustes** dela, **Corrigir avisos sozinho** vem em **Só avisar**. Em **Sempre**:

1. O OTG espera três minutos, porque muita coisa volta sem ajuda.
2. Uma IA (Haiku) lê o aviso e os últimos registros, sem credenciais, e escolhe uma das correções possíveis, ou nenhuma.
3. O OTG monta a mesma prévia que você veria, e uma segunda IA (Sonnet) lê os comandos e os efeitos. Se ela não aprova, nada roda.
4. A operação vai para o histórico de tarefas, em nome do OTG, e ele confere se o aviso sumiu.

| Aviso | O que ele pode fazer |
|---|---|
| Serviço ou contêiner caiu, ou não responde | Religar, se nada mais cair junto |
| Deixou de voltar sozinho | Devolver a marca |
| Disco cheio | Limpar o cache de construção do Docker e o de pacotes. Imagens, volumes e arquivos nunca |
| Sem swap | Criar |
| Correções de segurança | Instalar entre 3h e 6h, no horário da máquina |
| Carga, RAM e swap altos | Nada a fazer: o OTG já segura trabalho novo |

- São no máximo **duas tentativas por dia** para cada aviso. Depois, o aviso diz **Precisa de você** e o motivo; se é um serviço de um projeto, a causa vira um card em Ideias, com os registros.
- Reiniciar a máquina, mexer no firewall ou no ssh, parar serviço e apagar dados são sempre seus.
- Vale o que a máquina permite: o que pede root precisa do [ajudante](instalacao.md), e com `ops` travado no `host.json` nada roda.
- Usa o Claude desta máquina ou a chave dele, só quando há algo a corrigir.

### Contexto: ver, compactar e escolher quando

Toque no medidor ao lado do modelo. No Claude Code ele mostra do que o contexto é feito (a conversa, as instruções, as ferramentas MCP, os arquivos de memória e as skills), quanto está livre e, com um risco na barra, onde ele se compacta sozinho.

- **Compactar agora** troca a conversa por um resumo e libera espaço. Escreva antes o que não pode ser esquecido, se quiser. Com a IA ocupada, o pedido espera na fila. As mensagens continuam na tela.
- **Compactar sozinho** vale para esta conversa, a partir de já: **Padrão** deixa o agente decidir, **Escolher** marca em quantos tokens, a partir de 67 mil, e **Nunca** só compacta quando você pedir. Com **Nunca**, a IA para quando o espaço acaba.

O Codex aceita compactar e escolher o ponto, mas não conta do que o contexto é feito. O Antigravity compacta na hora, mas não conta do que o contexto é feito nem deixa escolher o ponto.

### Comandos dos agentes

Digite `/` no campo de mensagem, ou abra **Comandos** no botão de anexar. A lista vem do próprio agente, naquela pasta, e inclui as skills e os comandos seus e do projeto. Três coisas podem acontecer ao escolher um:

- **Vai para a IA**, como no terminal: `/code-review`, `/big-bets`, `/goal`, `/loop`, `/deep-research`, os seus e quase todos os outros.
- **Abre a tela do OTG que faz o mesmo**, marcada com uma seta: `/model`, `/context`, `/usage`, `/plan`, `/btw`, `/diff`, `/agents`, `/rename`, `/clear` e parecidos.
- **Só existe no terminal**, como `/theme` e `/login`: a tela avisa e oferece continuar a mesma conversa lá.

Com `/loop`, a conversa continua aberta, diz o que se repete e aceita mensagens. **Parar** encerra a repetição.

O Antigravity só diz os comandos dele depois que uma conversa começa; antes disso aparece a lista que o OTG conhece. No Codex aparecem `/review`, `/compact` e as skills; o resto dele fica no terminal.

### Perguntar à parte

O balão com interrogação, no canto do campo de mensagem, faz uma pergunta sem interromper a IA. Serve também com ela trabalhando. `/btw` seguido da pergunta faz o mesmo, escrito ou falado (“barra by the way, que arquivo é esse?”), em qualquer tela, na notificação e no relógio, que mostra a resposta na própria conversa.

A IA responde com o que já sabe da conversa, sem usar ferramentas, e nada disso entra na conversa nem na fila. Dá para continuar o assunto, copiar, apagar ou **Levar para a conversa**, que põe a pergunta e a resposta no campo para você completar. Cada pergunta gasta do plano como uma mensagem curta.

### Revisões, bugs e cards

`/code-review`, `/security-review` e `/big-bets` pedem uma revisão. Quando ela devolve uma lista de achados, a conversa mostra um quadro com cada problema: onde está, como acontece, a gravidade e se foi confirmado. Marque os que interessam, ou nenhum para valer todos:

- **Criar cards** abre os cards prontos para você acertar o texto. Eles entram em **Ideias**, com o endereço da conversa, e nada começa a ser executado. O achado passa a mostrar o card dele.
- **Pedir correção** escreve o pedido no campo, para você revisar e enviar.

Há mais dois caminhos para criar cards:

- **Procurar bugs e criar cards**, no menu da conversa ou com `/bugs`: a IA procura, confirma cada um no código e cria os cards sozinha. Também vale pedir com as suas palavras, em qualquer conversa de projeto.
- **Criar cards desta resposta**, embaixo de uma resposta da IA: separa as tarefas que ficaram em aberto no texto. Usa o Claude Code da máquina.

`/ultrareview` roda na nuvem do Claude, leva de 5 a 15 minutos e custa de US$ 5 a 25 **fora do plano**. O OTG mostra o preço e só envia depois que você aceitar.

### Subagentes

**Dividir entre subagentes**, no menu da conversa, na lateral ou com `/dividir`, recebe uma tarefa por linha e pede à IA um subagente para cada uma, ao mesmo tempo. Com a IA ocupada, o pedido espera na fila.

A lateral **Subagentes** mostra quem trabalha, há quanto tempo e o que faz agora. Um toque abre a conversa inteira de um deles, ao vivo. Isso vale para o Claude Code, no OTG ou no terminal; os outros agentes não guardam a conversa de cada um, e aparece só o que a principal conta. Os subagentes pertencem à conversa principal: para mudar o rumo de um, fale com ela; interrompê-la para todos.

### Sub-sessões

Em toda lista, uma sub-sessão diz **Sub-sessão de…** com o nome da conversa de onde saiu. Duas conversas do mesmo projeto sem essa linha são independentes.

Quando um pedido é do mesmo projeto mas de outra frente, a IA pode abrir uma sub-sessão: outra conversa, com a própria IA, ligada à primeira. A conversa de origem mostra as que saíram dela e é chamada quando terminam. Na fila, o ícone **Abrir em uma sub-sessão** faz o mesmo com um pedido que está esperando.

Em um projeto com git, ela trabalha em uma branch e uma pasta só dela. Um pedido grande pode virar várias, com umas esperando as outras e em mais de uma máquina: veja [Um pedido, vários agentes](equipe.md).

### Nome e ícone da máquina

No menu **⋯** de qualquer máquina, **Nome e ícone** muda como ela aparece no console e nas notificações. O mesmo está em **Ajustes** da máquina, junto do papel e do endereço. Sem escolha, o ícone é o do papel dela. Pede a permissão de administrar máquinas e a senha, como as outras mudanças de cadastro.

## Contas e Drive

Em **Ajustes → Contas e Drive** ficam, em um lugar só, as contas do Claude Code, do Antigravity, do Codex, do GitHub e do GitLab em cada máquina. **Conectar** abre o pedido na máquina escolhida e mostra aqui o botão **Abrir link**, então dá para entrar pelo navegador do celular numa máquina que nem tem tela. O resto depende da conta:

- **Codex:** no aplicativo do celular, entre na conta e pronto: a página fecha, você volta ao app e a conta entra sozinha. Não é preciso ligar nada no ChatGPT. No navegador do computador, a última página não abre; é assim mesmo: copie o endereço inteiro dela e cole na tela.
- **GitHub:** copie o código da tela e cole no site.
- **GitLab:** o mesmo, ou um token. Para uma instância própria, diga o servidor antes de conectar. Veja [GitLab](#gitlab).
- **Claude Code e Antigravity:** o site mostra um código no fim, e ele é colado aqui.

**Copiar link** serve para entrar em outro aparelho. **Instalar** aparece quando falta o programa. A conta fica guardada só na máquina. A busca rápida (**Ctrl K**) também leva até lá: digite "conectar".

### Google Drive

Quem administra o painel entra **uma vez** e o Drive passa a ser uma pasta em todas as máquinas, inclusive nas que entrarem depois.

1. **App do Google.** O Google pede a identificação de um app seu. Se uma máquina já usa o rclone com um, ele aparece na lista e nada precisa ser digitado. Senão, a tela mostra como criar. **Publique o app** em Público-alvo: em teste, o Google encerra o acesso a cada 7 dias.
2. **Entrar.** Abra a página do Google e aceite. No fim, o navegador tenta abrir um endereço em `127.0.0.1` que não carrega: copie-o inteiro e cole na tela. No aplicativo do celular ele chega sozinho.

O acesso do Google fica fechado no cofre do painel e nunca vai para uma máquina. Cada uma tem só uma chave própria, que o painel troca por um acesso de uma hora. **Desconectar** corta todas na hora, até as que estiverem desligadas. A chave do cofre não vai em nenhuma cópia: guarde-a, como diz [a instalação](instalacao.md#a-chave-do-cofre).

| Onde | O que é |
| --- | --- |
| `~/Drive` | O Drive inteiro, como pasta. Em Linux com systemd e FUSE. Se `~/Drive` já tiver arquivos seus, a pasta é `~/Drive do OTG`. |
| `otg:` | O mesmo Drive no `rclone`, em qualquer sistema: `rclone copy otg:Jogos/arquivo.iso .` |
| `Project OTG/Backups` | Uma cópia por dia do banco do painel e das conversas de cada máquina, sem as chaves. Ficam as dos últimos 14 dias. |
| `Project OTG/Máquinas` | O que saiu do disco de cada máquina. |
| `Project OTG/Documentos` | Documentos e informações importantes. |
| `Project OTG/Lançamentos` | APKs, instaladores e outros arquivos que os seus projetos distribuem. |

O que você já tinha no Drive continua onde estava, e as máquinas o leem pela mesma pasta. Quem usa uma máquina, IA ou pessoa, **pode mudar e apagar qualquer arquivo do Drive**. O que for apagado fica 30 dias na lixeira do Google.

**Liberar espaço.** Em cada máquina, **Liberar espaço → Procurar o que é grande** lista o que passa de 200 MB na pasta pessoal. Também dá para dizer o caminho. **Levar** copia, confere e só então apaga do disco. No lugar fica um atalho, e os programas continuam abrindo por ele na velocidade da internet. Uma pasta com muitos arquivos, ou com programas, vai compactada, e fica uma nota no lugar. **Trazer de volta** desfaz. Projetos do painel, pastas que começam com ponto e o próprio OTG não saem do disco.

**Arquivos para outros projetos.** Com **Endereço público para os lançamentos** ligado, `https://<seu painel>/baixar/<caminho dentro de Lançamentos>` entrega o arquivo a qualquer pessoa, sem senha e com retomada. Serve para um launcher ou site baixar APKs e instaladores. Só essa pasta é pública, e a chave começa desligada. Jogos, ROMs e ISOs ficam fora dela.

## Vez e recursos

O OTG olha a memória, o processador e o disco da máquina a cada 3 segundos:

| Situação | O que acontece |
|---|---|
| Com folga | Tudo pode trabalhar. |
| Apertada | Quem trabalha continua, e nada novo começa: o pedido espera na fila e começa sozinho. |
| No limite | Quem tem menos prioridade pausa no fim do passo, uma de cada vez, e continua de onde parou. A última nunca pausa. |

O botão do medidor, em **Sessões**, e o da folga de cada máquina, em **Agentes**, abrem **Vez e recursos**: as medidas, quem trabalha e quem espera, na ordem.

**Prioridade.** Cada conversa segue a do projeto, ou a que você escolher para ela, no menu da conversa ou ao criar o pedido:

- **Agora:** não espera a vez e é a última a pausar.
- **Normal:** começa quando há folga.
- **Pode esperar:** começa depois das outras e é a primeira a pausar.
- **À noite:** só trabalha na janela da noite, de 22h às 7h até você mudar.

Por voz ou no comando rápido, diga “quero o projeto Loja agora” ou “pausa a conversa da fila”, e confirme. Na conversa geral, peça com as suas palavras: “dê prioridade a quem está trabalhando”.

Não são pausados: um card já em andamento e uma conversa aberta no terminal.

**Limites**, no mesmo painel, muda os pontos em que a máquina segura e pausa, e quantos subagentes a IA cria sozinha em cada pedido. De fábrica são 1 Fable, 3 Opus, 4 Sonnet e 4 Haiku, até o esforço médio. Se você pedir “crie 10 subagentes”, são 10. No Codex vale um número só, e o Antigravity não deixa limitar.

Para desligar o controle em um host inteiro, por exemplo onde outra ferramenta já cuida disso, defina `OTG_RESOURCES=off`.

### Máquina cheia: o pedido vai para outra

Quando uma máquina está perto do limite, ou já tem o máximo de conversas trabalhando, uma conversa nova começa sozinha em outra. A outra precisa estar ligada, ter folga e o mesmo agente pronto para usar. Vale primeiro a que já tem o mesmo repositório nos projetos. Sem nenhuma, vale uma em que você possa pôr projetos: o OTG baixa o repositório nela, instala as dependências e começa lá, como quando você escolhe a máquina à mão. Sem nenhuma assim, o pedido espera a vez onde está.

- **Antes de enviar, a tela diz para onde vai.** **Ficar em…** mantém o pedido na máquina escolhida.
- **O projeto é atualizado lá antes de começar**, com um `git pull` que só avança. Se houver mudanças nele, ou outra conversa trabalhando na pasta, ele fica como está, e a conversa diz isso.
- **O que não foi enviado ao repositório não vai junto.** A tela avisa quando há mudanças assim na máquina de origem.
- Para desligar: **Vez e recursos**, **Limites**, **Mandar pedidos novos para outra máquina**.

Vale para conversas novas começadas no console. Cards, conversas em andamento e o aplicativo Android ficam na máquina escolhida.

## GitLab

Funciona com o gitlab.com e com uma instância própria em https, inclusive projetos dentro de vários grupos. A conta é da máquina, no programa `glab` (GitLab CLI): vale para o OTG, para as conversas e para quem usa o terminal dela.

1. Em **Ajustes → Contas e Drive**, escolha **GitLab** na máquina. Se faltar o `glab`, toque em **Instalar**.
2. Para uma instância própria, escreva só o servidor, por exemplo `git.exemplo.com`. Cabe uma conta em cada servidor.
3. Entre pelo link ou com um token de acesso pessoal com os escopos `api` e `write_repository`. Uma instância própria costuma pedir o token.

Com a conta conectada:

- **Clonar:** em **Projetos → Adicionar projeto**, a aba do GitLab lista os seus projetos, com busca. Clone e push usam essa conta.
- **Publicar:** no menu de um projeto sem repositório, **Publicar no GitLab** cria o projeto lá e envia a branch atual. Só entra o que já está em commit.
- **Issues:** aparecem na mesma tela das do GitHub, e dá para criar e renomear.
- **Kanban:** o card abre um MR, espera a pipeline, comenta a revisão e faz o merge. Se o projeto pede aprovação ou tem um passo manual, o card para e pede você. Depois de resolver, retome.

O token vai só para o servidor dele e não aparece em tela, registro nem endereço. Os quadros de issues do GitLab não aparecem no OTG. Os detalhes estão em [GitLab no Project OTG](gitlab.md). Os quadros e as issues do GitHub estão em [GitHub Projects e issues](github.md).

## GitHub

O **GitHub Projects** é o da conta do `gh` da máquina e vale para todos os projetos; ele abre pelo menu lateral, sem escolher projeto, e os cards podem ser filtrados por repositório. Organizações donas de algum repositório cadastrado também têm seus quadros listados. As **issues** são do repositório `origin` do projeto; uma pasta que só agrupa clones usa os repositórios das subpastas, e uma pasta sem GitHub mostra apenas o quadro. O token do `gh` precisa do escopo `project`: rode `gh auth refresh -s project` na máquina, ou salve em Ajustes um token com `repo` e `project`.

Com `githubToken` no `relay.json` do servidor do painel (token com escopos `project` e `repo`), o próprio intermediador atende o quadro pela API do GitHub: ver, mover e criar cards funciona pelo web, Android e Wear OS com qualquer máquina selecionada, inclusive com todas desligadas. As issues continuam sendo atendidas pela máquina que tem a pasta do projeto. No acesso direto pela LAN, sem passar pelo painel, o quadro usa o `gh` da máquina.

O host consulta `claude agents --json` uma única vez para todos os projetos e indexa o histórico local em cache; o Antigravity é atualizado em segundo plano a cada 5 minutos. Assim nenhuma ação remota espera a varredura completa, e o host atende vários pedidos do intermediador ao mesmo tempo.

## Voz

O ditado no campo **Mensagem** chega ao agente como texto. **Comando** é outra coisa: a frase vira uma ação do OTG ("abra o projeto da loja no notebook", "responda opção dois"), que aparece na tela para você confirmar antes de iniciar, enviar, decidir uma permissão ou parar uma sessão. Os botões fazem o mesmo e não dependem de chave nenhuma.

O microfone fica ligado até você tocar para parar. Pensar, ler a tela ou falar baixo não encerra: quando o navegador ou o Android fecham a escuta sozinhos, o OTG a abre de novo e o texto continua de onde estava. Ele só para por conta própria depois de um minuto e meio sem nenhuma voz, com um aviso 15 segundos antes, e qualquer palavra cancela. Quando é a máquina que transcreve, uma fala longa vai em pedaços e o texto aparece aos poucos; se um pedaço falhar, a gravação fica guardada e o botão vira **Transcrever de novo**. No celular, sair do app pausa o ditado, e voltar logo o retoma.

### Conversar por voz

O ícone de onda no campo de mensagem abre uma conversa de mãos livres, com qualquer agente. Fale normalmente: cerca de um segundo depois que você para, a mensagem vai, e a resposta é lida em voz alta enquanto é escrita. Tudo aparece também na conversa escrita.

- **Falar por cima** da IA a pausa. Se for um pedido, ela se cala e ele é enviado; "pare" só a cala; um barulho a deixa continuar.
- **Com a IA trabalhando**, você escolhe nos ajustes da conversa por voz se o que disser espera a vez, interrompe ou é perguntado à parte.
- **O que é lido:** a resposta sem código, tabelas nem endereços. Uma resposta longa para depois de cerca de um minuto, e o resto fica na tela.
- **Permissões e perguntas** são avisadas em voz, mas respondidas na tela: uma palavra mal ouvida não autoriza nada.

Quem ouve e fala é a máquina da conversa ou, se ela não souber, outra ligada; o som não vai para fora delas quando o motor local é quem transcreve. Para isso, rode `scripts/install-voice.sh` nela. O motor ocupa perto de 1 GB de memória durante a conversa e fecha depois de 5 minutos sem ninguém falar. Sem a voz da máquina, a resposta é lida pela voz do próprio navegador, quando ele tem uma. Use fones se o aparelho não cancelar o eco.

O `/voice` do Claude Code é outra coisa: um [ditado no terminal](https://code.claude.com/docs/en/voice-dictation), que não fala as respostas.

### Afiar: o pedido certo mesmo com a transcrição errada

Todo pedido enviado pelo OTG vai para a IA com uma instrução: antes de trabalhar, conferir no projeto o que você quis dizer, trocar nomes errados pelos reais e não perder nenhum item. O que foi falado vai marcado como transcrição, e a IA lê pelo som: “xeque alto” vira checkout. Ela começa dizendo o que entendeu e só pergunta quando a dúvida muda o trabalho ou é difícil de desfazer.

A conversa guarda o que você disse, sem mudança, com a marca **Falado**. Comandos de barra e respostas de até três palavras digitadas vão como estão.

- Em **Ajustes** da máquina, **Afiar os pedidos**: todos, só os falados ou nenhum.
- Se você tem uma skill chamada `afiar`, no projeto ou na máquina (`.claude/skills`, `.agents/skills`, `.gemini/skills` ou `~/.gemini/config/skills`), as instruções dela valem no lugar das do OTG.

### Provedor de voz

Defina `voice.kind` como `gemini` ou `openai` e `voice.model` como o nome de um modelo com suporte a saída estruturada. Configure `OTG_GEMINI_API_KEY` ou `OTG_OPENAI_API_KEY` no ambiente do processo OTG. O serviço de usuário pode ler `~/.config/project-otg/voice.env` com modo `600`. Mensagens redigidas ou ditadas no campo **Mensagem** seguem para o agente selecionado. Só **Comando de voz** passa pelo interpretador. O interpretador propõe uma operação e o usuário confirma no app. Sem chave ou sem modelo do Gemini e da OpenAI, ou com o provedor `claude` escolhido em Ajustes, o comando é interpretado pelo Claude Code da própria máquina. O inventário diz quem está valendo de verdade em `settings.effective`.

Para transcrever a fala sem chave e sem mandar o áudio para fora, rode `scripts/install-voice.sh` na máquina (Linux x86_64, com `ffmpeg` e cerca de 850 MB livres). Ele baixa o [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) e o modelo Parakeet Ultra (Moondream, sobre o parakeet-tdt-0.6b-v3 da NVIDIA, licença CC-BY-4.0) e a voz Supertonic 3 (licença OpenRAIL-M, com restrições de uso) para `~/.local/share/otg-voz`, confere o SHA-256 de cada arquivo e pode ser repetido. Depois disso o ditado e os áudios e vídeos anexados são transcritos na própria máquina. Sem o motor, a transcrição usa uma chave do Gemini ou da OpenAI; sem nenhum dos dois, o inventário informa o que fazer.

## Terminal dentro da conversa

Para um comando que a IA não consegue rodar, como um `sudo` ou um login que faz perguntas, toque no ícone de terminal da conversa: no computador ele está no cabeçalho; no celular, no campo de mensagem. **⋯ → Terminal** e `/terminal` fazem o mesmo.

- Abre um terminal de verdade na máquina da conversa, já na pasta dela, ao lado do que a IA escreve; no celular, por cima. É a conta com que o OTG roda, com as travas dela: numa instalação sem ajudante com root, o `sudo` responde `The "no new privileges" flag is set`.
- **Para entrar como num ssh comum**, com a sua conta e a sua chave, toque na conta ao lado das abas → **Entrar por ssh com outra conta**. Escolha a máquina que tem a chave ou o ssh-agent, escreva o usuário, troque o endereço se o informado for o da rede interna, teste, confira a impressão digital e salve. A partir daí o ícone de terminal já entra por esse acesso, na pasta inicial da conta. **Na pasta da conversa**, no mesmo botão, volta ao terminal do OTG, e a escolha fica lembrada neste navegador.
- A chave não é copiada: quem entra é a máquina que já a tem, também com o que estiver no `~/.ssh/config` dela. Guarde-a fora da máquina de destino, onde a IA poderia usá-la. Uma chave com senha é pedida no próprio terminal.
- Pede a senha do site na primeira vez. Ela vale por 1 hora e se renova com o uso.
- Fechar o painel não encerra o que está rodando: tocar de novo volta ao mesmo terminal. O **×** da aba encerra, e o **+** abre outro.
- No celular há uma barra com Esc, Tab, Ctrl, Alt, setas e **Colar**.
- Aparece só para quem tem permissão de terminal na máquina.
- Os programas da máquina, a IA também, rodam com o mesmo usuário Linux e conseguem ler esse terminal. Não deixe uma senha à vista nem o `sudo` aberto.

## Ir e voltar do terminal

Toda conversa pode seguir na CLI da máquina e voltar. Para ir, copie o comando:

| Onde | O que copia |
| --- | --- |
| Ícone de copiar comandos no cabeçalho da conversa; na tela estreita, **Continuar no terminal** no menu dela | O ssh que já abre a conversa, o comando para quem está na máquina e o ssh sozinho |
| Menu da conversa na lista e **Mais ações** do card | Abre os mesmos comandos, inteiros |
| Menu do projeto, **Comandos para o terminal** | Uma conversa nova na pasta do projeto, em cada CLI instalada |
| Menu da máquina | O ssh dela |

```bash
# do seu computador, direto na conversa
ssh -t devops@203.0.113.10 "echo <o comando de baixo, em base64>|base64 -d|sh"
# já dentro da máquina
cd /home/devops/dev/loja && claude --resume <id>
```

O `-t` faz a CLI abrir num terminal, e o roteiro codificado a abre no shell da pessoa, com o PATH dela. Ele vai em base64 porque passa por dois shells, o do seu computador e o da máquina, e bash, dash, zsh, fish e PowerShell não leem aspas do mesmo jeito: assim nenhum deles interpreta o nome da pasta. Para ver o que há dentro, troque `|sh` do fim por nada e rode só o `echo ...|base64 -d`. No Codex é `codex resume <id>` e, no Antigravity, `agy --conversation <id>`.

- **Endereço e porta:** vêm da máquina. A porta é a do `sshd` que atende para fora; no Termux, 8022 ou a do `sshd_config`. Se faltar algum, a tela diz qual, e quem administra a máquina informa ali mesmo. O valor fica guardado nela.
- **Rede local ou VPN:** a tela avisa quando o endereço só responde a quem está na mesma rede.
- **Quem vê:** só quem tem permissão de terminal na máquina.
- **Feche a CLI antes de voltar.** Enquanto a conversa está aberta lá, o console mostra em que terminal e não envia. O que foi dito na CLI aparece no console sozinho.
- **O que não vira comando:** um caminho com quebra de linha, outro sinal de controle ou barra invertida, e um id, usuário ou endereço fora do formato. A tela diz o motivo.

Como isso funciona por dentro, e os limites, está em [Continuidade](continuidade.md#a-mesma-conversa-no-console-e-na-cli).

## Responder a um Claude Code aberto no terminal

O OTG nunca altera a configuração do Claude sozinho; os passos 2 e 3 são seus:

1. Deixe `"claudeHooks": true` no JSON da máquina (o setup já grava assim quando encontra o Claude) e reinicie o host se mudou o valor.
2. Gere o arquivo do hook: `node src/main.ts hook-settings /caminho/host.json > /caminho/otg-claude-hook.json`. O setup termina mostrando este comando com os caminhos da sua máquina.
3. Abra o Claude com `claude --settings /caminho/otg-claude-hook.json`. Para valer em todo terminal, copie você mesmo o conteúdo de `hooks` desse arquivo para o seu `~/.claude/settings.json`.

Para desligar, abra o Claude sem esse arquivo ou tire os hooks que copiou. Quando o Claude pedir uma permissão nessa sessão, o hook publica a pendência localmente e espera a decisão pelo prazo de `pendingHours` (12 horas por padrão); a primeira resposta vale, no terminal ou no OTG. Os outros eventos do hook só anotam o que mudou. Se você já usava o hook, gere o arquivo de novo para receber esses eventos. O teste automatizado valida a troca entre o processo do hook e o OTG. A compatibilidade com cada tipo de pergunta em uma execução real do Claude ainda precisa de validação.

## Apps Android e Wear OS

No primeiro uso, toque no endereço da tela de entrada, escreva o do seu painel e entre com a sua conta. No relógio, **Usar celular pareado** traz as máquinas pelo celular. Para uma máquina só, ou sem passar pelo painel, use **Parear por código** com o link que `node src/main.ts pair ~/.config/project-otg/host.json --qr` mostra: ele vale dez minutos e um aparelho.

### Entrar uma vez só

**No navegador**, atualizar a página ou abrir outra aba continua dentro. O login acaba em 8 horas, depois de 2 horas sem uso, ao fechar o navegador ou em **Sair**.

**No telefone**, a senha é pedida uma vez. Depois dela o app pergunta se basta a impressão digital: com ela ligada, o desbloqueio é pedido só ao abrir o app, e em segundo plano ele continua aberto. Muda em **Este aparelho**, **Pedir desbloqueio ao abrir**. **No relógio**, a senha também é pedida uma vez, e quem o protege é o bloqueio do próprio relógio.

O app só volta a pedir a senha quando alguém encerra o acesso dele: em **Ajustes → Minha conta**, ao trocar a senha encerrando os aparelhos, ou ao desativar a conta. Uma máquina desligada na hora do login não muda isso.

### Acesso direto na rede local

Configure `bind`, `localUrl`, `tls.key` e `tls.cert` no `host.json`, com um certificado próprio e persistente. O app confere a impressão digital dele pelo link de pareamento, então pareie pelo link completo. Com Avahi instalado, `advertiseLan: true` ajuda a redescobrir a máquina quando o IP local muda.

## Quando algo falha

Uma parte com defeito não derruba o resto:

| O que falhou | O que acontece |
| --- | --- |
| Pasta de um projeto sumiu, ou a entrada no `host.json` é inválida | O projeto aparece fora de uso com o motivo e volta sozinho quando a pasta volta. |
| Conversa com dados ilegíveis no banco local | A linha aparece com o aviso; as outras continuam. |
| O serviço reiniciou no meio de um turno | A conversa continua sozinha, com novas tentativas. Se não der, ela mostra por que parou. Se a resposta final já estava gravada, o turno fecha como concluído e nada é repetido. |
| O serviço foi morto e o agente ficou rodando | Ao voltar, o OTG encerra o agente que ele mesmo tinha iniciado antes de continuar a conversa (Linux e Termux). Servidores que o agente deixou em segundo plano não são tocados. |
| Hash inválido em `hosts` no `relay.json` | Só aquela máquina fica de fora, com registro no log. |
| Postgres do Kanban fora do ar | O intermediador sobe, as conversas funcionam e a conexão é tentada de novo. Uma migration que falha, essa sim, impede o início. |
| Arquivos de estado do intermediador estragados | São ignorados ou recriados, com registro no log. |

Os serviços do systemd usam `RestartSteps` e `RestartMaxDelaySec` (systemd 254 ou mais novo): a espera entre tentativas cresce de 3 segundos a 5 minutos, sem desistir.
