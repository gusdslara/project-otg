# Kanban automático

Um card bem escrito vira branch, código, testes, PR, review, merge e publicação. O formato da API está em
[contrato-v2.md](contrato-v2.md); este arquivo explica as peças, as regras e os limites.

## Peças

| Pasta | Onde roda | Papel |
|---|---|---|
| `src/kanban/` | relay | Quadro em Postgres, regras, reservas e eventos. `domain.ts` é puro; `repository.ts` é o único com SQL. |
| `src/engine/` | PC | Executa os cards. `ports.ts` define o que ele usa: relay, sessões, GitHub, publicação e relógio. |

O relay decide **o que pode** acontecer; o PC faz. As regras de merge são conferidas nos dois lados: um motor com defeito não
consegue marcar merge ou entrega sem testes e review do mesmo commit.

## Caminho de um card

1. **A fazer.** Com `autoStart` o PC pega sozinho. Sem ele, o card espera a ação `start` (`resume` faz o mesmo). Devolver de Pronto
   ou Review para A fazer já libera.
2. **Programando.** Worktree próprio, branch `feature/<número>-<título>` a partir da branch de destino atualizada. A pasta de trabalho do dono não é
   tocada. A IA programa; o motor faz o commit e roda o comando de testes nesse commit. Só o resultado do motor conta.
3. **Pronto.** Branch enviada e PR aberto.
4. **Review.** Uma pessoa move o card, ou `autoReview`. Antes, a branch recebe o que mudou no destino e é testada de novo. Outra sessão, em
   outra pasta e só leitura, dá o veredito para o commit exato. Reprovou: volta para Programando com os achados.
5. **Merge.** Só com testes e review aprovados no mesmo commit, destino já contido nele e verificações do GitHub verdes, quando existem.
6. **Publicação.** Com `deployCommand`: automática (`autoPublish`) ou pelo botão. Publica a ponta da branch de destino, para nunca desfazer um card
   publicado depois. O endereço só é dado como saudável depois de responder por HTTP. Sem comando, o card vai direto para Entregue.

### Quando o card para

- `needs_you`: pergunta da IA, permissão, limite de tempo ou custo, arquivo protegido, possível credencial, card editado, projeto sem testes,
  conflito com commits de fora, publicação incerta ou endereço fora do ar. **Retomar** aprova apenas o que o motivo descreve: se o conteúdo
  mudar, pergunta de novo.
- `failed`: tentativas esgotadas ou publicação com erro. **Tentar de novo** zera as tentativas e aplica o texto atual do card.
- `paused`: pausado ou assumido. Assumir interrompe a IA e mantém sessão, branch e pasta.
- Três cards diferentes com falha em sequência desativam o projeto (`enabled: false`, com `pausedReason`).

Editar um card em execução não muda o que está sendo feito: as IAs usam a cópia tirada no início. O merge espera a decisão do dono.

### Arquivos protegidos

Pedem aprovação mesmo no automático: `.github/` e outras pastas de CI, hooks, `.claude/` e instruções de agentes, arquivos de publicação, `.env*`,
migrations que já existem e scripts de teste ou de instalação do `package.json`. A lista está em `src/engine/guard.ts`.

## Quedas e concorrência

- A reserva dura 60 s e é renovada. Cada reserva tem um número (cerca) que só cresce; relatório com número antigo é recusado.
- Pausar, assumir e cancelar trocam a cerca na hora, mesmo com o PC sem resposta.
- O diário local (SQLite) guarda a intenção antes de cada efeito. Na volta, o motor procura o que já existe: commit, branch, PR, comentário e merge
  não são repetidos. Uma publicação interrompida não tem como ser conferida, então o motor pergunta.
- Um card por repositório, somando todos os PCs, e até três por PC. Review e publicação também ocupam a vaga do repositório.

## Segurança: o que é garantido e o que não é

**Garantido pelo código**
- O ambiente das IAs e dos testes é montado por lista de permitidos: sem tokens, agente SSH, banco ou DNS. `git` e `gh` recebem ordem de não usar
  logins salvos.
- Commit, push, PR, merge e publicação são do motor. Não existe push forçado, e o motor só envia `feature/*`.
- O git do motor ignora hooks do repositório. Se a configuração do git mudar durante o card, ele para antes de usar credenciais.
- Saída de testes, achados da review e nomes vindos do GitHub entram no prompt cercados como dados não confiáveis.
- O acesso MCP vale para um card, um papel e enquanto a execução durar.
- Comandos configurados rodam sem shell. `&&`, aspas e `NOME=valor` funcionam; para o resto, use um script do projeto.

**Não garantido: a IA roda com o mesmo usuário do sistema que o host**
- Ela consegue ler o que esse usuário lê: `~/.ssh`, `~/.config/gh`, a configuração do host e outros projetos. Limpar o ambiente evita uso
  acidental, não um agente mal-intencionado ou enganado por um texto malicioso. Com isso ele poderia enviar código por fora do motor.
- Ela também poderia ler o diário e forjar chamadas ao MCP de outro card, ou trocar programas que o motor executa.
- "Só leitura" do revisor depende do modo do agente. O motor confere se a pasta mudou e descarta o veredito, mas não vê mudanças em outro lugar.
- O comando de publicação roda com o ambiente completo do host e executa código do repositório já mesclado.

**Quando exigir um usuário ou container separado:** repositório que aceita código ou issues de terceiros; dependências pouco confiáveis; PC com
credenciais de clientes ou de produção que o projeto não usa; mais de uma pessoa criando cards. Nesses casos, rode os agentes e os testes em outro
usuário ou container que só enxergue a pasta dos worktrees, e proteja a branch de destino no GitHub. O automático completo só é indicado para
repositórios do próprio dono.

## Limites conhecidos

- Entre a última conferência e o merge, a branch de destino pode mudar; o GitHub só garante o commit do PR. O motor compara o resultado e, se for
  diferente do que foi testado, avisa no card e não publica sozinho.
- O worktree não tem arquivos ignorados pelo git (`node_modules`, `.env`). Inclua a instalação no comando: `bun install && bun run test`.
- Como hooks não rodam, repositórios com Git LFS não têm os objetos enviados pelo motor.
- Depois da entrega a pasta do card é removida se estiver limpa; a branch fica. A conversa continua legível, mas sem pasta para continuar.
- Programador e revisor podem ser Claude Code ou Antigravity. O Codex fica fora até o adaptador dele rodar com ambiente limpo e revisor sem escrita.
- O custo depende de o agente informar. Sem isso, só valem os limites de tempo e de tentativas.

## Configuração

O banco é um Postgres 17 ou mais novo, acessado só pelo relay. As migrations de `src/kanban/migrations/` rodam no início, com trava, antes de abrir a
porta; se falharem, o relay não sobe. Nunca edite uma migration aplicada: a soma dela é conferida. Se o usuário do banco for superusuário, cada
transação troca para o papel `otg_kanban_app`, sem poder de ignorar o isolamento por tenant.

Testes: `node --test test/kanban/*.test.ts`. Usam git real e Postgres real, pelo pacote `embedded-postgres` ou por `KANBAN_TEST_DATABASE_URL`
(superusuário de um servidor descartável). Sem nenhum dos dois, os que precisam de banco são pulados com o motivo.
