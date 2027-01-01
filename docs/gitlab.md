# GitLab no Project OTG

O que o OTG faz com o GitHub, e o equivalente para o GitLab: gitlab.com e instância própria, com grupos aninhados.

## Onde o GitHub aparece e o que vira no GitLab

| Peça | GitHub | GitLab |
| --- | --- | --- |
| Conta da máquina | `gh`, em `src/tools/accounts.ts` | `glab` (GitLab CLI 1.124 ou mais novo), uma conta por instância |
| Entrar | link e código, ou token | o mesmo: `glab auth login --device`, ou token pela entrada do programa |
| git por https | `gh auth git-credential` | `glab auth git-credential` |
| Chamadas à API | `gh` | API REST v4, em `src/forge/gitlab-api.ts` |
| Nome do repositório | `dono/nome` | `servidor/grupo/subgrupo/nome`, sempre com o servidor |
| Issues | `gh issue` | `/projects/:id/issues` |
| Kanban automático | `src/engine/github.ts` | `src/forge/gitlab.ts`, com a mesma interface `Forge` |
| Pull request | PR | merge request (MR) |
| Verificações | checks e status do commit | pipeline do commit do MR |
| Trava do merge | `--match-head-commit` | campo `sha` do merge: o GitLab recusa com 409 se a branch mudou |
| Quadros | GitHub Projects, da conta | sem equivalente direto (ver "Fora") |

## Decisões

1. **A conta é do `glab`; o OTG não guarda o token.** É o que já acontece com o `gh`: a conta vale também para a pessoa no terminal e para a IA nas conversas. O `glab` renova o acesso do login por link sozinho.
2. **A API é chamada pelo OTG, não por `glab api`.** O token é pedido ao `glab` na hora, pelo protocolo de credencial do git, fica na memória por até um minuto e vai só no cabeçalho, só por https e só ao servidor de que ele é. Um redirecionamento para outro servidor é recusado antes de mandar qualquer coisa. O `glab` usa um cabeçalho próprio que não tem essa proteção.
3. **O nome do repositório no GitLab leva o servidor** (`gitlab.com/grupo/app`). Assim `grupo/app` do GitHub e do GitLab nunca se confundem, e nada do GitHub muda.
4. **Que servidor é GitLab:** `gitlab.com`, os que têm conta no `glab` da máquina e os que se chamam `gitlab.*`. Reconhecer só serve para mostrar e montar links; credencial só vai a servidor com conta.
5. **Uma interface, duas implementações.** O motor do Kanban fala com `Forge` e não sabe qual é. Os textos trocam de palavra (PR e MR) em um lugar só.
6. **Versões diferentes convivem.** Um painel antigo recusa o nome com servidor e, com ele, o cadastro inteiro da máquina: nesse caso a máquina refaz o cadastro com esses projetos como pastas sem repositório, e os do GitHub seguem iguais. Uma máquina antiga não mostra GitLab na lista de ferramentas, e a tela não oferece o que ela não sabe fazer.

## Fases

| Fase | O que entra | Estado |
| --- | --- | --- |
| A | Conta: instalar o `glab`, entrar por link ou token, sair, instância própria; git por essa conta | pronto, com teste contra servidor e `glab` falsos |
| B | `origin` do GitLab, listar e clonar projetos, criar e publicar projeto | pronto, com teste contra API falsa e git de verdade |
| C | Issues do GitLab na tela de issues | pronto: listar, criar e renomear, como no GitHub |
| D | Kanban automático: branch, MR, pipeline, comentário de revisão, merge com trava de SHA | pronto, com o motor de verdade, git de verdade e API falsa |
| E | Fork e MR para projeto de terceiros | só registrado: o OTG também não faz no GitHub |

## O que o Kanban faz com cada resposta do GitLab

| No GitLab | No card |
| --- | --- |
| Projeto sem pipeline | Segue para o merge, como no GitHub sem verificações. |
| Pipeline em andamento | Espera e confere de novo. |
| Pipeline que falhou ou foi cancelada | Volta para a IA com o nome dos jobs que falharam. O job que pode falhar não conta. |
| Pipeline parada em um passo manual | Pede você. Retomar o card autoriza o merge naquele commit, sem rodar o passo. |
| Pipeline do resultado do merge | Vale, se for do commit atual do MR. A de um commit anterior não conta. |
| Falta aprovação, conversa aberta, rascunho ou outra regra do projeto | Pede você, com o motivo. Retome depois de resolver. |
| Conflito | O motor junta a branch de destino de novo, como no GitHub. |
| A branch mudou na hora do merge | O GitLab recusa (409). O commit novo é testado e revisado antes de outra tentativa. |

Um texto que começa com `/` no GitLab é ordem (`/merge`, `/approve`, `/assign`). Como a descrição e a revisão trazem texto da IA, o OTG neutraliza essas linhas e as menções com `@` antes de enviar.

## O que só uma conta de verdade prova

Os testes usam um `glab` e uma API falsos. O `glab` verdadeiro (1.141) foi conferido contra um servidor local, no login por link e por token. Falta conferir com uma conta:

- entrar por link no gitlab.com e, em instância própria, com o aplicativo OAuth que ela exige;
- clonar e enviar por https a um projeto privado;
- um card inteiro até o merge, com pipeline e com regra de aprovação.

## Fora, e por quê

- **Quadros de issues do GitLab.** O quadro do GitHub Projects é da conta e junta vários repositórios; o do GitLab é de um projeto ou grupo, e as colunas são etiquetas. Mover um card seria trocar etiquetas da issue, outra tela e outras regras. As issues aparecem na tela de issues, e o trabalho com IA já tem o Kanban do OTG.
- **Fork e contribuição a terceiros pelo Kanban.** O OTG também não faz isso no GitHub: os dois lados só tratam PR e MR do próprio repositório. Com a conta conectada, uma conversa consegue fazer com `glab repo fork` e `glab mr create`.
- **Instância em subpasta** (`exemplo.com/gitlab`), **só em http** ou com a API em outro endereço.
- **Merge train.** O Kanban pede o merge direto.
