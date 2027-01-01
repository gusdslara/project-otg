# Aparelhos por adb: especificação e plano

**Situação: planejado. Nada disto existe ainda no código.**

O app do OTG instalado em um Android deixa uma máquina do painel (a VPS, por exemplo) acessar aquele aparelho por `adb`, para instalar, abrir e testar apps. Sem Termux, sem VPN e sem porta aberta na internet.

1. [O que se quer](#1-o-que-se-quer)
2. [Decisões](#2-decisões)
3. [Como a pessoa usa](#3-como-a-pessoa-usa)
4. [Como funciona](#4-como-funciona)
5. [Contrato](#5-contrato)
6. [Proteção](#6-proteção)
7. [Limites do Android](#7-limites-do-android)
8. [Etapas](#8-etapas)
9. [Testes](#9-testes)
10. [O que precisa ser provado em aparelho](#10-o-que-precisa-ser-provado-em-aparelho)

## 1. O que se quer

- Instalar o app em um aparelho de testes, que não é o celular do dia a dia, ligar o acesso nele e ver o aparelho no `adb devices` da VPS.
- **Desligado por padrão.** Instalar ou atualizar o app nunca liga o acesso, e ligar em um aparelho não liga em outro.
- Depois, pelo mesmo app, alcançar também o relógio e a Fire TV que estão no mesmo Wi-Fi.

Fica de fora: espelhar a tela, aparelho em rede que o celular não alcança, aparelho com Android 10 ou anterior como ponte, e ligar sozinho a Depuração por Wi-Fi.

## 2. Decisões

| # | Decisão | Por quê |
| --- | --- | --- |
| D1 | O app só copia bytes entre o canal do OTG e a porta do adb. Ele não fala o protocolo | O `adb` da máquina já sabe parear e cifrar. Menos código, e a chave do adb não sai da máquina |
| D2 | Primeiro o próprio aparelho; relógio e TV em etapa separada | É o caso pedido, e a peça que os outros reaproveitam |
| D3 | O canal é o de `src/channel`, usado hoje pela área de trabalho | Já tem bilhete de uso único, controle de fila e corte quando a pessoa perde o acesso |
| D4 | O acesso vale para **uma** máquina, escolhida ao ligar | O adb controla quase tudo no aparelho |
| D5 | Duração: 1 hora, 8 horas (o padrão) ou até eu desligar | 8 horas cobrem um dia. "Até eu desligar" serve ao aparelho dedicado a testes, e a tela diz o risco |
| D6 | Duas chaves desligadas: a do aparelho e a da máquina | Nenhum dos lados abre sozinho |
| D7 | Cada aparelho guarda a mesma porta local na máquina | O nome no `adb devices` não muda entre uma conexão e outra |

## 3. Como a pessoa usa

**Uma vez na máquina.** Em Máquinas, Ajustes, um administrador liga **Aparelhos por adb**. Se faltar o `adb`, a tela oferece instalar.

**Uma vez no aparelho.**

1. Instalar o app e entrar no painel, como hoje.
2. Em **Este aparelho**, abrir **Acesso por adb**. A chave vem desligada e a tela explica o que ela permite.
3. Ligar, confirmar com a digital ou o PIN, escolher a máquina e a duração.
4. O app confere as Opções do desenvolvedor e a Depuração por Wi-Fi. Se faltar, leva à tela certa do Android, com o passo escrito.
5. Em Depuração por Wi-Fi, tocar em **Parear o dispositivo com um código**. O código é digitado **na notificação do OTG**: o Android encerra o pareamento quando a pessoa sai dessa tela.
6. Aparece **Conectado a vps-dev**.

**Nas outras vezes.** Ligar a chave. O pareamento continua valendo.

**Enquanto está ligado**, há uma notificação fixa com a máquina, a hora em que acaba e **Desconectar**. No console, a máquina mostra a lista **Aparelhos**, com nome, modelo, quem ligou, até quando, o endereço para copiar e **Desconectar**.

| Estado no aparelho | O que a tela diz e oferece |
| --- | --- |
| Desligado | O que é, e a chave |
| Falta a depuração | O passo, e o botão que abre o ajuste do Android |
| Falta parear | Como achar o código, e a notificação que o recebe |
| Conectando | A etapa em que está |
| Conectado | Máquina, hora de acabar, Desconectar |
| Sem rede | Tenta de novo sozinho; não perde o prazo |
| Depuração desligada pelo Android | Pede para religar, com o botão |
| Recusado | O motivo: sem permissão, trava da máquina fechada, `adb` ausente |
| Acabou o prazo | A chave volta para desligada, com um aviso |

## 4. Como funciona

```
agente → adb (máquina) → 127.0.0.1:porta → host → relay → app → adbd do aparelho
```

1. O app acha a porta do adb por mDNS, com o `NsdManager` que o `LanFinder.kt` já usa: `_adb-tls-pairing._tcp` para parear e `_adb-tls-connect._tcp` para conectar. Para o próprio aparelho, só aceita um serviço cujo endereço seja dele e conecta por `127.0.0.1`.
2. O app pede ao relay para abrir a ponte. O relay cria o canal e avisa a máquina, como em `POST desktop`.
3. O host abre uma porta em `127.0.0.1`, liga essa porta ao canal e roda `adb pair 127.0.0.1:porta` ou `adb connect 127.0.0.1:porta`. O código do pareamento entra pela entrada padrão, nunca pelos argumentos, que outros usuários da máquina leem.
4. O host confere com `adb -s ... get-state` antes de dizer **Conectado**.
5. Um canal leva uma conexão TCP. Se ela cair, o app abre outro canal; com a mesma porta local, o endereço continua igual.
6. No prazo, ao desligar ou ao perder o acesso: fecha o canal, roda `adb disconnect` só daquele endereço e fecha a porta. Nunca `adb kill-server`, que derrubaria emuladores e outros aparelhos.

**Peças**

| Onde | O que entra |
| --- | --- |
| `shared/contract.ts` | permissão, rotas, trava, evento e recurso da [seção 5](#5-contrato) |
| `src/channel/index.ts` | um segundo uso do canal. Hoje a permissão `desktop.open`, a exigência de `Origin` e os limites estão fixos para a área de trabalho: passam a vir de cada uso |
| `src/devices/` (novo) | módulo do host: portas, `adb`, estado, prazo e limpeza |
| `android/src/phone/kotlin/otg/` | `AdbFinder.kt` (mDNS), `AdbBridge.kt` (cópia entre o WebSocket do OkHttp e o socket), `AdbService.kt` (serviço em primeiro plano, notificação e código) e a tela |
| `webapp/src/features/machines/` | a lista **Aparelhos** e a chave da máquina |
| `src/otg-tools.ts` | as ferramentas dos agentes, na etapa 4 |

O serviço do adb é separado do `LiveService`: um pode ser desligado sem o outro.

**Portas.** De 25500 a 25599, só em `127.0.0.1`. Se a porta guardada estiver ocupada, o host escolhe outra e a tela mostra a nova.

**Duração "até eu desligar".** O canal acaba em 8 horas (`lifeMs`). O app abre outro, e o relay confere a permissão de novo a cada vez.

**Reinício.** Reiniciado o OTG da máquina, os aparelhos reconectam sozinhos dentro do prazo. Reiniciado o aparelho, a chave continua como estava, mas o Android pode pedir para religar a depuração.

## 5. Contrato

Os nomes podem mudar na etapa 1; o que cada um faz, não.

| Item | O que é |
| --- | --- |
| permissão `devices.connect` | Ligar um aparelho a uma máquina. De fábrica, só Administrador; pode ser dada a outro papel |
| trava `devices` em `remote` do `host.json` | Diferente das outras: **ausente quer dizer fechada** |
| recurso `devices` | Diz se a máquina aceita, e o motivo quando não: trava fechada, `adb` ausente, versão antiga |
| `GET devices` | Lista: id, nome, modelo, tipo, endereço local, estado, quem ligou, até quando |
| `POST devices` `pair` | Abre o canal de pareamento e leva o código. Pede confirmação recente e entra no registro |
| `POST devices` `open` | Abre o canal da conexão, com a duração. Pede confirmação recente na primeira vez de cada prazo |
| `POST devices` `close` | Desliga. Vale para quem ligou e para o administrador |
| evento `devices` | Mudança de estado, para quem tem a permissão naquela máquina |

O lado do aparelho prova quem é com a credencial do app, e não com a origem do navegador. Painel novo com máquina antiga, ou o contrário, mostra "Atualize o OTG desta máquina".

## 6. Proteção

O adb instala e apaga apps, lê a tela e arquivos e muda configurações. Por isso:

- Nada liga sozinho: a chave do aparelho e a da máquina nascem desligadas, e cada aparelho tem a sua.
- Ligar pede digital ou PIN no aparelho.
- A conversa entre o `adb` e o aparelho vai cifrada de ponta a ponta na Depuração por Wi-Fi. O relay copia bytes que não sabe ler. Na Fire TV, com o adb antigo na porta 5555, **não há essa cifra**: resta o HTTPS até o relay, que passa a poder ler. A tela avisa.
- O app só conecta a endereços achados por mDNS ou digitados pela pessoa, sempre da rede local. O servidor **nunca** escolhe o destino: senão a ponte viraria uma entrada para a casa.
- A porta local da máquina é alcançável por outros usuários dela, mas o aparelho só aceita a chave de adb pareada.
- Perdeu a permissão, trocou a credencial ou removeu o aparelho do painel: o canal cai em até 1 segundo, como o da área de trabalho.
- O registro guarda quem ligou, qual aparelho, qual máquina e quando acabou. Código de pareamento e conteúdo nunca entram em registro nem em log.

**O que isto não segura.** Enquanto está ligado, **qualquer agente ou programa do mesmo usuário na máquina** alcança o aparelho, de qualquer projeto. As ferramentas da etapa 4 recusam `monkey` e mudanças de tela, rotação e bloqueio, mas um agente ainda pode chamar o `adb` direto. Nesse caso só vale a regra escrita nas instruções dele. Use um aparelho sem dados pessoais.

## 7. Limites do Android

- Depuração por Wi-Fi existe no Android 11 ou mais novo, e o app já exige o 11.
- Ela precisa de Wi-Fi e costuma desligar ao reiniciar ou trocar de rede. Só a pessoa religa. O app percebe e avisa.
- A porta muda a cada vez que ela liga. O app acha a nova, sem parear de novo.
- O app no aparelho de testes deve sair da economia de bateria; a tela oferece isso.
- O relógio precisa estar no Wi-Fi, o mesmo do celular. Só por Bluetooth não funciona.
- O app mira hoje o Android 15 (`targetSdk 35`). Ao subir esse número, conferir a permissão de rede local das versões novas.

## 8. Etapas

Cada uma é um PR com testes, e as duas primeiras não mudam nada para quem já usa.

| # | Etapa | Entrega | Depende de |
| --- | --- | --- | --- |
| 1 | Canal e contrato | O canal atende a mais de um uso; permissão, trava, rotas e evento | nada |
| 2 | Máquina | Módulo `src/devices`, com porta, parear, conectar, prazo e limpeza | 1 |
| 3 | App: o próprio aparelho | Tela, serviço, código pela notificação; no console, a lista e a chave. **É a primeira versão que se usa** | 2 |
| 4 | Ferramentas dos agentes | `devices_list`, `device_install`, `device_open` e `device_screen`, com as recusas | 3 |
| 5 | Relógio e Fire TV | O celular como ponte para outros aparelhos do mesmo Wi-Fi | 3 |

A etapa 3 publica a versão nova do painel, das máquinas e do app.

**Conflito com trabalho em andamento.** Começar depois do merge de `feat/painel-e-projetos`. As etapas 1 a 3 mexem em `shared/contract.ts`, `shared/i18n` e `android/build.gradle.kts`.

## 9. Testes

- **Canal:** a área de trabalho continua igual; o bilhete de um uso não serve para o outro; sem `devices.connect`, recusa; perder a permissão corta.
- **Máquina:** `adb` falso que registra as chamadas. Trava ausente recusa; a porta só escuta em `127.0.0.1`; o código não aparece nos argumentos nem no log; o prazo desconecta só aquele aparelho; `kill-server` nunca é chamado; depois de um reinício, a porta é a mesma.
- **App:** chave desligada depois de instalar e de atualizar; serviço mDNS de outro aparelho é ignorado; código pela notificação; rede que cai e volta; fim do prazo; destino fora da rede local recusado.
- **Ponta a ponta:** um `adb` de verdade contra um emulador, pelo canal inteiro: conectar, instalar um APK, abrir e tirar uma captura.
- **Telas:** 360 a 1280 px, claro e escuro, quatro idiomas.

## 10. O que precisa ser provado em aparelho

Teste com falso não mostra estes pontos. O primeiro decide a etapa 3 e deve ser feito antes dela, com um app mínimo.

1. O app conecta à Depuração por Wi-Fi do **próprio** aparelho por `127.0.0.1`, para parear e para conectar. Se algum modelo recusar, usar o endereço Wi-Fi do aparelho.
2. O código entra pela notificação sem o Android fechar o pareamento.
3. A ponte segue de pé por horas com a tela apagada.
4. Tempo para instalar um APK de 100 MB pelo caminho inteiro.
5. Relógio e Fire TV, na etapa 5.
