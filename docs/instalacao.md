# Instalar o Project OTG

> **Só quer usar, num computador seu?** Não precisa de servidor, domínio nem Docker: [instale tudo em uma máquina](instalar-em-um-computador.md), com um arquivo para cada sistema. Esta página é para o painel com domínio, que junta várias máquinas e abre de qualquer lugar.

Do servidor vazio à primeira sessão. Os exemplos usam `exemplo.com`, o IP `203.0.113.10` e máquinas chamadas `vps-dev`, `vps-deploy`, `notebook` e `celular`: troque pelos seus.

1. [O que você precisa](#1-o-que-você-precisa)
2. [O painel](#2-o-painel)
3. [A primeira máquina](#3-a-primeira-máquina)
4. [A primeira sessão](#4-a-primeira-sessão)
5. [As outras máquinas](#5-as-outras-máquinas)
6. [Atualizar e voltar](#atualizar-e-voltar)
7. [Quando algo não funciona](#quando-algo-não-funciona)
8. [Desinstalar](#desinstalar)

## 1. O que você precisa

- **Um servidor para o painel**, com Linux, 1 GB de RAM livre, 3 GB de disco e [Docker com o Compose](https://docs.docker.com/engine/install/). Pode ser uma das máquinas em que os agentes rodam.
- **Um domínio** apontado para ele. No DNS, crie um registro `A` de `otg.exemplo.com` para `203.0.113.10` e espere `getent hosts otg.exemplo.com` responder esse IP.
- **As portas 80 e 443** do servidor abertas, para o certificado. Já tem um proxy nelas? Veja [Já tenho um servidor web](#já-tenho-um-servidor-web).
- **As máquinas dos agentes**: Linux, macOS ou Android com Termux. Nenhuma porta precisa ser aberta nelas. No Windows, use o WSL.

## 2. O painel

No servidor, com root ou com um usuário que use o Docker:

```bash
curl -fsSLO https://github.com/gusdslara/project-otg/releases/latest/download/instalar.sh
sh instalar.sh --setup-relay otg.exemplo.com
```

Ele mostra o que vai fazer e pergunta antes. Depois monta o painel, o Postgres e uma cópia diária do banco em `~/otg-painel`, e pede os dados da **conta de quem administra**: nome da organização, seu nome, usuário ou e-mail, e uma senha de 12 caracteres ou mais. Não existe senha padrão e a senha não aparece na tela nem em log.

Sem ninguém no terminal, como num script, ele mostra no lugar um **código que vale 24 horas e uma vez**: abra `https://otg.exemplo.com` e ative a conta com ele.

Abra `https://otg.exemplo.com`, entre e ligue o **segundo fator** quando a tela oferecer.

> Guarde a pasta `~/otg-painel` fora do servidor de tempos em tempos. Em `.env` está a senha do banco e em `backups/` ficam as cópias dos últimos 14 dias. Com o [Google Drive conectado](uso.md#google-drive), a cópia de cada dia também vai para lá.

### A chave do cofre

As chaves dos provedores de nuvem, o segundo fator e os pedidos guardados ficam cifrados no banco. O arquivo que os abre, `secret.key`, está no volume do painel e **não vai em nenhuma cópia** que o instalador ou o painel faz: quem tivesse os dois abriria tudo. Se o volume se perder sem ela, o painel volta com contas, cards e máquinas, mas pede de novo as chaves dos provedores, e o segundo fator só abre com os códigos de reserva.

Para se prevenir, guarde-a uma vez, **longe das cópias do banco** (um gerenciador de senhas serve). Ela só existe depois do primeiro segredo guardado:

```bash
cd ~/otg-painel && docker compose exec -T relay cat /var/lib/otg/secret.key
```

Ao repô-la, o arquivo precisa ser do usuário do serviço e ter modo 600. Com outro modo, o painel corrige e avisa no registro; se não puder corrigir, não a usa.

### Já tenho um servidor web

Com as portas 80 e 443 ocupadas, o painel responde só dentro do servidor, em `127.0.0.1:8787`, e o seu proxy cuida do HTTPS. No Caddy basta:

```
otg.exemplo.com {
	reverse_proxy 127.0.0.1:8787
}
```

Em outro proxy, deixe passar WebSocket e respostas longas sem guardar em memória (no nginx, `proxy_buffering off` e `proxy_read_timeout 1h`), e mande em `X-Forwarded-For` o IP de quem conectou por último na lista, como o Caddy e o nginx com `$proxy_add_x_forwarded_for` já fazem. O [Caddyfile do projeto](../deploy/Caddyfile) tem os cabeçalhos de segurança recomendados.

Se o proxy roda em Docker, ponha o painel na rede dele. O endereço lá dentro é `project-otg-relay:8787`:

```bash
~/.local/bin/otg setup relay --domain otg.exemplo.com --proxy network --network caddy-net
```

Troque `caddy-net` pela rede em que o seu proxy está (`docker inspect` do contêiner dele mostra, em `Networks`). O mesmo comando serve antes ou depois de o painel estar instalado.

## 3. A primeira máquina

No painel, abra **Máquinas** e **Adicionar máquina**. Escolha o tipo, dê um nome e toque em **Gerar o comando**. A tela mostra o comando e, separado, um **código** que vale 10 minutos e uma vez. Na máquina, com o seu usuário de sempre, **não com root**:

```bash
curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host vps-dev
```

O instalador mostra o que vai fazer, pede o código e então:

- usa o Node.js que já existe, se for o 24 ou mais novo, ou baixa o oficial para a pasta dele;
- baixa a versão do OTG igual à do painel e confere a soma dela e a do Node.js **antes** de mudar qualquer coisa;
- instala em `~/.local/share/otg` e liga o serviço do seu usuário, que continua depois que você sai e volta quando a máquina reinicia;
- pergunta por duas permissões com root, que você pode recusar sem perder o resto (veja abaixo);
- termina com `otg doctor`, que confere tudo e diz o conserto do que faltar.

O código fica fora do comando de propósito: assim ele não vai para o histórico do terminal.

Com `--agents claude,codex,antigravity` ele instala também os agentes. Esses vêm do instalador de **cada fabricante**, baixado por HTTPS: o OTG não tem uma soma para conferir neles.

### As duas permissões com root

As duas vêm desligadas e usam um script curto, [otg-admin](../scripts/otg-admin), com uma lista fechada do que sabe fazer.

| Permissão | Libera | Sem ela |
| --- | --- | --- |
| **Ver** contêineres, sites e logs | só leitura | o painel mostra o que o seu usuário alcança |
| **Mudar** a máquina | atualizações, serviços do sistema, swap, firewall, reinício | o painel mostra o comando para você rodar |

Para mudar de ideia, rode de novo o instalador com `--helper none`, `read` ou `full`. Sem essa opção, e sem ninguém para responder, a permissão fica como está.

A permissão vale para o usuário Linux do OTG, não para uma pessoa: um agente de IA ou um terminal aberto nesse usuário também consegue usá-la, sem senha. Por isso, **com as operações travadas** (`"remote": { "ops": false }` no `host.json`) o instalador dá no máximo a de ver, mesmo com `--helper full`. Se você travou depois de instalar, rode de novo com `--helper read`; `otg doctor` avisa quando sobrou a completa, e `otg travas` mostra o que está travado.

### Num servidor de produção

Dê ao OTG um usuário Linux só dele, sem sudo e fora do grupo docker. Os agentes ficam presos à pasta dele:

```bash
curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host vps-deploy --login projectotg
```

Com o papel **Deploy**, a tela já monta o comando assim. Como root, sem `--login`, o instalador pede o nome do usuário: o OTG nunca roda como root.

Esse usuário não tem sudo, então quem muda as permissões dele depois, ou o atualiza pelo terminal, é o root. Com o usuário já criado, não precisa de endereço nem de código:

```bash
curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --login projectotg --helper read
```

### No celular, com Termux

Instale o Termux e o Termux:Boot pelo [F-Droid](https://f-droid.org) (os da Play Store estão parados), abra o Termux e cole:

```bash
pkg install -y curl && curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host celular
```

Tire o Termux da economia de bateria do Android; sem isso o sistema o encerra. O comando `otg-host start | stop | restart | status | logs` cuida do serviço.

### Por ssh, a partir de outra máquina

Com uma máquina já no painel, a tela oferece **Por ssh**: ela entra na nova com a chave dela, mostra a **impressão digital** para você conferir com a do servidor, e só então mostra a prévia do que será instalado. Se a chave ainda não entra lá, a tela mostra a linha para pôr em `~/.ssh/authorized_keys`.

## 4. A primeira sessão

1. **Entre em um agente.** Em **Máquinas**, abra a máquina e a aba **Ferramentas**: instale o Claude Code, o Codex ou o Antigravity, se ainda não estiver lá, e conecte a sua conta. A tela mostra um endereço e um código para abrir no navegador.
2. **Escolha um projeto.** O instalador já mostra as pastas de projeto que achou. Falta uma? Rode `otg setup --dir ~/projetos/loja` na máquina; pode repetir `--dir`.
3. **Comece.** Toque em **Nova**, escolha a máquina, o projeto e o agente, e escreva o que quer. A resposta aparece enquanto ele trabalha, e o que precisar da sua permissão fica no **Painel**.

## 5. As outras máquinas

Repita o passo 3 para cada uma: `notebook`, `vps-deploy`, `celular`. Depois, em **Ajustes**, **Usuários e grupos**, convide quem mais vai usar e escolha as máquinas, projetos e pastas de cada um. Leia antes [o que cada papel alcança](../SECURITY.md#o-que-o-otg-protege-e-o-que-não).

Se as máquinas são VPS, o painel também [liga e para cada uma pelo provedor](nuvem.md), [para sozinho a que ninguém usa](parada-inteligente.md) e dá [endereço aos servidores de dev e cuida dos nomes no DNS](servidores-de-dev.md).

## Atualizar e voltar

**Uma máquina.** Na aba **Ajustes** dela, no painel, ou no terminal, com o comando que a tela **Conectar** mostra em **Atualizar**:

```bash
curl -fsSL https://otg.exemplo.com/instalar.sh | sh       # a versão do painel
```

Ou com o atualizador que já está nela:

```bash
bash ~/.local/share/otg/atual/scripts/atualizar-pc.sh                    # a última versão publicada
bash ~/.local/share/otg/atual/scripts/atualizar-pc.sh --version 1.2.3    # uma versão certa
bash ~/.local/share/otg/atual/scripts/atualizar-pc.sh --voltar           # desfaz a última atualização
```

O serviço para, o banco e a configuração são copiados para `~/otg-antes-<data>` e a versão nova entra. Se ela não se conectar ao painel, tudo volta sozinho, **com o banco de antes**. Uma versão mais antiga que a da máquina é recusada, porque não abriria o banco: para isso existe o `--voltar`, e o que foi escrito depois da atualização, como as conversas novas, sai da tela e fica guardado em `~/otg-depois-<data>`. Mudou de ideia? `--voltar ~/otg-depois-<data>` traz de volta a versão nova **com esse conteúdo**; atualizar de novo parte do banco antigo, sem ele. As versões que uma cópia ainda usa não são apagadas; para liberar o disco, apague as pastas `~/otg-antes-<data>` antigas.

Num clone do git, o mesmo script está em `scripts/` e segue a branch `main`.

**Uma máquina na 0.3.1.** Atualize o painel e use nela o comando `curl ... | sh` acima. **Não rode o `scripts/atualizar-pc.sh` que está no clone**: o da 0.3.1 não devolve o banco quando a versão nova falha, e a máquina fica fora. Já rodou? Baixe o atualizador novo para fora do clone e desfaça com ele, que também lê a cópia do antigo:

```bash
curl -fsSL -o ~/atualizar-pc.sh https://github.com/gusdslara/project-otg/releases/latest/download/atualizar-pc.sh
bash ~/atualizar-pc.sh --voltar                       # usa a cópia ~/otg-antes-<data> mais nova
bash ~/atualizar-pc.sh --voltar --version 0.3.1       # sem essa pasta (atualizou com git pull): usa a cópia que o próprio OTG fez do banco
```

**O painel.** Quando sai uma versão, quem administra vê o aviso na Home, com o que mudou e o comando pronto; nada é trocado sem você pedir. Em **Ajustes**, **Sobre**, dá para procurar na hora. Para o painel não perguntar ao GitHub, ponha `"versions": false` em `relay.json`. Baixe o instalador da versão nova e rode o mesmo comando do passo 2. O banco e a configuração são copiados para `~/otg-painel/backups/antes-<data>` antes, a sua conta e as máquinas continuam, e a página fica fora por alguns segundos. Sem a cópia, nada é trocado; e se a versão nova não subir, a de antes volta sozinha, com o banco de antes. Se uma máquina do OTG roda neste mesmo usuário, ela continua na versão dela: atualize-a depois, como as outras. Atualize o painel **antes** das máquinas.

Para voltar o painel à 0.3.1, siga [implantacao-v2.md](implantacao-v2.md#7-da-031-para-esta-versão-e-de-volta).

## Quando algo não funciona

Na máquina, `otg doctor` diz o que está errado e o conserto. Ele confere o Node, o arquivo de configuração, o serviço, a conexão com o painel, o relógio e os agentes, e não muda nada.

| O que aparece | O que fazer |
| --- | --- |
| `a soma ... não confere` | O download veio cortado ou trocado. Nada mudou; rode de novo. Se repetir, não instale e [avise](../SECURITY.md#relatar-uma-falha). |
| O código foi recusado | Ele vale 10 minutos e uma vez. Gere outro no painel. |
| A máquina para quando saio dela | `sudo loginctl enable-linger $USER` |
| `address already in use` no painel | Outro programa usa a 80 ou a 443. Veja [Já tenho um servidor web](#já-tenho-um-servidor-web). |
| `otg: command not found` | A pasta `~/.local/bin` ainda não está no PATH deste terminal: `export PATH="$HOME/.local/bin:$PATH"`, ou entre de novo. |
| O certificado não sai | O domínio ainda não aponta para o servidor, ou a porta 80 está fechada no firewall do provedor. |
| O Codex conversa, mas não programa sozinho | Falta o isolamento dele no Ubuntu: `bash ~/.local/share/otg/atual/scripts/codex-ubuntu.sh` |

Os registros: `journalctl --user -u otg-host -n 50` na máquina, `otg-host logs` no Termux e `docker compose logs --tail 50 relay` em `~/otg-painel`, no painel.

**Perdi a senha de administrador.** Em `~/otg-painel`, no servidor:

```bash
docker compose exec relay node src/access/activate.ts recuperar
```

## Canal do WearPhone

O painel pode servir de ponte entre os dois lados do app WearPhone. O canal vem **desligado** e não liga sem um token. Para ligar, crie um e guarde só o resumo dele no painel:

```bash
TOKEN=$(openssl rand -hex 32)
echo "Token para o app: $TOKEN"
printf %s "$TOKEN" | sha256sum | cut -d ' ' -f 1
```

Em `~/otg-painel/relay.json`, ponha a última linha em `tokenHash` e reinicie com `docker compose restart relay`:

```json
"wearphone": { "enabled": true, "tokenHash": "o resumo de 64 letras e números" }
```

No celular e no relógio, o endereço é `wss://otg.exemplo.com/wearphone/ws` com esse token. Com `"enabled": true` e sem `tokenHash`, o painel se recusa a iniciar. Para trocar o token, repita; para desligar, volte `enabled` para `false`.

## Sem o instalador

Com Node.js 24 ou mais novo e um clone do repositório:

```bash
bun install --frozen-lockfile --production        # sem Bun: npm install --omit=dev --no-package-lock
node src/main.ts setup --relay https://otg.exemplo.com --id vps-dev --enroll-stdin
```

`--enroll-stdin` espera o código do painel. O painel sem Docker precisa de um Postgres: use o [serviço de exemplo](../deploy/otg-relay.service), com [relay.example.json](../deploy/relay.example.json) em `/etc/project-otg/relay.json` (modo 600) e `OTG_KANBAN_DATABASE_URL` em `/etc/project-otg/relay.env`, e ative a conta com `node src/main.ts setup admin`.

Um painel sem Postgres funciona com uma senha só, sem contas nem quadro. O `relay.json` guarda o resumo dela em `webPassword`, que este comando gera sem mostrar a senha:

```bash
read -rs SENHA; export SENHA
node -e 'const c=require("node:crypto"),s=c.randomBytes(16).toString("hex");console.log(JSON.stringify({salt:s,hash:c.scryptSync(process.env.SENHA,s,32).toString("hex")}))'
unset SENHA
```

## Desinstalar

```bash
systemctl --user disable --now otg-host           # no Termux: otg-host stop
rm -rf ~/.local/share/otg ~/.local/bin/otg ~/.config/systemd/user/otg-host.service
sudo rm -rf /etc/sudoers.d/otg-read /etc/sudoers.d/otg-admin /usr/local/lib/otg      # se deu alguma permissão
```

A configuração fica em `~/.config/project-otg`. O histórico das conversas é dos agentes e continua com eles. Tire também a máquina em **Máquinas**, no painel: isso cancela a credencial dela. No servidor do painel, `docker compose down` em `~/otg-painel` o desliga e mantém o banco.
