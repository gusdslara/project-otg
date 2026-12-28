# Pesquisa de bibliotecas e ferramentas da v3

Conferido em 26/12/2026. Versões, datas e licenças vieram do registro npm, do GitHub e da documentação oficial (links no fim).
Os números com "medido" saíram de comandos rodados numa máquina Ubuntu 24.04 com 8 vCPU e carga entre 5 e 14, ou, quando dito, num
servidor com 23 contêineres (só leitura). Tamanho "gz" é o do código que o navegador baixa, minificado e comprimido, sem o React.
O que não foi testado está na seção 16.

## 1. O que limita a escolha

- **Licença do projeto: AGPL v3** (arquivo LICENSE). MIT, ISC, BSD, Apache-2.0 e MPL-2.0 podem entrar no código. GPL-2.0 (TigerVNC, needrestart,
  nethogs, KasmVNC) só como programa separado, chamado por comando. O `package.json` não tem o campo `license`: falta escrever.
- **O host roda `node src/main.ts`, sem build.** No Termux, e onde não há Claude Code, o instalador nem baixa pacotes npm. Regra: em `src/`, tudo que o
  host precisa para subir usa só módulos do Node. Pacote npm no host é opcional, por `import()`, com motivo na tela quando falta.
- **O relay roda em contêiner**, com pacotes npm e Postgres. Ali dependência é livre, se não tiver binário nativo.
- **CSP do console: `style-src 'self'`, sem `eval`.** Biblioteca que cria `<style>` ou usa `eval` quebra.
- **O transporte entre host e relay é consulta longa com JSON**, resposta em até 22 s. Serve para métricas e terminal. Não serve para área de trabalho remota
  (ver seção 11).

## 2. Resumo das decisões

| Item | Escolha | Versão | Licença | Binário nativo |
|---|---|---|---|---|
| Métricas da máquina | Leitura direta de `/proc`, `/sys/fs/cgroup` e `node:os` | - | - | não |
| Contêineres | API do Docker pelo socket, com `node:http` | API 1.44+ | - | não |
| Serviços | `systemctl` e `journalctl` com saída JSON | - | - | não |
| Sistema e pacotes | `/etc/os-release` e tabela própria por gerenciador | - | - | não |
| Atualizações | O mecanismo da própria distro, mais needrestart | - | - | já vem na distro |
| Vulnerabilidades | osv-scanner, baixado sob demanda | 2.8.1 | Apache-2.0 | sim, 63 MB |
| Dependências antigas | API deps.dev | v3 | - | não |
| Linguagem e framework | Tabela própria por manifesto | - | - | não |
| Runtimes e JDK | Ler o que existe; instalar com mise | 2026.12.18 | MIT | sim, 47 MB (xz) |
| Disco por projeto | `du` com cache em SQLite | - | - | já vem no sistema |
| Rede por projeto | Docker, métricas do Caddy e `ss --cgroup` | - | - | já vem no sistema |
| Histórico | `node:sqlite` com faixas de resolução | Node 24+ | - | não |
| Terminal | tmux em modo de controle (o atual) e xterm.js | 6.0.0 | MIT | tmux do sistema |
| Abas e divisões | dockview-react | 8.11.1 | MIT | não |
| Área de trabalho remota | TigerVNC com XFCE, e noVNC no console | noVNC 1.7.0 | MPL-2.0 (noVNC) | do pacote da distro |
| Canal binário | ws no relay; `WebSocket` do Node no host | 8.23.4 | MIT | não |
| Idiomas | i18next com react-i18next e i18next-cli | 27.2.17, 18.0.5 e 1.100.0 | MIT | não no que vai ao ar |
| Papéis e permissões | Tabela própria compartilhada | - | - | não |
| Segundo fator (TOTP) | otpauth, só no relay | 9.6.0 | MIT | não |
| QR do segundo fator | uqr, só no console | 0.1.3 | MIT | não |
| Gráficos | SVG próprio no card; uPlot no histórico | 1.6.32 | MIT | não |
| Ícones de marca | simple-icons e SVGs do @lobehub/icons-static-svg | 16.41.0 e 1.107.0 | CC0 e MIT, com ressalvas | não |

## 3. Métricas do sistema

**Escolha: um leitor próprio e pequeno.** `/proc/stat`, `/proc/meminfo`, `/proc/loadavg`, `/proc/net/dev`, `/proc/pressure/*` e `fs.statfs`.

- Medido: a leitura completa leva 0,1 ms. Varrer os 276 processos (`stat` e `cgroup`) leva 9 ms.
- CPU e rede são contadores: guardar a leitura anterior e calcular a diferença. Amostra a cada 5 s com tela aberta e a cada 60 s sem ninguém olhando.
- Mostrar memória por `MemAvailable`, não por "livre". Mostrar pressão (PSI) junto do load: diz se a fila é de CPU, memória ou disco.
- **De graça por cgroup v2:** contêiner, serviço do systemd e painel do tmux têm cada um o seu cgroup, com `memory.current`, `cpu.stat` e `pids.current`.
  Medido: a memória de 23 contêineres em 3 ms; CPU e memória de 14 grupos do usuário em 1 ms. No cgroup do usuário há `cpu memory pids`, sem `io`.
- Sessões de agente são filhas do host e caem todas no cgroup do serviço. Para elas, somar a árvore de processos a partir do PID do agente.
- **Termux:** o Android bloqueia `/proc/stat` e `/proc/loadavg` sem root, e `os.cpus()` volta vazio. O campo vem `null` com motivo; nunca zero.

Descartes:
- systeminformation 6.4.0 (MIT, sem dependências): 17 avisos de segurança no histórico, 14 deles de injeção de comando e 7 publicados em 2026;
  `versions()` levou 1,4 s. A versão atual não tem aviso aberto.
- Beszel 0.21.2 (MIT): bom produto, mas traz hub, banco e login próprios. Aproveitamos a ideia das faixas de histórico.
- Netdata 2.13.1 (GPL-3.0): um segundo painel inteiro, com serviço próprio.
- node_exporter 1.13.1 (Apache-2.0): só expõe números; exige um Prometheus.
- Cockpit, Webmin, 1Panel, Coolify, Dokploy e Portainer: contas e telas próprias, e nenhum conhece sessões de agente. Podem ser um link, não a base.

## 4. Docker

**Escolha: a API do Docker direto pelo socket, com `http.request({ socketPath })`.** Sem dependência; o mesmo código deve atender o Podman, que oferece socket compatível.

- Medido no servidor com 23 contêineres: `docker stats --no-stream` levou 2,2 s; as mesmas 23 leituras por
  `GET /containers/{id}/stats?stream=false&one-shot=true`, em paralelo, 0,15 s. Com `one-shot` a CPU é contador: calcular a diferença aqui.
- CPU e memória podem vir do cgroup; da API vêm rede, estado, portas, imagem e saúde.
- **Contêiner para projeto:** os rótulos `com.docker.compose.project` e `com.docker.compose.project.working_dir`. Os 23 tinham os dois.
- Negociar a versão por `GET /version` (`ApiVersion` e `MinAPIVersion`). Atualizar a lista por `GET /events`, sem consulta repetida.
- `GET /system/df` mostra o que dá para liberar (imagens, cache de build). Apagar é sempre ação confirmada.
- Quem acessa o socket controla a máquina como root. Ações passam pela permissão `docker.manage`, e a API nunca é repassada crua ao navegador.

Descarte: dockerode 5.0.1 (Apache-2.0, 6 dependências diretas, entre elas gRPC): muito peso para cerca de dez chamadas HTTP.

## 5. Serviços fora do Docker (systemd)

**Escolha: `systemctl list-units -o json`, `systemctl show` e `journalctl -o json`, com argumentos em lista, sem shell.**

- Medido: `systemctl show '*.service'` com estado, memória, CPU, PID e cgroup de todos leva 0,23 s. Consultar de novo a cada 15 s e ao agir.
- Ler o gestor do sistema e o do usuário (`--user`). Ligar ao projeto por `WorkingDirectory` e pelo diretório do processo, como `src/runtime.ts` já faz.
- **Caddy:** `GET /config/` na API de administração lista domínios, destinos e pastas estáticas, e dali sai "o que está publicado". Em contêiner, a API só atende
  dentro dele: usar um socket Unix compartilhado ou `docker exec`. Nunca abrir a porta 2019.
- Sem systemd (Termux, Alpine): mostrar processos com porta aberta e dizer que não há gestor de serviços.

Descarte: dbus-next 0.10.2: última versão em 2021. @homebridge/dbus-native 0.7.9 está vivo, mas não traz nada que o `systemctl` não dê.

## 6. Sistema e gerenciador de pacotes

**Escolha: `/etc/os-release` (`ID`, depois `ID_LIKE`) e uma tabela própria com seis gerenciadores.** Termux pela variável `TERMUX_VERSION`; macOS por `sw_vers` e Homebrew.

| Família | Listar o que falta | Só segurança | Aplicar |
|---|---|---|---|
| Debian, Ubuntu | `apt-get -s -o Debug::NoLocking=true dist-upgrade` | origem com `-security` | `unattended-upgrade` ou `apt-get install --only-upgrade` |
| Fedora, RHEL | `dnf check-upgrade` | `dnf advisory list --security --json` (dnf5) | `dnf upgrade --security` |
| openSUSE | `zypper -x list-updates` | `zypper list-patches --category security` | `zypper patch --category security` |
| Arch | `checkupdates` (pacman-contrib) | não separa | `pacman -Syu` |
| Alpine | `apk version -l '<'` | não separa | `apk upgrade` |
| Termux | `apt list --upgradable` | não separa | `pkg upgrade` |

Só a linha do Debian/Ubuntu foi executada: 1,3 s, sem root. As outras vêm da documentação ou do uso conhecido e precisam de teste em contêiner antes de aparecer na tela.
Onde não há canal de segurança, a tela diz isso, sem inventar um número.

**Root:** o host nunca roda como root. Ações de sistema passam por um auxiliar em `/usr/local/lib/otg/`, de dono root, com lista fechada de subcomandos, liberado por um arquivo em
`/etc/sudoers.d/`. O instalador oferece e o dono aceita. Sem ele, a tela mostra o comando para copiar.

Descartes: PackageKit 1.4.1 (GPL-2.0): serviço D-Bus pensado para desktop, raro em servidor. Ansible: traz Python e inventário para resolver uma tabela de seis linhas.

## 7. Atualizações de segurança

**Escolha: ligar e mostrar o mecanismo da distro, não criar outro.**

- Debian/Ubuntu: unattended-upgrades. O padrão já aplica só segurança. Ler `/etc/apt/apt.conf.d/20auto-upgrades`; simular com `unattended-upgrade --dry-run`.
- Fedora/RHEL: `dnf5-automatic.timer` com `upgrade_type = security` e `apply_updates = True`.
- Reinício pendente: `/var/run/reboot-required` e `reboot-required.pkgs`. `needrestart -b -k` dá o kernel em uso e o esperado (`KSTA` 3 = falta reiniciar). Medido: os dois funcionam sem root.
- Fim de suporte da distro e dos runtimes: API pública do endoflife.date, com cache de um dia. Testada com Node e Ubuntu.
- Reiniciar sozinho fica desligado: há sessões de agente em andamento.

Descarte: scanner de CVE do sistema (Trivy, Grype) como fonte principal: a distro corrige sem mudar a versão, e a lista enche de alarme que o `apt` já resolveu.

## 8. Projetos: linguagem, dependências, runtimes

### Linguagem e framework
**Escolha: tabela própria, `shared/stacks.json`**, com manifesto, linguagem, frameworks, comando e ícone. O mesmo arquivo serve ao host e ao console.

- Manifestos: `package.json`, `go.mod`, `Cargo.toml`, `pom.xml`, `build.gradle(.kts)`, `pyproject.toml`, `requirements.txt`, `composer.json`, `pubspec.yaml`, `Dockerfile`, `compose.yaml`.
- Versão pedida: `engines`, `packageManager`, `.nvmrc`, `go.mod`, `rust-toolchain.toml`, `.java-version`, `.sdkmanrc`, `mise.toml`, `gradle-wrapper.properties`.
- Percentual de linguagens: contar extensões em `git ls-files`. Medido: até 50 ms por repositório.

Descartes: linguist-js 3.0.5 (ISC): seis dependências para uma barra colorida. @specfy/stack-analyser 1.27.6 (MIT): sem versão nova desde janeiro de 2026 e 12 dependências. O Linguist original exige Ruby.

### Vulnerabilidades
**Escolha: osv-scanner 2.8.1** (Google, Apache-2.0), chamado como programa.

- Medido neste repositório: leu os dois `bun.lock`, 626 pacotes, em 1,4 s, sem vulnerabilidade encontrada. Lê `bun.lock` direto.
- Baixar só quando o dono ligar o recurso, para `~/.local/share/otg/bin`, conferindo o SHA-256 publicado. Rodar uma vez por dia e quando o lockfile mudar, com `nice`.
- Tem modo sem rede (`--offline-vulnerabilities`), para quem não quer enviar nomes de pacotes.

Descartes: Trivy 0.77.0 (Apache-2.0): teve versões oficiais adulteradas em março de 2026 (CVE-2026-33634), e o OTG roda ao lado das chaves do dono. Syft 1.58.0: só gera inventário; precisaria do Grype.

### Dependências antigas
**Escolha: API deps.dev**, uma chamada por pacote, sem chave, para npm, Go, Maven, Cargo e PyPI (os cinco testados). Cache de 24 h. Comparar com o lockfile para separar correção, menor e maior.

- Avisar que nomes de pacotes saem da máquina, com botão para desligar. Escopo privado (`@empresa/...`) nunca é enviado.
- Atualizar continua sendo tarefa do agente: o botão abre uma sessão ou um card com o pedido pronto.

Descartes: `bun outdated` só imprime tabela, sem JSON. `npm outdated --json` e similares: um comando e um formato por linguagem. Renovate 45 (AGPL-3.0): é um robô de PR inteiro.

### JDK e outros runtimes
**Escolha: ler o que já existe e instalar com mise 2026.12.18** (MIT) em máquina nova.

- Achar JDKs sem executar nada: o arquivo `release` dentro de cada pasta traz `JAVA_VERSION` e `IMPLEMENTOR`. Pastas: `~/.sdkman/candidates/java/*`, `~/.local/share/mise/installs/java/*`, `/usr/lib/jvm/*` e `~/.gradle/jdks/*`. Conferido com SDKMAN.
- Onde já houver SDKMAN ou nvm, usar o que está lá. Não trocar o gerenciador do dono.
- mise cobre Java, Node, Go, Python, Rust e outros; `mise ls --json` e `mise outdated --json` dão a lista. Lê `.sdkmanrc` e `.java-version` se isso for ligado. Existe no Termux.
- Custo: 47 MB para baixar, cerca de 220 a 240 MB em disco.

Descarte: SDKMAN 5.24.1 (Apache-2.0) como padrão: só cuida do mundo JVM.

## 9. Disco, rede e histórico por projeto

### Disco
**Escolha: `nice -n19 ionice -c3 du -x -d1 -k`, com resultado guardado.** Medido: 27 GB e 450 mil arquivos em 4,3 s, e 1,4 s na segunda vez.

- Recalcular a cada 6 h, ao abrir o projeto com dado velho e no botão. Mostrar sempre a hora da medida. Um `du` por vez.
- Separar o que se refaz (`node_modules`, `target`, `build`, `.gradle`, `dist`) do resto. Somar volumes e imagens do Docker por `/system/df`, em linha própria.
- No Termux não há garantia de `ionice`: cair para `du` simples.

Descartes: dust 1.2.8 (Apache-2.0) e gdu 6.0.0 (MIT): mais rápidos, mas são outro binário para algo que roda a cada 6 h.

### Rede
**Escolha: três fontes, com a origem escrita na tela.** Não existe contador único por projeto no Linux sem root.

| Onde o projeto roda | Fonte | Qualidade |
|---|---|---|
| Contêiner | `networks` da API de stats | exata, inclui tráfego entre contêineres |
| Site ou API atrás do Caddy | `caddy_http_response_size_bytes` com `per_host` | boa, por domínio, só HTTP |
| Serviço do sistema | `IPAccounting=yes` na unidade, lido por `systemctl show` | exata; ligar exige root |
| Serviço do usuário, terminal, agente | `ss -tinHO --cgroup`, somando a diferença | estimativa: perde conexão curta e UDP |

- `IPAccounting` não funciona em serviço de usuário (está na documentação do systemd).
- `ss --cgroup` roda sem root e respondeu em 25 ms. Tirar o tráfego de `127.0.0.1` e `::1`.
- As métricas do Caddy vêm desligadas. `per_host` aparece nas notas da versão 2.9.0. O contador tem o rótulo `handler`: somar um só, ou o tráfego conta em dobro.

Descartes: nethogs 0.9.0 (GPL-2.0) e eBPF próprio: precisam de root e de captura contínua. vnStat: só por interface, o que `/proc/net/dev` já dá.

### Histórico
**Escolha: `node:sqlite`, já usado no host, num arquivo separado `metrics.db`.** Assim o histórico não incha nem trava o banco das sessões.

- Faixas: 1 min por 24 h, 10 min por 7 dias, 1 h por 30 dias, 6 h por 1 ano. Guardar média e máximo; só a média esconde pico.
- Medido com 168 séries (a máquina e 40 projetos ou contêineres): 777 mil pontos em 43 MB; gravar um minuto leva 4 ms; ler 24 h de uma série, 2 ms.
- Tabela `points(series, step, at, avg, max)`, `WITHOUT ROWID`, chave `(series, step, at)`. Migração por `PRAGMA user_version`, como em `src/store.ts`.
- O Node 24 marca `node:sqlite` como "release candidate". No Node 26 `DatabaseSync` virou apelido de `Database`: manter o nome antigo enquanto o mínimo for 24.

Descartes: better-sqlite3 13.2.0 (MIT): binário nativo, 27 MB. Prometheus, InfluxDB ou TimescaleDB: outro serviço para menos de 50 MB de dados.

## 10. Terminal

**Escolha: manter o tmux em modo de controle.** `src/terminal.ts` já faz isso: sobrevive a reinício do serviço, funciona no Termux e não tem módulo nativo.

- Uma sessão do tmux por terminal, como hoje. As abas e divisões são da tela, não painéis do tmux: assim celular e computador mostram o mesmo terminal com arranjos diferentes.
- O limite de 12 terminais precisa subir. Acrescentar `pause-after` (controle de fluxo), para um `cat` gigante não encher a memória.
- SSH para outra máquina: abrir o terminal com `ssh usuario@maquina` como comando. As chaves ficam no host.
- xterm.js 6.0.0 fica. Acrescentar: webgl 0.19.0 (34 KB gz, só no computador e com volta ao padrão se falhar), search 0.16.0 (12 KB), web-links 0.12.0 (1 KB) e clipboard 0.2.0 (2 KB, só para o programa copiar, nunca ler).

Descartes: node-pty 1.1.0 (MIT): 62 MB, sem binário pronto para Linux (só na 1.2.0 beta), compila com node-gyp, e o terminal morre junto com o serviço. addon-canvas: parou no xterm 5. ghostty-web 0.4.0 (MIT): 180 KB gz e ainda jovem. Zellij 0.46.2: sem o protocolo que já usamos. ssh2 2.0.0: saiu há oito dias e refaz o que o `ssh` do sistema faz.

### Abas, abas dentro de abas e divisões
**Escolha: dockview-react 8.11.1** (MIT; só o pacote `dockview-enterprise` é pago, e não usamos). 100 KB gz de código e 13 KB de CSS, carregados junto com o terminal.

- Traz arrastar aba para dividir, grupos, maximizar, toque e `toJSON()` para salvar o arranjo. Aba dentro de aba: um dockview dentro do painel de outro. Testado: monta e divide.
- Testado no Chromium com a CSP do console: nenhuma violação.
- **Falta de fábrica e é obrigatório aqui:** as abas têm 35 px e o botão de fechar 19 px (precisamos de 44 no toque), e o divisor não tem papel nem foco de teclado. Fazer comandos "aumentar" e "diminuir painel".
- **No celular não montar o dockview:** ler `panels` do mesmo JSON e mostrar um terminal por vez, com lista de abas.
- Salvar o arranjo no host, por usuário, para abrir igual em outro aparelho.

Descartes: react-resizable-panels 4.28.1 (MIT, 18 KB gz): bom divisor, com teclado, mas abas, arrastar e árvore ficariam por nossa conta. allotment 1.20.6: idem. flexlayout-react 0.11.2 e react-mosaic 7.3.0: metade do peso, sem vantagem clara. golden-layout: parado desde 2022.

## 11. Área de trabalho remota

**Escolha: TigerVNC (Xvnc) com XFCE na máquina e noVNC 1.7.0 no console.**

- Os dois primeiros vêm do repositório da distro, com atualização de segurança. noVNC é MPL-2.0, aceito junto da AGPL; 55 KB gz, só na tela da área de trabalho.
- noVNC aceita um canal pronto no lugar do endereço. Testado com um canal de mentira: monta sem violar a CSP; nenhuma conexão real foi feita. Tem gestos de toque, ajuste de escala e qualidade.
- **Sem porta de rede:** `Xvnc :N -rfbport -1 -rfbunixpath <arquivo> -rfbunixmode 0600 -SecurityTypes None`. Só o próprio usuário alcança o arquivo; quem autentica é o OTG, com a senha pedida de novo, como no terminal.
- Cliente nativo (Remmina, TigerVNC Viewer): por túnel SSH até o socket. Nenhuma porta aberta na internet.
- Detectar antes de oferecer: `command -v Xtigervnc Xvnc` e `/usr/share/xsessions`. Simulado: 49 pacotes e 9 MB numa máquina que já tinha parte das bibliotecas; um servidor limpo baixa mais.
- Ligar sob demanda e desligar sem uso: numa máquina sem swap, um navegador gráfico pode levar ao fechamento de outros programas.

**Canal binário, a peça que falta.** O host abre um `WebSocket` de saída para o relay, que junta com o do navegador.
- Relay: `ws` 8.23.4 (MIT, sem dependências, JavaScript puro), com `perMessageDeflate: false` e `maxPayload`. Host: o `WebSocket` do próprio Node.
- Testado localmente: 177 MB/s, ida e volta de 0,12 ms, e o cabeçalho `Authorization` chega.
- O navegador não envia `Authorization` em WebSocket: pedir um bilhete de uso único por POST. Conferir `Origin`. O bilhete vale para um recurso e poucos segundos.
- Acesso direto pela rede local precisa de `ws` também no host, por `import()` opcional.
- O terminal pode migrar depois para o mesmo canal.

Descartes: KasmVNC 1.5.2 (GPL-2.0): fora dos repositórios das distros e incompatível com clientes VNC comuns. Selkies 2.3.1 (MPL-2.0): promete 60 quadros por segundo e tem pacotes prontos, mas com servidor web e cliente próprios; é o próximo passo se o VNC ficar lento. Guacamole 1.6.0 (Apache-2.0): exige guacd e Tomcat. xrdp 0.10.8 (Apache-2.0): sem cliente web.

## 12. Idiomas (pt-BR, es, en, fr)

**Escolha: i18next 27.2.17 com react-i18next 18.0.5** (MIT, 23 KB gz), e i18next-cli 1.100.0 só no desenvolvimento.

- **O texto em português é a chave:** `t('Abrir terminal')`, com `keySeparator: false` e `nsSeparator: false`. Testado, inclusive com dois-pontos, plural e texto sem tradução, que volta em português.
- As mensagens de erro do host já chegam em português. A tela procura `t(erro)` e traduz sem mudar o host. Mensagem com valor no meio precisa de `code` e `params`.
- Arquivos em `shared/i18n/{pt-BR,en,es,fr}.json`, em JSON comum. O relay usa os mesmos para os avisos no idioma de cada pessoa. `shared/situations.json` ganha tradução pelo mesmo caminho.
- Usar `returnEmptyString: false`: o cli cria a tradução vazia, e o padrão do i18next mostraria um espaço em branco.
- Datas, números e bytes: `Intl`, sem biblioteca.
- Teste que barra regressão: `i18next-cli extract --ci` falha com texto novo fora dos arquivos, e `status` falha com tradução faltando. `lint` acha texto solto.
- Tamanho do trabalho: o `lint` aponta 290 pontos no console, sem contar textos em constantes; há cerca de 270 mensagens `HttpError` no servidor. No relógio e no Android os textos estão no código Kotlin e precisam ir para `strings.xml`.

Descartes: Lingui 6.13.0 (MIT, 4 KB gz): menor, mas depende de transformação no build, que o host e o relay não têm. Paraglide 3.5.1 (MIT): gera código, e o projeto acabou de mudar de mantenedor. use-intl 4.16.2 (MIT, 12 KB gz): pede chaves inventadas para todo texto que já existe.

## 13. Usuários, grupos e papéis

**Escolha: tabela própria.** `ROLES`, em `shared/contract.ts`, diz o que cada papel pode; o Postgres do relay guarda usuários, grupos e acessos.

- Papéis: `admin` (Administrador), `dev` (Desenvolvedor), `qa` (Qualidade), `support` (Suporte), `sales` (Vendas). O código em inglês é fixo; o nome é traduzido.
- Permissão no formato `recurso.ação`; a lista que vale é `CAPABILITIES`, no contrato. O alcance é por máquina, projeto ou pasta.
- Quem decide é o relay, a cada pedido. A tela só esconde ou desliga com o motivo. `src/kanban-scope.ts` já filtra por máquina e é o ponto de partida. O host confere de novo antes de terminal, área de trabalho e sistema.
- **Papel não isola arquivo.** Quem pode mandar um prompt a um agente ou abrir terminal age como o usuário Linux do host, e lê tudo que ele lê. Pessoas que não podem ver os arquivos uma da outra precisam de usuário Linux próprio, com um `otg-host` por usuário. A tela deve dizer isso ao criar a conta.
- Senha: manter o `scrypt` do Node, já usado no relay. O Node tem `crypto.argon2` desde a 24.7, mas a estabilidade não foi confirmada.

Descartes: CASL 7.1.4 (MIT, 6 KB gz): bom para regra por campo, que não temos; seria mais uma linguagem de regras em cima de uma tabela. accesscontrol 3.1.7: idem. Keycloak ou Authentik: outro servidor para instalar.

### Segundo fator (TOTP)
**Escolha: otpauth 9.6.0** (MIT), só no relay, carregado por `import()`. Avaliado em 26/12/2026.

| | otpauth 9.6.0 | otplib 13.6.0 |
|---|---|---|
| Licença | MIT | MIT |
| Manutenção | versão de 02/11/2026, quatro em 2026; repositório ativo, um mantenedor | versão de 31/10/2026; repositório ativo, um mantenedor |
| Uso | 5,0 milhões de downloads por semana | 5,3 milhões |
| Pacotes instalados | 2 (com @noble/hashes) | 9 |
| Em disco | 1,9 MB; no Node só carrega um arquivo de 34 KB (7 KB gz) | 2,8 MB |
| Avisos de segurança | um, de 2020, corrigido na 3.2.8 | nenhum |

- No Node ela usa só `node:crypto`, inclusive para comparar em tempo constante; a @noble/hashes é instalada e não é carregada.
- Testado no Node 26.15 (a imagem do relay usa o 24): os 18 códigos de exemplo da RFC 6238 (SHA-1, SHA-256 e SHA-512) conferem; código vencido e texto que não é número são recusados.
- `validate()` devolve o **deslocamento** do código aceito. Somado ao contador atual, é o que se grava para o mesmo código não valer duas vezes. Isso, a cifra do segredo, os códigos de recuperação e o limite de tentativas são nossos: a biblioteca não faz.
- Um mantenedor só é o risco. Trocar é barato: o uso fica em `src/access/totp.ts`, e o segredo é base32 padrão.

**QR: uqr 0.1.3** (MIT, sem dependências, 8 KB gz antes de minificar, 15 milhões de downloads por semana), carregado ao ligar o segundo fator. Dá a matriz de pontos, que a tela desenha em um `<path>`: sem HTML pronto e sem mandar o segredo a um serviço. Testado: o QR do endereço `otpauth://` foi lido de volta igual por outra biblioteca.

Descartes: speakeasy 2.0.0: sem versão desde janeiro de 2016. @oslojs/otp 1.1.0, @levminer/speakeasy e oslo: marcados como sem suporte. totp-generator 2.0.1: só gera, não confere. @epic-web/totp 4.0.1 e time2fa 1.4.2: menos usadas e sem versão em 2026. Escrever com `node:crypto`: são poucas linhas, mas é código de segurança que o projeto teria de manter. qrcode 1.5.4: traz yargs e pngjs para o que aqui é um desenho.

**Passkey (WebAuthn) ficou fora da v3**: não funciona no WebView do app Android e pediria outra biblioteca e outro fluxo de recuperação.

## 14. Gráficos

**Escolha: SVG próprio para a linha pequena no card e uPlot 1.6.32** (MIT, 22 KB gz) para o histórico no painel lateral, carregado só ao abrir.

- O card precisa de um traço de 60 pontos: um `<path>` resolve, sem biblioteca, e segue as cores do tema.
- uPlot não publica versão desde março de 2025, mas o repositório teve mudanças neste mês. Testado sob a CSP: nenhuma violação.
- Ele desenha em `canvas`: dar resumo em texto (atual, média, máximo) e tabela para leitor de tela. Ler as cores dos tokens, como o terminal faz.

Descartes: Recharts 3.11.3 (MIT): 118 KB gz, cinco vezes o uPlot. visx 4.0.0 (MIT, 25 KB gz): peças soltas, mais código nosso. lightweight-charts 5.4.0 (Apache-2.0, 54 KB gz): voltado a finanças. ECharts 6.1.0: grande demais.

## 15. Ícones de marca

**Escolha: um registro único, `webapp/src/lib/brands.ts`**, com nome, SVG, cor, origem, licença e link das regras de cada marca. Lucide continua para tudo que é interface.

| Marca | De onde |
|---|---|
| Claude, Claude Code, Codex, OpenAI, Antigravity | arquivos do @lobehub/icons-static-svg 1.107.0, copiados para o repositório |
| GitHub, Docker, Caddy, Postgres, Node, Bun, Go, Rust, React, Ubuntu e as demais | simple-icons 16.41.0, importando um a um (dez ícones: 9 KB gz) |
| Java | `siOpenjdk` (o de Java não existe no simple-icons) |
| Sem ícone no simple-icons: C#, Windows, AWS, Playwright, systemd, OpenSSH, Termux | svgl tem C# e Windows; o resto usa Lucide e o nome escrito |

**Regras de uso, em ordem de cuidado:**
- **Anthropic:** as regras pedem aprovação prévia para usar os logos. Em texto, pode-se dizer que o produto roda Claude Code. Para menus, a documentação do Agent SDK indica "Claude" ou "Claude Agent".
- **OpenAI:** produto que usa a API não deve usar o logo sem permissão; descrever em texto é aceito.
- **Docker:** logo só com permissão escrita. **Google:** ícones de produto estão em "pergunte antes".
- **GitHub:** pode para mostrar integração, em preto ou branco, sem alterar.
- Licença do desenho não é licença da marca. O CC0 do simple-icons não cobre todos: **Vue é CC-BY-NC-SA e Tauri é CC-BY-NC-ND, que não combinam com a AGPL**: ficam de fora. Rust, PHP, Debian, Angular, Git e outros pedem crédito.

O que fazer: usar os ícones só para dizer qual ferramenta está em uso, sempre com o nome ao lado, sem mudar forma nem cor, menores que a marca do OTG, nunca no nome ou no ícone do app. Os créditos ficam em
`THIRD-PARTY-NOTICES.md` e no `licencas.txt` que o build do console gera, com a frase de que as marcas são de seus donos. O registro tem um ajuste `neutral` que troca todos por Lucide de uma vez, caso alguém peça a retirada. **Quem decide correr o risco do repositório público é o dono.**

Descartes: @lobehub/icons 6.21.0 (MIT): exige @lobehub/ui inteiro. devicon 2.18.0 (MIT): 133 MB. svgl como fonte principal: a licença MIT não diz nada sobre os logos.

## 16. Binário nativo e Termux

| Peça | Nativo? | Termux |
|---|---|---|
| Tudo que o host importa em `src/` | não, só Node 24+ | funciona (Node 24 e 26 nos pacotes) |
| ws, noVNC, dockview, xterm, uPlot, i18next | não | sim |
| tmux | do sistema | pacote 3.8a |
| du, ss, systemctl, journalctl | do sistema | `du` sim; sem systemd; `ss` sem garantia |
| Docker | do sistema | não |
| osv-scanner | Go, 63 MB | não testado |
| mise | Rust, 47 MB para baixar | pacote do Termux |
| TigerVNC | do sistema | no repositório x11; não testado |
| i18next-cli | sim (swc), só no desenvolvimento | não precisa |
| Evitados: node-pty, better-sqlite3, argon2, cpu-features (via ssh2) | sim | quebram ou exigem compilador |

## 17. Dependências a acrescentar

- `package.json` (relay; opcional no host): `ws`, `otpauth` e, no desenvolvimento, `@types/ws`. Sempre por `import()`, porque o host sobe sem `node_modules`.
- `webapp/package.json`: `dockview-react`, `@novnc/novnc`, `uplot`, `uqr`, `i18next`, `react-i18next`, `simple-icons`, `@xterm/addon-webgl`, `@xterm/addon-search`, `@xterm/addon-web-links`, `@xterm/addon-clipboard`. No desenvolvimento: `i18next-cli`.
- Carregar sob demanda: dockview, noVNC, uPlot e os complementos do xterm. Na primeira tela entram só i18next e os ícones usados.
- Consulta ao OSV em 26/12/2026: nenhuma vulnerabilidade conhecida em ws, noVNC, dockview-core, uplot, i18next, react-i18next, simple-icons e xterm nestas versões.

## 18. O que não foi testado

- TigerVNC, XFCE e o caminho completo da área de trabalho (não se instala pacote de sistema nesta etapa). As opções do Xvnc vêm do manual do Ubuntu 24.04. Memória em uso não medida.
- Canal WebSocket passando pelo Caddy e pela internet; só o teste local.
- Termux, macOS, Fedora, openSUSE, Arch, Alpine e Podman: nada rodou neles.
- mise não foi executado; tamanho e comandos vêm da página da versão e da documentação.
- dockview por toque num celular e com leitor de tela. O teste de CSP foi só no Chromium.
- Métricas do Caddy por domínio e `IPAccounting`: precisam mudar configuração do servidor.
- As regras de marca foram lidas, não analisadas por advogado.

## Fontes

- Node: https://nodejs.org/api/sqlite.html e https://nodejs.org/api/crypto.html
- systemd: https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html
- Docker: https://docs.docker.com/engine/security/
- Caddy: https://caddyserver.com/docs/metrics e https://caddyserver.com/docs/api
- Atualizações: https://ubuntu.com/server/docs/how-to/software/automatic-updates/, https://dnf5.readthedocs.io/en/latest/dnf5_plugins/automatic.8.html, https://github.com/liske/needrestart
- Dependências: https://google.github.io/osv-scanner/, https://docs.deps.dev/, https://endoflife.date/docs/api/v1/
- Trivy, março de 2026: https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23
- Runtimes: https://mise.jdx.dev/lang/java.html, https://mise.jdx.dev/cli/outdated.html, https://sdkman.io/usage
- Beszel (faixas de histórico): https://github.com/henrygd/beszel
- Terminal: https://github.com/tmux/tmux/wiki/Control-Mode, https://github.com/microsoft/node-pty, https://github.com/dockview/dockview
- Área de trabalho: https://github.com/novnc/noVNC, https://manpages.ubuntu.com/manpages/noble/en/man1/Xtigervnc.1.html, https://github.com/kasmtech/KasmVNC, https://github.com/selkies-project/selkies
- Idiomas: https://www.i18next.com/translation-function/plurals, https://lingui.dev/ref/vite-plugin, https://github.com/opral/paraglide-js
- Segundo fator: https://www.rfc-editor.org/rfc/rfc6238, https://github.com/hectorm/otpauth, https://github.com/yeojz/otplib, https://github.com/advisories/GHSA-rmmc-8cqj-hfp3, https://github.com/unjs/uqr
- Marcas: https://www.anthropic.com/legal/trademark-guidelines, https://code.claude.com/docs/en/agent-sdk/overview, https://openai.com/brand/, https://brand.github.com/foundations/logo, https://www.docker.com/legal/trademark-guidelines/, https://about.google/brand-resource-center/guidance/, https://github.com/simple-icons/simple-icons/blob/develop/DISCLAIMER.md
