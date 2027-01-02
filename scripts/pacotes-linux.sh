#!/bin/sh
# Monta os pacotes .deb, .rpm e do Arch a partir do kit de cada processador. Precisa do kit já pronto (scripts/completo.ts) na mesma pasta.
#   sh scripts/pacotes-linux.sh <pasta com os kits e saída> x64 [arm64]
set -eu
umask 022
NFPM=2.49.2
NFPM_SUM=494554fc9105c0bcea5c5e8e6cb9b4ac155ff5b22f27501c9e9e8d8803ca1c15
cd "$(dirname -- "$0")/.."
[ "$#" -ge 2 ] || { echo 'Uso: sh scripts/pacotes-linux.sh <pasta> x64 [arm64]' >&2; exit 1; }
out=$(CDPATH='' cd -- "$1" && pwd); shift
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
curl -fsSL --proto '=https' -o "$work/nfpm.tar.gz" "https://github.com/goreleaser/nfpm/releases/download/v$NFPM/nfpm_${NFPM}_Linux_x86_64.tar.gz"
echo "$NFPM_SUM  $work/nfpm.tar.gz" | sha256sum -c - >/dev/null
tar -xzf "$work/nfpm.tar.gz" -C "$work" nfpm
OTG_VERSION=$(node scripts/versao.ts) OTG_WORK=$work OTG_REPO=$(sed -n 's/^REPO=//p' scripts/instalar.sh)
export OTG_VERSION OTG_WORK OTG_REPO
printf '%s\n' "$OTG_VERSION" >"$work/VERSAO"
for cpu in "$@"; do
  ln -f "$out/kit-$OTG_VERSION-linux-$cpu.tar.xz" "$work/kit.tar.xz" 2>/dev/null || cp "$out/kit-$OTG_VERSION-linux-$cpu.tar.xz" "$work/kit.tar.xz"
  case $cpu in x64) OTG_ARCH=amd64 ;; *) OTG_ARCH=$cpu ;; esac
  export OTG_ARCH
  "$work/nfpm" package -f deploy/pacotes/nfpm.yaml -p deb -t "$out/project-otg-$OTG_VERSION-linux-$cpu.deb"
  "$work/nfpm" package -f deploy/pacotes/nfpm.yaml -p rpm -t "$out/project-otg-$OTG_VERSION-linux-$cpu.rpm"
  "$work/nfpm" package -f deploy/pacotes/nfpm.yaml -p archlinux -t "$out/project-otg-$OTG_VERSION-linux-$cpu.pkg.tar.zst"
done
