#!/bin/sh
# Monta o que uma release publica: project-otg-<versão>.tar.gz, SHA256SUMS e o instalar.sh com a soma do pacote escrita nele.
#   sh scripts/pacote.sh [pasta de saída] [--sujo]      --sujo leva a pasta como está, só para testar
# A mesma versão do código dá sempre o mesmo arquivo. Precisa do tar do GNU e do Node 24 ou mais novo.
set -eu
umask 022
here=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
out=${1:-$here/dist}
cd "$here"
if [ "${2-}" != --sujo ] && [ -n "$(git status --porcelain --untracked-files=no)" ]; then echo 'Há arquivos mudados sem commit. O pacote sai de um commit limpo.' >&2; exit 1; fi
version=$(node scripts/versao.ts)
name=project-otg-$version
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out" "$work/$name"
out=$(CDPATH='' cd -- "$out" && pwd)
# Só o que está no git: nada do que sobrou na pasta entra. Os apps Android e os testes ficam de fora.
SUJO=0; [ "${2-}" != --sujo ] || SUJO=1
if [ "${2-}" = --sujo ]; then set -- -co --exclude-standard; else set --; fi
git ls-files -z "$@" -- package.json bun.lock LICENSE THIRD-PARTY-NOTICES.md README.md SECURITY.md docs/instalacao.md docs/uso.md docs/kanban.md docs/implantacao-v2.md src shared web scripts deploy webapp ':!webapp/e2e' ':!webapp/**/*.test.ts' ':!webapp/**/*.test.tsx' >"$work/lista"
tar --null --ignore-failed-read -T "$work/lista" -cf - | tar -xf - -C "$work/$name"
printf '%s\n' "$version" >"$work/$name/VERSAO"
# O console pronto vai junto, para quem põe o painel na própria máquina, sem Docker nem Bun.
if [ -f webapp/dist/index.html ]; then mkdir -p "$work/$name/webapp"; cp -R webapp/dist "$work/$name/webapp/dist"
elif [ "${SUJO:-0}" = 0 ]; then echo 'Falta o console compilado: cd webapp && bun install --frozen-lockfile && bun run build' >&2; exit 1; fi
when=$(git log -1 --format=%ct)
tar --sort=name --mtime="@$when" --owner=0 --group=0 --numeric-owner -C "$work" -cf - "$name" | gzip -n -9 >"$out/$name.tar.gz"
(cd "$out" && sha256sum "$name.tar.gz" >SHA256SUMS)
# O instalador publicado leva a soma escrita nele. O que está dentro do pacote não tem como: ela muda com o que há dentro.
sed "s/^PACKAGE_SUM=.*/PACKAGE_SUM='$(cut -d ' ' -f 1 "$out/SHA256SUMS")'/" scripts/instalar.sh >"$out/instalar.sh"
echo "$out/$name.tar.gz"
