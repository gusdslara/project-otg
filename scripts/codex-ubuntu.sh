#!/usr/bin/env bash
# Deixa o Codex pronto para trabalhar sozinho em cards no Ubuntu 24.04: isolamento e login. Pode rodar de novo.
# O Ubuntu bloqueia o isolamento que o Codex usa (bubblewrap). O perfil abaixo, da própria Canonical, libera só esse
# programa; o bloqueio continua valendo para os outros. Pede a sua senha de administrador se for preciso.
set -euo pipefail
command -v codex >/dev/null || { echo 'Instale o Codex antes: npm i -g @openai/codex' >&2; exit 1; }
name=bwrap-userns-restrict
if [[ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" == 1 && ! -f /etc/apparmor.d/$name ]]; then
  sudo apt-get install -y bubblewrap apparmor-profiles apparmor-utils
  sudo install -m 0644 /usr/share/apparmor/extra-profiles/$name /etc/apparmor.d/$name
  sudo apparmor_parser -r /etc/apparmor.d/$name
fi
if bwrap --ro-bind / / --unshare-user --unshare-net true 2>/dev/null; then echo 'Isolamento: pronto.'
else echo 'Isolamento: ainda bloqueado. Em cards o Codex continua desligado; nas conversas ele pede permissão.' >&2; fi
codex login status 2>/dev/null || codex login --device-auth
