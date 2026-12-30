# Continuidade

O que acontece com o trabalho quando o OTG para, a máquina reinicia ou a internet cai. A regra é uma só: o que estava em andamento continua sozinho, nada se repete calado e, quando não dá para saber, a tela pergunta.

## Conversas

| O que houve | O que o OTG faz |
| --- | --- |
| O serviço caiu ou reiniciou no meio de um turno | Encerra o agente que ficou órfão, abre de novo a mesma conversa e a IA continua de onde parou. |
| A IA ficou sem rede | O turno termina com o motivo e continua quando o serviço dela volta a responder. O aviso de rede que o Antigravity escreve no lugar da resposta conta como falha, nunca como resposta. |
| Limite de uso com hora para acabar | A conversa fica **Impedida**, diz a hora e continua sozinha depois dela. |
| O turno não dá sinal há 10 minutos | A conversa mostra há quanto tempo e oferece **Retomar**. O OTG não o encerra sozinho: pode ser só um passo demorado. |
| A pasta da conversa sumiu | A conversa diz qual e oferece **Continuar em outra pasta**. As mensagens ficam, e a IA recebe um resumo do que foi dito. |

**Quanto ela espera.** Depois da primeira queda, 3 segundos. Em quedas seguidas no mesmo turno, 10 s, 30 s, 2, 5, 10 e 15 minutos. Na nona vez sem avançar, a pessoa decide. A conta zera quando o turno termina ou trabalha por 5 minutos. A conta e a hora ficam no banco, então outra queda não as apaga.

**Esperando a internet.** Antes de cada tentativa o OTG confere se o serviço da IA responde, pelo proxy e pelo endereço que a própria CLI usa. Enquanto não responde, espera sem gastar tentativa. Quando não dá para saber o endereço (nuvem própria, perfil do Codex), ele tenta mesmo assim.

**O que a IA ouve.** Que foi uma queda e não um pedido da pessoa, e que antes de continuar precisa conferir os arquivos, os efeitos fora deles e o que deixou rodando no fundo. O Codex, depois de uma queda, diz ao modelo que a pessoa interrompeu o turno; a frase desmente isso.

**O que fica guardado:** a fila (a mensagem só sai dela na mesma gravação em que entra na conversa), o que a IA já tinha escrito, guardado a cada segundo, e a pergunta ou permissão que estava aberta. O pedido antigo fica só para ler, porque quem o ouvia morreu; a IA o faz de novo se ainda precisar. Ele continua na tela enquanto a conversa espera para continuar, mesmo que o serviço caia outra vez.

**Escrever enquanto ela espera.** A mensagem nova toma o lugar da retomada. Se a IA ainda não tinha ouvido o pedido anterior, ele vai junto. Na conversa aparece só o que a pessoa escreveu.

**Interromper.** O pedido de parar é gravado antes da resposta. Se o serviço cair enquanto o programa da IA ainda fecha, a conversa volta interrompida, e não retomada.

O ajuste `autoResume` em `off` desliga toda continuação sozinha.

## A mesma conversa no console e na CLI

Uma conversa do Claude Code, do Codex ou do Antigravity é uma só, com o mesmo id, no console e no terminal da máquina. Dá para começar em um lado, seguir no outro e voltar, quantas vezes quiser. O que copiar para isso está em [Uso](uso.md#ir-e-voltar-do-terminal).

| O que se faz | O que o OTG faz |
| --- | --- |
| Começar uma conversa pela CLI | Ela aparece no console sozinha: em até 12 segundos enquanto está aberta e em cerca de um minuto se já foi fechada. Com o quadro ligado, ganha um card. |
| Usar a CLI em uma pasta que o OTG não conhece | A pasta vira projeto sozinha: o repositório inteiro ou, sem git, só ela. Um worktree conta como o repositório de onde saiu. |
| Continuar pela CLI uma conversa do console | O que foi dito lá entra na conversa do console quando a resposta termina, uma vez só. Vale também para o que foi dito com o OTG parado. |
| Usar a CLI do Codex ou do Antigravity no meio de um turno do OTG, ou quando a leitura do que ela guardou falha | Entra depois, no fim da conversa: cerca de meio minuto depois de o OTG parar de trabalhar nela, ou quando a leitura voltar a funcionar. |
| Escrever pelo console com a conversa aberta na CLI | O OTG fecha o programa de lá e segue na mesma conversa, sem cópia. Com a IA trabalhando no terminal, pergunta antes. Se não conseguir fechar, recusa e diz em que terminal ela está. |
| Abrir a CLI com mensagens na fila | O turno em andamento termina, a fila para e diz por quê, e anda sozinha uns segundos depois de a CLI fechar. Quando o Claude Code não responde se está aberto, a fila também espera, e segue quando ele responder. Se o OTG reiniciar nesse meio tempo, ela espera a próxima mensagem da pessoa. |
| Abrir na CLI uma conversa em que a IA trabalha pelo OTG | O comando copiado avisa e espera um Enter. |

**O que não vira projeto:** a pasta pessoal em si, pastas de sistema e temporárias, as que começam com ponto, as dos cards, as que alguém tirou do painel e as que um `.otgignore` deixa de fora. Com `"autoProjects": false` no `host.json`, nenhuma vira. Há um teto de 200 projetos.

**Deixar uma pasta inteira de fora.** Crie um `.otgignore`, no formato do `.gitignore`, em uma pasta acima dela e reinicie o OTG. Com `/jobs/` em `~/dev/.otgignore`, nada de `~/dev/jobs` aparece: nem os repositórios, nem as conversas abertas neles, nem os arquivos, mesmo que `~/dev` seja um projeto. Tirar um projeto pela tela é diferente: só ele sai, e os repositórios dentro dele continuam.

**Como ele sabe que a conversa está aberta.** O Claude Code responde por `claude agents --json`. Do Codex e do Antigravity, o OTG lê em `/proc` os processos do mesmo usuário: o id no comando ou o arquivo da conversa que o programa mantém aberto. A conferência é feita na hora de enviar; o aviso da tela pode levar até 12 segundos para mudar.

**Limites**

- O OTG não impede que alguém abra a CLI enquanto a IA trabalha por ele: só o comando copiado avisa.
- Do Antigravity voltam as mensagens, não as ferramentas que ele usou no terminal. Uma versão dele que não oferece a leitura do histórico não devolve nada.
- No Claude Code, a CLI usada no meio de um turno do OTG abre outro ramo na conversa guardada, e o SDK dele só lê um dos ramos. O que ficou no outro não aparece no console. É por isso que o comando copiado avisa e espera um Enter.
- Várias janelas ao mesmo tempo pedem o console em HTTPS com HTTP/2, que é o que o Caddy entrega. Em `http://` o navegador só abre seis conexões por endereço, e cada aba usa uma por máquina conectada e outra para o quadro: a segunda aba pode ficar em "Carregando".
- O que entra depois fica no fim da conversa do console, e não no lugar em que foi dito.
- Um card com a conversa aberta na CLI espera e tenta de novo; se ela continuar aberta, o card chama a pessoa e diz o motivo.
- O que a CLI resumiu ou apagou da própria conversa não volta para o console, e o que o console já tinha fica como estava.

## Janelas

O trabalho é da máquina, não da janela. Com todas as abas fechadas, a conversa segue, a fila dela é enviada e os cards começam um depois do outro. Cada janela aberta, em primeiro ou segundo plano, recebe os mesmos eventos numerados; a que perdeu a rede volta do último número que viu, sem repetir. O aviso de que terminou ou de que falta uma resposta sai do servidor e chega também sem o console aberto.

## Cards

- Reinício do OTG e falta de rede não contam nas três paradas que chamam a pessoa. Têm conta própria: dez seguidas no mesmo turno.
- Um `index.lock` que sobrou na pasta do card é removido quando nenhum git vivo trabalha nela. A pasta de trabalho da pessoa nunca é tocada. A trava de um ramo (`refs/heads/….lock`) também não é removida: ela é do repositório inteiro.
- As pastas do card, da review e da publicação são anotadas no diário antes de o git começar a tirar os arquivos, e a anotação só sai no fim. Na volta, uma pasta feita pela metade é apagada e refeita. A trava de uma pasta sem índice nunca é removida, e o motor recusa um commit nela: os arquivos que faltam seriam gravados como apagados.
- Os testes rodam com uma marca no ambiente e, com systemd, em uma unidade própria com limite de memória. Na volta, os que ficaram são encerrados pelo número do processo **e** pela hora de início, e rodam de novo do começo.

## Publicação

A publicação roda em um programa separado (`src/engine/executor.ts`), que o OTG só acompanha. Parar, atualizar ou matar o serviço não a interrompe, nem a parada geral. Saída e resultado ficam em arquivos `0600`, em `<banco>.publicacoes`, e os segredos passam só pelo ambiente.

Na volta, o OTG olha essa pasta:

| O que encontra | O que faz |
| --- | --- |
| Ainda roda | Espera. **Tente de novo** fica recusado até ela acabar. |
| Acabou | Usa o resultado gravado. |
| Não roda e não deixou resultado | Pergunta. Uma publicação nunca é repetida sozinha. |

Só uma pessoa a encerra, pausando o card, depois do aviso de que ela pode ficar pela metade. O passo seguinte não começa, e o resultado fica como parada, mesmo que o passo encerrado tenha saído com código 0.

## Terminal

O terminal vive no tmux e atravessa a queda do OTG. Quando a **máquina** reinicia, o programa que estava nele acabou: o OTG reabre o terminal na mesma pasta e diz isso.

## Sempre ligado

Em **Ajustes** da máquina, a seção **Sempre ligado** confere o que faz o OTG voltar sozinho depois de um reinício. Cada linha diz o que há e, quando dá para resolver daqui, tem um botão **Corrigir**, com prévia. O que não dá para ler da máquina (BIOS, bateria do Android) aparece com o passo para a pessoa conferir.

| Onde o OTG roda | O que o faz voltar | O que se confere |
| --- | --- | --- |
| Linux com systemd | serviço do usuário com `linger` | `linger`, a unidade, o Node.js, a falta de memória, o Docker, a suspensão, o Wi-Fi e o cofre de senhas da sessão gráfica |
| Linux sem systemd (ou no WSL sem ele) | `otg-host partida`, que o cron chama na partida | a linha do cron, o cron rodando e se há agora quem ligue o OTG de novo |
| Termux | termux-services e Termux:Boot | o script da partida, a trava que mantém o Android acordado, a bateria e o limite de 32 programas |

**A prova.** Conferir não prova. Só depois de um reinício em que o OTG subiu em até 10 minutos **e** foi a máquina que o abriu a tela diz **Comprovado**, com o tempo. Quem prova isso é a marca que o cron e o Termux:Boot deixam (`otg-host partida`), o `linger` ligado antes da partida ou não haver ninguém dentro da máquina. Se pode ter sido uma pessoa, a tela diz que o OTG voltou e que não dá para saber se foi sozinho. Até lá, **Ainda não comprovado**. A primeira vez que o OTG roda não conta, porque quem o abriu foi a instalação.

**O Node.js.** O serviço não aponta mais para o Node.js de uma versão certa. Ele abre `~/.local/share/project-otg/otg-node`, que procura um que sirva a cada partida. `otg-node --qual` diz qual foi.

**O que vale no systemd.** A tela lê o serviço como o systemd o obedece, com os arquivos ao lado dele (`otg-host.service.d`). O OTG não muda esses arquivos: se um deles impede a volta, a linha e o conserto dizem qual é.

**Parar pelo `otg-host`.** `stop` e `restart` esperam até 75 segundos o OTG sair, e só então o encerram à força. Se só o laço que cuida dele morrer, `otg-host start` põe outro sem parar o OTG.

**Máquina que veio da 0.3.1.** Fica com o serviço antigo: sem `linger` e sem o arquivo de ambiente. O atualizador já o põe em ordem, e quem atualizou antes disso usa o botão **Corrigir tudo** ou, no terminal, `otg setup --only-service`. Nada para na hora: vale na próxima vez que o OTG ligar, e as linhas `Environment` escritas à mão ficam.

**O que precisa de root.** Docker na partida e suspensão. Com o ajudante, o botão faz. Sem ele, mostra o comando. Para religar a suspensão: `sudo /usr/local/lib/otg/otg-admin suspend on`.

### Serviços sempre no ar

No menu de cada serviço, **Deixar sempre no ar** faz o próprio sistema religá-lo com a máquina: `docker update --restart unless-stopped`, `systemctl enable` ou `sv-enable`. Um processo aberto à mão não tem quem o ligue de novo, e a prévia diz isso.

Tirar da partida o que mantém o painel no ar (o contêiner dele, o que veio no mesmo Compose, o Caddy da frente e o Docker) é recusado, como parar: no próximo reinício não haveria painel para ligar de volta. O ajudante com root recusa de novo o contêiner do painel e o Docker por onde ele passa.

Depois de um reinício, o OTG confere os marcados por até 5 minutos: rodando e com a porta respondendo. O que não voltou em 90 segundos ele tenta ligar **uma** vez. Se não der, avisa, com o botão **Iniciar**. O que uma pessoa parou continua parado e não vira aviso, mesmo que o OTG reinicie logo depois. Se o Docker ainda não respondeu quando a conferência acaba, a tela diz que não deu para conferir, em vez de dizer que o contêiner sumiu, e o OTG confere e tenta de novo assim que ele responder. Se o Compose recriar o contêiner sem `restart: unless-stopped`, a marca se perde e o OTG avisa.

No bloco da máquina e na Visão geral aparece uma linha com o que voltou: o OTG, os serviços, as conversas e os cards. Cada pessoa conta só o que alcança. Ela some quando a pessoa a fecha, ou em 24 horas.

## O que roda agora, e o preparo para parar

`GET machine/work` é a lista única do que está rodando: conversas, perguntas abertas, filas, cards, publicações, tarefas, envios, terminais com programa, ssh, área de trabalho, instalação de pacotes, programas pesados e quem pediu ao sistema para a máquina ficar ligada. Sites, servidores de desenvolvimento e túneis aparecem, mas não seguram a máquina. O que não deu para conferir conta como ocupado, também quando o sistema esconde os processos dos outros usuários.

Um terminal conta quando há algo além do shell esperando: um script, um programa na frente ou algo deixado no fundo. O que uma IA deixou trabalhando dentro do próprio serviço do OTG conta como programa pesado, como o de qualquer outra sessão.

Antes de parar a máquina, o intermediador pede `prepare-stop`. O OTG deixa de começar coisas novas (conversas, operações, envios, terminais, servidores e a área de trabalho) e responde se dá para parar. Depois que o provedor foi chamado, nem a operação que esperava a vez começa. Uma publicação em andamento sempre impede. O preparo é contado pelo tempo que a máquina está ligada, e não pela hora do relógio. Ele vence em 2 minutos se ninguém o renovar, ou em 10 depois que o provedor já foi chamado, e `cancel-stop` o desfaz.

Só o próprio intermediador avisa que o provedor já foi chamado (`sent`): de uma pessoa, o pedido é recusado. `cancel-stop` diz em `released` se havia mesmo um preparo com aquele id. Quem tem `machines.manage` recebe em `held` o id do que está em curso, também no 409, e com ele cancela o preparo de outra pessoa.

O que roda também vai com o contato periódico da máquina. O intermediador guarda só a última leitura, com a hora (`workAt`). Se a máquina deixa de dizer, ou manda algo fora da forma, a leitura anterior sai, e a falta conta como ocupada.

## O vigia

Se o programa do OTG fica 60 segundos sem dar uma volta (um laço preso), um segundo fio dentro dele o encerra, e quem cuida do serviço o liga de novo. Vale para o serviço da máquina e para o painel.

- Uma migração longa do banco não conta: o vigia só começa depois que o serviço subiu.
- Um processo congelado com `SIGSTOP` ou uma máquina suspensa também não: a conta é de voltas perdidas, não de relógio.
- Depois de três encerramentos em meia hora ele para de encerrar e só avisa. Se não consegue gravar essa conta, como com o disco cheio, também só avisa.
- No contêiner, o processo número 1 não pode ser encerrado por dentro. Por isso `deploy/compose.yaml` tem `init: true`; sem isso, o vigia fica desligado e diz no registro.

## Como isto é provado

```bash
OTG_TEST_LOOPBACK=1 node --test "test/continuity/*.test.ts" "test/always/*.test.ts" "test/work/*.test.ts"
OTG_TEST_WATCHDOG_REAL=1 node --test test/always/vigia.test.ts   # com os 60 segundos de verdade, cerca de 4 minutos
```

Em `test/always`, a partida da máquina, o systemd, o cron, o Docker e o Termux são imitados: pasta pessoal temporária e executáveis falsos.

`falls.test.ts` e `card-falls.test.ts` (cerca de 2 minutos) sobem o serviço de verdade e o derrubam com `kill -9`, `SIGTERM` e com outra identidade de partida (`OTG_BOOT_ID_FILE`), que é como o teste imita a máquina reiniciada. Os agentes ali são falsos.

`terminal.test.ts` faz a ida e volta entre o console e a CLI, duas vezes, com os três agentes. Os agentes são falsos, mas gravam no disco no formato dos de verdade, e a leitura do Claude Code é a do SDK dele. Ele prova também a fila com a CLI aberta, a leitura que falha e o que é dito no meio de um turno. `janelas.test.ts` abre três janelas na mesma conversa e também nenhuma.

As mesmas quedas foram feitas à mão, em 26/12/2026, com o Claude Code 2.1.358, o Codex 0.180.0 e o Antigravity 1.6.4 contra uma API falsa:

| Queda | Resultado nos três |
| --- | --- |
| `kill -9`, `SIGTERM` e partida nova, no meio do turno e com mensagem na fila | A mesma conversa continuou em cerca de 5 s; a fila chegou uma vez. |
| `kill -9` entre 0 e 3 s depois do pedido | O pedido foi atendido uma vez, com ou sem conversa já aberta. |
| Três `kill -9` seguidos no mesmo turno | Continuou nas três, esperando 3, 10 e 30 s. |
| 10 minutos sem rede, na volta ou no meio do turno | Terminou sozinha de 3 a 56 s depois de a rede voltar. |

**O que não foi testado:** reiniciar uma máquina de verdade, o Termux num celular, a ida e volta com uma conta de IA de verdade, uma sessão do KDE e o vigia dentro de um contêiner.
