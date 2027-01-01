#!/bin/sh
# Instala um pacote num contêiner limpo da distribuição dele e confere que o OTG liga e a primeira conta entra. Precisa de Docker.
#   sh test/pacotes/prova.sh <pasta com os pacotes> debian|ubuntu|fedora|arch [x64|arm64]
# As dependências vêm da distribuição; o OTG, depois disso, é preparado sem rede nenhuma.
set -eu
folder=$(CDPATH='' cd -- "$1" && pwd) here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
cpu=${3:-x64}
case $2 in
  debian) image=debian:13 file=$(ls "$folder"/*-linux-"$cpu".deb) add='apt-get update -q >/dev/null && apt-get install -y -q' ;;
  ubuntu) image=ubuntu:24.04 file=$(ls "$folder"/*-linux-"$cpu".deb) add='apt-get update -q >/dev/null && apt-get install -y -q' ;;
  fedora) image=fedora:latest file=$(ls "$folder"/*-linux-"$cpu".rpm) add='dnf install -y -q' ;;
  arch) image=archlinux:latest file=$(ls "$folder"/*-linux-"$cpu".pkg.tar.zst) add='pacman -Sy --noconfirm >/dev/null && pacman -U --noconfirm' ;;
  *) echo 'Diga debian, ubuntu, fedora ou arch.' >&2; exit 1 ;;
esac
box=otg-prova-$2-$$
trap 'docker rm -f "$box" >/dev/null 2>&1 || :' EXIT
docker run -d --init --name "$box" "$image" sleep 1800 >/dev/null
docker cp -q "$file" "$box:/tmp/"
docker cp -q "$here/dentro.sh" "$box:/tmp/dentro.sh"
docker exec "$box" chmod 644 "/tmp/$(basename "$file")" /tmp/dentro.sh
docker exec "$box" sh -c "$add '/tmp/$(basename "$file")'" >"/tmp/$box.log" 2>&1 || { tail -n 20 "/tmp/$box.log" >&2; exit 1; }
rm -f "/tmp/$box.log"
docker exec "$box" useradd -m -s /bin/bash ana
# Root é recusado com uma frase, antes de qualquer mudança.
if docker exec "$box" otg >/dev/null 2>&1; then echo 'aceitou root' >&2; exit 1; fi
docker network disconnect bridge "$box"
docker exec -u ana -w /home/ana "$box" sh /tmp/dentro.sh otg iniciar --yes
echo "Passou: $image"
