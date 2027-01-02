# Instalar em um computador só

Painel, banco e máquina no mesmo computador. Não precisa de domínio, de Docker nem de clonar o projeto, e **só este computador abre o painel**, em `http://localhost:8787`. Para juntar várias máquinas ou abrir de fora, use o [painel com domínio](instalacao.md).

Os arquivos ficam na [página de versões](https://github.com/gusdslara/project-otg/releases/latest), com as somas em `SHA256SUMS`. Cada um já traz o OTG, o Node.js e o Postgres; as IAs se instalam depois, com a sua conta de cada uma.

| Sistema | O que baixar |
| --- | --- |
| Linux, qualquer um | [o comando de uma linha](#uma-linha-linux-macos-e-termux) |
| Debian, Ubuntu, Mint | `project-otg-<versão>-linux-x64.deb` (ou `arm64`) |
| Fedora, RHEL, openSUSE | `project-otg-<versão>-linux-x64.rpm` (ou `arm64`) |
| Arch, Manjaro | `project-otg-<versão>-linux-x64.pkg.tar.zst` (ou `arm64`) |
| Windows 10 e 11, 64 bits | `project-otg-<versão>-windows-x64.exe` |
| macOS | `project-otg-<versão>-macos-arm64.pkg` (Apple) ou `macos-x64.pkg` (Intel) |
| Android | [Termux](#android), pelo comando de uma linha, ou `project-otg-<versão>-android-servidor-arm64.apk` (experimental) |
| iPhone e iPad | [não rodam o servidor, mas abrem o painel](#iphone-e-ipad) |

Conte com 2 GB de memória livre e 3 GB de disco.

## Uma linha: Linux, macOS e Termux

```bash
curl -fsSL https://github.com/gusdslara/project-otg/releases/latest/download/instalar.sh | sh -s -- --local
```

Ele mostra o que vai fazer e pergunta antes. Não usa root. No fim, os **primeiros passos** seguem no próprio terminal: a sua conta, as IAs, o GitHub e um projeto. Os mesmos passos estão no painel, e dá para pular qualquer um.

## Linux, com pacote

```bash
sudo apt install ./project-otg-*-linux-x64.deb          # Debian e Ubuntu
sudo dnf install ./project-otg-*-linux-x64.rpm          # Fedora
sudo pacman -U ./project-otg-*-linux-x64.pkg.tar.zst    # Arch
otg
```

O pacote só traz os arquivos. Quem prepara o OTG é o comando `otg`, rodado **com o seu usuário**, nunca como root: cada pessoa do computador tem o dela. Também aparece no menu de aplicativos.

## Windows

O servidor precisa de Linux, e no Windows ele roda numa caixa própria do **WSL 2**, separada de qualquer distribuição que você já tenha. Abra o `.exe` e siga. Se o WSL não estiver instalado, o Windows pede permissão para instalá-lo e para reiniciar; depois, abra **Project OTG** no menu Iniciar.

**O aviso que aparece.** O instalador ainda não é assinado com um certificado, então o SmartScreen mostra "O Windows protegeu o computador". Confira a soma do arquivo antes e, se ela bater, clique em **Mais informações** e **Executar assim mesmo**:

```powershell
Get-FileHash .\project-otg-<versão>-windows-x64.exe      # compare com a linha dele em SHA256SUMS
```

O OTG abre junto com o Windows. No menu Iniciar há também **Terminal**, que entra na caixa, e **Desligar**. Os seus projetos ficam dentro dela, em `/home/otg`; no Explorador, em `\\wsl.localhost\ProjectOTG`. Se a caixa não for criada, a virtualização está desligada na BIOS.

## macOS

Abra o `.pkg` e depois **Project OTG**, em Aplicativos, ou rode `otg` no terminal.

**O aviso que aparece.** O pacote não é assinado nem autenticado pela Apple, então o macOS recusa abri-lo no primeiro clique. Confira a soma com `shasum -a 256` e, se ela bater, vá em **Ajustes do Sistema**, **Privacidade e Segurança**, e escolha **Abrir mesmo assim**. O comando de uma linha não passa por esse aviso.

No macOS o OTG não liga sozinho com o computador: abra **Project OTG** outra vez.

## Android

**Com o Termux**, da F-Droid: abra-o e rode `pkg install -y curl` e o comando de uma linha. Para não ser parado pelo sistema, tire o Termux da economia de bateria e use `termux-wake-lock`.

**O app do servidor** (`project-otg-<versão>-android-servidor-arm64.apk`) traz tudo dentro dele, com o painel, e liga com um botão. É outro aplicativo, separado do app do OTG, para celulares de 64 bits com Android 11 ou mais novo. Baixe da página de versões, confira a soma e abra: o Android pede para permitir a instalação, porque ele não vem da Play Store. **É experimental:** foi provado só no emulador, não em aparelhos de verdade. Para atualizar, instale a versão nova por cima, pelo mesmo caminho: ao abrir, o app pergunta se troca o servidor, e os dados ficam. Para compilar o seu, veja [CONTRIBUTING.md](../CONTRIBUTING.md#publicar-uma-versão).

Num celular o Android pode encerrar programas em segundo plano, mesmo com a notificação fixa. Serve para testar e para tarefas leves; para deixar a IA trabalhando, prefira um computador ou um servidor.

## iPhone e iPad

O iOS não deixa um aplicativo manter um servidor rodando nem executar os programas das IAs, e por isso **não existe servidor para iPhone ou iPad**. O que dá para fazer é abrir nele um [painel com domínio](instalacao.md) e instalá-lo na tela de início: no Safari, **Compartilhar**, **Adicionar à Tela de Início**. Ele abre em tela cheia, como um aplicativo.

## Atualizar

Quando sai uma versão, a Home avisa e mostra o que mudou. **Nada é trocado sem você pedir.** Ao aceitar, o OTG guarda uma cópia do banco e da configuração, troca a versão e confere. Se a nova não ligar, a de agora volta sozinha, com o banco de antes.

Pelo terminal: `bash ~/.local/share/otg/atual/scripts/atualizar-pc.sh`, e `--voltar` para desfazer. Nos pacotes do Linux e do macOS também dá para instalar o pacote novo e rodar `otg atualizar`. No Windows, a atualização pela Home vale para o que está dentro da caixa; instalar um `.exe` novo por cima não mexe nos seus dados.

Para o OTG não perguntar ao GitHub se há versão nova, ponha `"versions": false` em `~/.local/share/project-otg/painel/relay.json` e reinicie.

## Comandos

| | |
| --- | --- |
| `otg` | os primeiros passos e, depois de vistos, abre o painel |
| `otg guia` | os primeiros passos de novo |
| `otg abrir` | abre o painel; sem conta ainda, com o código para criá-la |
| `otg doctor` | diz o que está errado e como consertar |
| `otg versao` | a versão em uso |

## Desinstalar

No Windows, por **Aplicativos instalados**: ele avisa que apaga também o que está dentro da caixa. No Linux e no macOS, [pare o serviço e apague as pastas](instalacao.md#desinstalar); se veio de um pacote, remova-o também (`apt remove project-otg`, `dnf remove project-otg`, `pacman -R project-otg`; no macOS, `sudo rm -rf /usr/local/bin/otg /usr/local/lib/project-otg "/Applications/Project OTG.command"`). O banco do painel e as conversas ficam em `~/.local/share/project-otg`, e a configuração em `~/.config/project-otg`: apague só se não quiser mais nada.
