#!/bin/sh
# Monta o instalador do Windows a partir da caixa. Roda no Linux, com o NSIS (apt install nsis).
#   sh scripts/windows.sh <pasta com a caixa e saída>
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd) out=$(CDPATH='' cd -- "$1" && pwd)
version=$(cd "$here" && node scripts/versao.ts) work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# O PowerShell do Windows só lê acentos num arquivo que começa com esta marca.
mkdir -p "$work/deploy/windows" "$work/webapp"; ln -s "$here/webapp/public" "$work/webapp/public"; cp "$here/LICENSE" "$work/"
{ printf '\357\273\277'; cat "$here/deploy/windows/otg.ps1"; } >"$work/deploy/windows/otg.ps1"
makensis -V2 -INPUTCHARSET UTF8 "-DRAIZ=$work" "-DVERSAO=${version%%-*}" "-DCAIXA=$out/caixa-$version-x64.tar.gz" "-DSAIDA=$out/project-otg-$version-windows-x64.exe" "$here/deploy/windows/otg.nsi"
echo "$out/project-otg-$version-windows-x64.exe"
