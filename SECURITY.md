# Segurança

## Relatar uma falha

Use **Security**, **Report a vulnerability**, na [página do repositório](https://github.com/gusdslara/project-otg/security/advisories/new). O relato é privado: não abra uma issue pública antes de haver conserto. Diga a versão (`otg doctor` mostra), o que é preciso para explorar e o que se consegue. Tire tokens, endereços e nomes reais dos registros que anexar.

Só a versão publicada mais nova recebe consertos.

## O que o OTG protege, e o que não

**Um agente executa comandos na máquina com o usuário do serviço.** Quem pode usar sessões em um projeto pede qualquer coisa a ele. Por isso:

- **O papel limita o que o painel aceita, não o que o agente alcança.** Conceda sessões, terminal e área de trabalho só a quem você deixaria usar aquele usuário da máquina.
- **Para separar de verdade**, use outro usuário Linux ou outra máquina. Em servidor de produção, instale com `--login`, sem sudo e fora do grupo docker. O grupo docker equivale a root.
- **O painel é o ponto mais sensível.** Ele termina o HTTPS, encaminha tudo e quem o invade fala com todas as máquinas como administrador. Mantenha o servidor atualizado, use senha longa e segundo fator, e não rode nele o que não confia.
- **As travas da máquina valem contra o painel.** No `host.json` de cada uma, `"remote": { "ops": false, "terminal": false, "desktop": false }` fecha operações, terminal e área de trabalho até para administradores. Só se muda no terminal da máquina. `ops` fecha também gravar arquivo, mudar o git e mudar chaves e ajustes pelo painel. Continua aberto começar e continuar sessões, e nenhuma trava impede o que uma sessão de agente pode fazer. A trava `devices`, dos [aparelhos por adb](docs/aparelhos-adb.md), nasce fechada: só abre com `"devices": true` escrito ali.
- **O terminal é separado por pessoa no painel, não na máquina.** Pelo painel, cada um só abre o que criou, e quem administra só pode encerrar o dos outros. Mas todos rodam com o mesmo usuário Linux, e um programa desse usuário (um agente, um teste, outro terminal) consegue ler e digitar em qualquer um. Não deixe senha à vista nem o `sudo` aberto; para separar, dê um usuário Linux a cada pessoa.
- **Por padrão, os agentes não pedem permissão.** Eles editam e executam o que decidirem com o usuário da máquina, inclusive a partir de um texto que leram num site ou num arquivo. Em máquina com dado que não pode se perder, mude **Ajustes**, **Permissões dos agentes**, para **Pedir permissão**. [O que muda em cada agente](docs/uso.md#permissões-que-o-agente-pede).
- **O ajudante com root atende o usuário Linux, não a pessoa.** Com `--helper full`, qualquer programa do usuário do OTG muda a máquina por ele, sem passar pela senha, pela permissão "Mudar o sistema" nem pelo registro do painel. Dê o ajudante completo só na máquina em que todos os que têm sessão ou terminal poderiam ser administradores dela. Com `ops` travado, o instalador deixa só a leitura.
- **Um aparelho pareado por código** alcança só a máquina em que foi pareado, e um criado na versão 0.3.1, a máquina em que foi criado: o token dele foi feito por ela. O criado com a senha pelo aplicativo desta versão vale em todas, e nenhuma delas vê o token. O aplicativo 0.3.1 mostra o token à máquina na rede local, então o que ele cria com a senha também só vale nela. Para trocar um antigo, entre de novo com a senha no aplicativo atualizado. Perdeu um? Encerre o acesso em **Ajustes**, ou com `node src/main.ts revoke` na máquina.

## O que já vem ligado

- Nenhuma senha padrão. A primeira conta nasce de quem tem o terminal do servidor ou de um código que vale 24 horas e uma vez.
- Senhas com scrypt e lista de senhas fáceis recusadas, segundo fator por aplicativo, espera crescente entre tentativas.
- Login do navegador que se encerra em 8 horas, ou em 2 sem uso, e ao fechar o navegador. Atualizar a página o retoma por um cookie que nenhum script lê (`HttpOnly`, `Secure`, `SameSite=Strict`, só deste endereço) e que serve apenas para isso: nos outros pedidos a credencial vai no cabeçalho, então outro site não age em nome de quem entrou. **Sair** encerra o login no painel e apaga o cookie.
- No aplicativo a senha é trocada por uma credencial do aparelho, que não vence, fica cifrada pelo cofre de chaves do Android e se encerra em **Ajustes → Minha conta**. A impressão digital protege a abertura do app, não o que ele guarda: com o telefone perdido, encerre o acesso.
- Senha pedida de novo para o que muda a máquina, e registro de quem fez o quê, que só cresce.
- Credenciais guardadas como resumo no painel; arquivos com segredo em modo 600.
- Código de ativação e credencial da máquina fora da linha de comando, do histórico e dos registros: os dois só entram pela tela ou pela entrada do instalador.
- Downloads do OTG, do Node.js, das dependências e dos motores conferidos por soma ([o que isso garante](#o-que-a-soma-garante)). A exceção são os agentes: vêm do instalador de cada fabricante, por HTTPS, sem soma que o OTG possa conferir; imagens do Docker fixas por digest.
- Contêiner do painel sem root, só leitura, sem privilégios e com limites de memória e processos.
- Permissões com root desligadas, em duas partes, com regras de sudo conferidas e um script de lista fechada: [scripts/otg-admin](scripts/otg-admin).
- Canal do WearPhone desligado, e sem token ele não liga.

## O que a soma garante

Uma soma só vale tanto quanto o lugar de onde ela veio.

- **Node.js, dependências e motores:** a soma está escrita no código do OTG. Um arquivo trocado na origem é recusado.
- **Uma máquina instalada ou atualizada com o comando do painel:** o instalador que o painel entrega leva a soma do pacote que o próprio painel conferiu ao ser instalado. Trocar os arquivos da release depois disso não passa.
- **A primeira instalação do painel, `--version` com outra versão e `atualizar-pc.sh` direto do GitHub:** a soma vem da mesma release que o pacote. Ela pega download cortado ou trocado no caminho, **não** quem tenha tomado a conta do projeto no GitHub. Para não depender disso, leia o código da etiqueta e gere o pacote com `sh scripts/pacote.sh`: a mesma versão dá sempre o mesmo arquivo, e a soma tem de ser igual à publicada.
- **Um clone do git:** o atualizador segue a ponta da `main` por HTTPS, sem soma nem assinatura. Em servidor de produção, prefira o pacote.

## O que abre sem conta

Duas coisas, e as duas nascem desligadas.

O **endereço público para os lançamentos**, se alguém o ligar em **Ajustes → Contas e Drive**: tudo o que estiver em `Project OTG/Lançamentos`, no Google Drive conectado, abre para quem souber o nome do arquivo. Nenhuma outra pasta do Drive abre por ele.

O **link público dos arquivos gerados** de uma conversa, e só depois que alguém com permissão de escrever nela o liga. O endereço traz um segredo de 256 bits, guardado cifrado no banco do painel. Quem o tem lê a lista de gerados daquela conversa e baixa só o que está nela: nenhuma mensagem, nenhum outro arquivo da pasta, nada de outra conversa. A leitura é feita na máquina em nome de quem compartilhou, cortada para leitura, então o link acaba quando essa pessoa perde o acesso, e desligá-lo apaga o endereço. Quem erra endereços seguidos espera. Trate o link como o próprio arquivo: quem o recebe pode repassá-lo.

## Quando uma máquina pede trabalho a outra

Um pedido dividido em frentes pode mandar uma delas para outra máquina. O pedido passa pelo painel, que confere a cada uso o acesso de **quem falou** com aquela conversa, e só serve para abrir, ver, pausar e parar frentes. Quando o login dessa pessoa termina, nada novo começa em outra máquina.

Mesmo assim, quem controla uma máquina em que um administrador conversa pode usar esse caminho para abrir frentes nas outras dele, e uma frente comanda um agente com o usuário da máquina de destino. Trate o acesso a uma máquina como acesso às que o dono dela alcança, ou ponha `"frontsAcross": false` na configuração do painel: nenhuma frente nova vai para outra máquina, e as que já estão lá terminam. Quem recusa é o painel, então vale também para uma máquina comprometida. O recurso **Mandar pedidos novos para outra máquina** é outra coisa: ele só evita que o OTG escolha outra máquina sozinho.

## O que sai da sua rede

O que o OTG manda à internet vai por HTTPS. Quem recebe vê, como em qualquer acesso, o endereço IP de onde ele veio.

**Sozinho, em cada máquina:**

| Para onde | Quando | O que vai |
| --- | --- | --- |
| o seu painel | sempre ligada | o que você vê nele |
| api.github.com | uma vez por dia, e quando a tela Ferramentas abre com o que sabe já velho | nada da máquina: pergunta a versão mais nova do OTG e do GitHub CLI |
| endoflife.date e registry.npmjs.org | quando a tela Ferramentas abre, no máximo uma vez por dia | nada da máquina: pergunta as versões das linguagens e dos agentes que o OTG conhece |
| osv.dev e deps.dev | na primeira conferência de um projeto, que alguém pede, e depois uma vez por dia | nome e versão dos pacotes **públicos** do projeto a osv.dev, e só o nome a deps.dev |
| o provedor do agente | quando uma conversa parou por falta de internet | nada: só abre a conexão, para saber se ele voltou |
| 169.254.169.254 e metadata.google.internal | de tempos em tempos | não sai para a internet: é o serviço do provedor de nuvem que diz à máquina quem ela é |

No `host.json`, `"versions": false` desliga as consultas de versão da segunda e da terceira linhas, e `"dependencies": false` desliga osv.dev e deps.dev. Sem a consulta de versões, o painel não avisa que há um OTG novo para aquela máquina: acompanhe as versões na página do projeto.

**Só porque alguém pediu ou configurou:**

- Os agentes falam com os provedores deles, com as suas contas. As operações de git e do GitHub usam a conta conectada na máquina.
- Instalar ou atualizar baixa do GitHub, de nodejs.org, de registry.npmjs.org, do instalador de cada agente e dos repositórios do sistema. Java pelo SDKMAN também pergunta a lista de versões a api.sdkman.io, dizendo só o tipo de processador. A primeira conferência de dependências baixa o verificador do GitHub, e o motor de voz vem de registry.npmjs.org, huggingface.co e GitHub.
- A interpretação de comandos de voz usa o provedor que você escolher, só com o texto do comando. **A transcrição por Gemini ou OpenAI manda o áudio** ao serviço escolhido; com o motor de voz instalado na máquina, o áudio não sai dela. Sem motor nem chave, o ditado usa o reconhecimento de fala do navegador, que costuma mandar o áudio ao serviço do fabricante dele.
- Com uma chave da Hostinger ou da Cloudflare, os nomes do DNS são lidos e mudados lá. A da Hostinger fica só no painel: a IA de uma conversa de administrador pede a ele, cria sozinha só nome livre que aponta para uma máquina confirmada, e o resto espera uma mensagem da pessoa. Um webhook de DNS recebe o que você configurar.

**No painel:**

- Avisos no navegador passam pelo serviço de push do próprio navegador, cifrados.
- Com uma conta de nuvem conectada, o painel fala com aquele provedor. O quadro do GitHub, se configurado, usa api.github.com.
- O Caddy pede o certificado do seu domínio a uma autoridade pública. O nome do domínio fica nos registros públicos de certificados.

**No aplicativo Android:**

- Ele fala só com o servidor que você digita ou pareia. Nenhum endereço de painel vem dentro do APK.
- Quem compila pode dizer, por fora do código, de onde vêm as versões novas. Nesse caso o app pergunta ali, cerca de uma vez por hora, se há versão mais nova, sem mandar nada do que você usa. Compilado sem esse endereço, não procura.

Não há telemetria.
