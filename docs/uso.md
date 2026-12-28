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

Uma conversa do Claude Code **aberta no terminal da máquina** não é retomada em paralelo: enviar dali cria uma **cópia** (fork) da conversa, que segue pelo OTG sem disputar o processo original. Ao continuar uma conversa local cuja atividade é desconhecida, confirme que o turno anterior terminou na IDE.

## Como saber o que está acontecendo

Toda conversa, no OTG ou aberta no terminal da máquina, traz uma situação só: trabalhando, pergunta, permissão, impedida (limite de uso, login vencido ou recusa), interrompida (com quem parou), erro, concluída ou parada. Rótulo, cor e ícone vêm de [`shared/situations.json`](../shared/situations.json), lido pelo servidor, pelo web e pelos apps. **Concluída** só aparece quando a IA respondeu até o fim e não há mais nada na fila. A linha também mostra o progresso da lista de tarefas da IA, o último resultado de testes visto na conversa e o card ligado.

Uma conversa que começa a trabalhar sem card ganha um sozinha, com nome dado pela IA, e o card acompanha a conversa: pedidos, plano, testes, imagens e progresso. O ajuste `autoCards` de cada máquina define quais: `all` (padrão, inclui as abertas no terminal), `otg` ou `off`.

A máquina confere os terminais a cada 12 segundos, mesmo sem nenhuma tela aberta. O Claude Code informa trabalho, espera e fim; com `claudeHooks` ligado, o próprio Claude conta cada mudança na hora. Do Antigravity e do Codex abertos no terminal o OTG lê o que cada um grava na máquina: o Antigravity não diz se a espera é pergunta ou permissão, e o Codex não registra a espera. Tarefas e testes de uma conversa de terminal aparecem só para o Claude Code, lidos do histórico que ele grava.

Os avisos no navegador tocam quando a situação muda para algo que precisa de você, para concluída ou para interrompida por outro motivo que não você. Um lote reenviado ou um reinício não toca de novo. Uma máquina fora do ar por mais de cinco minutos gera um único aviso.

## GitHub

O **Quadro GitHub** é o GitHub Projects da conta do `gh` da máquina e vale para todos os projetos; ele abre pelo menu lateral, sem escolher projeto, e os cards podem ser filtrados por repositório. Organizações donas de algum repositório cadastrado também têm seus quadros listados. As **issues** são do repositório `origin` do projeto; uma pasta que só agrupa clones usa os repositórios das subpastas, e uma pasta sem GitHub mostra apenas o quadro. O token do `gh` precisa do escopo `project`: rode `gh auth refresh -s project` na máquina, ou salve em Ajustes um token com `repo` e `project`.

Com `githubToken` no `relay.json` do servidor do painel (token com escopos `project` e `repo`), o próprio intermediador atende o quadro pela API do GitHub: ver, mover e criar cards funciona pelo web, Android e Wear OS com qualquer máquina selecionada, inclusive com todas desligadas. As issues continuam sendo atendidas pela máquina que tem a pasta do projeto. No acesso direto pela LAN, sem passar pelo painel, o quadro usa o `gh` da máquina.

O host consulta `claude agents --json` uma única vez para todos os projetos e indexa o histórico local em cache; o Antigravity é atualizado em segundo plano a cada 5 minutos. Assim nenhuma ação remota espera a varredura completa, e o host atende vários pedidos do intermediador ao mesmo tempo.

## Voz

O ditado no campo **Mensagem** chega ao agente como texto. **Comando** é outra coisa: a frase vira uma ação do OTG ("abra o projeto da loja no notebook", "responda opção dois"), que aparece na tela para você confirmar antes de iniciar, enviar, decidir uma permissão ou parar uma sessão. Os botões fazem o mesmo e não dependem de chave nenhuma.

### Provedor de voz

Defina `voice.kind` como `gemini` ou `openai` e `voice.model` como o nome de um modelo com suporte a saída estruturada. Configure `OTG_GEMINI_API_KEY` ou `OTG_OPENAI_API_KEY` no ambiente do processo OTG. O serviço de usuário pode ler `~/.config/project-otg/voice.env` com modo `600`. Mensagens redigidas ou ditadas no campo **Mensagem** seguem para o agente selecionado. Só **Comando de voz** passa pelo interpretador. O interpretador propõe uma operação e o usuário confirma no app. Sem chave ou sem modelo do Gemini e da OpenAI, ou com o provedor `claude` escolhido em Ajustes, o comando é interpretado pelo Claude Code da própria máquina. O inventário diz quem está valendo de verdade em `settings.effective`.

Para transcrever a fala sem chave e sem mandar o áudio para fora, rode `scripts/install-voice.sh` na máquina (Linux x86_64, com `ffmpeg` e cerca de 700 MB livres). Ele baixa o [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) e o modelo Parakeet Ultra (Moondream, sobre o parakeet-tdt-0.6b-v3 da NVIDIA, licença CC-BY-4.0) para `~/.local/share/otg-voz`, confere o SHA-256 de cada arquivo e pode ser repetido. Depois disso o ditado e os áudios e vídeos anexados são transcritos na própria máquina. Sem o motor, a transcrição usa uma chave do Gemini ou da OpenAI; sem nenhum dos dois, o inventário informa o que fazer.

## Ir e voltar do terminal

Toda conversa pode seguir na CLI da máquina e voltar. Para ir, copie o comando:

| Onde | O que copia |
| --- | --- |
| Ícone de terminal no cabeçalho da conversa; na tela estreita, **Continuar no terminal** no menu dela | O ssh que já abre a conversa, o comando para quem está na máquina e o ssh sozinho |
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
