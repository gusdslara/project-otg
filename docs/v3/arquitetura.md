# Arquitetura da v3

Para quem vai construir. O [design](design.md) manda na experiência; este documento manda em módulos, contrato, permissões, dados e divisão do trabalho.
Base: commit f7b8d94 (0.3.1), lida em 26/12/2026. As bibliotecas foram escolhidas em [pesquisa-libs.md](pesquisa-libs.md) e o código de hoje está em [mapa-servidor.md](mapa-servidor.md). A revisão de segurança que deu origem às exigências daqui fica fora do repositório.

O contrato já existe como código em [shared/contract.ts](../../shared/contract.ts), passa no typecheck dos dois lados e está **congelado** (3.1). **Se este texto e o arquivo divergirem, vale o arquivo.**
Nada mais daqui foi implementado. O que não foi verificado está na seção 17.

`F/` é `webapp/src/features/` e `C/` é `webapp/src/components/`, como no design.

## 1. Decisões

| # | Decisão | Por quê |
|---|---|---|
| E1 | Mesma forma de hoje: um host por máquina, um relay, o host sempre liga para fora. Nenhuma porta nova | Funciona atrás de NAT, no Termux e sem root. Não há o que reescrever |
| E2 | Uma tabela de rotas (`HOST_ROUTES`) para o relay **e** para o host, com a permissão de cada ação. Fora da tabela é 404 | Hoje a lista do relay é uma regex e a permissão está espalhada. Rota esquecida passa a falhar fechada |
| E3 | Contas, grupos, concessões e auditoria no Postgres que o relay já tem, em um schema novo (`access`). O do quadro não muda | O relay pode voltar para a 0.3.1 sem mexer no banco |
| E4 | Sem Postgres, o relay funciona como hoje: uma pessoa, a senha do console, tudo liberado | Instalação mínima continua mínima |
| E5 | O relay calcula quem é a pessoa e o que alcança (`Principal`) e manda em cada pedido. O host confere de novo | Um erro de filtro no relay não basta para vazar |
| E6 | Papel **não** separa arquivos. Quem precisa de separação real recebe outro usuário Linux, com outro host | Agentes, terminal e editor rodam como o mesmo usuário do sistema; prometer mais seria falso |
| E7 | Administração é uma lista fechada de 24 operações com parâmetros tipados: prévia, confirmação, tarefa. O resto se pede a uma IA na conversa geral | É o pedido de segurança e evita um painel infinito |
| E8 | Root só por um script pequeno, de dono root, com sudo restrito a ele. É opcional, e a **leitura** se aceita em separado dos verbos que **mudam** a máquina. Sem ele a tela mostra o comando para copiar | O host continua sem root, e a máquina de deploy pode ser vista sem poder ser mexida |
| E9 | Conversa geral é uma sessão com `kind: 'general'`, no projeto reservado `geral` | Apps antigos a mostram sem saber que ela existe |
| E10 | Terminal continua no tmux. O host guarda as áreas, o navegador desenha as divisões | As sessões já sobrevivem a tudo; falta só o arranjo |
| E11 | Área de trabalho: Xvnc em socket local, bytes por WebSocket saindo do host até o relay | Sem porta aberta e sem servidor novo |
| E12 | Módulos novos entram por um registro. `host.ts` e `relay.ts` param de crescer | É o que permite pacotes em paralelo sem dividir arquivo |
| E13 | O português é a chave da tradução | Os textos já existem; um texto sem tradução aparece em português, nunca vazio |
| E14 | Segundo fator é TOTP com `otpauth`, só no relay. Passkey não entra na v3 | Biblioteca pronta e mantida no lugar de código de segurança nosso; dentro do app Android a passkey nem funcionaria |
| E15 | As travas `remote` do `host.json` valem no despacho único do host, por rota e ação | Uma rota antiga não pode fazer o que a trava fechou |

**O que ficou de fora, de propósito:** daemon root próprio, Kubernetes, métricas em banco externo, SSO, tradução do que os agentes escrevem, VNC direto na rede local, passkey, transferência de arquivo na área de trabalho, exportar o registro, reordenar blocos do Painel, atalhos de duas teclas, marca de deploy que o OTG não executou, apagar volume e apagar projeto do disco.

## 2. Módulos

~~~
navegador / app Android / relógio
   | HTTPS: JSON e SSE            wss /v1/channel (só área de trabalho)
   v
relay -- Postgres: schema kanban (igual) e schema access (novo)
   |     arquivos em OTG_STATE_DIR: hosts (agora também o cadastro), devices, machines, push, access e identity.json
   ^
   | poll, events, result (como hoje)      wss /v1/channel, aberto pelo host sob demanda
host -- otg.db (SQLite, passo 5) e metrics.db (novo)
   |-- src/machine   /proc, Docker, systemd, Caddy; sem acesso ao Docker, sudo -n otg-admin read
   |-- src/system    operações -> sudo -n otg-admin -> comando da distribuição
   |-- src/tools     agentes, linguagens, versões
   |-- src/projects  stack, dependências, disco, rede
   |-- src/terminal  tmux -L otg        src/desktop  Xvnc -> socket unix
~~~

### 2.1 Host

| Módulo | Faz | Rotas |
|---|---|---|
| `src/modules.ts` | tipos `HostModule` e `HostContext`, a lista de módulos, o despacho por `HOST_ROUTES`, que confere trava, permissão e senha | |
| `src/machine/` | identidade (usuário, IP, sistema), medidas, histórico, consumidores, espaço, unidades, logs, avisos | `GET machine*`, `POST machine` |
| `src/projects/` | stack, versões, dependências, disco, rede, ligação entre máquinas, clonar | `projects*` |
| `src/system/` | operações (prévia e execução), tarefas, verificação de segurança, ssh cadastrado | `ops`, `tasks*`, `ssh`, `GET machine/security` |
| `src/tools/` | o que está instalado, versões, login dos agentes | `GET tools` |
| `src/terminal/` | o `src/terminal.ts` de hoje, com dono, áreas e destinos | `POST terminal` |
| `src/desktop/` | Xvnc, sessão gráfica, ponte de bytes | `desktop` |

~~~ts
// src/modules.ts (pacote P01)
export type Call = Request & { principal: Principal; params: Record<string, string> }
export interface HostModule {
  /** Chaves iguais às de HOST_ROUTES. Um teste falha se uma rota ficar sem dono ou com dois. */
  routes: Record<string, (call: Call) => Reply | Promise<Reply>>
  start?(): void
  close?(): void | Promise<void>
}
export interface HostContext {
  config: Data; stateDir: string; db: DatabaseSync
  machine(): MachineInfo
  projects(): { id: string; name: string; path: string }[]
  /** Grava em panel_projects e avisa runtime e automação, sem reiniciar. O que foi tirado não volta pelo host.json nem pelo autoProjects. */
  addProject(item: { path: string; name?: string }): { id: string; name: string; path: string }
  removeProject(id: string): void
  /** Travas "remote" do host.json: true é liberado. O despacho já as confere; isto serve às features e à prévia. */
  locks(): Record<Lock, boolean>
  /** Pasta de um destino, já com caminho real e já conferida para esta pessoa. */
  folder(target: TerminalTarget, who: Principal): string
  publish(type: string, data: Data, scope?: Place): void
  /** Só enquanto alguém olha; não numera nem guarda. Ao relay, só depois de um poll com protocol >= 3. */
  live(event: LiveEvent): void
  watched(): boolean
  sessions(): { id: string; title: string; project: string; running: boolean; owner: string | null }[]
  /** O que um módulo oferece a outro. Começa vazio: quem usa trata a ausência. */
  services: { units?: UnitService; metrics?: MetricService; tasks?: TaskService; terminals?: TerminalService; helper?: HelperService }
}
export type ModuleFactory = (context: HostContext) => HostModule
~~~

O P01 deixa um `index.ts` em cada pasta que responde 501 `{error, outdated: true}`. Os outros pacotes só trocam o conteúdo da própria pasta.
`HelperService` é do P04 e chama `otg-admin`; o P03 usa só a parte `read` e trata a ausência.

### 2.2 Relay

| Módulo | Faz |
|---|---|
| `src/access/directory.ts` | contas, grupos e concessões em memória; grava no Postgres e depois em `identity.json` (0600), para o login valer com o banco fora |
| `src/access/principal.ts` | credencial + máquina = `Principal` ou nada |
| `src/access/credentials.ts` | logins, aparelhos, confirmação de senha, espera crescente |
| `src/access/audit.ts` | uma linha por rota marcada com `audit`, também quando negada |
| `src/access/routes.ts` | `me`, `users`, `groups`, `machines`, `audit`, `invite`, `setup` |
| `src/access/machines.ts` | cadastro das máquinas: incluir, renomear, remover e trocar a credencial com o relay no ar (5.5) |
| `src/access/totp.ts` | código de 6 dígitos, com `otpauth` carregado por `import()`: o `main.ts` do host importa o relay, e no Termux não há `node_modules` |
| `src/channel/` | canal binário entre navegador e host (seção 11) |
| `src/i18n.ts` | `tr()`, para avisos e mensagens no idioma da pessoa |
| `src/relay-modules.ts` | o mesmo registro do host, para o relay |

~~~ts
// src/relay-modules.ts (pacote P01). Depois da onda 1 ninguém precisa editar relay.ts para acrescentar uma rota ou um canal.
export interface RelayModule {
  /** Chaves iguais às de RELAY_ROUTES. */
  routes?: Record<string, (call: RelayCall) => Reply | Promise<Reply>>
  /** Rotas do host em que o relay entra no meio, como "POST desktop": next manda o pedido, com extras, e devolve a resposta para completar. */
  through?: Record<string, (call: RelayCall, next: (extras?: Pick<JobExtras, 'channel'>) => Promise<Reply>) => Promise<Reply>>
  /** Caminhos de WebSocket. O que ninguém pediu fecha com 404. */
  upgrade?: Record<string, (request: IncomingMessage, socket: Duplex, head: Buffer) => void>
  close?(): void | Promise<void>
}
export interface RelayContext {
  /** A credencial em uma máquina, ou null. Só aqui se transforma token ou bilhete em pessoa. */
  principal(token: string, machine: string): Principal | null
  ask(machine: string, who: Principal, call: { method: string; path: string; body?: Data }, extras?: Pick<JobExtras, 'channel'>): Promise<Reply>
  /** Concessão mudada, login encerrado, aparelho revogado ou pessoa desligada. Devolve a função que para de ouvir. */
  onAccessChange(listener: (user: string) => void): () => void
  audit(entry: Omit<AuditEntry, 'id' | 'at'>): void
  tellAdmins(notice: { title: Text; body: Text; hash: string }): void
}
export type RelayModuleFactory = (context: RelayContext) => RelayModule
~~~

O P01 testa este contexto com um canal falso: `POST desktop` recebe um extra, a resposta volta completada, e o canal cai quando a concessão muda.

### 2.3 Console

| Pasta | Conteúdo | Design |
|---|---|---|
| `C/Origin`, `C/Meter`, `C/Brand`, `C/Copy`, `lib/brands.ts` | selo de origem, medida, marcas, copiar | 3.3, 4.1, 4.2 |
| `F/shell/` | menu, menu da conta, `SideSheet`, busca, confirmação de senha em toda chamada | 4.7, 5 |
| `F/home/` | Painel | 6.1 |
| `F/machines/` | bloco, abas, adicionar máquina | 4.6, 6.6, 6.10 |
| `F/ops/`, `F/tasks/` | prévia e confirmação; andamento | 4.9, 9 |
| `F/tools/`, `F/projects/`, `F/terminal/`, `F/desktop/`, `F/users/` | uma tela cada | 6.5 a 6.11 |

## 3. Contrato

### 3.1 Onde fica

- `shared/contract.ts`: tipos e tabelas da v3. Não importa nada, porque o Node exige `.ts` no import e o console não aceita.
- Servidor: `import … from '../shared/contract.ts'`. Console: `import … from '@/lib/contract'`, que só reexporta.
- `src/contract.ts` e `webapp/src/lib/types.ts` continuam donos de sessão, mensagem e card. Ganharam só campos opcionais: `Session.kind`, `Session.owner`, `Inventory.protocol` e `Inventory.machine` completo.
- O contrato está **congelado** desde o P00, antes da onda 1: P01 e P02 programam contra ele ao mesmo tempo. Quem achar falta usa um tipo local e relata, e o P14 junta.
- As tabelas do contrato são a única fonte do que podem dizer: `HOST_ROUTES`, `KANBAN_ROUTES` e `RELAY_ROUTES` (permissão, senha, trava, conta), `OPERATIONS`, `ROLES`, `EVENT_RULES`, `HISTORY` e `ALERT_LIMITS`. Ninguém repete esses valores em outro lugar.

### 3.2 Regras gerais

| Assunto | Regra |
|---|---|
| Base | `/pc/{id}/v1/…` pelo relay, `/v1/…` direto no host, como hoje |
| Repetição | `POST` leva `Idempotency-Key`; a mesma chave devolve a mesma resposta |
| Desconhecido | `Known<T>`: valor com hora, ou o motivo. Nunca zero no lugar de "não sei" |
| Texto para a tela | `Text`: português com `{{valores}}` separados |
| Erro | `ErrorBody`: `error` pronto; `elevate`, `fresh`, `needsCode`, `capability`, `lock`, `offline` ou `outdated` dizem o que a tela faz |
| Demorado | tudo o que pode passar de 20 s devolve `Task` com 202 e segue por evento |
| Limites | 24 pedidos simultâneos por máquina viram 64, com até 16 por credencial. Corpo de desconhecido: 16 KB. Logs: 500 linhas |

Códigos: 401 sem credencial, ou com `needsCode` no login · 403 com `elevate`, `capability` ou `lock` · 404 não existe **ou fora do alcance** (não conta que existe) · 409 versão antiga ou prévia vencida · 422 operação bloqueada nesta máquina · 429 com `Retry-After` · 501 `outdated` · 503 `offline` com `since`.

### 3.3 Rotas do host

As que já existiam ficam iguais. Mudam só a permissão e a confirmação de senha, que estão em `HOST_ROUTES`. As novas:

| Rota | Entrada | Resposta | Permissão |
|---|---|---|---|
| `GET machine` | | `{machine, metrics, alerts}` | `machines.view` |
| `GET machine/history` | `series`, `range`, `project` | `History` | `machines.view`; com `project`, `reaches()` no alvo |
| `GET machine/consumers` | `of` | `{items: Consumer[]}` | `machines.view` |
| `GET machine/space` | | `{measuredAt, items: SpaceItem[]}` | `machines.view` |
| `GET machine/units` | | `{items: Unit[]}` | `published.view` |
| `GET machine/logs` | `unit`, `lines`, `cursor` | `LogPage` | `machines.view`, auditada |
| `GET machine/security` | | `{checkedAt, checks, ports}` | `machines.view` |
| `POST machine` | `configure` (nome, papel, endereço, limites), `dismiss-alert`, `measure-space` | `{machine}` | `machines.manage`; medir espaço, `machines.view` |
| `GET projects`, `GET projects/:id` | | `ProjectInfo[]`, `ProjectDetail` | `published.view` |
| `POST projects` | `add`, `clone`, `link`, `remove`, `refresh`, `test` | `{project?, task?}` | `projects.manage`; `test`, `tests.run` |
| `GET tools` | | `{items: Tool[]}` | `machines.view` |
| `POST ops` | `plan`, `run` | `Plan`, `Task` | a da operação, em `OPERATIONS` |
| `GET tasks`, `GET tasks/:id` | | `Task[]`, `TaskDetail` | quem abriu, ou administrador |
| `POST tasks/:id` | `cancel`, `answer`, `keep`, `undo` | `Task` | quem abriu, ou administrador |
| `POST terminal` | mais `layout`, `save-layout`, `rename` | | `terminal.open` |
| `GET ssh`, `POST ssh` | `probe`, `save`, `remove` | `SshTarget[]`, `SshProbe` | `terminal.open`; mudar, `machines.manage` |
| `GET desktop`, `POST desktop` | `open`, `stop` | `DesktopState`, `ChannelTicket` | `desktop.open` |
| `GET devices/adb`, `POST devices/adb` | `pair`, `open`, `resume`, `close` | `AdbDevice[]`, `ChannelTicket` | `devices.connect` ([aparelhos por adb](../aparelhos-adb.md)) |
| `POST devices` | mais `{action: 'approve', device}` | `{ok}` | `users.manage`, senha recente (4.5) |
| `POST session` | mais `{action: 'to-card', project}` | `{card}` | `sessions.write` e `cards.create` |
| `POST start` | mais `kind: 'general'`, no lugar de `project` | como hoje | mais `sessions.general` |

Quem não tem `machines.view` recebe as unidades e os projetos **sem** porta, medida, imagem nem caminho: só nome, estado, URL e versões. Da máquina recebe só o nome, o papel e se está conectada: nem usuário, nem IP. O corte é no host e, para os dados que o relay guarda, no relay.

**Ter a permissão não basta: o conteúdo também é cortado pelo alcance.** Um Desenvolvedor com um projeto tem `machines.view`, e mesmo assim:

- lista de sessões, projetos, unidades e tarefas traz só o que `reaches()` aceita; o resto não aparece;
- onde a conta precisa fechar (consumidores, espaço, avisos, marcas do histórico, efeitos de uma prévia, "quem usa", processo de uma porta), tudo o que está fora vira **uma** entrada `OTHERS`, com o nome "Outros" e a soma;
- `machine.live.projects` traz só os projetos dele. O relay corta por pessoa, com `PollInfo.projects` para saber a pasta de cada id;
- unidade ou aviso **sem projeto** (Caddy, Postgres, `project: null`) é de quem tem a máquina inteira (`projects: '*'`), que também a controla se tiver `services.control`. Aviso da própria máquina, sem o campo `project`, é de todos que a veem.

O corpo que o Docker responde nunca vai ao navegador: o host monta `Unit` campo a campo.

### 3.4 Rotas do relay

| Rota | Para quê | Quem |
|---|---|---|
| `GET access` | o que a tela de entrar mostra: `passwordLogin`, `accounts`, `setup` | aberta |
| `POST setup` | primeira conta, com o código que o instalador imprimiu | aberta, uma vez |
| `POST invite` | aceitar convite ou trocar senha perdida; vale 3 dias e um uso | aberta |
| `POST login`, `logout` | senha, ou e-mail e senha com código. Falta o código: 401 com `needsCode` | aberta |
| `POST elevate` | confirmar a senha; o código só se pede no login. **Passa a valer para aparelho pareado**, com a senha do dono dele | qualquer pessoa |
| `GET me`, `PATCH me`, `me/password`, `me/totp`, `me/logins` | a própria conta | qualquer pessoa |
| `POST me/request-access` | "Pedir acesso": avisa os administradores | qualquer pessoa |
| `GET machines` | todas as que a pessoa alcança, com as últimas medidas, também desligadas | qualquer pessoa |
| `POST machines`, `PATCH`, `DELETE machines/:id`, `hosts/:id/enrollment` | adicionar, renomear, remover, código de ativação | `machines.manage` |
| `users*`, `groups*` | pessoas, grupos, concessões, convites | `users.manage` |
| `GET audit` | registro | `audit.view` |
| `push`, `kanban/*` | como hoje; o quadro segue `KANBAN_ROUTES` | |

As rotas marcadas com `account` em `RELAY_ROUTES` (pessoas, grupos, registro, cadastro de máquinas, a própria conta e avisos) recusam credencial presa a uma máquina (seção 4.5). Em `GET machines` ela vê só a máquina dela, e `GET me` e o quadro respondem com `limited: true`.

No modo direto, sem relay, o host responde `GET me` e `GET machines` com uma pessoa só, o dono, e ele mesmo como única máquina. Assim o console tem um caminho só.

### 3.5 Eventos

| Tipo | Leva | Quem recebe |
|---|---|---|
| os de hoje | iguais | quem alcança a sessão; terminal e upload, só o dono; os de conversa geral, só quem abriu |
| `machine` | `MachineInfo` | `machines.view` na máquina |
| `machine.live` | medidas e uso por projeto, a cada 5 s, **só com alguém olhando**; sem número e sem histórico | idem |
| `machine.alerts` | a lista inteira | idem |
| `machine.units`, `projects`, `tools` | nada: é um aviso para reler | quem alcança a máquina |
| `task`, `task.output` | a tarefa; texto novo da saída | quem abriu e administradores |
| `terminal.layout` | a versão nova | o dono |
| `desktop` | `DesktopState` | `desktop.open` |

- Cada evento do host v3 leva `scope: {project, path, owner, general}`. O relay usa para filtrar e **tira antes de repassar**. Sem `scope`, só administrador e quem tem a máquina inteira recebem.
- `machine.live` não tem número e viaja em `live` (`EventsExtras`), nunca em `items`: o relay 0.3.1 recusa o lote inteiro quando um item vem sem `seq`, e o host o reenviaria para sempre. O host só manda `live` depois de um poll com `protocol >= 3`.
- Os tipos novos **com** número seguem em `items` também para um relay 0.3.1: tirá-los deixaria um buraco na numeração, que ele entende como perda e responde mandando reler tudo.
- Tipo fora de `EVENT_RULES` só chega ao administrador.
- Os tipos novos só vão para quem abre `GET events?v=3`. Conferido no código: o app Android 0.3.1 já ignora tipo desconhecido (`AlertBook.kt`); o corte é para poupar rádio e bateria.
- Mudou uma concessão, o relay fecha na hora os fluxos da pessoa. A tela reconecta e relê.

### 3.6 Entre host e relay

- O corpo do poll ganha `PollInfo` (identidade, medidas, avisos e a lista de projetos com pasta, no máximo a cada 30 s). O relay guarda o último em `machines.json` e responde `GET machines` sem gastar um pedido.
- A resposta do poll ganha `protocol: 3`. Enquanto a **última** resposta trouxer isso, o host recusa pedido sem `principal`. Ele reavalia a cada poll e não trava nada: se o relay voltar para a 0.3.1, o mesmo processo do host volta a aceitar o dono (`LOCAL_OWNER`).
- `approvePairing` avisa que há mais de uma conta ativa (4.5).
- Cada pedido entregue ganha `principal` e, na área de trabalho, `channel` (`JobExtras`).

## 4. Pessoas e permissões

### 4.1 Modelo

~~~
pessoa -- papel (admin, dev, qa, support, sales): o que sabe fazer
   |-- concessões próprias --+
   |-- grupos -- concessões -+--> por máquina: projetos (todos ou lista), pastas, extras
~~~

- **Papel** diz o que a pessoa faz. **Concessão** diz onde: uma máquina, todos os projetos ou uma lista, e pastas (valem para o que está dentro).
- **Extra** soma uma permissão ao papel naquela máquina, só entre as que o papel admite (`ROLES[papel].grantable`). Para Desenvolvedor: conversa geral, terminal, área de trabalho, reiniciar serviços, ferramentas, sistema e ajustes. Para os outros papéis, nenhum.
- O alcance de alguém em uma máquina é a **soma** das concessões próprias e dos grupos. Sem concessão, a máquina não existe para ela.
- Administrador alcança tudo. O último administrador ativo não pode ser rebaixado, desligado nem removido.
- A regra de alcance é uma função só, `reaches()`, no contrato. Console, relay e host usam a mesma.

### 4.2 Papéis

| Permissão | Administrador | Desenvolvedor | Qualidade | Suporte | Vendas |
|---|---|---|---|---|---|
| ver o que está no ar; ver, comentar e criar card | sim | sim | sim | sim | sim |
| ler conversas de projeto | todas | dos seus projetos | dos seus projetos | dos seus projetos | não |
| rodar testes | sim | sim | sim | não | não |
| pedir e responder; arquivos e git; mover cards; projetos; rodar o servidor de dev | sim | nos seus projetos | não | não | não |
| medidas, usuário e IP | sim | nas suas máquinas | não | não | não |
| conversa geral (cada um só vê as suas), terminal, área de trabalho, serviços, ferramentas, sistema, ajustes | sim | por extra | não | não | não |
| máquinas, pessoas, registro | sim | não | não | não | não |

- Card criado sem `cards.manage` nasce em **Ideias**, mesmo que o pedido diga outra coluna: nenhum card inicia uma IA sem alguém que possa.
- Comentário com `toSession` sem `sessions.write` vira só comentário.
- Comentário de quem não é administrador entra com o nome na frente ("Ana: …"). Assim a IA, o relógio e os apps antigos também sabem quem falou, sem mudar o banco do quadro.
- Vendas vê em "Seus pedidos" os cards de `access.card_authors`.

### 4.3 Conferência de um pedido

1. **Relay:** credencial válida? Senão, 401.
2. A rota e a ação estão na tabela? Senão, 404. A rota tem `account` e a credencial está presa a uma máquina? 403.
3. A pessoa tem concessão na máquina? Senão, 404.
4. O papel ou um extra traz a permissão? Senão, 403 com `capability`.
5. Pede confirmação de senha? `hour`: na última hora, renovada pelo uso, até 8 h. `fresh`: há 5 min no máximo. Senão, 403 com `elevate`.
6. O host tem protocolo 3? Rota nova em host antigo: 501. Pessoa que não é administrador em host antigo: 404.
7. **Host:** repete 2, 4 e 5 com o `principal` e confere a **trava** (`Rule.lock` contra `remote` do `host.json`): fechada, 403 com `lock`, também para administrador e no acesso direto. Depois confere o **alvo** com `reaches()`: sessão, projeto, pasta real, unidade, terminal, tarefa.
8. A resposta volta; o relay grava a auditoria da rota marcada.

A permissão de terminal dada a um aparelho pela lista de Ajustes, que já existe, continua valendo como confirmação **só para o terminal**.

Escrita de arquivo pela API recusa sempre `.claude/`, `.github/`, `.git*`, `.husky/` e `.envrc`, para qualquer papel.

### 4.4 O dono de hoje vira administrador

Na primeira subida do relay v3 com Postgres, em uma transação:

1. Não há ninguém em `access.users` e existe a senha em `relay.json`: cria **uma** pessoa administradora com `legacy = true`, nome "Administrador" e o mesmo hash de senha. Não pede nada a ninguém.
2. Todo login aberto e todo aparelho de `access.json` e `devices.json` passa a ser dessa pessoa. **Nenhum token muda**, ninguém entra de novo.
3. O aparelho da 0.3.1, criado com a senha ou pareado por código, continua entrando na máquina dele, e só nela: foi ela que fez o token. Entrar de novo com a senha o troca por um que vale em todas. O login do navegador já vale em todas.
4. Sessões antigas ficam com `owner` nulo: administrador e quem alcança o projeto veem.
5. Sem conta (acesso direto pela rede local, relay sem Postgres, relay 0.3.1), o host usa `LOCAL_OWNER`: alcança tudo, e o que ele abre fica com `owner` nulo. É o que impede a volta do relay de trancar o dono.

O console convida a pessoa a completar nome, e-mail e segundo fator. Enquanto não houver segundo fator, **só a senha** continua entrando, que é como os apps 0.3.1 fazem. Ao ligar o segundo fator, `legacy` vira falso e `POST login` só com a senha responde 401 com "Atualize o aplicativo para entrar com segundo fator". Aparelhos já pareados não são afetados.

### 4.5 Credenciais

| Tipo | Onde fica | Vale |
|---|---|---|
| login do console | `access.json`, só o hash | 8 h, como hoje; termina antes se passar 2 h sem nenhum uso (tela aberta conta) |
| aparelho do administrador, criado com a senha por app que manda `direct: true` | token feito no relay; o host guarda só por que nome o reconhece | até revogar; em todas as máquinas, também na rede local |
| aparelho com token feito pela máquina: pareado por código, da 0.3.1, criado em host 0.3.1, pelo app 0.3.1 ou por outro aparelho preso | no host, como hoje | até revogar; só a máquina dele, sem as rotas de `account` |
| aparelho das outras pessoas | **só no relay** | até revogar; só pelo relay |

`access.json` ganha `credentials` (pessoa, nome, endereço, horas). Os campos antigos continuam escritos, **só com credenciais do administrador**. Dois motivos: a volta para a 0.3.1 funciona, e ela não dá acesso total a quem não tinha.

O host só conhece aparelhos do dono. Por isso o acesso direto pela rede local é sempre do administrador.

**Pareado por código.** Qualquer processo do usuário Linux consegue emitir um código (`main.ts pair`), então o código não pode virar uma porta para o papel de administrador:

- a credencial (`Principal.paired`) alcança só a máquina que a emitiu e não abre pessoas, registro, cadastro de máquinas nem a conta do dono;
- todo pareamento avisa os administradores por push e entra na auditoria;
- com **mais de uma conta ativa** (`PollReply.approvePairing`), o aparelho nasce `pending` e não abre nada até um administrador usar `POST devices {action: 'approve'}` no console. Vale também no acesso direto: o host guarda o último valor recebido e só o muda com outra resposta do relay;
- o relay sabe dos pendentes por `PollInfo.pendingDevices` e responde 403 "Espere um administrador aprovar este aparelho". Com 401 o app 0.3.1 esqueceria a máquina.

**A máquina não é de confiança para o relay.** Nada que ela responda ou diga no poll cria, amplia ou passa adiante credencial, papel, alcance ou liberação fora dela mesma:

- no aparelho criado por quem entrou com a senha (`POST devices {action: 'create'}`), o token nasce no relay e nenhuma máquina o recebe. O host recebe `hash` e `alias`, e reconhece o aparelho pelo nome `sha256(máquina:token)`, que só vale nele. A resposta traz esse nome em `direct`, para a rede local. Isso só para o app que pede com `direct: true`: o 0.3.1 não pede, porque manda à máquina o próprio token, e recebe um feito por ela, que só vale nela. A quem não é administrador, `direct` vem nulo e o app esquece o caminho da rede local;
- `token` em resposta de máquina só conta em `POST pair` e na criação de aparelho em host 0.3.1, e a credencial fica presa a ela. Um hash que já é de alguém, ou que espera aprovação em outra máquina, não muda de mãos, também ao aprovar;
- o nome que uma máquina se dá, quando já é de outra, aparece com o código dela ao lado. Sinais que não se veem não contam, e o nome que termina no código de outra também ganha o próprio. Letras parecidas de outro alfabeto passam;
- encerrar um aparelho vale no relay antes de a máquina responder;
- o 401 de uma máquina a quem o relay já conferiu vira 409: ela não encerra o login de ninguém;
- de `PollInfo.info` entram só os campos dela (`FACTS` em `src/relay.ts`), o nome de quem fez não sai da resposta para o registro, e a prévia de uma operação vale só na máquina que a respondeu;
- o aparelho desta versão que passou por uma volta à 0.3.1 fica preso à máquina dele quando a v3 retorna.

### 4.6 Entrar com segurança

- Senha nova: 12 caracteres ou mais, recusada se estiver na lista das 10 mil mais usadas (arquivo local). scrypt com N = 2^17, com no máximo 2 cálculos ao mesmo tempo; o hash antigo é refeito no próximo login.
- Espera crescente por conta **e** por endereço: 5 livres, depois 2, 4, 8… até 15 min. O teto global deixa de derrubar o dono: conta com login recente em endereço conhecido não entra nele.
- Segundo fator: TOTP com `otpauth` 9.6.0 (escolha e testes em [pesquisa-libs.md](pesquisa-libs.md), seção 13), **só no relay**. SHA-1, 6 dígitos, 30 s, segredo de 20 bytes, `validate({ token, window: 1 })`. O contador aceito (contador atual mais o `delta` devolvido) fica em `totp_counter`, e código com contador igual ou menor é recusado: o mesmo código não vale duas vezes.
- O segredo fica cifrado com a chave de `OTG_STATE_DIR/secret.key`; o de `begin` espera em memória por 10 min. São 10 códigos de recuperação de um uso, só o hash guardado. O QR é desenhado no navegador (`uqr`): o segredo não vai a nenhum serviço.
- `needsCode` só sai com a senha certa e conta como tentativa na espera crescente. Tirar o segundo fator pede senha recente **e** um código.
- Emitir código de ativação pede confirmação `fresh`, avisa os administradores por push e entra na auditoria. A credencial antiga da máquina vale até a nova confirmar.

### 4.7 Usuário Linux próprio

"Usuário Linux em vps-dev", no cadastro da pessoa: a tela cadastra a máquina nova com `POST machines {parent}`, recebe o código e roda `machine.user {login, machine}`, com o código só em `run`. A operação cria o usuário e instala um segundo `otg-host` para ele, **sem** o ajudante com root. Exige `machines.manage`: o extra de sistema de um Desenvolvedor não basta. A tela mostra os dois no mesmo bloco. É o único modo de **impedir** que uma pessoa leia os arquivos de outra, e a tela diz isso (design, 6.11).

## 5. Banco de dados

Os três SQL abaixo foram executados em 26/12/2026: o primeiro em um Postgres embutido, os outros no SQLite do Node, sobre um banco no passo 4. Foi conferido que o segundo `legacy` é recusado, que uma instalação não vê a outra, que a auditoria não aceita apagar, que o mesmo contador de TOTP não é aceito duas vezes e que sessões antigas ficam com `kind = 'project'`. No SQLite: a 0.3.1 recusa o banco no passo 5 e abre a cópia feita com `VACUUM INTO`.

### 5.1 Postgres, schema `access`

`src/access/migrations/20261226120000_access.sql`. `src/kanban/migrate.ts` vira `migrate(client, files, {schema, role, lock})`, com os valores de hoje como padrão; `access` usa o papel `otg_access_app` e outra trava. Aplicada na subida, antes de aceitar escrita em contas. Mesmo `tenant_id` fixo do quadro.

~~~sql
create table access.users (
  tenant_id uuid not null, id uuid not null default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100), email text check (length(email) <= 254),
  role text not null check (role in ('admin', 'dev', 'qa', 'support', 'sales')),
  language text not null default 'pt-BR' check (language in ('pt-BR', 'es', 'en', 'fr')),
  state text not null check (state in ('active', 'invited', 'disabled')),
  password jsonb, -- {salt, hash, n, r, p}; nulo até aceitar o convite
  totp text,      -- cifrado com a chave de OTG_STATE_DIR/secret.key
  totp_counter bigint, -- o último aceito: o mesmo código não vale duas vezes
  legacy boolean not null default false, -- o dono vindo da 0.3.1: entra só com a senha
  created_at timestamptz not null default now(), seen_at timestamptz,
  primary key (tenant_id, id)
);
create unique index users_email on access.users (tenant_id, lower(email));
create unique index users_legacy on access.users (tenant_id) where legacy;

create table access.recovery_codes (
  tenant_id uuid not null, user_id uuid not null, hash text not null, used_at timestamptz,
  primary key (tenant_id, user_id, hash), foreign key (tenant_id, user_id) references access.users on delete cascade
);
create table access.invites (
  tenant_id uuid not null, hash text not null, user_id uuid not null, expires_at timestamptz not null,
  primary key (tenant_id, hash), foreign key (tenant_id, user_id) references access.users on delete cascade
);
create table access.groups (
  tenant_id uuid not null, id uuid not null default gen_random_uuid(), name text not null check (length(name) between 1 and 100),
  primary key (tenant_id, id), unique (tenant_id, name)
);
create table access.group_members (
  tenant_id uuid not null, group_id uuid not null, user_id uuid not null,
  primary key (tenant_id, group_id, user_id),
  foreign key (tenant_id, group_id) references access.groups on delete cascade,
  foreign key (tenant_id, user_id) references access.users on delete cascade
);
create table access.grants (
  tenant_id uuid not null, id uuid not null default gen_random_uuid(), user_id uuid, group_id uuid,
  machine text not null, projects jsonb not null, -- "*" ou [{"id","path"}]
  folders text[] not null default '{}', extras text[] not null default '{}',
  primary key (tenant_id, id), check (num_nonnulls(user_id, group_id) = 1),
  foreign key (tenant_id, user_id) references access.users on delete cascade,
  foreign key (tenant_id, group_id) references access.groups on delete cascade
);
create unique index grants_user on access.grants (tenant_id, user_id, machine) where user_id is not null;
create unique index grants_group on access.grants (tenant_id, group_id, machine) where group_id is not null;

create table access.card_authors (
  tenant_id uuid not null, card uuid not null, user_id uuid not null, primary key (tenant_id, card)
);
create table access.audit (
  tenant_id uuid not null, id bigint generated always as identity, at timestamptz not null default now(),
  user_id uuid, user_name text, ip text, machine text, action text not null, target text, params jsonb,
  result text not null check (result in ('ok', 'denied', 'failed', 'started')), detail text,
  primary key (tenant_id, id)
);
create index audit_recent on access.audit (tenant_id, at desc);
create function access.keep_audit() returns trigger language plpgsql as $$ begin raise exception 'A auditoria não muda.'; end $$;
create trigger audit_append_only before update or delete on access.audit for each row execute function access.keep_audit();

do $$ declare name text; begin
  for name in select tablename from pg_tables where schemaname = 'access' and tablename <> 'schema_migrations' loop
    execute format('alter table access.%I enable row level security', name);
    execute format('alter table access.%I force row level security', name);
    execute format('create policy tenant_isolation on access.%I using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', name);
  end loop;
end $$;
~~~

O papel `otg_access_app` recebe só `select, insert` em `audit`.

### 5.2 SQLite do host, passo 5 em `src/store.ts`

Um passo só, feito no P01, com tudo o que os outros pacotes usam.

~~~sql
ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'project';
ALTER TABLE sessions ADD COLUMN owner TEXT;
ALTER TABLE devices ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
CREATE TABLE panel_projects (path TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL) STRICT;
CREATE TABLE terminals (id TEXT PRIMARY KEY, owner TEXT, name TEXT, target TEXT NOT NULL, created INTEGER NOT NULL) STRICT;
CREATE TABLE terminal_layouts (owner TEXT PRIMARY KEY, layout TEXT NOT NULL, version INTEGER NOT NULL, updated INTEGER NOT NULL) STRICT;
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, op TEXT NOT NULL, title TEXT NOT NULL, state TEXT NOT NULL, steps TEXT NOT NULL,
  params TEXT NOT NULL, commands TEXT NOT NULL, output TEXT NOT NULL DEFAULT '', error TEXT,
  owner TEXT, ownerName TEXT, ip TEXT, started INTEGER NOT NULL, ended INTEGER
) STRICT;
CREATE INDEX tasks_recent ON tasks(started DESC);
CREATE TABLE ssh_targets (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, user TEXT NOT NULL, address TEXT NOT NULL, port INTEGER NOT NULL, fingerprint TEXT, machine TEXT
) STRICT;
CREATE TABLE project_facts (project TEXT NOT NULL, what TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (project, what)) STRICT;
CREATE TABLE snoozed_alerts (id TEXT PRIMARY KEY, until INTEGER NOT NULL) STRICT;
~~~

- `tasks` é também o registro das operações na própria máquina: quem, de onde, quais comandos. Vale mesmo com o relay fora ou adulterado; `otg tasks` lista no terminal.
- `project_facts` guarda o que é caro medir (`stack`, `disk`, `deps`, `link`), com a hora.
- `panel_projects` é o que o painel mudou na lista: `hidden = 0` foi adicionado, `hidden = 1` foi tirado e não volta pelo `host.json` nem pelo `autoProjects`. O `host.json` não é reescrito.
- `params` e `commands` de `tasks` nunca trazem um `SecretParam` (`key`, `code`).

### 5.3 `metrics.db`

~~~sql
CREATE TABLE points (
  project TEXT NOT NULL DEFAULT '', -- vazio: a máquina
  series TEXT NOT NULL, step INTEGER NOT NULL, at INTEGER NOT NULL, avg REAL NOT NULL, max REAL NOT NULL,
  PRIMARY KEY (project, series, step, at)
) STRICT, WITHOUT ROWID;
~~~

Fica fora do `otg.db`: é grande, descartável e não vai para a cópia. Um laço por minuto grava e condensa.

| | 1 min | 10 min | 1 h | 6 h |
|---|---|---|---|---|
| máquina (`load, cpu, ram, swap, disk, net.down, net.up`) | 24 h | 7 dias | 30 dias | 1 ano |
| cada projeto (`cpu, ram, disk, net.down, net.up`) | 24 h | 7 dias | 30 dias | não guarda |

As séries e janelas de cada um estão em `HISTORY`; pedido fora delas responde 400. O disco do projeto só ganha ponto quando é medido (seção 6). Projeto tirado do painel tem os pontos apagados. As marcas (`History.marks`) são só do que o OTG executou, tiradas de `tasks`.

### 5.4 Voltar atrás

| O quê | Como volta |
|---|---|
| Relay | a 0.3.1 ignora o schema `access` e lê os campos antigos de `access.json` e `hosts.json`. Volta sem tocar no banco, e o dono continua entrando (3.6). Máquina cadastrada pelo painel some enquanto ele estiver na 0.3.1 e volta depois |
| Host | a 0.3.1 **recusa abrir** um banco no passo 5, então a volta precisa da cópia. `scripts/atualizar-pc.sh` já copia o banco inteiro antes de trocar a versão; falta o `back()` **restaurar** essa cópia (P13) |

Quem atualiza sem o roteiro também fica protegido: antes de aplicar o passo 5, o próprio `Store` faz uma cópia consistente com `VACUUM INTO` em um arquivo ao lado do banco (`otg.db.antes-do-passo-5`, 0600, escrito com outro nome e renomeado no fim). **Se a cópia falhar, não migra e o host não sobe**, com o motivo no log. Banco novo ou em memória não tem o que copiar. A cópia vem antes do `BEGIN IMMEDIATE`, porque `VACUUM` não roda em transação, e o gancho do Claude, que abre o mesmo arquivo, espera a trava e relê a versão.

Voltar o host perde as sessões feitas depois da atualização. O roteiro diz isso antes de perguntar.

### 5.5 Cadastro de máquinas

Hoje uma máquina só existe se estiver em `relay.json`, que no compose é montado só para leitura. A v3 guarda o cadastro em `OTG_STATE_DIR/hosts.json`, que já existe e já é gravável, com `src/access/machines.ts` como único dono:

- entrada de máquina do `relay.json`: como hoje (`{replaces, hash}`), mais `name`, `role` e `removed`, que a tira do ar sem editar o `relay.json`;
- entrada criada pelo painel: `{hash, name, role, parent, at}`, sem `replaces`. A 0.3.1 ignora o que não está no `relay.json` e preserva essas entradas ao gravar;
- `createRelay` recebe esse cadastro no lugar do mapa montado na partida: incluir, remover e trocar a credencial valem na hora. A credencial antiga vale até a nova fazer o primeiro poll;
- sem `OTG_STATE_DIR`, `POST machines` responde 422 dizendo o que falta. Não depende do Postgres.

## 6. Dados da máquina

| Dado | Linux | Sem permissão ou outro sistema |
|---|---|---|
| carga, CPU, RAM, swap | `/proc/loadavg`, `stat`, `meminfo` | macOS e Termux: módulo `os` do Node; o que faltar é `unsupported` ou `denied` |
| disco | `statfs` por ponto de montagem real | igual |
| rede | `/proc/net/dev`, só interfaces físicas | `unsupported` |
| contêineres | API do Docker no socket, por `node:http`, **quando o usuário do host já tem acesso** | `otg-admin read units` e `read stats`, se a leitura foi aceita (8.2); senão `features.docker` com o motivo |
| serviços | `systemctl show`, do sistema e do usuário; memória e CPU vêm do cgroup | sem systemd: só processos |
| processos | `/proc/*` com `cwd` dentro de um projeto, ou porta aberta | só os do próprio usuário |
| no ar | API local do Caddy (`127.0.0.1:2019`) ou `docker exec` no contêiner do Caddy; estático pela raiz do site | `otg-admin read sites`; senão URL do `dev-proxy` e portas |
| consumidores | cgroup, contêiner ou árvore de processos do agente | processos do usuário |
| logs | Docker, `journalctl -o json`, ou o log do processo iniciado pelo OTG | `otg-admin read logs` de uma unidade listada; senão o motivo |

- **Ritmo:** leitura a cada 5 s com alguém olhando e 30 s sem ninguém. Unidades: eventos do Docker, mais uma conferência a cada 30 s. Disco: `du -x` com `ionice`, uma pasta por vez, no máximo a cada 6 h ou a pedido.
- **Endereço:** o que a pessoa escolheu; senão o IPv4 público de uma interface; senão o da rede local. O relay soma o endereço de onde o poll chega, só como candidato. **Não consulta serviço externo.**
- **Papel da máquina:** escolhido no cadastro. Sem escolha: `phone` no Termux, `deploy` se há sites no Caddy e nenhum agente instalado, senão `dev`.
- **Avisos** (`MachineAlert`): RAM e disco a partir de 80% e 90%, swap 50% e 80%, carga (média de 5 min) acima de 1 e de 2 vezes os núcleos, serviço que caiu, atualização de segurança, máquina que pede reinício e **sem swap, sempre que não houver**. O ponto de partida é `ALERT_LIMITS`; cada máquina devolve os seus em `MachineInfo.limits` e eles mudam em Ajustes (`POST machine configure`). A tela pinta a medida com esses mesmos números, sem limite próprio. O `id` é estável, para esconder.
- **Segredos:** logs e saídas passam pelo `shown()` de `src/runtime.ts`. Variável de ambiente de contêiner nunca sai do host, e o corpo do Docker nunca vai cru ao navegador.
- **Sem grupo `docker` não é um caso raro:** é como o OTG deve rodar na máquina de deploy, com usuário próprio. Ali "No ar" depende da leitura do ajudante, e responder `unknown` quando ela foi aceita é defeito.

## 7. Projetos

- **Descobrir:** a lista de hoje, mais o que o `GET machine/units` traz do Docker Compose (`com.docker.compose.project.working_dir`) e dos serviços com `WorkingDirectory`. O que não casa fica em "Sem projeto".
- **Stack:** `shared/stacks.json` diz, para cada tecnologia, os arquivos e campos que a revelam e de onde sai a versão: lockfile primeiro, depois manifesto, depois o que está instalado. Java lê `pom.xml` e `gradle` só como texto; **nada do projeto é executado**.
- **Adicionar e tirar:** `addProject` e `removeProject` do `HostContext`, gravados em `panel_projects` (5.2). O projeto adicionado aparece sem reiniciar e continua depois; o tirado não volta.
- **Histórico:** `GET machine/history?project=`, com o que `HISTORY.project` guarda (5.3).
- **Dependências:** `osv-scanner` sob demanda, com o arquivo conferido por sha256 antes do primeiro uso, e deps.dev para a versão mais nova. Sai da máquina **só** nome e versão de pacote público; pacote com escopo privado, detectado pelo registro do lockfile, não é consultado. Roda a pedido ou uma vez por dia, com a máquina ociosa.
- **Disco:** `total` e `redo` (o que dá para refazer: `node_modules`, `target`, `dist`, `.gradle`…), mais volumes do Compose.
- **Rede:** contador do contêiner; métricas do Caddy por site; senão estimativa, sempre com `source` à vista.
- **Mesmo projeto em duas máquinas:** pelo endereço do repositório; o resto, ligado à mão (`link`). O Painel e a linha do projeto mostram os dois lugares.

## 8. Operações administrativas

### 8.1 Fluxo

~~~
tela  -- plan {op, params} -->  host: valida, simula, conta sessões e projetos afetados
tela  <-- Plan: passos, comandos exatos, efeitos, texto a digitar, validade de 5 min
tela  -- run {plan, confirm, segredos} (senha há 5 min no máximo) -->  host: confere tudo de novo, marca a prévia como usada
tela  <-- Task (202), depois eventos task e task.output
~~~

- **Não existe parâmetro de texto livre que vire comando.** Cada operação valida com lista ou expressão própria: pacote `^[a-z0-9][a-z0-9+._-]{0,99}$` **e** existente no repositório da distribuição; unidade, só um `id` que o próprio host listou; versão, `^[0-9][0-9A-Za-z.+-]{0,40}$`.
- Execução sempre com `spawn(arquivo, [argumentos])`, sem shell, ambiente mínimo, `LC_ALL=C`.
- Uma operação de sistema por vez em cada máquina; as outras esperam em `waiting`.
- O host mata a tarefa que passa do teto (30 min) e a marca `failed`. Tarefa viva quando o host reinicia vira `failed` com "O OTG reiniciou no meio", menos as que rodam fora dele (8.4).
- **Segredos** (`SecretParam`): `key` de `agent.connect` e `code` de `machine.user` e `remote.install`. Viajam só em `run`, vão ao comando pela entrada padrão e nunca aparecem em prévia, tarefa, auditoria, evento, saída ou lista de processos.
- **Unidades** (`unit.start`, `unit.stop`, `unit.restart`) seguem o mesmo fluxo: `services.control`, prévia e senha recente. A rota antiga `POST runtime {action: 'container'}` pede a mesma senha e respeita a mesma trava; o console v3 não a usa.
- **Trava fechada** (`remote.ops`): `plan` responde com `blocked` e o comando para copiar; `run` responde 403 com `lock`.

### 8.2 Ajudante com root

`/usr/local/lib/otg/otg-admin`: shell POSIX, dono root, 0755, com verbos fechados que **validam tudo de novo**. São **duas regras de sudoers**, cada uma no seu arquivo, conferidas com `visudo -c` e aceitas em separado na instalação (`Helper`: `none`, `read` ou `full`):

~~~
# /etc/sudoers.d/otg-read: só ver (feature "inspect")
<usuário> ALL=(root) NOPASSWD: /usr/local/lib/otg/otg-admin read *
# /etc/sudoers.d/otg-admin: também mudar a máquina (feature "admin")
<usuário> ALL=(root) NOPASSWD: /usr/local/lib/otg/otg-admin
~~~

O curinga do sudoers casa com o texto inteiro dos argumentos; por isso o ajudante confere que o primeiro é exatamente `read` e recusa argumento a mais.

| Verbo de leitura | Devolve |
|---|---|
| `read units` | contêineres e serviços: nome, estado, imagem, portas, pasta do Compose. Sai de um modelo fixo (`--format`), **sem variáveis de ambiente**, comando nem rótulos extras |
| `read stats` | CPU, memória e rede por unidade |
| `read space` | tamanho de imagens, cache e volumes. À parte, com prazo de 10 min, porque o Docker pode levar minutos para contar |
| `read logs <unidade> <linhas>` | só de unidade que `read units` lista, até 500 linhas; o host ainda passa por `shown()` |
| `read sites` | do Caddy: domínio, destino e pasta. Nunca a configuração inteira, que pode ter token |
| `read check` | versão do ajudante, `sshd -T`, regras do firewall |

| Verbo que muda a máquina | Operações |
|---|---|
| `updates security\|all`, `auto-updates on\|off`, `package <nome>` | `updates.*`, `package.install` |
| `swap <MB>`, `swap-off` | `swap.*` |
| `service start\|stop\|restart <unidade>`, `container start\|stop\|restart <nome>` | `unit.*`: serviço do sistema, e contêiner quando o host não alcança o socket. Recusa `ssh`, `systemd-*` e o próprio OTG em `stop` |
| `clean images\|cache\|packages` | `space.free` |
| `firewall on <22/tcp 443/tcp…>\|off`, `ssh-harden`, `undo <id>`, `keep <id>` | `firewall.*`, `ssh.harden` |
| `user <nome>`, `desktop install\|remove`, `reboot` | `machine.user`, `desktop.*`, `machine.reboot` |

- Nunca roda Node nem arquivo de pasta gravável pelo usuário. Atualizar o OTG **não** troca o ajudante sozinho: a tela avisa que há versão nova e mostra o comando.
- O serviço do host precisa sair de `NoNewPrivileges=yes` para o sudo funcionar. O instalador só muda isso quando a pessoa aceita uma das duas regras.
- **Limite honesto:** qualquer processo do mesmo usuário, inclusive um agente, também pode chamar o ajudante. A confirmação de senha protege a API, não a máquina. Por isso ele é opcional, pergunta antes, e o firewall e o ssh não têm verbo que remova chaves.
- **A leitura também é poder:** quem usa essa conta vê o log de qualquer contêiner da máquina. É menos que o grupo `docker`, que equivale a root.
- `host.json` aceita `"remote": {"ops": false, "terminal": false, "desktop": false}`. Só muda pelo terminal da máquina, nunca pela API: é a trava para a máquina de deploy. Vale no despacho único do host (P01), pela coluna `lock` de `HOST_ROUTES`:

| Trava | Rotas que fecha, para qualquer papel |
|---|---|
| `ops` | `POST ops` `run`; `POST runtime` `container`, `start-dev`, `stop-process`, `tunnel-open`; `POST projects` `clone`, `test`; `POST dns` `local-expose`, `local-unexpose`; `POST files` `write`; `POST git` `stage`, `unstage`, `discard`, `commit`, `pull`, `push`; `POST settings` |
| `terminal` | todo o `POST terminal`; `POST ssh` `probe` e `save` |
| `desktop` | `POST desktop` `open` |
| `devices` | `POST devices/adb` `pair`, `open` e `resume`. Ao contrário das outras, **ausente quer dizer fechada** |

**A trava não segura os agentes de IA:** uma sessão roda como o mesmo usuário e pode fazer na máquina o que esse usuário faz. Ajustes da máquina e a documentação dizem isso com essas palavras. `POST start` e `POST message` não têm trava.

**Trava e ajudante:** com `ops` fechada o instalador não escreve a regra completa do sudo, só a de leitura; se ela já existia, o instalador, o `otg doctor` e Ajustes da máquina avisam.

### 8.3 Por distribuição

`/etc/os-release` (`ID` e depois `ID_LIKE`) escolhe a coluna. Sem coluna: `blocked` com o motivo, e "Pedir a uma IA".

| | Debian, Ubuntu | Fedora, RHEL | openSUSE | Arch | Alpine | macOS, Termux |
|---|---|---|---|---|---|---|
| instalar | `apt-get` | `dnf` | `zypper` | `pacman` | `apk` | `brew`, `pkg` (sem root) |
| só segurança | `unattended-upgrade` | `dnf --security` | `zypper patch --category security` | não separa: atualiza tudo, e diz | idem | idem |
| automáticas | `unattended-upgrades` | `dnf-automatic` | não | não | não | não |
| pede reinício | `/var/run/reboot-required` | `needs-restarting -r` | `zypper needs-rebooting` | kernel instalado diferente do que roda | idem | não |
| firewall | `ufw` | `firewalld` | `firewalld` | `ufw` se houver | não | não |

### 8.4 Casos especiais

- **Firewall e ssh:** antes de aplicar, o ajudante guarda o estado e agenda a volta com `systemd-run --on-active=60` (sem systemd, um processo solto com `sleep`). `keep` cancela. A porta em que o ssh escuta entra sempre na lista, mesmo que a pessoa não marque. A prévia de `firewall.enable` lista **toda** porta pública em uso (`Plan.effects.ports`: porta com protocolo, processo, se vai continuar aberta) e avisa sobre as que o **Docker publica por fora do ufw**, que seguem abertas mesmo fora da lista. O item `firewall` da conferência não fica `ok` enquanto houver uma dessas fora das permitidas. `ssh.harden` recusa se a conta não tem chave em `authorized_keys`.
- **Atualizar o OTG e reiniciar a máquina** rodam fora do serviço (`systemd-run --user` ou `setsid`), gravam o andamento em arquivo e o host novo termina a tarefa quando sobe.
- **Reiniciar "quando terminarem"** espera nenhuma sessão rodando, até 6 h.
- **`remote.install`:** a partir de uma máquina conectada, `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes` com a impressão digital que a pessoa conferiu em `probe`. O instalador e o código de ativação vão pela entrada padrão. `login` cria um usuário Linux só para o OTG (o recomendado em Deploy, sem sudo e fora do grupo `docker`) e `helper` diz o que aceitar do ajudante; os dois pedem que a conta do ssh vire root sem senha (`SshProbe.root`). Usa as chaves do usuário do host; se não houver nenhuma, cria `~/.ssh/id_ed25519_otg` e mostra a pública.

## 9. Ferramentas e agentes

| Grupo | Como instala | Observação |
|---|---|---|
| Claude, Codex, Antigravity, GitHub CLI | instalador oficial de cada um, sem root, em `~/.local` | versão nova pela fonte oficial, uma consulta por dia |
| Java, Node, Python, Go, Rust, .NET… | `mise` 2026.12.18. **SDKMAN, nvm e rustup que já existirem são respeitados**: o OTG lista e instala por eles | não troca o gerenciador de ninguém |
| Docker, Caddy, ffmpeg, tmux | pacote da distribuição, por `package.install` | pede o ajudante |

- Entrar em um agente (`agent.connect`): conta por link e código (`Task.asks`), ou chave. O comando roda em um terminal invisível do tmux; o host lê o link e o código e manda só eles.
- "Quem usa" cruza as versões com `.nvmrc`, `mise.toml`, `pom.xml`, `engines`, `.sdkmanrc` dos projetos e com os processos vivos.
- `tool.remove` de versão em uso é nível 3 e lista os projetos.

## 10. Conversa geral

- `POST start {kind: 'general', agent, …}` cria a sessão no projeto reservado `geral`, na pasta `OTG_STATE_DIR/geral` (com um `CLAUDE.md` e um `AGENTS.md` curtos: "pedidos sobre esta máquina; confira antes de mudar"). Ela não é um repositório.
- `src/session-cards.ts` sai logo no começo de `heard()` quando a sessão é geral: **nunca** vira card sozinha. "Virar card" é `POST session {action: 'to-card', project}`: cria o card com o resumo e o link; a conversa continua onde está.
- **É privada de quem abriu.** Nem quem tem a máquina inteira nem outro administrador a vê: ela não aparece em lista, busca, evento, push ou prévia, onde entra só na soma de "Outros". A Parada geral também a para. Sem dono (`owner` nulo, aberta sem conta) fica com os administradores. É privacidade no painel, não no disco: o arquivo é do usuário Linux do host.
- O inventário só traz o projeto `geral` quando há conversa, como já faz com `pasta-pessoal`. Console 0.3.1, app e relógio a mostram como uma sessão comum.
- Permissões do agente: as de sempre. Pedir "configure o swap" gera pedidos de permissão com a origem à vista. A conversa geral **não** usa a lista de operações nem a senha confirmada.
- Áudio, imagem, vídeo e arquivo usam os envios em partes que já existem, em qualquer destino. O que o agente não aceita continua de fora com o motivo.

## 11. Terminal, área de trabalho e canal

### 11.1 Terminal

- Continua um tmux por terminal, em `tmux -L otg`, com `terminals` dizendo dono, nome e destino. Socket em pasta 0700. O dono vale na API: os processos do mesmo usuário Linux alcançam o socket, e a tela diz isso.
- **Áreas:** o console guarda o `toJSON()` do dockview inteiro por área em `terminal_layouts`, com `version`. Gravar por cima de versão nova responde 409 com a atual, e a tela a adota. No celular não há dockview: a ordem é `TerminalArea.terminals`.
- **Destinos:** máquina, projeto, sessão ou ssh cadastrado (`ssh -o StrictHostKeyChecking=yes`). Nunca um comando vindo do pedido.
- **Fluidez:** a tela junta as teclas de 16 ms e mantém um envio por vez; a colagem vai em partes de 32 KB. O tmux usa `pause-after`, e o host manda `snapshot` no lugar do que se perdeu.
- **Limite:** 12 por pessoa e 24 por máquina. Cada pessoa só vê os seus; administrador lista e fecha os outros, sem ler. O destino "máquina" pede a máquina inteira.
- OSC 52 e título desligados; colar mais de uma linha pergunta antes.
- Sobrevive ao fim da sessão do sistema com `loginctl enable-linger`, feito pelo instalador. Sem systemd, tmux puro.
- **Prazo da senha:** 1 h renovada pelo uso, teto de 8 h. A tela avisa 5 min antes; vencido, o terminal congela e volta de onde estava.

### 11.2 Área de trabalho

~~~
navegador (noVNC) == wss /v1/channel == relay == wss /v1/channel == host -- socket unix 0600 -- Xvnc -- XFCE
~~~

1. `POST desktop {action: 'open'}` com senha há 5 min no máximo. O relay cria o canal com dois bilhetes de uso único, válidos por 30 s: um vai no pedido ao host (`JobExtras.channel`), o outro na resposta ao navegador.
2. O host sobe o Xvnc se preciso (`-rfbport -1 -rfbunixpath … -rfbunixmode 0600 -SecurityTypes None -AcceptCutText=0 -SendCutText=0`) e liga para o relay com a própria credencial e o bilhete dele.
3. O navegador abre o canal com os subprotocolos `otg.v3` e `ticket.<bilhete>`. O bilhete não vai na URL, para não cair em log. Vai junto `proof.<HMAC-SHA256 do bilhete com o login>`: sem ela, ou com a de outro login, 403. O relay confere `Origin`, bilhete, prova e pessoa, e responde só `otg.v3`.
4. O relay só copia bytes: sem compressão, mensagem de até 1 MB, e **para de ler de um lado quando o outro está cheio** (acima de 4 MB na fila).

- Uma pessoa por vez; "Assumir" derruba a outra com aviso. Área de transferência desligada até alguém ligar, por sessão.
- Encerra depois de 15 min sem ninguém. O relay fecha o canal na hora se a concessão mudar, ou no teto de 8 h.
- A CSP continua `connect-src 'self'`, que já cobre `wss` da mesma origem. Conferir no Safari.
- Sem Xvnc, Termux ou macOS: `features.desktop` diz o motivo. Instalar é `desktop.install`: TigerVNC e XFCE sem gerenciador de login; nada sobe com a máquina.
- No acesso direto pela rede local, sem relay, a área de trabalho não existe.

`src/wearphone-relay.ts` hoje recusa caminho desconhecido só quando está sozinho no `upgrade`. O P01 põe um despacho único: caminho que ninguém pediu fecha com 404. O canal do WearPhone **sem token fica desligado**: o P01 já fecha isso no relay, e ligar sem `tokenHash` impede a partida.

O P11 não precisa mexer em `src/relay.ts`: interceptar `POST desktop`, pôr `channel` no pedido, completar a resposta e fechar o canal quando a concessão muda são o `through`, o `upgrade` e o `onAccessChange` de `src/relay-modules.ts` (2.2).

## 12. Idiomas

- O texto em português é a chave: `t('Precisa de você')`. `shared/i18n/<es|en|fr>/<área>.json`, um arquivo por área, para os pacotes não disputarem: `casca, painel, sessoes, conversa, kanban, projetos, maquina, ferramentas, terminal, tela, contas, instalar, servidor`. `pt-BR` só tem os plurais.
- Console: i18next, com um pedaço por idioma. Servidor: `tr(idioma, texto, valores)` em `src/i18n.ts`, umas 20 linhas, para o push (P01).
- Erro do servidor: `HttpError` com texto fixo já é chave. Com valor no meio, passa a levar `template` e `params`.
- O idioma é da pessoa (`PATCH me`) e, antes de entrar, do navegador.
- Um teste percorre o código e falha com chave sem tradução em algum idioma, ou texto visível fora de `t()`.
- Não traduz: o que os agentes escrevem, logs, nomes, e os comandos em `Plan.commands`.
- Android e relógio: `res/values` (português), `values-es`, `values-en`, `values-fr`.

## 13. Convivência com a 0.3.1

| Par | O que acontece |
|---|---|
| relay v3, host 0.3.1 | tudo o que há hoje funciona. A máquina aparece sem medidas, com "Atualize o OTG". Rota nova: 501 `outdated`. **Só administrador a alcança**, porque esse host não confere pessoa |
| relay 0.3.1, host v3 | o host não vê `protocol` no poll e se comporta como hoje: um dono (`LOCAL_OWNER`), sem `principal` e sem `machine.live`. Rotas novas morrem na lista antiga do relay |
| relay v3 que volta para a 0.3.1 | o mesmo processo do host percebe no poll seguinte e o dono continua entrando, sem reiniciar nada |
| app 0.3.1, relay v3 | `POST login {password}`, `elevate`, `devices`, `logout`, `pair`, `inventory`, `events`, `kanban/*`, `revoke`: mesmos corpos e respostas. Só muda o alcance do aparelho criado: a máquina dele, também no quadro, sem a pausa geral. Conferido no código do app; **falta** testar com o APK antigo |
| console | vem do relay e o app Android abre esse endereço; não há console antigo com relay novo |

- **Ordem de atualizar:** relay primeiro, depois cada host. O contrário também funciona, sem as telas novas.
- O texto "PC desligado" de `shared/situations.json` vira "Sem conexão". A chave (`offline`) não muda.
- Mudança de comportamento para quem já usa: `start-dev`, `settings`, `dns`, túnel e gravar arquivo passam a pedir a senha uma vez por hora; parar ou reiniciar contêiner, senha de até 5 min. O console v3 trata em um lugar só; app e relógio não usam essas rotas.
- O P01 já testa o lote de eventos contra o validador do relay 0.3.1 e a volta do relay com o mesmo processo do host. O P14 roda `test/compat`: o host 0.3.1 de verdade, tirado da tag por `git worktree`, contra o relay v3, e o contrário.

## 14. Instalar em outra máquina

### 14.1 Um comando

~~~sh
curl -fsSL https://exemplo.com/instalar.sh | sh -s -- --relay https://exemplo.com --host vps-dev
~~~

O próprio relay serve o roteiro em `/instalar.sh` (a rota é do P01, o arquivo do P13), com o endereço dele e a **versão fixa**. O código de ativação é pedido na tela, ou lido de `OTG_CODE`: não fica no histórico do shell. "Copiar comando", no console, traz tudo pronto.

1. Descobre sistema, arquitetura, usuário, systemd, Docker e Termux. Mostra o que vai fazer e pergunta.
2. Node 24: usa o que houver; senão baixa o oficial em `~/.local/share/otg/node`, conferido por sha256. No Termux, `pkg install nodejs`.
3. Baixa o pacote **da tag**, confere `SHA256SUMS`, instala dependências pelo `bun.lock` (ou `npm ci` de um lock gerado na release).
4. `otg setup`: chave, serviço, `enable-linger`. Sem root, serviço do usuário; sem systemd, `otg host` com o comando de início do sistema; no Termux, `termux-services` ou Termux:Boot.
5. Pergunta pelo ajudante com root, com o arquivo à vista, em duas perguntas: **ver** contêineres, sites e logs; e **mudar** a máquina (atualizações, swap, firewall). O padrão das duas é não.
6. `otg doctor`: Node, serviço, relay alcançável, relógio certo, agentes, permissões dos arquivos. É o mesmo texto que a tela mostra.

O relay de quem começa do zero: `otg setup relay --domain exemplo.com` gera `compose.yaml`, senha do banco e Caddy, e imprime o código da primeira conta.

### 14.2 O que cada ambiente tem

| | Linux com systemd | sem systemd | sem Docker | sem root | Termux | macOS |
|---|---|---|---|---|---|---|
| sessões, arquivos, git | sim | sim | sim | sim | sim | sim |
| medidas | sim | sim | sim | sim | parte | parte |
| serviços | sim | não | sim | só os do usuário | não | não |
| operações | sim | sem a volta por timer: usa processo | sim | as de nível do usuário; o resto, comando para copiar | `pkg` | `brew` |
| terminal | sim | sim | sim | sim | com `pkg install tmux` | com `brew install tmux` |
| área de trabalho | sim | sim | sim | se o Xvnc já existir | não | não |

A tela decide por `MachineInfo.features`, nunca pelo nome do sistema.

### 14.3 Repositório para terceiros

Sem domínio, IP ou nome do dono como padrão: hoje aparecem em `README.md`, `src/setup.ts`, `scripts/`, `web/otg.js`, `webapp/src/features/settings/onboarding.ts`, `docs/implantacao-v2.md`, testes e Android. Entram `SECURITY.md`, `CONTRIBUTING.md`, CI (typecheck, lint, testes, gitleaks), release por tag com `SHA256SUMS`, `relay.example.json` com o WearPhone desligado, dados de exemplo sem nome de projeto ou cliente de verdade, e um teste que falha se um domínio de verdade voltar.

## 15. Android e relógio

| Peça | Muda |
|---|---|
| Console no app | nada: abre o endereço do relay e herda as telas |
| Entrar (`Enrollment.kt`) | aceita também e-mail e código. Só a senha continua valendo |
| Avisos | usam o nome da máquina em todo aviso, também nos de card. Texto em quatro idiomas |
| `PhoneBridgeService` | a lista de rotas do relógio não muda |
| Relógio | mostra o nome da máquina no lugar de "PC"; situação "Sem conexão" |
| Padrões | sai o endereço do dono de `Vault.kt`, `SettingsScreen.kt`, `build.gradle.kts` e do manifesto; entra por variável de build. `applicationId` e assinatura **não mudam** |
| Voltar | o botão voltar fecha o painel lateral, que tem endereço próprio |

O link de convite abre no navegador. Terminal e área de trabalho no app usam o próprio WebView; o teclado do sistema sobre o noVNC precisa de teste em aparelho.

## 16. Pacotes

Catorze pacotes em quatro ondas, com uma revisão de segurança antes da última. **Dois pacotes da mesma onda nunca editam o mesmo arquivo.** O contrato (P00) já está feito e congelado.

| Onda | Pacote | Entrega | Depende |
|---|---|---|---|
| 1 | **P01** Base do servidor | tabela de rotas, alcance e travas nos dois lados, schema `access`, dono migrado, cadastro de máquinas e de projetos que sobrevive a reinício, passo 5 do SQLite com cópia antes, registro de módulos, `scope` nos eventos, `tr()`, 0.3.1 funcionando nos dois sentidos | |
| 1 | **P02** Base do console | i18n, menu e rotas, painel lateral, marcas, selo de origem em todos os cartões atuais, medida, confirmação de senha em toda chamada, peças de mock | |
| 2 | **P03** Máquina, servidor | `src/machine/` inteiro, com histórico por projeto e corte pelo alcance | P01 |
| 2 | **P04** Sistema e ferramentas, servidor | operações, tarefas, ajudante com root (leitura e mudança em separado), segurança, ferramentas, login dos agentes | P01 |
| 2 | **P05** Contas | entrar, segundo fator, pessoas, grupos, registro, Ajustes | P01, P02 |
| 2 | **P06** Painel e Máquina | Painel, bloco, visão geral, histórico, logs, avisos, confirmação e tarefas | P02 |
| 2 | **P07** Terminal | áreas, divisões, abas, ssh, celular | P01, P02 |
| 2 | **P08** Sessões e conversa geral | Sessões, conversa, compositor com destino, conversa geral, anexos | P01, P02 |
| 3 | **P09** Projetos | stack, dependências, disco, rede; lista e detalhe | P03, P06 |
| 3 | **P10** Abas da máquina | Ferramentas, Segurança, Rede, Ajustes da máquina | P04, P05, P06 |
| 3 | **P11** Área de trabalho remota | canal, Xvnc, noVNC, instalar | P04, P05, P06 |
| 3 | **P12** Android e relógio | entrar com conta, idiomas, nome da máquina | P01, P05 |
| 3 | **P13** Instalação e segurança do repositório | instalador, `doctor`, relay de terceiros, volta com cópia do banco, CI, adicionar máquina | P04, P05, P06 |
| entre 3 e 4 | **Revisão de segurança** | por quem não escreveu o código: abuso por papel, por rota antiga, por aparelho pareado e pelo ajudante. **Achado alto impede o merge** | P01 a P13 |
| 4 | **P14** Fechamento | Kanban e issues nos quatro idiomas, acessibilidade, compatibilidade com a 0.3.1, provas, versão | todos |

Depois do P14 o coordenador integra na `main` e entrega ao dono a lista curta do que só ele autoriza nas máquinas de verdade: atualizar o relay, proteger ou desligar o canal do relógio, instalar o host e o Claude Code na de deploy, escolher as travas `remote`. O que não for autorizado fica relatado como pendente.

### 16.1 Quem edita o quê

| Pacote | Só ele edita, na onda dele |
|---|---|
| P01 | `src/**`, `test/**` menos `test/provas/`, `shared/situations.json`, `package.json`, `bun.lock`, `tsconfig.json` |
| P02 | `webapp/**`, `shared/i18n/**` |
| P03 | `src/machine/**`, `test/machine/**` |
| P04 | `src/system/**` menos `ops/remote.ts` e `ops/desktop.ts`, `src/tools/**`, `scripts/otg-admin`, `test/system/**`, `test/tools/**` |
| P05 | `src/access/**`, `src/relay.ts`, `src/relay-modules.ts`, `src/push.ts`, `src/kanban-scope.ts`, `src/kanban-routes.ts`, `test/access/**`, `test/access.test.ts`, `test/push.test.ts`, `test/kanban/relay.test.ts`, `F/auth`, `F/settings`, `F/users` |
| P06 | `F/home`, `F/ops`, `F/tasks`, `F/projects/ProjectRow*`, `F/machines` menos `tabs/{Tools,Security,Network,Adjust}*` e `add/`, `webapp/e2e/{console,estados}.spec.ts` |
| P07 | `src/terminal/**`, `test/terminal/**`, `F/terminal`, `F/chat/TerminalPanel*` |
| P08 | `src/host.ts`, `src/session-cards.ts`, `src/uploads.ts`, `src/agents.ts`, `src/messages.ts`, `test/general/**`, `test/host.test.ts`, `test/live.test.ts`, `test/kanban/session-cards.test.ts`, `webapp/e2e/{chat,ditado}.spec.ts`, `F/sessions`, `F/inbox`, `F/uploads`, `F/chat` menos `TerminalPanel*` |
| P09 | `src/projects/**`, `src/repos.ts`, `shared/stacks.json`, `test/projects/**`, `F/projects` |
| P10 | `F/machines/tabs/{Tools,Security,Network,Adjust}*`, `F/tools`, `F/servers` |
| P11 | `src/desktop/**`, `src/channel/**`, `src/system/ops/desktop.ts`, `test/desktop/**`, `F/desktop` |
| P12 | `android/**` |
| P13 | `scripts/**` menos `otg-admin`, `deploy/**`, `src/setup.ts`, `src/main.ts`, `src/doctor.ts`, `src/wearphone-relay.ts`, `src/system/ops/remote.ts`, `.github/**`, `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, `.gitignore`, `web/**`, `docs/instalacao.md`, `docs/implantacao-v2.md`, `test/install/**`, `test/setup.test.ts`, `test/dns.test.ts`, `test/wearphone-relay.test.ts`, `F/machines/add`, `F/settings/{ConnectPcPage.tsx,onboarding.ts}` |
| P14 | o que sobrou: `F/kanban`, `F/shell`, `test/provas/**`, `docs/requisitos.md`, `webapp/e2e/a11y`, `test/compat/**`, versões, e as lacunas relatadas |

**Teste sem dono na lista:** quem o quebrar conserta e diz no relato. Entre as ondas o coordenador roda a suíte e integra os arquivos comuns (`webapp/src/{app.tsx,lib,components,live}`, `src/runtime.ts`, `src/store.ts`).

Cada pacote de console tem ainda, só seus: `shared/i18n/*/<área>.json`, `webapp/mock/parts/<área>.ts` e `webapp/e2e/<área>.spec.ts`.

| Pacote | Áreas |
|---|---|
| P05 | `contas` |
| P06 | `painel`, `maquina` |
| P07 | `terminal` |
| P08 | `sessoes`, `conversa` |
| P09 | `projetos` |
| P10 | `ferramentas` |
| P11 | `tela` |
| P13 | `instalar` |
| P14 | `casca`, `kanban`, `servidor` |

### 16.2 Regras de convivência

- Todos trabalham na mesma pasta e no mesmo índice do git. Commit só com os próprios caminhos: `git commit --only -- <caminhos>`. Nunca `git add -A`, `stash`, `reset` nem `checkout` de arquivo alheio.
- Dependência nova só na onda 1: P01 na raiz (`ws`, `otpauth`, `@types/ws`), P02 no `webapp` (`dockview-react`, `@novnc/novnc`, `uplot`, `uqr`, `i18next`, `react-i18next`, `simple-icons`, `@xterm/addon-webgl`, `-search`, `-web-links`, `-clipboard`, e `i18next-cli` em desenvolvimento). As pesadas entram com `import()`, e na raiz também: o host precisa subir sem `node_modules`.
- Um navegador de teste **ou** um Gradle por vez na máquina, que não tem swap: `flock` com a trava combinada entre os pacotes.
- Exemplo, teste e dado de simulador: máquina `vps-dev` e `vps-deploy`, IP da faixa 203.0.113.0/24, domínio `exemplo.com`, e projeto de nome inventado. Nunca nome de projeto, cliente, domínio ou pessoa de verdade.
- O typecheck é da árvore toda. Erro em arquivo de outro pacote da mesma onda não é seu: relate e siga.
- `test/provas` aponta para trechos exatos do código. Quem mudar um trecho citado **lista** a prova quebrada no relato; o P14 atualiza todas.
- Contrato em qualquer onda, e banco, `host.ts` e `relay.ts` fora da vez: relate a falta e use um tipo local até o P14.
- Nada muda na máquina para testar: comando de sistema roda contra um executável falso no `PATH`, ou em contêiner descartável de imagem pequena, se já houver uma local.

## 17. Riscos e o que não foi verificado

### 17.1 Riscos aceitos

1. **O relay é de confiança.** Quem o invadir manda como administrador em toda máquina conectada. A defesa é a trava `remote` em `host.json` (8.2), o segundo fator e tratar o relay como o ponto mais sensível. A trava fecha as rotas, não os agentes de IA.
2. **Mesmo usuário Linux, mesmos arquivos.** Um Desenvolvedor com sessão em um projeto pode, pelo agente, ler outro, inclusive a conversa geral de outra pessoa no banco do host. Só o usuário próprio (4.7) impede.
3. **O ajudante com root atende qualquer processo do usuário do host** (8.2). Em muitas VPS esse usuário já tem sudo sem senha, e aí nada muda.
4. **Texto de quem não é desenvolvedor chega à IA** quando alguém inicia o card. O card nasce em Ideias; ler antes de iniciar é a barreira.
5. **Voltar o host** para a 0.3.1 exige a cópia do banco (5.4).
6. **Firewall não alcança porta publicada pelo Docker.** A tela avisa e mostra quais são; fechá-las é mudar o `compose.yaml` do projeto.

### 17.2 Não verificado

- Só o SQL, os tipos, a regra `reaches()` e a biblioteca de TOTP foram executados. O resto deste documento é projeto.
- Comandos de Fedora, openSUSE, Arch e Alpine vêm da documentação; nenhum rodou aqui.
- TigerVNC com XFCE, noVNC pelo Caddy, WebSocket do host com cabeçalho, teclado do Android no noVNC: sem teste.
- As duas regras de sudoers foram escritas pela documentação do `sudo`; nenhuma foi instalada.
- Termux e macOS: sem teste.
- Peso no navegador de dockview, noVNC e uPlot: a medir no P02.
- 64 pedidos simultâneos por máquina é estimativa; medir com digitação em quatro terminais.

### 17.3 Fica com o dono

- Uso dos logos da Anthropic, OpenAI, Docker e Google: as marcas têm regras próprias.
- Ajudante com root na VPS de deploy: nada, só a leitura, ou também mudar. Adotado: **nada**, até ele dizer. Sem a leitura e sem grupo `docker`, "No ar" ali mostra só o que dá para ver sem privilégio.
- Terminal e área de trabalho na VPS de deploy. Adotado: ligados, com senha a cada 5 min para abrir a tela e 1 h para o terminal.
