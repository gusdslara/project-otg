#!/bin/sh
# Monta a caixa (deploy/caixa) a partir do .deb: caixa-<versão>-<x64|arm64>.tar.gz. Precisa de Docker no mesmo processador.
#   sh scripts/caixa.sh <pasta com o .deb e saída> x64|arm64
set -eu
umask 022
here=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd) out=$(CDPATH='' cd -- "$1" && pwd)
version=$(cd "$here" && node scripts/versao.ts) cpu=$2
case $cpu in x64) platform=linux/amd64 ;; arm64) platform=linux/arm64 ;; *) echo 'Diga x64 ou arm64.' >&2; exit 1 ;; esac
work=$(mktemp -d) box=otg-caixa-$$
trap 'docker rm -f "$box" >/dev/null 2>&1 || :; docker rmi "$box" >/dev/null 2>&1 || :; rm -rf "$work"' EXIT
cp "$here"/deploy/caixa/* "$work/"
cp "$out/project-otg-$version-linux-$cpu.deb" "$work/"
docker build -q --platform "$platform" -t "$box" "$work" >/dev/null
docker create --name "$box" "$box" >/dev/null
# O que o Docker deixa em dev/ e em etc/hosts e etc/resolv.conf são arquivos vazios: quem abre a caixa põe os de verdade no lugar.
docker export "$box" >"$work/caixa.tar"
gzip -n -6 <"$work/caixa.tar" >"$out/caixa-$version-$cpu.tar.gz.novo"
mv "$out/caixa-$version-$cpu.tar.gz.novo" "$out/caixa-$version-$cpu.tar.gz"
echo "$out/caixa-$version-$cpu.tar.gz"
