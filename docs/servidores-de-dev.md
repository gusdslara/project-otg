# Servidores de dev com endereço, e os nomes no DNS

O OTG liga o servidor de desenvolvimento de um projeto e dá a ele um endereço fixo, com https, que abre no celular, no computador e para quem você mandar um link. Você liga pelo botão, ele liga sozinho com a conversa, ou a IA liga o do card dela. Os exemplos usam uma máquina chamada `vps-dev`, o domínio `exemplo.com` e o IP `203.0.113.10`: troque pelos seus.

1. [Ligar e parar](#1-ligar-e-parar)
2. [Dar endereço aos servidores de uma máquina](#2-dar-endereço-aos-servidores-de-uma-máquina)
3. [Quem pode abrir](#3-quem-pode-abrir)
4. [Vite, Next e os outros](#4-vite-next-e-os-outros)
5. [Endereço de produção e o caderno de nomes](#5-endereço-de-produção-e-o-caderno-de-nomes)
6. [O que a IA pode](#6-o-que-a-ia-pode)
7. [Pelo terminal](#7-pelo-terminal)
8. [Quando algo não funciona](#8-quando-algo-não-funciona)
9. [O que ainda não foi provado](#9-o-que-ainda-não-foi-provado)

## 1. Ligar e parar

Abra o projeto e vá em **Serviços**. O OTG mostra o comando que achou antes de ligar: o script `dev` do `package.json`, ou um serviço de dev em um arquivo do Compose que use a variável `PORT`. Se não achar, informe o comando. Mudar o comando pede a senha, porque ele roda na máquina como você.

O OTG reserva para o servidor uma porta entre 24000 e 24999, que não muda, e pede que ele escute só dentro da máquina (`127.0.0.1`), pela variável `HOST`. Ele aparece como **Ligado** quando a porta é dele e a página responde, e isso continua sendo conferido enquanto ele fica ligado.

Se o programa abrir essa porta para a rede toda, o OTG o para e diz por quê: por ela qualquer um entraria sem passar pelo painel. Duas coisas ele não confere:

- outras portas que o programa abra por conta própria, como a de um depurador ou de um banco;
- no Android (Termux), de quem é a porta: o sistema não conta.

| Quando liga | O que acontece |
| --- | --- |
| **Pelo botão** | Liga e para quando alguém pede. É o padrão. |
| **Com a sessão do projeto** | Liga quando uma conversa do projeto trabalha, e para depois de 30 minutos sem conversa e sem visita. |
| **Sempre** | Volta sempre que a máquina liga. Não impede a máquina de parar. |

- Quem para pelo painel não é religado.
- Tirar o projeto do painel para o servidor dele e libera o endereço. Se a pasta só sumiu por um tempo, como um disco desmontado, ele para e volta com ela.
- O servidor não cai quando o OTG reinicia ou atualiza. Depois de um reinício da máquina, os que devem voltar sobem um de cada vez, no mesmo endereço.
- Cabem até 3 ligados por máquina; 2 com menos de 6 GB de memória e 1 com menos de 3 GB. Com pouca memória livre, o OTG recusa mais um e diz por quê. Os que voltam sozinhos esperam e tentam de novo a cada minuto.
- Ele recebe um ambiente limpo: as chaves do OTG não passam para o projeto. O `.env` do projeto continua sendo lido pelo projeto.
- Se cair 5 vezes em 10 minutos, o OTG para de tentar, mostra a última linha útil do log e avisa.
- Se o systemd não responder, o OTG não dá nenhum servidor por parado nem abre outro no lugar: avisa e tenta de novo.

## 2. Dar endereço aos servidores de uma máquina

Sem endereço, tudo acima funciona, e a página abre só dentro da máquina. Para ganhar endereço, a máquina precisa de um IP público, das portas 80 e 443 abertas e de um domínio. Faça uma vez por máquina, na aba **Rede**, em **Nomes no DNS**:

1. **Preparar endereços de dev**, o DNS. Escolha o domínio e o prefixo, como `dev`. O OTG mostra o registro antes de criar: `*.dev.exemplo.com` para o IP da máquina. Se a Hostinger não aceitar o asterisco, cada projeto ganha o próprio registro.
2. **Preparar a máquina**, o servidor web. Com o Caddy instalado no sistema e o ajudante do OTG, o OTG escreve um bloco, confere e recarrega. Se o Caddy recusar, nada muda. Um bloco global seu não é alterado: o OTG mostra a linha que falta nele. A versão anterior do arquivo fica ao lado, em `Caddyfile.otg-antes`.

> **Você já usa `on_demand` em outro site deste Caddy?** O OTG não escreve nada e avisa. A pergunta que aprova certificados (`ask`) é uma só para o Caddy inteiro, e a do OTG recusaria os nomes desse site. Dê a ele um certificado comum, ou escreva você o bloco global, com um `ask` que aprove os dois.

Com o Caddy em contêiner, Nginx, Traefik ou sem ajudante, o OTG mostra o trecho para colar e depois confere se funcionou.

> **Use um domínio só para desenvolvimento, se puder.** Uma página em teste no mesmo domínio da produção pode ler e gravar cookies dela.

Daí em diante, cada servidor tem o seu: o projeto Loja abre em `https://loja.dev.exemplo.com`. O certificado sai na primeira visita, só para nomes de servidores cadastrados e até 20 nomes novos por semana.

Uma API que a página chama no mesmo endereço pode ser outro servidor do projeto com o caminho `/api`, em **Comando e ajustes**.

## 3. Quem pode abrir

| Opção | Quem entra |
| --- | --- |
| **Quem entra no OTG** (padrão) | Só quem tem acesso ao projeto. Quem perde o acesso perde a página em segundos. |
| **Quem tem o link** | Sem conta, por 1 a 24 horas. O link aparece uma vez; criar outro, ou mudar esta opção, encerra o anterior. |
| **Qualquer pessoa** | Sem conta e sem prazo. Pede confirmação e deixa um selo à vista. |

Uma conexão já aberta, como a da recarga automática, não passa de novo pela porta de entrada. Por isso o OTG reabre o servidor quando:

- alguém que esteve nele perde o acesso;
- você fecha o acesso para menos gente, troca o link, ou o prazo do link vence.

Quem continua com acesso vê a página recarregar. Se a máquina não receber o aviso de que alguém perdeu o acesso, as páginas param em até uma hora, mas uma conexão que já estava aberta dura até o servidor reiniciar. Para garantir, reinicie-o.

Um servidor de dev mostra erros por inteiro e pode entregar arquivos do projeto. Abra para fora só pelo tempo necessário.

## 4. Vite, Next e os outros

| Projeto | O que fazer |
| --- | --- |
| **Vite** | Nada. O OTG informa o endereço ao Vite por uma variável, sem mexer no projeto. A página recarrega sozinha. |
| **Next** | A página abre, mas o Next não a atualiza sozinho por um endereço que não conhece. O painel mostra a linha para o `next.config`, ou use **Apresentar como localhost**, que não mexe no projeto. |
| **Astro, Nuxt, Angular** | O OTG acha o comando e passa a porta. Se o programa recusar o endereço, use **Apresentar como localhost**. |
| **Compose** | O serviço precisa publicar a porta com `${PORT}` e só dentro da máquina, como em `"127.0.0.1:${PORT}:3000"`. Sem o `127.0.0.1`, o Docker a abre para a rede, e o OTG não usa o serviço. |
| **Outro** | Informe o comando. O programa lê a porta da variável `PORT`; se não ler, escreva `{port}` no lugar dela. |

A linha do Next, no objeto de configuração:

```js
allowedDevOrigins: ['loja.dev.exemplo.com'],
```

## 5. Endereço de produção e o caderno de nomes

**Criar endereço** separa os dois casos:

- **Dev:** liga um servidor de desenvolvimento em um endereço da máquina. Não cria registro, se ela já tem o asterisco.
- **Produção:** cria um registro no DNS que aponta para a máquina que você escolher. O que responde nele é a publicação do projeto. Só um administrador cria.

Antes de gravar, o painel mostra o nome, o tipo, o IP e a máquina de destino. Por ali só nasce nome livre, sem registro de nenhum tipo.

O **caderno de nomes**, na aba Rede, anota o que foi criado por ali, por quem e quando. O resto do domínio aparece só para ler. Se alguém mudar por fora um valor que o OTG escreveu, ele mostra os dois e não mexe mais naquele registro. Apagar pede que você digite o nome.

Se o IP da máquina mudar, o painel oferece **Mudar os nomes**. Só mudam os do caderno que continuam como o OTG escreveu. Dá para deixar isso automático, por máquina.

Apagar o registro `*.dev.exemplo.com` desfaz a preparação: a máquina fica sem endereço de dev até alguém preparar de novo.

Quem não administra, mas pode mudar os ajustes de uma máquina, cria endereços só no domínio dos próprios projetos e só para o IP que um administrador já confirmou. O IP é confirmado quando um administrador cria o primeiro endereço da máquina, ou a vincula ao provedor. As credenciais do DNS, a Cloudflare e o webhook são só de administradores. Trocar o endereço do webhook apaga o segredo dele: digite os dois juntos.

Um aparelho pareado por código não mexe no DNS. Entre com a senha do console.

O caderno precisa do Postgres do painel e da conta da Hostinger conectada em uma máquina, **Ajustes**, parte **Provedor**, como em [Ligar e parar a máquina pelo provedor](nuvem.md). A chave fica só no painel. Se a máquina ainda guarda uma chave de uma versão antiga, a aba Rede mostra **Apagar a chave antiga desta máquina**: use, porque as IAs que rodam nela alcançam esse arquivo.

## 6. O que a IA pode

Em um card, a IA liga, para, reinicia e lê o log do servidor da própria pasta. Ela não muda o comando, a política nem quem pode abrir. O servidor do card sai com ele.

A IA também pode pedir um endereço. Ela dá só o começo do nome e o motivo: domínio, tipo, IP e máquina são do OTG. Em cada projeto, **Endereço pela IA** diz o que acontece:

| Opção | O que acontece |
| --- | --- |
| **Nunca** | A IA segue sem endereço. |
| **Pedir** (padrão) | O card para em **Precisa de você**, com o registro que seria criado e, à parte, o que a IA escreveu. Um administrador aprova com a senha, ou o card segue sem o endereço. |
| **Automático** | Ela cria sozinha, só nome novo e livre, só para a máquina do projeto: até 3 por card e 10 por dia. |

Escolher **Automático** pede a senha na hora, mesmo que você já a tenha digitado há pouco.

Quem diz o nome do projeto é a máquina dele. Se ele mudar, o automático volta a esperar uma aprovação, com o nome novo à vista. Um limite do provedor não conta como recusa: a IA é avisada de quanto esperar.

Em um card, a IA nunca muda nem apaga um registro.

### Em uma conversa

Com a conta da Hostinger conectada ao painel, a IA de qualquer conversa de um administrador cuida dos domínios, com qualquer agente e em qualquer máquina, também nas que não têm nada da Hostinger instalado. Basta pedir, como em “publique este projeto em loja.exemplo.com”, ou “que domínios eu tenho?”. A chave não sai do painel.

| O que ela faz | O que acontece |
| --- | --- |
| Ver os domínios, os registros e o IP de cada máquina | Na hora. |
| Apontar um nome **livre** para uma máquina do painel | Na hora. Até 40 por dia; depois, ela pergunta. |
| A primeira vez de uma máquina cujo IP ninguém confirmou | Ela mostra o IP e espera a sua palavra, uma vez só. |
| Trocar um nome que **já está no ar**, o domínio em si, um nome de e-mail, um asterisco ou um destino fora do painel | Ela mostra o que sai e o que entra, e espera a sua palavra. |
| Apagar um endereço que o OTG criou | Ela espera a sua palavra. |
| Mexer em MX, TXT ou NS, apagar o que o OTG não criou, comprar ou renovar | Nunca. |

A sua palavra é uma mensagem sua, ou a resposta a uma pergunta, **depois** de ela mostrar a mudança: repetir o pedido sozinha não adianta. Se o DNS mudar nesse meio-tempo, ela mostra de novo. Tudo fica no caderno e na auditoria, com o seu nome.

Um aparelho que entrou por código não mexe nos domínios: entre com a senha.

## 7. Pelo terminal

Na pasta do projeto:

```sh
otg dev up        # liga e espera abrir
otg dev status    # os servidores do projeto e os endereços
otg dev logs      # o fim do log
otg dev down      # para
```

`--nome api` escolhe outro servidor do projeto e `--linhas 300` mostra mais do log. O comando, a política e quem pode abrir mudam só pelo painel.

## 8. Quando algo não funciona

| O que aparece | O que fazer |
| --- | --- |
| **O programa abriu a porta X, e não a Y** | Ponha `{port}` no comando, ou faça o projeto ler `PORT`. |
| **A porta está ocupada por outro programa** | O OTG não para o que não abriu. Pare o outro programa e ligue de novo. |
| **O programa abriu a porta para a rede toda** | Faça-o escutar em `127.0.0.1`, como em `--host 127.0.0.1`. No Compose, escreva `"127.0.0.1:${PORT}:3000"`. |
| **O systemd não respondeu** | O OTG tenta de novo sozinho. Se continuar, veja `systemctl --user status` na máquina. |
| **As linhas que marcam o bloco do OTG no Caddyfile foram mudadas** | Tire à mão o que está entre "início" e "fim", com as duas marcas, e prepare de novo. |
| **O IP desta máquina ainda não foi confirmado** | Um administrador cria o primeiro endereço dela, na aba Rede. |
| **O programa terminou** | O fim do log está em **Ver o log**. |
| **Os endereços desta máquina ainda não respondem** | Confira as portas 80 e 443, e se `*.dev.exemplo.com` aponta para a máquina. |
| **O IP da máquina foi dito por ela mesma** | Vincule a máquina ao provedor, ou confira o IP antes de criar. |
| **O nome está desativado no painel da Hostinger** | Ative-o lá, ou apague-o para o OTG criar outro. |
| A página pede para entrar toda hora | A entrada vale uma hora e se renova pelo painel. Abra pelo painel, com os cookies permitidos. |

## 9. O que ainda não foi provado

Os testes usam um Caddy de verdade em portas de teste, um DNS falso, e o Vite 8 e o Next 16 de verdade. Falta ver em uso real:

- o certificado na primeira visita, com o Let's Encrypt e um domínio de verdade;
- o registro com asterisco na conta da Hostinger;
- os trechos para Nginx, Traefik e Caddy em contêiner;
- Astro, Nuxt, Angular e Compose;
- a porta que um Docker de verdade publica, e um systemd de verdade que para de responder.
