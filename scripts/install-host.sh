#!/bin/sh
# O instalador antigo clonava o repositório inteiro. O de agora confere a soma do que baixa e pede o código na tela.
cat >&2 <<'FIM'
Este endereço mudou. No painel, abra Máquinas, Adicionar máquina, e use o comando que aparece lá:
  curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host vps-dev
Troque otg.exemplo.com pelo endereço do seu painel. Nada foi instalado.
FIM
exit 1
