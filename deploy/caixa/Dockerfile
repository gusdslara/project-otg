# A "caixa": um Debian pequeno com o pacote .deb do OTG, para onde não há Linux. O app do servidor para Android a abre com o proot, e o
# instalador do Windows, com o WSL. Ninguém roda este contêiner: dele só sai o sistema de arquivos (scripts/caixa.sh).
FROM debian:13-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
COPY *.deb /tmp/otg.deb
RUN apt-get update -q && apt-get install -y -q --no-install-recommends /tmp/otg.deb tmux openssh-client less nano bash-completion unzip locales \
 && sed -i 's/^# \(pt_BR\|en_US\).UTF-8/\1.UTF-8/' /etc/locale.gen && locale-gen >/dev/null \
 && useradd --create-home --uid 1000 --shell /bin/bash otg \
 && rm -rf /tmp/* /var/lib/apt/lists/* /var/cache/apt/* /usr/share/man/* /var/log/* \
 && find /usr/share/doc -type f ! -name copyright -delete
ENV LANG=C.UTF-8
COPY otg-caixa /usr/local/bin/otg-caixa
COPY wsl.conf /etc/wsl.conf
