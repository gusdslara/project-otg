# Levar a v2 a produção

Para quem for publicar, **só depois do ok do dono**. Ordem: copiar o que existe, relay com Postgres na VPS, conferir, PCs um a um, apps por último.
Executado na VPS e no casa-vps em 25/12/2026, na ordem abaixo. O que foi provado antes, num computador local, está em [O que já foi testado](#o-que-já-foi-testado).

O que muda na VPS: o intermediador deixa de ser um contêiner só. O `deploy/compose.yaml` passa a ter três serviços: `relay` (com o volume `state`), `db`
(Postgres 18, volume `database`, sem porta aberta) e `backup` (uma cópia por dia em `deploy/backups`, guardada por 14 dias). O endereço, o Caddy, a senha do site e
as credenciais dos PCs continuam os mesmos.

## 0. Antes de começar

- O dono aprovou, o código está na `main` e a suíte está verde: `OTG_TEST_LOOPBACK=1 node --test "test/**/*.test.ts"` e `bun run check` no `webapp`.
- `autoCards` fica em `all` em todos os PCs, por decisão do dono em 24/12/2026: **toda** conversa que trabalhar ganha um card, inclusive as abertas no terminal. É o padrão, então não há o que configurar. Dá para mudar depois em Ajustes.
- A VPS tem uns 3 GB livres (`df -h`). As imagens ocupam perto de 1 GB (relay 440 MB, Postgres 450 MB), e a construção usa mais 1 GB de cache.
- Nenhuma IA está no meio de um trabalho importante. A troca do relay leva segundos e os turnos continuam no PC; reiniciar o PC corta o turno, que depois é retomado.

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
2. `docker compose -p $P exec db psql -U otg -d otg -Atc "select name from kanban.schema_migrations order by 1"` lista todos os arquivos de `src/kanban/migrations/`.
3. O endereço de sempre abre o console novo e a senha do site entra.
4. Os PCs, ainda na versão antiga, aparecem ligados e uma conversa abre. O quadro abre vazio.
5. `docker compose -p $P logs --since 10m relay` sem erro repetido.

Fique um tempo assim antes de mexer nos PCs. O relay novo atende PCs antigos.

## 5. Os PCs, um de cada vez

Um comando por PC faz tudo isto: cópia, atualização, conferência da conexão, e volta sozinho para a versão anterior se não ligar.

```bash
curl -fsSL https://raw.githubusercontent.com/gusdslara/project-otg/main/scripts/atualizar-pc.sh | bash
```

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

Conferir em cada PC:
1. `journalctl --user -u otg-host -n 30`: "PC conectado ao intermediador." e nenhuma linha "Kanban:" com erro.
2. No console, o PC aparece com as conversas, e Ajustes mostra quem transcreve e quem interpreta os comandos.
3. No quadro, os repositórios do PC aparecem com a automação **desligada**. Ligue um repositório de teste e entregue um card pequeno antes de ligar os outros.
4. Mudar comando de testes ou de publicação pede a senha.

Os cards usam `~/dev/worktrees/otg-cards` (ou `kanban.worktrees` no `host.json`). `"kanban": false` desliga os cards nesse PC.

### Codex

`npm i -g @openai/codex` e `bash scripts/codex-ubuntu.sh`. O script libera o isolamento do Codex no AppArmor do Ubuntu 24.04 (só para o `bwrap`, com o perfil da Canonical) e faz o login.
Sem o isolamento, o Codex conversa e pede permissão, mas não trabalha sozinho em cards: a tela mostra o motivo. O OTG nunca liga o acesso total no lugar dele.

Só depois publique os apps Android e Wear OS novos. Os antigos leem os campos antigos, que continuam na resposta.

## 6. Voltar atrás

Relay e PCs voltam separados: relay antigo com PC novo e relay novo com PC antigo funcionam. **Nunca use `down -v` nem apague os volumes**: é onde ficam os cards.

**Relay.** O código antigo não conhece o banco; ele fica guardado para quando a v2 voltar.

```bash
cd "$ATUAL"
docker compose -p $P exec backup sh -c 'umask 077; pg_dump -Fc -f /backups/otg-volta.dump'
docker compose -p $P down                                    # sem -v
cp .env ~/otg-antes-v2-*/                                     # a senha do banco vai fazer falta na volta
```

Reponha em `$ATUAL/..` a cópia do passo 1 (mantenha `deploy/.env` e `deploy/backups`) e rode `docker compose -p $P up -d --build`. Os logins feitos na v2 terminam.
Um PC cuja credencial foi trocada pelo console durante a v2 tem o hash novo só no volume `state` (`hosts.json`): se ele não conectar, copie esse hash para `hosts` no `relay.json`.

**PC.** `systemctl --user stop otg-host`, `git checkout` da versão anotada, dependências, e iniciar. A versão antiga abre o banco usado pela v2. Reponha a cópia do banco só se houver problema: o que foi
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

## O que já foi testado

Em 24/12/2026, num computador local, com Docker 29.10, portas e nomes próprios, a partir destes arquivos:

- Construir e subir os três serviços do zero, migrations, login, card, imagem com miniatura e página do console.
- A primeira cópia vazia, a cópia feita à mão, a restauração num banco separado e num servidor novo, e o relay de pé sobre o banco restaurado.
- `down`, relay da `main` antiga no lugar com o mesmo `relay.json`, e de volta à v2 com o card intacto.
- PC antigo com relay novo, PC novo com relay antigo, e o mesmo banco do PC aberto pela versão antiga, pela nova e pela antiga de novo. Só conexão e inventário, sem conversa real.
- Falha do banco durante a cópia: o serviço avisa e tenta de novo em 5 minutos.

Na VPS, em 25/12/2026: os passos 1 a 4 e o passo 5 no casa-vps. A troca deixou o endereço fora por segundos e o PC, ainda na versão antiga, reconectou sozinho em 13 segundos.

Não foi testado: a volta atrás na VPS, um banco de PC com histórico grande, os apps antigos contra o relay novo e a sequência com `dropdb` dentro do compose.
