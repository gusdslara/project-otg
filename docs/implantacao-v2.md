# Levar a v2 a produção

Ordem: copiar o que existe, relay com Postgres na VPS, conferir, máquinas uma a uma, apps por último.
Para quem já tem um painel antigo no ar. Instalação nova: [instalacao.md](instalacao.md). Da 0.3.1 para a versão atual, e a volta: [parte 7](#7-da-031-para-esta-versão-e-de-volta). O que foi provado está em [O que já foi testado](#o-que-já-foi-testado).

O que muda na VPS: o intermediador deixa de ser um contêiner só. O `deploy/compose.yaml` passa a ter três serviços: `relay` (com o volume `state`), `db`
(Postgres 18, volume `database`, sem porta aberta) e `backup` (uma cópia por dia em `deploy/backups`, guardada por 14 dias). O endereço, o Caddy, a senha do site e
as credenciais das máquinas continuam as mesmas.

## 0. Antes de começar

- O código está na `main` e a suíte está verde: `OTG_TEST_LOOPBACK=1 node --test "test/**/*.test.ts"` e `bun run check` no `webapp`.
- `autoCards` vem em `all`: **toda** conversa que trabalhar ganha um card, inclusive as abertas no terminal. É o padrão, então não há o que configurar. Dá para mudar depois em Ajustes.
- A VPS tem uns 3 GB livres (`df -h`). As imagens ocupam perto de 1 GB (relay 440 MB, Postgres 450 MB), e a construção usa mais 1 GB de cache.
- Nenhuma IA está no meio de um trabalho importante. A troca do relay leva segundos e os turnos continuam na máquina; reiniciar a máquina corta o turno, que depois é retomado.

## 1. Descobrir e copiar o que está no ar (VPS)

O nome do projeto do compose precisa ser o mesmo de hoje; com outro nome subiria um segundo relay, com o mesmo apelido na rede.

```bash
docker ps --filter network=caddy-net                        # ache o contêiner do relay
R=<nome do contêiner do relay>
P=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' $R)
ATUAL=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' $R)
echo "$P  $ATUAL"                                            # anote os dois

COPIA=~/otg-antes-v2-$(date +%F); mkdir -m 700 $COPIA
sudo cp -a "$ATUAL/.." $COPIA/codigo                         # código, relay.json e deploy/
docker image tag $(docker inspect -f '{{.Image}}' $R) otg-relay:antes-v2
```

Se já existir um volume `state` ou um `db`, a v2 já passou por aqui: pare e entenda antes de continuar.

## 2. Preparar o relay novo (VPS)

Ponha o código da v2 em `$ATUAL/..`, sem apagar `deploy/relay.json`. Depois, em `$ATUAL`:

```bash
cd "$ATUAL"
test -f .env || (umask 077; echo "OTG_DB_PASSWORD=$(openssl rand -hex 32)" > .env)
mkdir -p -m 700 backups
ls -ln relay.json .env                                       # relay.json: modo 600, dono 1000
docker compose -p $P config -q && docker compose -p $P build
```

- **Guarde a senha do `.env` fora da VPS.** Ela vale desde a primeira subida do banco; mudar só o arquivo depois não troca a senha e o relay não conecta mais.
- O relay roda como usuário 1000 e recusa um `relay.json` que outros possam ler. `behindProxy: true` continua necessário.
- Até aqui o serviço antigo segue no ar.

## 3. Subir (VPS)

```bash
docker compose -p $P up -d --wait db
docker compose -p $P up -d relay backup
docker compose -p $P logs --tail 20 relay                    # "Intermediador OTG disponível."
```

As migrations rodam sozinhas antes de a porta abrir. Se uma falhar, o relay não sobe e o motivo está no log: vá para [Voltar atrás](#6-voltar-atrás).
Se o banco só estiver fora do ar, o relay sobe sem o quadro e tenta de novo.

**Faça uma cópia agora.** A primeira cópia automática sai assim que o banco nasce, antes das tabelas, e a próxima só vem em 24 horas:

```bash
docker compose -p $P exec backup sh -c 'umask 077; pg_dump -Fc -f /backups/otg-inicio.dump && ls -l /backups'
```

Uma cópia com menos de 1 KB está vazia. As cópias ficam na própria VPS: leve uma para outro lugar de tempos em tempos. As feitas à mão com outro nome que não `otg-<data>.dump`
também saem depois de 14 dias se começarem com `otg-`.

## 4. Conferir o relay

1. `docker compose -p $P ps`: `db` com `healthy`, `relay` e `backup` de pé, sem reiniciar.
2. `docker compose -p $P exec db psql -U otg -d otg -Atc "select name from kanban.schema_migrations order by 1"` lista todos os arquivos de `src/kanban/migrations/`. Com `kanban_later.schema_migrations` no lugar, os de `src/kanban/later/`.
3. O endereço de sempre abre o console novo e a senha do site entra.
4. As máquinas, ainda na versão antiga, aparecem ligadas e uma conversa abre. O quadro abre vazio.
5. `docker compose -p $P logs --since 10m relay` sem erro repetido.

Fique um tempo assim antes de mexer nas máquinas. O relay novo atende máquinas antigas.

## 5. As máquinas, um de cada vez

Um comando por máquina faz tudo isto: cópia, atualização, conferência da conexão, e volta sozinho para a versão anterior, com o banco, se não ligar.

```bash
curl -fsSL https://otg.exemplo.com/instalar.sh | sh
```

Não use o `scripts/atualizar-pc.sh` que está num clone da 0.3.1: ele não devolve o banco quando a versão nova falha. O conserto de quem já o rodou está em [Atualizar e voltar](instalacao.md#atualizar-e-voltar).

À mão, comece por um. Com o serviço **parado**, copie o banco e os arquivos ao lado dele (`-wal`, `-shm`, `.kanban`, `.anexos`):

```bash
systemctl --user cat otg-host                                # pasta do código e do host.json
systemctl --user stop otg-host
COPIA=~/otg-antes-v2; mkdir -m 700 $COPIA
cp -a ~/.config/project-otg $COPIA/config
cp -a <caminho do "database" no host.json>* $COPIA/
git -C <pasta do código> rev-parse HEAD > $COPIA/versao
```

Atualize o código (`git pull --ff-only`) e as dependências (`bun install --frozen-lockfile --production`), confira se a unit instalada tem o mesmo que
`deploy/otg-host.service` e inicie com `systemctl --user start otg-host`. No Termux, o comando é `otg-host stop` e `otg-host start`.

Conferir em cada máquina:
1. `journalctl --user -u otg-host -n 30`: "PC conectado ao intermediador." e nenhuma linha "Kanban:" com erro.
2. No console, a máquina aparece com as conversas, e Ajustes mostra quem transcreve e quem interpreta os comandos.
3. No quadro, os repositórios da máquina aparecem com a automação **desligada**. Ligue um repositório de teste e entregue um card pequeno antes de ligar os outros.
4. Mudar comando de testes ou de publicação pede a senha.

Os cards usam `~/dev/worktrees/otg-cards` (ou `kanban.worktrees` no `host.json`). `"kanban": false` desliga os cards nessa máquina.

### Codex

`npm i -g @openai/codex` e `bash scripts/codex-ubuntu.sh`. O script libera o isolamento do Codex no AppArmor do Ubuntu 24.04 (só para o `bwrap`, com o perfil da Canonical) e faz o login.
Sem o isolamento, o Codex conversa e pede permissão, mas não trabalha sozinho em cards: a tela mostra o motivo. Nos cards o OTG nunca liga o acesso total no lugar dele; nas conversas, é o que o modo **Sem pedir permissão** faz.

Só depois publique os apps Android e Wear OS novos. Os antigos leem os campos antigos, que continuam na resposta.

## 6. Voltar atrás

Relay e máquinas voltam separados: relay antigo com máquina nova e relay novo com máquina antiga funcionam. **Nunca use `down -v` nem apague os volumes**: é onde ficam os cards.

**Relay.** O código antigo não conhece o banco; ele fica guardado para quando a v2 voltar.

```bash
cd "$ATUAL"
docker compose -p $P exec backup sh -c 'umask 077; pg_dump -Fc -f /backups/otg-volta.dump'
docker compose -p $P down                                    # sem -v
cp .env ~/otg-antes-v2-*/                                     # a senha do banco vai fazer falta na volta
```

Reponha em `$ATUAL/..` a cópia do passo 1 (mantenha `deploy/.env` e `deploy/backups`) e rode `docker compose -p $P up -d --build`. Os logins feitos na v2 terminam.
Uma máquina cuja credencial foi trocada pelo console durante a v2 tem o hash novo só no volume `state` (`hosts.json`): se ele não conectar, copie esse hash para `hosts` no `relay.json`.

**Máquina.** `systemctl --user stop otg-host`, `git checkout` da versão anotada, dependências, e iniciar. A versão antiga abre o banco usado pela v2. Reponha a cópia do banco só se houver problema: o que foi
conversado depois dela sumiria do OTG.

**Banco estragado, com a v2 no ar.** Volte uma cópia num banco limpo:

```bash
docker compose -p $P stop relay
docker compose -p $P exec db dropdb -U otg --force otg
docker compose -p $P exec db createdb -U otg otg
docker compose -p $P exec backup pg_restore --no-owner --no-privileges --exit-on-error -d otg /backups/<cópia>.dump
docker compose -p $P start relay
```

O `--no-privileges` é necessário num servidor novo: a cópia cita um papel que só o relay cria. Ao iniciar, ele recria o papel e as permissões. Copie o banco estragado antes, se ele ainda abrir.

## 7. Da 0.3.1 para esta versão, e de volta

A versão nova usa o mesmo banco e o mesmo volume `state`. No Postgres ela só **acrescenta** as tabelas de contas e de finanças, em esquemas próprios; as do quadro ficam como estavam. A 0.3.1 ignora o que não conhece, então a volta não precisa restaurar nada.

### Ir

Num painel posto no ar pelos passos 1 a 3, com `P` e `ATUAL` como lá:

```bash
cd "$ATUAL"
COPIA=~/otg-antes-v3-$(date +%F); mkdir -m 700 $COPIA
docker compose -p $P exec -T db pg_dump -U otg -Fc otg > $COPIA/banco.dump          # o banco inteiro
docker compose -p $P exec -T relay sh -c 'cd /var/lib/otg && find . -mindepth 1 -maxdepth 1 ! -name secret.key -exec tar -cf - {} +' > $COPIA/estado.tar   # logins, aparelhos e máquinas
cp -a relay.json .env $COPIA/
docker image tag $(docker compose -p $P images -q relay) otg-relay:antes-v3
git -C .. rev-parse HEAD > $COPIA/versao 2>/dev/null || cp -a .. $COPIA/codigo
ls -l $COPIA                                                                        # nenhum arquivo vazio
```

A chave do cofre (`secret.key`) fica **fora** de `estado.tar`, porque ao lado do banco ela abriria as chaves dos provedores, o segundo fator e os pedidos guardados. Ela continua no volume `state`, e a volta não a apaga. Para se prevenir da perda do volume, [guarde-a em outro lugar](instalacao.md#a-chave-do-cofre).

Ponha o código novo no lugar, sem apagar `relay.json`, `.env` e `backups/`, e rode `docker compose -p $P up -d --build --wait`.

Quem administra entra com a **mesma senha de sempre**, e os navegadores e aparelhos continuam. Cada aparelho criado na 0.3.1 passa a valer só na máquina em que foi criado, também no quadro: para ele ver os cards de todas de novo, atualize a máquina e o aplicativo e entre outra vez com a senha. O que o aplicativo 0.3.1 criar depois disso também só vale em uma máquina. Sem `webPassword` no `relay.json`, ninguém entra até você ativar a conta: `docker compose -p $P exec relay node src/main.ts setup admin`.

### Voltar

Volte primeiro o painel. As máquinas podem ficar na versão nova: a 0.3.1 fala com elas.

```bash
cd "$ATUAL"
docker compose -p $P exec -T db pg_dump -U otg -Fc otg > ~/otg-volta.dump           # o que foi feito na versão nova
```

Reponha o código da cópia, mantendo `relay.json`, `.env` e `backups/`, e rode `docker compose -p $P up -d --build`. **Nunca `down -v`.** Depois da volta:

| O que | Como fica |
| --- | --- |
| Cards, também os criados na versão nova | continuam, e aceitam mudança |
| Senha | a do `relay.json`. Uma troca feita na versão nova não vale na 0.3.1 |
| Logins e aparelhos de administradores | continuam |
| Outras pessoas | **não entram**, nem com o navegador já aberto: a 0.3.1 não tem papéis e daria tudo a elas |
| Aparelho pareado por código, ou da 0.3.1 | volta a alcançar o que alcançava nela: a máquina inteira, e o criado com a senha, também o quadro de todas. Se algum estava limitado a uma pessoa, encerre-o **antes** de voltar |
| Máquinas cadastradas pela tela | somem até a versão nova voltar. Para usá-las já, ponha o hash em `hosts` no `relay.json` |
| Máquinas tiradas pela tela | voltam, se ainda estão em `hosts` no `relay.json`. Tire-as de lá **antes** |

Indo de novo para a versão nova, contas, papéis, senha nova e máquinas estão onde estavam, com os cards feitos no intervalo.

**Só se algo estiver estragado**, reponha também o banco e o estado da cópia. O que foi feito depois dela se perde:

```bash
docker compose -p $P stop relay backup
docker compose -p $P exec -T db dropdb -U otg --force otg
docker compose -p $P exec -T db createdb -U otg otg
docker compose -p $P exec -T db pg_restore -U otg --no-owner --no-privileges --exit-on-error -d otg < ~/otg-antes-v3-<data>/banco.dump
docker compose -p $P run --rm -T --no-deps --entrypoint sh relay -c 'cd /var/lib/otg && find . -mindepth 1 -maxdepth 1 ! -name secret.key -exec rm -rf {} + && tar -xf -' < ~/otg-antes-v3-<data>/estado.tar
docker compose -p $P up -d
```

**Máquinas.** A 0.3.1 não abre o banco já migrado de uma máquina. Use o `atualizar-pc.sh --voltar` **da versão nova**, que repõe a cópia, também a que o atualizador da 0.3.1 fez; o do clone antigo não tem essa opção ([como baixar](instalacao.md#atualizar-e-voltar)). As conversas criadas depois da atualização saem da tela e ficam em `~/otg-depois-<data>`; os cards delas continuam no quadro. Para tê-las de novo, com o painel já na versão nova: `--voltar ~/otg-depois-<data>`. À mão, reponha o `.sqlite` da cópia junto com o código.

## O que já foi testado

Em 24/12/2026, num computador local, com Docker 29.10, portas e nomes próprios, a partir destes arquivos:

- Construir e subir os três serviços do zero, migrations, login, card, imagem com miniatura e página do console.
- A primeira cópia vazia, a cópia feita à mão, a restauração num banco separado e num servidor novo, e o relay de pé sobre o banco restaurado.
- `down`, relay da `main` antiga no lugar com o mesmo `relay.json`, e de volta à v2 com o card intacto.
- Máquina antiga com relay novo, máquina nova com relay antigo, e o mesmo banco da máquina aberto pela versão antiga, pela nova e pela antiga de novo. Só conexão e inventário, sem conversa real.
- Falha do banco durante a cópia: o serviço avisa e tenta de novo em 5 minutos.

Na VPS, em 25/12/2026: os passos 1 a 4 e o passo 5 em uma máquina. A troca deixou o endereço fora por segundos e a máquina, ainda na versão antiga, reconectou sozinha em 13 segundos.

Não foi testado: a volta atrás na VPS, um banco de máquina com histórico grande, os apps antigos contra o relay novo e a sequência com `dropdb` dentro do compose.

Da 0.3.1 para a versão atual, em testes automáticos que usam o código da etiqueta v0.3.1 e um Postgres de verdade: o painel indo, voltando e indo de novo sobre o mesmo banco e estado (`test/install/volta-relay.test.ts`), e uma máquina indo e voltando com o banco dela (`test/install/atualizar.test.ts`).
Não foi testado com Docker: os comandos da parte 7, a restauração do `banco.dump` e a do `estado.tar`.
