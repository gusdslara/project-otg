# GitHub Projects e issues no Project OTG

Como o quadro do GitHub e as issues chegam ao Kanban do OTG, o que se move sozinho e o que nunca acontece sem uma pessoa. Vale só com a conta do GitHub conectada.

## Peças

| Peça | Onde |
| --- | --- |
| Contrato das rotas e regras de colunas, sem dependências | `shared/github.ts` |
| Conversa com a API do GitHub (GraphQL) | `src/github/hub.ts`, na máquina pelo `gh` ou no painel por token |
| O que uma mudança de um lado faz no outro | `src/github/rules.ts` |
| Importar, sincronizar, colunas e decisões, no banco do Kanban | `src/github/service.ts` |
| Rotas do painel e quem pode o quê | `src/github/index.ts` |
| Pré-análise por IA, na máquina do projeto | `src/issue-analysis.ts` |
| Tabelas | `src/kanban/later/20270102100000_github.sql` |
| Telas | `webapp/src/features/github/` |

## O quadro (`#/quadro`)

- Mostra o quadro da conta como ele está no GitHub, com as colunas do campo **Status** e os itens de todos os repositórios. Os filtros de projeto e repositório só escolhem o que aparece.
- O projeto do OTG sai do repositório do item. Rascunho, ou repositório em mais de um projeto, pede que a pessoa escolha.
- Um item vira card com título, texto, ícone do GitHub e link de origem. A chave é o conteúdo (a issue, o PR ou o rascunho), não a linha do quadro: reimportar, trazer pela entrada ou por outro quadro leva ao mesmo card.
- Sem banco do Kanban, a tela mostra o quadro simples de antes, sem ligação com os cards.

## Nada começa sozinho

- Até a pessoa confirmar as colunas, tudo entra parado em **Ideias** e nada se move dos dois lados. A correspondência sugerida sai só do nome.
- Depois de confirmar, o que está numa coluna ligada a **A fazer** entra lá com a parada “Veio do GitHub e espera você liberar.”, mesmo em projeto que começa sozinho.
- “Começar o que for movido para A fazer no GitHub” é por quadro e vem desligado. Ligado, vale para um card que já existe e é movido de Ideias para A fazer depois disso. A importação nunca começa nada.
- O texto que muda no GitHub não muda o card: a tela avisa, e “Atualizar o texto do card” o traz e para o card de novo. Depois que a IA começou, não há atualização.

## Sincronia

O OTG guarda, por item, a última coluna vista em cada lado (`kanban.github_items`).

| O que mudou desde então | O que acontece |
| --- | --- |
| Só aqui | O item vai para a coluna correspondente de lá |
| Só lá | O card acompanha, se estiver em Ideias, A fazer ou Concluído |
| Os dois | Vale o daqui, e o histórico do card diz isso |
| Nada | Nada: o que o próprio OTG escreveu já está guardado, e por isso não há laço |

- O GitHub nunca tira um card da IA, nem o põe em Em andamento, Pronto ou Review: a tela diz por que os dois lados estão diferentes. Também não conclui um card do qual outro depende.
- O que foi visto só é guardado depois que o GitHub confirma a escrita. Erro de rede ou limite não perde nada: a próxima leitura encontra a mesma diferença e tenta de novo, depois do horário que o GitHub deu.
- Issue fechada como concluída leva o card que não começou a Concluído; fechada sem fazer o arquiva; reaberta o devolve a Ideias, parado.

## Mudar as colunas do GitHub

Opcional, e sempre com a prévia do que vai acontecer. “Criar as que faltam” só acrescenta. “Deixar igual ao Kanban” também troca nomes. Apagar coluna repetida é uma terceira escolha, e os itens dela mudam de coluna antes. O servidor só faz o que estava na prévia: se o quadro mudou nesse meio-tempo, recusa e mostra outra.

## A entrada (`#/entrada`)

As issues abertas dos repositórios (as 100 mexidas por último em cada um) passam por uma decisão antes de virar trabalho: **virar card**, **ignorar** (só no OTG), **responder** ou **fechar**. Virar card e ignorar têm Desfazer. Responder e fechar são públicos e só saem com a pessoa confirmando. A decisão fica em `kanban.github_issues`, e é a mesma issue no quadro, na entrada e no card.

### Opinião da IA

- Sob pedido, ou ligada por projeto. Ligada, só entra issue criada depois disso, até 10 por dia em cada projeto, uma por vez, e sem reanálise automática.
- Diz se é defeito (arquivo, linha e como reproduzir) ou se a melhoria vale a pena, com esforço e risco. O OTG confere cada arquivo e linha na pasta e marca o que não existe.
- O texto da issue é de terceiros: vai cercado, como dado, e a IA roda só com leitura. Se ela tenta outra coisa, a análise para. O resultado nunca cria card, responde nem fecha.
- Usa Claude Code, Antigravity ou Codex conectado na máquina do projeto. Sem nenhum, a tela diz isso, e decidir continua possível.

## Autorizar os quadros

O login comum do `gh` não pede a permissão **Projects** (escopo `project`). Sem ela, issues, PRs e cards funcionam, e o quadro mostra “Falta autorizar os quadros do GitHub” com o botão **Autorizar**, que refaz o login pelo site do GitHub pedindo também esse escopo. Na máquina, o mesmo é:

```sh
gh auth refresh -h github.com -s project
```

Se há um token do GitHub guardado nas integrações do OTG, é ele que vale, e é ele que precisa dos escopos `repo` e `project`.

## Decisões de tela

De uma análise de UX feita antes de desenhar:

- A entrada é uma fila: depois de decidir, a próxima issue toma o lugar no painel lateral.
- Quatro abas (A decidir, Viraram card, Ignoradas, Fechadas), sem estado intermediário.
- A opinião da IA vem com evidência (lugar no código, passos) e sem porcentagem de confiança.
- No celular a linha só abre a issue; decidir fica no painel, longe do toque por engano.

De fora, de propósito: decidir em lote, deslizar para decidir, fechar issue sozinho, renomear pela entrada e issues do GitLab na entrada (continuam em Projetos → Issues).

## Limites

- As colunas são as do campo Status. Outros campos do quadro não aparecem.
- A leitura é por consulta, não por webhook: a mudança de lá chega na próxima leitura.
- Quem não tem a máquina inteira não vê os quadros, que são da conta toda. Vê e decide as issues dos projetos que alcança.
