# Desligar sozinha e ligar quando precisar

Uma máquina cobrada por segundo não precisa ficar ligada a noite inteira. Com a [conta do provedor conectada](nuvem.md), o painel a desliga quando ela fica ociosa, em um horário que você escolhe, ou nos dois casos, avisa antes, e a liga de novo quando alguém manda uma mensagem. Os exemplos usam máquinas chamadas `vps-dev` e `vps-deploy`: troque pelas suas.

**Na dúvida, a máquina fica ligada.** Toda máquina nasce com as duas chaves desligadas.

1. [Antes de começar](#1-antes-de-começar)
2. [As duas chaves](#2-as-duas-chaves)
3. [Só observar](#3-só-observar)
4. [O que segura a máquina](#4-o-que-segura-a-máquina)
5. [O aviso, e como adiar](#5-o-aviso-e-como-adiar)
6. [Manter ligada](#6-manter-ligada)
7. [Ligar e começar](#7-ligar-e-começar)
8. [O painel com a máquina parada](#8-o-painel-com-a-máquina-parada)
9. [Produção](#9-produção)
10. [Por que ela não para](#10-por-que-ela-não-para)
11. [Quem pode o quê](#11-quem-pode-o-quê)

## 1. Antes de começar

- O painel precisa do **Postgres** e do provedor conectado, com a máquina vinculada: siga [Ligar e parar a máquina pelo provedor](nuvem.md). Sem isso as chaves ficam guardadas, e nada desliga.
- O OTG da máquina precisa estar atualizado: é ele quem conta o que está rodando nela.
- **Pare e ligue a máquina pelo painel uma vez**, com a chave de agora. Sem essa prova de que ela volta, nenhuma das duas chaves desliga nada. Trocou a chave? A prova recomeça.
- A máquina em que o painel roda, e as de que ele precisa, nunca param por aqui: desligada, não haveria quem ligasse as outras. Nela as duas chaves não ligam.

**Veja antes se vale a pena.** Parar só baixa a conta onde o provedor deixa de cobrar. A tela diz isso antes de você aceitar a regra.

| Provedor | Parada, a conta |
| --- | --- |
| Magalu Cloud | baixa; volumes extras continuam |
| Amazon EC2, Microsoft Azure, Google Cloud | baixa; discos e IP fixo continuam |
| Hostinger, Amazon Lightsail | **não baixa**: o plano inteiro é cobrado. Só faz sentido por segurança ou por barulho |

## 2. As duas chaves

Em **Máquinas**, escolha a máquina, abra **Ajustes** e vá até **Energia**. Cada chave vale assim que você a liga, com a sua senha, e uma não depende da outra.

| Chave | O que faz |
| --- | --- |
| **Desligar quando ficar ociosa** | depois de 1 h sem nada rodando, a qualquer hora |
| **Desligar em um horário** | fica desligada das 00:00 às 07:00, todos os dias; mude os dias, as horas e o fuso ali mesmo |

Com as duas ligadas, ela desliga quando fica ociosa **e** fica desligada no horário.

### O horário

Escolha o que acontece **se algo estiver rodando quando der o horário**:

- **Esperar terminar** (padrão): ela só desliga quando o que está rodando acabar. Se nada estiver rodando, desliga na hora.
- **Parar tudo na hora:** conversas e tarefas param no meio. O aviso vem antes, e as conversas seguem de onde pararam quando ela voltar. Só uma publicação em andamento termina antes, porque cortá-la deixaria o site pela metade.

Das duas formas o aviso aparece antes da hora, e dá para adiar. Dentro do horário nada a liga sozinho, nem um card: só uma pessoa, um pedido dela ou uma hora marcada em **Ligar na hora marcada**. Quem a liga no meio do horário não é derrubado: a partir dali ela espera o trabalho terminar, também em **Parar tudo na hora**.

Acabou o horário, ela **não liga sozinha**: liga quando alguém precisar, ou na hora marcada em **Ajustar**.

### Ajustar

**Ajustar** abre os detalhes, que valem para as duas chaves:

| Campo | Padrão | O menor aceito |
| --- | --- | --- |
| Parar depois de | 1 h sem nada rodando | 15 min (produção: 1 h) |
| Avisar antes | 10 min | 5 min (produção: 30 min) |
| Ao ligar, esperar | 15 min | 5 min (produção: 30 min) |
| Quando ela pode parar por falta de uso | a qualquer hora | |
| Ligar na hora marcada | nenhuma | dias da semana e hora |

Um horário que passa da meia-noite vale: das 20:00 às 07:00 é do dia em que começa. As horas usam o fuso escolhido na própria regra, e não o de quem olha a tela.

Em **Cards e limites**:

- **Card que chega com ela parada:** perguntar a quem administra (padrão), ligar sozinha fora do horário em que pode parar, ou esperar alguém ligar.
- **Card esperando uma pessoa a segura por:** até 12 h. Depois disso ela pode parar, e o card continua esperando no quadro.
- **Ligar sozinha, no máximo:** 6 vezes por dia. Conta só o que ela faz sem ninguém pedir; uma pessoa sempre pode ligar.
- **Parar enquanto um card espera o limite da IA:** desligado. Ligado, ela para, e liga sozinha quando o limite voltar.

**Mudar a regra vale na hora.** Se ela já tinha avisado que ia parar, qualquer mudança cancela essa parada e a contagem recomeça com a regra nova. O mesmo acontece se a máquina vira de produção no meio.

## 3. Só observar

Quer ver antes o que aconteceria? Com uma chave ligada, toque em **Só observar**: **nada para**, e a parte Energia só anota: "teria parado hoje às 14:32, por 3 h", com o motivo. Leia a lista, e veja se em alguma dessas horas você teria se incomodado.

Observando, ela também **não liga sozinha**: nem na hora marcada, que só fica anotada no registro, nem por um card. Com as duas chaves desligadas, a hora marcada também não vale.

Depois de 3 dias a tela diz que já dá para decidir. **Começar a parar** volta a valer de verdade. A observação não termina sozinha: sem esse clique, ela continua só anotando.

Onde a conta baixa, a tela mostra quantas horas ela ficou parada (ou teria ficado) e, para quem administra, até quanto isso vale. A conta usa o que o provedor mediu no mês. Sem isso, usa o **valor mensal que você escreveu no Financeiro**, dividido pelas horas de um mês (730): cada hora desligada é essa parte a menos. É um teto: discos e IP fixo continuam cobrados.

Para desistir, desligue a chave, a qualquer momento.

## 4. O que segura a máquina

O bloco da máquina diz **Ligada por** e o motivo. Toque para ver a lista. Você só lê os nomes do que é do seu alcance; o resto aparece contado, sem nome.

| Segura | Não segura |
| --- | --- |
| Conversa trabalhando, pergunta ou permissão esperando você, mensagem na fila | Conversa que já terminou |
| Card em andamento, card que ela pode pegar, card esperando o limite da IA, teste, análise, publicação | Site ou serviço no ar |
| Tarefa do painel, envio de arquivo, cópia, instalação de pacotes | Servidor de desenvolvimento e túnel que ninguém abre há mais de 15 min |
| Terminal com um comando rodando, também atrás de uma IA parada; ssh em uso; área de trabalho aberta | Aba do painel esquecida aberta |
| IA trabalhando fora do painel | IA aberta e parada fora do painel |
| Programa que usa o processador, o disco ou a rede de verdade nos últimos 10 min | Editor aberto sem fazer nada |
| O mesmo quando quem começou foi o cron, o `at`, um timer ou o `systemd-run` | Serviço que fica sempre ligado, por mais que trabalhe |
| `docker run`, `docker build`, `docker exec` e `docker compose run` enquanto alguém espera por eles (e os do Podman) | Contêiner solto no fundo, com `-d` |
| Alguém que usou o painel há menos de 5 min | |
| Pedido de alguém para ela ficar ligada | |

Do programa de **outro usuário** o sistema só conta o processador. Por isso o que o cron ou um timer dele começa segura enquanto durar, a partir de 1 min. Um trabalho longo num contêiner com `-d` não se distingue de um site: peça para [manter ligada](#6-manter-ligada).

**O que não deu para conferir também segura.** Leitura com erro, OTG antigo ou máquina calada há mais de um minuto contam como trabalho em andamento. Com mais de um OTG na mesma máquina, todos precisam estar livres.

O que não segura **cai junto** quando ela para. Um site público numa máquina que para sai do ar: confira a lista antes de aceitar a regra.

## 5. O aviso, e como adiar

Quando o tempo passa, uma faixa com a contagem aparece em qualquer tela do painel, e quem trabalha na máquina recebe uma notificação.

- **Adiar 1 h:** ela fica ligada por mais uma hora.
- **Hoje não:** até o fim do dia, no fuso da regra. No aviso do horário, vale pelo horário inteiro.
- **Parar agora:** só para quem pode parar a máquina. Abre a mesma confirmação de sempre, com a lista do que cai. O aviso não é atalho para parar.
- **Por quê?:** há quanto tempo nada roda nela.

Qualquer trabalho novo cancela a parada, até o último instante, menos no horário com **Parar tudo na hora**: ali só adiar, **Hoje não** ou **Manter ligada** seguram. Se o painel reiniciar ou ficar fora do ar no meio do aviso, o aviso recomeça inteiro: contagem que ninguém viu não vale.

**Na notificação**, os botões funcionam com o painel aberto no aparelho, mesmo em outra aba, porque a notificação não guarda a sua senha. Sem ele aberto, ou se o prazo já passou, o toque abre o painel, e a faixa diz que nada foi adiado e por quê. Alguns navegadores, como o do iPhone, não mostram botões: toque na notificação e use a faixa.

Parou três vezes no mesmo dia? A parte Energia sugere aumentar o tempo.

## 6. Manter ligada

Na mesma lista de "Ligada por", **Manter ligada até…** segura a máquina por 1, 3, 8 ou 24 h, ou até uma hora escolhida, com um motivo se você quiser. Quem administra pode segurar por até 7 dias, ou sem prazo. O pedido aparece com o nome de quem fez, para essa pessoa e para quem administra; os outros leem só que há um. Quem pediu cancela na mesma lista, e ele some sozinho no fim do prazo.

Do terminal da própria máquina:

```sh
otg manter-ligada 3h importação dos dados
otg manter-ligada -- ./importar.sh
otg manter-ligada
```

O primeiro segura pelo tempo dito, até 24 h. O segundo roda o comando e segura até ele terminar. O terceiro mostra o que está segurando pelo terminal. Uma IA também alcança esse comando, e ele **só segura**: não liga nem para nada. No painel aparece como "pelo terminal", e quem administra a máquina pode cancelar. Pedido durante o aviso, cancela a parada; se o desligamento já foi enviado ao provedor, é recusado.

Manter ligada vale contra a parada sozinha. Uma pessoa com permissão ainda pode parar a máquina à mão.

## 7. Ligar e começar

Com a máquina parada, escreva a mensagem na conversa ou na nova sessão como sempre. No lugar de enviar, aparece o que dá para fazer:

| Botão | Quando aparece | O que acontece |
| --- | --- | --- |
| **Ligar e começar** | você pode ligar a máquina | pede a senha, liga, espera o OTG responder e entrega a mensagem. A conversa abre sozinha |
| **Pedir para ligar** | você trabalha nela, mas não a liga | guarda a mensagem por até 12 h e avisa quem administra |
| **Enviar quando voltar** | a máquina caiu, e não há provedor para ligá-la | guarda a mensagem por até 12 h |

Enter não guarda nada calado: guardar é sempre um botão. As três etapas aparecem na tela, e você pode sair dela: o pedido continua no painel.

- **A mensagem é entregue uma vez só**, mesmo com queda no meio. Se a máquina não confirmar, a tela manda conferir a conversa antes de mandar de novo.
- **Na mesma conversa, a ordem é mantida.** Se a primeira mensagem ficou sem resposta, as seguintes esperam por ela. As outras conversas seguem.
- **Cancelou?** A máquina não liga por causa desse pedido, nem se ela ainda estava parando. Um pedido também não a liga se quem o fez perdeu a permissão no caminho.
- **Não ligou em 30 min ou falhou?** O texto volta para o campo, com o motivo.
- **Perdeu o acesso à máquina?** Você recebe um aviso, e o seu texto fica no alto de **Máquinas**, para copiar ou apagar.
- **O OTG dela é da versão 0.3.1 ou anterior?** Ela não recebe pedidos guardados, e a tela não oferece guardar. Atualize o OTG dela.
- **Anexos** ficam neste navegador até a máquina ligar. Ligue-a primeiro e envie depois.
- O texto guardado fica cifrado no banco do painel, e é apagado assim que a máquina o recebe. O que não chegou fica por até 7 dias, para poder voltar ao campo.
- Só conversas, mensagens e cards podem esperar. Parar serviço, publicar ou rodar comando não fica guardado para depois.

## 8. O painel com a máquina parada

"Parada para economizar desde 14:32" não é "Sem conexão", e não dispara o aviso de máquina fora do ar. No lugar das medidas ao vivo fica **Como ela estava**, com a hora em que foi vista: as conversas por título e estado, o que ela servia e os gráficos dos últimos 30 dias. Quadro, custos e registro continuam funcionando.

O painel guarda **só isso**. Mensagens, arquivos e logs ficam na máquina, e abrem quando ela ligar.

Se o IP dela muda ao ligar e o nome está no [caderno de nomes](servidores-de-dev.md), marcado para seguir a máquina, o painel troca o endereço no DNS sozinho.

## 9. Produção

Uma máquina de produção fica com as chaves desligadas até alguém ligar uma de propósito. Além da senha, a tela pede:

1. ler **o que sai do ar** quando ela parar;
2. **digitar o nome** da máquina.

O nome é pedido de novo a cada mudança que a deixe parar. Uma máquina de desenvolvimento que vira produção tem as chaves desligadas sozinha, e quem administra é avisado.

## 10. Por que ela não para

A chave está ligada e a parte Energia diz **Por enquanto ela não para sozinha**:

| O que a tela diz | O que fazer |
| --- | --- |
| Sem o provedor conectado | Conecte a conta e vincule a máquina em **Provedor** |
| O painel depende desta máquina | Nada: ela nunca para por aqui |
| O OTG ainda não ligou esta máquina com a chave de agora | Pare e ligue por aqui uma vez |
| A chave vence em menos de 7 dias | Troque a chave em **Provedor**. Vencida, ela não voltaria |
| O IP dela pode mudar ao ligar, e um nome não está no caderno | Fixe o IP no provedor, ou passe o nome para o caderno |
| A trava `remote.ops` está fechada | Abra `remote.ops` no `host.json` dela e reinicie o OTG |
| O OTG desta máquina é antigo | Atualize o OTG dela |
| A máquina não responde | Confira o OTG dela. A contagem volta quando ela responder |
| O provedor não deixa parar | Veja o motivo em **Provedor** |

**Está liberada e mesmo assim nunca para?** Abra "Ligada por": quase sempre é um terminal com um comando esquecido ou uma pergunta sem resposta.

**Parou no meio de alguma coisa?** Escolha um tempo maior, e use `otg manter-ligada -- comando` no que o painel não tem como ver.

## 11. Quem pode o quê

| Para | Precisa |
| --- | --- |
| Ver "Ligada por" e como ela estava | ver a máquina |
| Adiar, "Hoje não", manter ligada por até 24 h, guardar um pedido | trabalhar nela (enviar mensagens) |
| Ligar e começar | também **Ligar e parar a máquina**, com a senha confirmada na última hora |
| Criar e mudar a regra, manter ligada por mais tempo, cancelar o pedido de outra pessoa | administrar as máquinas; a regra pede a senha de novo |

**A IA não para, não liga e não muda a regra.** Quem decide é uma pessoa, ou a chave que uma pessoa ligou. Cada parada e partida fica no registro.
