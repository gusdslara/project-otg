# Project OTG

Um painel seu para acompanhar e comandar, do computador ou do celular, os agentes de código (**Claude Code, Codex e Google Antigravity**) que rodam nas suas máquinas: VPS, PC, notebook e até um celular com Termux.

- **Home**: o que está rodando, o que espera uma resposta sua e o estado de cada máquina.
- **Sessões**: começar, acompanhar ao vivo, responder perguntas e aprovar permissões de qualquer agente, em qualquer projeto.
- **Kanban**: cada conversa ou tarefa em um card, com testes, imagens e revisão por outra IA.
- **Máquinas**: medidas, serviços, contêineres, sites, ferramentas, segurança e terminal.
- **Pessoas**: contas com papel e alcance por máquina, projeto e pasta, segundo fator e registro do que cada um fez.
- **Apps** para Android e Wear OS, com voz. O console está em português, espanhol, inglês e francês.

O agente roda na sua máquina, com os arquivos e as contas dela, e continua se o celular desligar. O painel só encaminha.

## Como as peças se ligam

```mermaid
flowchart LR
    N[Navegador e apps] <-->|HTTPS| P[Painel no seu servidor]
    M1[OTG na vps-dev] -->|HTTPS de saída| P
    M2[OTG no notebook] -->|HTTPS de saída| P
    M1 --- A1[Claude Code, Codex, Antigravity]
    M2 --- A2[Claude Code, Codex, Antigravity]
```

O **painel** é um serviço em Docker, com Postgres, num servidor com um domínio. Em cada **máquina** roda um serviço do seu usuário que abre uma conexão de saída até ele: nenhuma porta precisa ser aberta em casa.

## Instalar

**Num computador só**, sem domínio nem Docker: baixe o instalador do seu sistema na [página de versões](https://github.com/gusdslara/project-otg/releases/latest) ou, no Linux, no macOS e no Termux, rode:

```bash
curl -fsSL https://github.com/gusdslara/project-otg/releases/latest/download/instalar.sh | sh -s -- --local
```

O que cada sistema pede, e os avisos que aparecem, está em **[docs/instalar-em-um-computador.md](docs/instalar-em-um-computador.md)**.

**Com um servidor e um domínio**, para juntar várias máquinas e abrir de qualquer lugar: o passo a passo completo, do servidor vazio à primeira sessão, está em **[docs/instalacao.md](docs/instalacao.md)**. Em resumo:

1. **O painel**, no servidor para onde `otg.exemplo.com` aponta, com Docker instalado:

   ```bash
   curl -fsSLO https://github.com/gusdslara/project-otg/releases/latest/download/instalar.sh
   sh instalar.sh --setup-relay otg.exemplo.com
   ```

   Ele pergunta organização, nome, usuário ou e-mail e senha de quem administra. Não existe senha padrão.

2. **Cada máquina**: no painel, **Máquinas**, **Adicionar máquina**. A tela monta o comando de cada tipo (VPS, PC ou notebook, celular com Termux) e mostra, separado, o código que o instalador pede. Também instala por ssh, a partir de uma máquina que já está no painel.

   ```bash
   curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host vps-dev
   ```

O instalador confere a soma do OTG e do Node.js que baixa ([o que isso garante](SECURITY.md#o-que-a-soma-garante); os agentes, se você pedir, vêm do instalador de cada fabricante, por HTTPS e sem soma conferida por nós), mostra o que vai fazer antes de mudar qualquer coisa, não precisa de root e termina com `otg doctor`, que diz o que faltou e como consertar.

| | Linux com systemd | Linux sem systemd | Termux | macOS |
| --- | --- | --- | --- | --- |
| Sessões, arquivos, git e terminal | sim | sim | sim | sim |
| Início sozinho | serviço do usuário | pelo início do sistema | termux-services ou Termux:Boot | manual |
| Serviços e contêineres | sim | contêineres | não | não |
| Área de trabalho remota | sim | sim | não | não |

## Atualizar e voltar

```bash
curl -fsSL https://otg.exemplo.com/instalar.sh | sh                # a versão do seu painel
bash ~/.local/share/otg/atual/scripts/atualizar-pc.sh              # a última versão publicada
bash ~/.local/share/otg/atual/scripts/atualizar-pc.sh --voltar     # desfaz
```

Copia o banco e a configuração antes de trocar a versão. Se a nova não se conectar, volta sozinho, com o banco de antes. Pelo painel, o mesmo botão está na aba **Ajustes** da máquina. Detalhes em [docs/instalacao.md](docs/instalacao.md#atualizar-e-voltar).

## Segurança

**Quem entra no painel e pode usar sessões comanda agentes que rodam com o usuário de cada máquina.** Leia [SECURITY.md](SECURITY.md) antes de pôr o painel na internet e antes de instalar num servidor de produção: lá também está como relatar uma falha.

## Mais documentação

- [Instalação, atualização e conserto](docs/instalacao.md)
- [Uso: situações, permissões, terminal, voz, rede local, GitHub e GitLab](docs/uso.md)
- [Kanban](docs/kanban.md)
- [Um pedido, vários agentes, em mais de uma máquina](docs/equipe.md)
- [Continuidade: o que volta sozinho depois de uma queda ou de um reinício](docs/continuidade.md)
- [Nuvem: ligar, parar e reiniciar as máquinas pelo provedor](docs/nuvem.md)
- [Desligar sozinha quando ociosa ou em um horário, e ligar quando precisar](docs/parada-inteligente.md)
- [Servidores de desenvolvimento e endereços com DNS](docs/servidores-de-dev.md)
- [Atualizar um painel que já está no ar, e voltar](docs/implantacao-v2.md)
- [O que mudou em cada versão](CHANGELOG.md)
- [Como contribuir](CONTRIBUTING.md)

## Licença

[AGPL-3.0](LICENSE). O que veio de outros autores está em [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). As marcas dos agentes e das tecnologias são dos donos delas e aparecem só para dizer qual produto é.
