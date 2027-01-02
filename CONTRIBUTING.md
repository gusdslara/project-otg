# Como contribuir

Obrigado por querer ajudar. Achou uma falha de segurança? Não abra issue: siga o [SECURITY.md](SECURITY.md).

## Preparar

Precisa de Node.js 24 ou mais novo, [Bun](https://bun.sh) e git, em Linux ou macOS.

```bash
bun install && (cd webapp && bun install)
```

| Pasta | O que é |
| --- | --- |
| `src/` | o serviço das máquinas (host) e o painel (relay), em TypeScript que o Node roda direto |
| `shared/` | o contrato entre os dois lados, os textos traduzidos e as tabelas |
| `webapp/` | o console, em React |
| `android/` | os apps de celular e relógio, em Kotlin |
| `scripts/`, `deploy/` | instalador, atualização, ajudante com root e Docker |
| `test/` | os testes do servidor; os do console ficam ao lado do código e em `webapp/e2e` |

Para ver o console sem servidor nenhum: `cd webapp && bun run mock` em um terminal e `bun run dev` em outro. A senha de teste está em `webapp/e2e/helpers.ts`.

## Antes de mandar

```bash
bun run typecheck && OTG_TEST_LOOPBACK=1 bun run check      # servidor
cd webapp && bun run typecheck && bun run lint && bun run test && bun run test:contract
bun run build && bun run e2e                                # telas, com o Playwright
```

Durante o trabalho, rode só o que mudou (`bun run e2e -- chat.spec.ts`, `bun run test Lanes`, `node --test test/fila.test.ts`). A suíte inteira roda uma vez, no fim: `bun run e2e` já a divide em fatias ao mesmo tempo, uma para cada dois núcleos (`OTG_E2E_SHARDS` muda).

O Postgres dos testes vem embutido. Os testes nunca tocam na sua instalação: usam pasta pessoal, `systemctl`, `docker`, `sudo` e `ssh` falsos.

- **Toda mudança de comportamento vem com um teste que falha sem ela.**
- **Nenhum endereço de verdade.** Exemplos usam `exemplo.com`, IPs de `203.0.113.0/24` e máquinas como `vps-dev`, `vps-deploy`, `notebook` e `celular`. O teste `test/install/repositorio.test.ts` reprova o resto; um serviço público novo entra na lista dele.
- **Todo texto visível passa por `t()`** e tem tradução em `shared/i18n/{es,en,fr}`. A chave é a frase em português.
- **Rota ou campo novo começa em `shared/contract.ts`.** O outro lado pode ser uma versão mais antiga: trate o que falta.
- **Migration aplicada não se edita**: crie outra.
- Ícones do Lucide, sem emoji. Interface em português simples.

Commits em português, no formato `feat(area): o que muda para quem usa`. Um assunto por pull request.

## Publicar uma versão

Para quem mantém o projeto:

```bash
node scripts/versao.ts 1.2.3      # grava em package.json, no instalador e no app Android
git commit -am 'chore: versão 1.2.3' && git tag v1.2.3 && git push --follow-tags
```

Antes, escreva em [CHANGELOG.md](CHANGELOG.md) o que muda para quem usa e o que é preciso fazer ao atualizar.

O GitHub confere, monta o pacote, as somas e o instalador com a soma do pacote escrita nele, e deixa a versão como **rascunho**. Revise e publique: é dela que o instalador baixa, e ele não funciona para uma versão que ainda não foi publicada.

Nunca troque um arquivo de uma versão publicada: os painéis que já a instalaram recusam o pacote com outra soma. Publique uma versão nova. Deixe ligada, nas configurações do repositório, a opção de **releases imutáveis**, que impede a troca.

Os instaladores de cada sistema saem junto. `.github/workflows/instaladores.yml` monta cada um, instala no sistema dele (Debian, Ubuntu, Fedora, Arch, Windows e macOS), cria a primeira conta e só então a versão os leva. Para provar um em casa, com Docker: `sh test/pacotes/prova.sh <pasta com os pacotes> debian`.

O app do servidor para Android não sai por aí, porque a chave de assinatura não fica no GitHub. Com ela na máquina, e a versão ainda em rascunho, um comando pega a caixa que o GitHub montou e provou, compila, assina, confere e anexa o APK, com a soma dele em `SHA256SUMS`:

```bash
bash scripts/apk-servidor.sh <número da execução da release> <pasta de saída> --anexar
```

Para compilar o seu, sem a chave do projeto (sai com uma de teste), monte a caixa num computador ARM e o app:

```bash
sh scripts/caixa.sh <pasta com o .deb de arm64> arm64
bash android/servidor.sh <a mesma pasta> arm64
```

## Licença

O que você envia entra sob a [AGPL-3.0](LICENSE), a licença do projeto.
