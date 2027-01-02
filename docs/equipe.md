# Um pedido, vários agentes

Um pedido grande pode virar **frentes**: cada uma é uma conversa com IA, card, branch e pasta próprios, na mesma máquina ou em outra. Umas andam juntas, outras esperam, e uma pode juntar o trabalho de todas. Os exemplos usam máquinas chamadas `vps-dev` e `vps-deploy`: troque pelas suas.

1. [Pedir](#1-pedir)
2. [Ver e mexer](#2-ver-e-mexer)
3. [Quem espera quem](#3-quem-espera-quem)
4. [Outra máquina](#4-outra-máquina)
5. [O final](#5-o-final)
6. [Quedas e reinícios](#6-quedas-e-reinícios)
7. [Quem pode o quê](#7-quem-pode-o-quê)
8. [Por dentro](#8-por-dentro)

## 1. Pedir

Fale ou escreva como quiser: "faça a API e a tela em paralelo, a API na `vps-deploy`, e no fim junte e teste tudo". A IA divide, conta como dividiu e termina o turno. Um pedido simples continua em uma conversa só, e partes pequenas ficam com os subagentes dela.

Em cada frente dá para dizer a IA, o modelo, o esforço e a máquina. O que você não disser é o da conversa. Quantas trabalham ao mesmo tempo em cada máquina é o limite de sub-sessões, em **Ajustes**; as outras ficam na fila.

Em um projeto com git, cada frente ganha um worktree e uma branch `otg/<nome>-<código>`, a partir do commit em que a conversa está. O que não tem commit não vai junto, nem `.env` e dependências instaladas: a frente é avisada disso.

## 2. Ver e mexer

O botão **2 de 4 frentes prontas**, no alto da conversa que dividiu, abre o trabalho inteiro: o que cada frente faz agora, em que máquina, com que modelo, há quanto tempo e em que branch. Os subagentes de dentro da conversa ficam logo abaixo. A lista de sessões, a barra lateral e o Kanban têm o mesmo selo, e cada frente diz **Frente de…**, com um toque para voltar.

Enquanto as frentes andam, a conversa que dividiu aparece como **Espera as frentes**, e não como concluída.

| Ação | O que faz |
| --- | --- |
| Pausar, Continuar | A que trabalha para no fim do passo. A que não começou não começa. Há também para todas. |
| Parar | Para agora. Quem a espera aguarda a sua decisão. |
| Tentar de novo | Começa outra conversa, do início. |
| Seguir sem ela | Quem a esperava começa sem o resultado dela. |
| Dispensar | Uma que não começou não começa mais. |
| Começar antes, Começar depois | Muda a ordem das que ainda não começaram. |

## 3. Quem espera quem

Quem espera diz por quantas e onde, "Espera 2 em vps-deploy e 1 em vps-dev", com o nome e o estado de cada uma. Ela só começa quando todas terminam, e recebe o que entregaram: o resumo, a branch, o commit e se ele foi enviado ao repositório.

Se uma falha ou é parada, quem a espera **não começa às cegas**: fica em **Espera a sua decisão**, e a conversa que dividiu é chamada, uma vez, para decidir ou perguntar a você.

## 4. Outra máquina

Uma frente vai para outra máquina quando você diz onde, ou sozinha, quando esta está cheia. A outra precisa ter o mesmo repositório, a IA conectada e, se foi o OTG quem escolheu, folga. Uma máquina de deploy é a última opção. Para nunca ir sozinha, desligue **Mandar pedidos novos para outra máquina** nos recursos da máquina.

- Só vai o que está no repositório remoto. Se houver arquivo sem commit ou commit sem push, a conversa diz quantos ficaram.
- Tudo passa pelo painel. As duas máquinas precisam de um OTG que conheça frentes; senão, a tela diz qual atualizar.
- Projeto sem repositório remoto só trabalha na máquina em que está.

## 5. O final

Quando a última termina, a conversa que dividiu é chamada **uma vez**, com o resultado de cada frente, para juntar, testar e contar a você. Se uma das frentes é a coordenadora, é ela quem junta. Se você mesmo parou tudo, ninguém é chamado. As frentes não fazem merge nem deploy por conta própria: isso fica com quem junta.

## 6. Quedas e reinícios

- O plano fica no banco da máquina: depois de um reinício, quem esperava continua esperando e o que já começou não começa de novo.
- Se a resposta da outra máquina se perde, o mesmo pedido volta só para ela, e ela devolve a conversa que já abriu.
- Uma máquina que some aparece na hora na frente dela. Depois de 15 minutos, a conversa que dividiu é avisada. Quando a máquina volta, a frente segue de onde estava.

## 7. Quem pode o quê

Dividir, parar e mudar a ordem pede a permissão de escrever em conversas. Em outra máquina valem as permissões de **quem pediu**, conferidas a cada uso:

- sem acesso à máquina ou ao projeto lá, a frente não abre, e a tela diz por quê;
- quem perdeu o acesso depois de pedir não abre mais nada lá;
- quando o login termina, o que já começou segue até o fim, mas nada novo começa em outra máquina até alguém com acesso continuar a frente;
- um aparelho pareado por código alcança só a máquina dele.

Uma máquina só usa o acesso de quem falou com as conversas **dela**, e só para abrir, ver, pausar e parar frentes. Ainda assim, quem controla uma máquina em que um administrador conversa consegue abrir frentes nas outras dele: trate o acesso a ela com o mesmo cuidado. Para impedir isso de vez, ponha `"frontsAcross": false` na configuração do painel e reinicie-o: nenhuma frente nova vai para outra máquina, e as que já estão lá terminam.

## 8. Por dentro

| Onde | O quê |
| --- | --- |
| `shared/team.ts` | Os estados e o que a tela recebe (`session.team`, `session.front`) |
| `src/team/index.ts` | O plano: quem pode começar, quem caiu, quem chamar. Tabelas `teams` e `fronts` no SQLite da máquina |
| `src/team/worktree.ts` | Branch, pasta e o que só existe aqui |
| `src/team/tools.ts` | As ferramentas da IA: `split_work`, `open_subsession`, `team_status`, `decide_front` e `report_front` |
| `src/team/relay.ts` | O painel: confere quem pediu, acha lugar e entrega à outra máquina. Esquema `team` no Postgres |
| `webapp/src/features/team/` | A tela |

`POST team` recebe `{ session, action, front?, before? }`. Cada tentativa de uma frente tem um código próprio, único na máquina de destino, e é ele que impede que ela comece duas vezes.
