# O que mudou

Cada versão, do mais novo para o mais antigo. O que é preciso fazer ou saber antes de atualizar vem primeiro.

## 0.23.2

### Corrigido

- **O login do Antigravity feito na tela vale também quando o OTG foi iniciado por SSH.** Antes, a máquina dizia que ninguém tinha entrado. O arquivo de login das versões novas do Antigravity também passou a ser reconhecido.

## 0.23.1

### Corrigido

- **Tutorial no celular: todos os botões de uma vez.** Com a lista recolhida, os botões principais de cada tela ficam todos à vista juntos. Antes, a Home mostrava 7 de 9 e Máquinas, 6 de 7. Em Sessões, o botão de filtros entrou no destaque. Num celular de tela bem baixa, o que não couber diz isso na lista, e um toque leva até lá.
- **O recorte de um item do menu não passa mais da barra** nem mostra um pedaço do texto de trás.
- **Um pedido de exemplo que se atrasa nunca chega ao servidor.** Ao sair do tutorial, o que ainda estava no ar é cancelado na própria página.
- **Escritório: "Hoje" não esconde mais quem acabou de terminar** logo depois da meia-noite.

## 0.23.0

### Antes de atualizar

- **Atualize o painel, todas as máquinas e o aplicativo.** Quase tudo aqui é metade do painel e metade da máquina. Uma frente só vai para outra máquina se as duas e o painel estiverem nesta versão; se faltar uma, a tela diz qual. O ditado do relógio só melhora com o aplicativo novo.
- **O painel acrescenta tabelas ao ligar**, sozinho. A máquina também.
- **O OTG passa a visitar os endereços públicos dos seus projetos** de tempos em tempos, para dizer se estão no ar. Para desligar: `"published": false` no `host.json` e `"watchSites": false` na configuração do painel.
- **Para ver os quadros do GitHub Projects**, abra **GitHub Projects** e use **Autorizar**. O login comum não pede essa permissão.
- **Quem controla uma máquina em que um administrador conversa consegue abrir frentes nas outras dele.** Leia [o que isso significa](SECURITY.md#quando-uma-máquina-pede-trabalho-a-outra) e, se não quiser, ponha `"frontsAcross": false` na configuração do painel.

### Novo

- **Um pedido, vários agentes.** Peça um trabalho grande e a IA o divide em frentes, cada uma com conversa, card e branch próprios. Umas andam juntas, outras esperam, e no fim a conversa que dividiu é chamada com o resultado de todas para juntar e testar.
- **Em mais de uma máquina.** Diga onde cada frente trabalha, ou deixe o OTG levar para outra quando esta estiver cheia. A conversa avisa o que ainda não foi enviado ao repositório.
- **Quem espera quem, à vista.** Na conversa, na lista, na barra lateral e no Kanban: o que cada frente faz, onde, e por quais ela espera. Dali você pausa, para, tenta de novo e muda a ordem. Se uma falha, quem dependia dela espera a sua decisão.
- **GitHub Projects ligado ao Kanban.** Veja o quadro da conta, traga itens como cards e escolha que coluna de lá corresponde a cada uma daqui. Depois de confirmar, mover de um lado move do outro. O que vem do GitHub entra parado: nada começa até você liberar.
- **Entrada de issues.** As issues dos seus repositórios esperam uma decisão antes de virar trabalho: virar card, responder, fechar ou ignorar. A IA pode dar uma opinião antes, sob pedido ou ligada por projeto: se é defeito, onde está no código, ou se a melhoria vale a pena. Ela só lê.
- **Onde cada projeto está publicado.** Domínios, GitHub Pages, GitHub Releases, centrais de aplicativos e lojas, com versão, data e o que ficou atrasado em relação ao código. Abas separam web, celular, relógio, TV, computador, jogo e biblioteca.
- **Um seletor só para agente, modelo e esforço**, igual na Nova sessão, na conversa, no Kanban e nos ajustes do projeto. Cada agente lembra o último que você usou, também em outro aparelho.
- **Instalar sem clonar nada.** Pacotes para Debian, Ubuntu, Fedora, Arch, Windows e macOS, e um comando de uma linha para Linux, macOS e Termux. Cada um já traz o painel e o banco, e tudo roda na mesma máquina, sem domínio e sem Docker. No Windows e no macOS os instaladores ainda não são assinados: [o que aparece na tela](docs/instalar-em-um-computador.md). Para Android há também um **aplicativo que já é o servidor**, sem Termux: é experimental, provado só no emulador.
- **Primeiros passos**, na tela e no terminal (`otg guia`): onde o OTG roda, as IAs, GitHub e GitLab, e o primeiro projeto. Cada passo é conferido.
- **Versão nova com o que mudou.** O painel avisa, mostra a lista e pergunta antes de instalar.
- **Tutorial** em formato de curso, no menu da conta. Cada pessoa continua de onde parou.
- **Conhecer as telas.** O tutorial escurece o fundo e mostra de uma vez os botões principais de Home, Sessões, Kanban, Máquinas e Projetos, cada um com a sua legenda. No celular eles ganham números, com a explicação em uma lista embaixo. A tela usa **dados de exemplo**, marcados como tal: nenhum botão é acionado, e ao sair volta tudo o que é seu.

### Melhor

- **Cartão da máquina.** Nova sessão, pedir algo e terminal ficam na altura do nome. Copiar o endereço responde no próprio lugar, sem empurrar nem quebrar a linha. No celular, cada máquina ocupa a largura da tela. As seis medidas ficaram alinhadas, e os discos avisam com ícone, não só com cor.

### Corrigido

- **O microfone não para mais no meio do ditado.** Quando o navegador ou o Android fecham a escuta, ela volta e o texto continua. Ele só para sozinho depois de um minuto e meio sem nenhuma voz, com aviso 15 segundos antes, e qualquer palavra cancela. Um trecho que falha na transcrição fica guardado para tentar de novo, e no relógio a gravação não tem mais limite de um minuto.
- **A lista de modelos não some mais.** A máquina guarda a última, pergunta de novo sozinha e, se faltar, mostra o motivo com **Tentar de novo**.
- **Girar o celular não fecha mais o seletor de modelo** que estava aberto.
- **"Sem conferência" em site que está no ar.** O endereço é conferido sozinho, tenha sido publicado pelo Kanban ou não, com a hora e, se falhou, o motivo.
- **Repositório de outra pessoa e cópia (fork)** não aparecem mais em produção com o site do original.
- **No painel em Docker**, uma versão nova que não sobe dá lugar à anterior, com o banco de antes.
- **Sem systemd**, fechar o terminal em que o OTG foi ligado não o derruba mais. **No Termux**, ele volta com o celular também sem o `termux-services`.

## 0.22.1

### Antes de atualizar

- **Só o aplicativo Android mudou.** O painel e as máquinas funcionam igual na 0.22.0.
- **Quem já entrou ou pareou continua conectado.** O endereço do seu servidor fica guardado no aparelho.

### Segurança

- **O aplicativo não traz mais o endereço de nenhum servidor.** Os APKs publicados até a 0.21.0 abriam com o painel de quem os compilou já preenchido. Agora o campo nasce vazio: você digita o endereço do seu painel ou pareia pelo link, e o build não tem mais como embutir um.

## 0.22.0

### Antes de atualizar

- **Atualize o painel e as máquinas.** A conta do GitLab entra pela máquina, e as telas são do painel. Com um deles na versão anterior, o que já funcionava continua igual, e o GitLab só aparece onde os dois estão atualizados. O aplicativo Android continua valendo como está.
- **Para usar o GitLab**, instale o `glab` em Ferramentas e conecte a conta em **Ajustes → Contas e Drive**. Precisa do `glab` 1.124 ou mais novo.

### Novo

- **Conta do GitLab nas máquinas**, do gitlab.com ou de uma instância própria em https, uma por servidor. Entra pelo link ou com um token, e clone e push passam a usar essa conta.
- **Projetos do GitLab.** Dá para listar e clonar os seus, inclusive dentro de vários grupos, e publicar no GitLab uma pasta que ainda não tem repositório.
- **Issues do GitLab** na mesma tela das do GitHub.
- **Kanban automático no GitLab.** O card abre o MR, espera a pipeline, comenta a revisão e faz o merge só do commit revisado. Falta de aprovação ou passo manual na pipeline param o card e pedem você.

## 0.21.0

### Antes de atualizar

- **Atualize o painel, as máquinas e o aplicativo**, no celular e no relógio. Com um deles na versão anterior, tudo continua funcionando, mas o aviso de espaço não chega ao aplicativo.

### Novo

- **O aviso de pouco espaço em disco chega ao celular e ao relógio.** Com menos de 10 GB livres, o aplicativo notifica uma vez, atualiza quanto resta sem tocar de novo e tira o aviso quando o espaço volta. Tocar nele no celular abre os avisos da máquina.

## 0.20.0

### Antes de atualizar

- **Atualize o painel e as máquinas.** O aviso de espaço é medido na máquina, e a notificação sai do painel. Ao ligar, o painel acrescenta duas colunas aos cards do Kanban.
- **Para receber as notificações**, ligue-as no navegador de cada aparelho. O aplicativo Android ainda não recebe a de espaço.

### Novo

- **Aviso de pouco espaço em disco.** Com menos de 10 GB livres, a máquina mostra um aviso crítico com quanto resta, e o painel manda uma notificação, uma vez só. Antes, o aviso de disco ia pela porcentagem e só aparecia na tela. Discos de menos de 40 GB continuam só pela porcentagem.
- **Um card pode vir depois de outro.** O que espera mostra por qual card, e começa sozinho quando o de antes é concluído.

### Mudou

- **Mover um card para A fazer libera o card.** Com a automação do projeto desligada, a tela diz isso e liga ali mesmo.

### Por baixo

- A máquina já sabe parear e conectar aparelhos Android por adb. Falta a parte do aplicativo, então nada muda para quem usa.

## 0.19.0

### Antes de atualizar

- **Atualize só o painel.** As telas são dele. O aplicativo e as máquinas continuam valendo como estão.

### Novo

- **Agentes agora é por máquina.** Cada uma mostra as medidas, se está com folga, apertada ou no limite, e os projetos em que há alguém trabalhando, com o processador e a memória de cada agente e a soma do projeto, contando os serviços dele.
- **A fila de cada máquina aparece em ordem**, numerada: as conversas que esperam a vez, com o motivo, e os cards que esperam uma IA.
- **Os projetos que rodam sem nenhum agente** também aparecem na máquina deles, com o que caiu primeiro.

### Mudou

- **O Painel se chama Home e, no celular, fica na barra de baixo**, com o número do que espera você. Saiu do topo.
- **Nomes de projeto, conversa e máquina aparecem inteiros em Agentes.** O desenho ficou menor e ao lado do texto, e a página usa toda a largura no computador.
- **O processador de cada conversa é dito em % da máquina inteira**, também em **Vez e recursos**. Antes era em % de um núcleo.

### Corrigido

- **Com a conta em outro idioma, o que espera você podia ficar em português** até a próxima novidade.

## 0.18.0

### Antes de atualizar

- **Atualize o painel.** As telas são dele. Atualize também as máquinas de desenvolvimento se algum projeto guarda o arquivo de publicação (`vps-deploy.json`) em uma pasta de dentro, como `api/`: é a máquina que lê o endereço.
- **Projeto publicado que ainda não aparece em "Em produção":** escreva o endereço dele em **Kanban → ajustes do projeto → Endereço publicado**. O OTG só sabe que um projeto está publicado por três caminhos: a máquina que o serve enxerga os serviços dele, o projeto tem endereço de produção no quadro, ou uma publicação passou por um card.

### Novo

- **Projetos mostra o que está em produção.** O grupo "No ar" passa a se chamar **Em produção** e junta o que uma máquina publica com o que o quadro diz ter endereço de produção. Cada linha diz **no ar**, **fora do ar**, **parado** ou **sem conferência**, mostra o endereço e quem disse: a máquina, agora, ou a conferência feita depois da última publicação. Antes, um projeto publicado em uma máquina que não enxerga os contêineres ficava em "Parados", recolhido e sem endereço.
- **O Painel resume os projetos.** A parte **Projetos** lista o que está em produção, com o que caiu primeiro, e o que roda em desenvolvimento, com o botão **Ver todos os projetos**. Em telas largas, uma faixa no topo dá os números do dia: o que espera você, o que está em andamento, o que está em produção, as máquinas conectadas e o que terminou hoje. Cada número leva à tela dele.
- **O endereço de produção é achado também em uma pasta de dentro do projeto**, quando o arquivo de publicação fica em `api/` ou `server/` e não na raiz. Com dois endereços diferentes, o OTG não escolhe: escreva o certo nos ajustes do projeto.

### Mudou

- **As caixas de escolha abrem uma lista com a cara do console**, no claro e no escuro, em vez da janela do navegador. No teclado: setas, Home, End, letras, Enter e Esc. No celular, cada opção tem a altura de um toque.

## 0.17.4

### Antes de atualizar

- **Atualize o painel e as máquinas.** A conferência do fim e o ambiente das conversas rodam em cada máquina. O aplicativo não muda.

### Corrigido

- **O aviso “O OTG conferiu, e ainda faltava algo” não se repete sem motivo.** Um teste que falhou em um pedido anterior volta para a IA uma vez; explicado, não é cobrado de novo a cada pedido. Antes, uma rodada vermelha antiga, já corrigida e aprovada no CI, mandava a IA voltar duas vezes a cada mensagem.
- **Mudar só teste ou documento depois de publicar não pede outro deploy.**
- **Texto que um comando grava em um arquivo não conta como rodada de testes.**
- **As conversas acham Java, Gradle, Rust, Go e o SDK do Android** em qualquer máquina, mesmo quando o serviço do OTG não os tem no PATH. Compilar um aplicativo Android pela conversa funciona sem preparar o terminal antes.

## 0.17.3

### Antes de atualizar

- **Atualize só o painel.** O aplicativo e as máquinas continuam valendo como estão.

### Mudou

- **Uso dos agentes começa recolhido, em uma linha:** quanto o Claude, o Antigravity (Gemini e Claude) e o Codex já usaram do limite mais apertado. Um toque abre os limites e os totais; outro fecha.
- **O Codex só aparece com a conta conectada.**

### Corrigido

- **O botão do bloco abre e fecha tudo.** Antes ele só escondia os totais, e os cartões ficavam sempre abertos.
- **A hora de renovar não é mais cortada** nas colunas estreitas.

## 0.17.2

### Antes de atualizar

- **Atualize só o painel.** O aplicativo e as máquinas continuam valendo como estão.

### Mudou

- **Uso dos agentes mais compacto.** Um cartão por agente, lado a lado enquanto couberem. As contas do mesmo agente em máquinas diferentes, como dois Antigravity, ficam no mesmo cartão e na mesma linha. Cada limite ocupa uma linha, com a hora de renovar ao lado, e os totais por modelo, máquina e projeto se dividem em colunas.

## 0.17.1

### Antes de atualizar

- **Atualize só o aplicativo**, no celular e no relógio. O painel e as máquinas continuam valendo como estão.

### Mudou

- **Atualização do aplicativo com janela própria**, igual em qualquer aparelho, no claro e no escuro. Antes os botões seguiam a cor do sistema.
- **A explicação da permissão de instalar só aparece enquanto ela não foi dada.** Ganhou uma segunda página, que mostra onde fica o botão escondido no aviso do Play Protect e por que o aplicativo não está na Play Store.

### Corrigido

- Se o Android fechar o aplicativo quando você dá a permissão, a atualização continua sozinha ao voltar.

## 0.17.0

### Antes de atualizar

- **Atualize o painel e as máquinas.** Em uma máquina antiga a IA não tem as ferramentas novas. O aplicativo não muda.
- A conta da Hostinger precisa estar conectada ao painel: em uma máquina, **Ajustes**, parte **Provedor**, ou pelo terminal do servidor, com `otg setup hostinger`.

### Novo

- **Domínios pela conversa.** Peça “publique em loja.exemplo.com” ou “que domínios eu tenho?” em qualquer conversa, com Claude, Codex ou Antigravity e em qualquer máquina. A IA vê os domínios da conta da Hostinger e aponta os endereços pelo painel, sem chave, plugin nem programa na máquina. Nome livre é criado na hora. Para trocar o que já está no ar, ou apagar, ela mostra a mudança e espera a sua resposta. O e-mail do domínio não é tocado.

## 0.16.0

### Antes de atualizar

- **Atualize o painel e a máquina que guarda a sua chave.** Com ela na versão antiga o acesso também abre, mas só é lembrado no navegador que o cadastrou, e a conferência não usa o ssh-agent. O aplicativo não muda.

### Novo

- **Terminal da conversa por ssh, com a sua conta.** O terminal do OTG usa a conta dele, que pode não ter `sudo`. Agora, no botão da conta ao lado das abas, **Entrar por ssh com outra conta** abre um login comum, com a chave ou o ssh-agent que outra máquina sua já tem. Depois de cadastrado, o ícone de terminal entra direto por ele.

### Corrigido

- **Conferência de ssh** ao adicionar uma máquina: usa o ssh-agent, e só cria uma chave do OTG quando as que você já tem são recusadas.

## 0.15.0

### Antes de atualizar

- **Atualize só o painel.** O aplicativo e as máquinas continuam valendo como estão.

### Novo

- **Terminal da conversa com um toque**, para o comando que a IA não consegue rodar, como um `sudo` que pede senha. O ícone de terminal, no cabeçalho ou, no celular, no campo de mensagem, abre um terminal na máquina da conversa, já na pasta dela. A senha do site é pedida se faltar, e um terminal que já estava aberto volta no lugar de um novo.

### Mudou

- **Copiar os comandos de ssh**, no cabeçalho da conversa no computador, passou a ter o ícone de copiar. O de terminal agora abre o terminal.

## 0.14.0

### Antes de atualizar

- **Atualize só o painel.** O aplicativo e as máquinas continuam valendo como estão.
- As chaves de desligar precisam da conta do provedor conectada à máquina, e de uma parada e uma partida feitas pelo painel. Até lá ficam guardadas, e a tela diz o que falta.

### Novo

- **Desligar a máquina para poupar**, em **Máquinas → Ajustes → Energia**, com duas chaves que valem juntas ou separadas: **Desligar quando ficar ociosa** e **Desligar em um horário**, com os dias, as horas e o fuso.
- **Quando der o horário**, você escolhe entre **Esperar terminar** o que está rodando e **Parar tudo na hora**. O aviso vem antes, dá para adiar, e nada liga a máquina sozinho até o horário acabar.
- **Quanto se poupa:** sem o custo medido pelo provedor, a conta usa o valor mensal escrito no Financeiro, pela parte de cada hora desligada.

### Mudou

- **Painel:** as máquinas ligadas aparecem todas de uma vez, em grade, sem tocar para trocar. **Todas as máquinas**, também as desligadas, têm uma página só delas.
- **Barra de baixo no celular:** só **Sessões**, **Kanban** e **Agentes**, o novo nome do Escritório. O **Painel** fica no canto esquerdo do topo.
- **Três pontinhos no topo do celular**, ao lado de **Nova** sessão: todas as máquinas, projetos, financeiro, busca, ajustes e a sua conta.
- **Painel sem botões repetidos:** Lista, Kanban e Escritório saíram de dentro dele.
- **Máquina de produção** não exige mais um horário para desligar sozinha: pede só a senha e o nome dela. A regra passa a valer ao ligar a chave; quem quer ver antes usa **Só observar**.
- **Magalu Cloud:** o painel sabe que o IP público não muda ao desligar.

## 0.13.0

### Antes de atualizar

- **Atualize só o painel.** O aplicativo e as máquinas continuam valendo como estão.

### Mudou

- **Barra de baixo no celular:** **Sessões**, **Kanban** e **Escritório** agora têm cada um o seu botão, ao lado do **Painel**. **Projetos**, **Máquinas** e **Financeiro** ficam em **Mais**.
- **Topo fixo no celular:** **Nova** sessão fica sempre no canto direito, em toda tela, também na conversa, no terminal e na área de trabalho. À esquerda, o topo mostra o nome da página e o resumo dela, como quantos agentes trabalham e quantos precisam de você.
- **Painel da conversa no celular:** mudanças, arquivos, terminal e gerados se abrem pelo menu **⋯**, que já os listava.

## 0.12.0

### Antes de atualizar

- **Atualize o painel, as máquinas e o aplicativo**, em qualquer ordem. O Codex só conecta do jeito novo na máquina já atualizada, e só entra sozinho no aplicativo novo.

### Mudou

- **Conectar o Codex é só entrar na conta.** Ele pedia para ligar uma opção de segurança no ChatGPT e rodar um comando no terminal. Agora, no aplicativo do celular, você toca em **Abrir link**, entra e volta para o app com a conta conectada. No navegador do computador, cola-se o endereço da última página.
- **Google Drive no aplicativo:** a volta do Google também chega sozinha, sem copiar endereço.
- **Conta vencida:** os avisos do Codex, do Claude Code e do Antigravity levam a **Ajustes → Contas e Drive**, em vez de mandar usar o terminal.

## 0.11.3

### Antes de atualizar

- **Atualize só o painel.** O aplicativo e as máquinas continuam valendo como estão.

### Corrigido

- **Link público que não abria:** um em cada 32 links de arquivos gerados pedia para entrar em vez de mostrar os arquivos. Os que já foram criados voltam a abrir, com o mesmo endereço.

## 0.11.2

### Antes de atualizar

- **Atualize só o painel.** O aplicativo e as máquinas continuam valendo como estão.

### Corrigido

- **Conectar o Claude Code e o Antigravity:** o endereço para entrar vinha escrito no meio de uma frase, sem ter onde tocar. Agora é o botão **Abrir link**, e o campo embaixo diz que código colar.
- **Codex, GitHub, Google Drive e provedores de nuvem:** todo endereço que é preciso abrir para conectar virou botão, com **Copiar link** nas contas de IA e do GitHub para quem vai entrar em outro aparelho.

## 0.11.1

### Antes de atualizar

- **Atualize o painel e o aplicativo**, em qualquer ordem. Nas máquinas nada muda nesta versão.

### Corrigido

- **Uma conversa que terminou não oferece mais "Tentar de novo".** No Painel, em Sessões e no Kanban, a que parou tem duas saídas: **Abrir conversa**, em destaque, ou **Concluir**.
- **Pergunta ou erro se resolve na conversa.** É lá dentro que ficam **Tentar de novo**, só quando a IA falhou, e **Terminar o que falta**, quando ela encerrou com algo em aberto.
- **No celular e no relógio,** o aviso de um card que falhou abre a conversa dele, e o card que parou traz **Conversa** no botão principal.

## 0.11.0

### Antes de atualizar

- **Atualize o painel e as máquinas**, em qualquer ordem. O painel já junta os projetos das máquinas antigas; os cards e as conversas no relógio só ganham o nome do repositório com a máquina atualizada.
- **O nome escrito à mão em um projeto que é repositório deixa de aparecer.** Ele continua guardado e vale para pastas sem repositório.

### Novo

- **Um projeto é um repositório, com o nome dele, e aparece uma vez só.** Antes, o mesmo repositório era uma linha por máquina, com nomes como `dev/loja` em uma e `loja` em outra. Vale para Projetos, Sessões, Kanban, busca rápida, comandos por voz e o relógio.
- **O projeto abre na máquina que já o tem.** Com ela fora do ar, o pedido vai para outra que também o tenha; sem nenhuma, para uma que possa baixá-lo antes de começar. A tela diz para onde ele vai.
- **Comando por voz em outra máquina:** pedir um projeto numa máquina que ainda não o tem abre a nova sessão nela, pronta para baixar.
- **No Kanban, o projeto e a máquina são campos separados.** O da máquina só aparece quando o projeto está em mais de uma.

### Corrigido

- **Um repositório com outros dentro** não é mais tratado como pasta raiz e se junta às cópias das outras máquinas.
- **As pastas que guardam projetos** ficam em **Pastas**, no fim da tela de Projetos, fora da contagem.

## 0.10.0

### Antes de atualizar

- **Atualize o painel antes do aplicativo.** As máquinas não mudam nesta versão.
- **Quem está com o aviso amarelo no celular** deixa de vê-lo ao instalar este aplicativo, sem digitar a senha, desde que alguma máquina ainda abra nele.

### Novo

- **Entrar uma vez só no navegador:** atualizar a página ou abrir outra aba continua dentro. O login ainda acaba em 8 horas, com 2 horas sem uso, ao fechar o navegador ou em **Sair**, que agora também vale quando a saída foi sem conexão. Quem retoma é um cookie que nenhum script lê e que só serve para isso.
- **Só a impressão digital no celular:** depois da senha, o app pergunta se basta a impressão digital. Ela é pedida só ao abrir o app; em segundo plano ele continua aberto, sem o limite de 5 minutos.

### Corrigido

- **O app do celular e o do relógio não pedem mais a senha de novo:** uma máquina desligada na hora do login prendia o aplicativo a uma sessão de 8 horas, e depois vinha o aviso amarelo. Agora elas entram com uma credencial do aparelho, que não vence e se encerra em **Ajustes → Minha conta**.
- **O app não pede o desbloqueio antes do primeiro login**, quando ainda não há nada a proteger.

## 0.9.1

### Novo

- **Link público dos arquivos gerados:** a aba **Gerados** continua privada, só para quem entra no OTG e alcança a conversa. Agora quem pode escrever nela tem o botão **Compartilhar**, que cria um link: quem tiver o endereço vê e baixa os arquivos gerados daquela conversa, sem conta, e nada mais dela. **Desligar o link** apaga o endereço na hora. O painel não guarda cópia: o link responde com a máquina ligada e enquanto quem compartilhou tiver acesso. Precisa do Postgres do painel; basta atualizar o painel, as máquinas não mudam.

## 0.9.0

### Antes de atualizar

- **Atualize o painel e as máquinas:** o Drive só chega às máquinas que têm esta versão. Atualize o painel primeiro, com o instalador da versão nova: ele ganha acesso de leitura às próprias cópias, para enviá-las ao Drive.

### Novo

- **Contas e Drive, em Ajustes:** Claude Code, Antigravity, Codex e GitHub de todas as máquinas em um lugar só, com **Conectar** em cada uma. Dá para entrar pelo celular numa máquina sem tela.
- **Google Drive em todas as máquinas:** entre uma vez e ele vira a pasta `~/Drive` em cada uma, e `otg:` no rclone. O acesso fica no cofre do painel, e **Desconectar** corta todas na hora.
- **Cópias diárias no Drive:** o banco do painel e as conversas de cada máquina, sem as chaves.
- **Liberar espaço:** leva para o Drive o que ocupa o disco de uma máquina, confere a cópia antes de apagar e traz de volta quando você quiser.
- **Endereço para os lançamentos:** `/baixar/…` entrega os APKs e instaladores da pasta Lançamentos a sites e launchers. Começa desligado.

### Corrigido

- **"Barra by the way" falado não cai mais na fila:** quem transcreve a voz raramente escreve isso direito; saía "Barra Bideway", "Barra Badaway" ou "Barra, vai deway", e a pergunta à parte virava mensagem na fila. Agora essas grafias valem, no relógio, no celular e no computador. Atualize as máquinas: é nelas que a frase é reconhecida.
- **A resposta dita no terminal não some** quando o OTG e o terminal escrevem na mesma conversa ao mesmo tempo.

## 0.8.2

### Novo

- **Máquina cheia, e o projeto só existe nela:** o pedido novo agora vai sozinho para uma máquina com folga que possa baixá-lo. A tela avisa antes, com o **Ficar em…** de sempre, e a máquina baixa o repositório, instala as dependências e começa a conversa lá. Vale para quem pode pôr projetos nela.

## 0.8.1

### Corrigido

- **A volta da IA para terminar não para mais o card no meio:** numa máquina ocupada, a conferência podia olhar a conversa no instante em que a IA já voltava ao trabalho, e o card ia para Espera você antes da segunda volta.

## 0.8.0

### Antes de atualizar

- **Atualize o painel e as máquinas:** quem confere se a IA terminou, e a manda de volta, é a máquina. Atualize o painel primeiro.
- **Um card de conversa com o fim conferido se conclui sozinho.** Os que já estavam em Pronto ficam lá, até você concluir ou a conversa continuar.

### Novo

- **Coluna Espera você, no Kanban:** o que parou e só segue com você (pergunta, permissão, falha, interrompido ou algo em aberto) saiu de "Em andamento", que agora mostra só o que a IA toca.
- **A IA volta para terminar o que a conferência achou:** com **Terminar a entrega** em Sempre, um CI que falhou, um teste vermelho ou um passo esquecido voltam para ela, até duas vezes por pedido. Um turno que para com erro do programa continua de onde parou. O que só você pode fazer aparece como **Depende de você**.

### Mudou

- **Um nome só para cada coisa:** a tela é **Kanban** em toda parte, e o quadro do GitHub é **GitHub Projects**. "Trabalhando" e "Programando" viraram **Em andamento**, "Entregue" virou **Concluído** e "Precisa de você" virou **Espera você**, no site, no celular e no relógio.

### Corrigido

- **Sessões e Kanban dizem a mesma coisa:** uma conversa só aparece como concluída depois que a máquina confere que nada ficou em aberto. Antes, a lista dizia "Concluída" e o card seguia em "Programando".
- **O que falhou não vira "Concluído" na barra lateral** depois de três dias: continua em **Espera você**.
- **App Android e Wear OS mais leves ao abrir:** as credenciais guardadas no cofre do aparelho eram decifradas de novo a cada tela e a cada aviso, na linha principal do app; agora cada uma é aberta uma vez. É a causa mais provável do "não está respondendo" no celular, ainda sem o registro do aparelho para confirmar.
- **O app não fecha mais** quando o Android recusa o aviso fixo ao religar o serviço em segundo plano, nem quando a página manda um recado inválido.
- **Pedido enviado não volta como rascunho no app Android:** a cópia dos rascunhos que o app guarda agora acompanha o que a página apaga ao enviar.

## 0.7.6

### Antes de atualizar

- **Atualize o painel e as máquinas:** começar um projeto numa máquina que ainda não o tem depende da versão nova nela. O nome certo das máquinas já vem com a do painel.

### Novo

- **Projeto e máquina são escolhas separadas na Nova sessão:** escolha o projeto e depois onde trabalhar nele. Se a máquina ainda não o tem, o OTG baixa o repositório, instala as dependências e começa a conversa lá, mesmo com a tela fechada. Pede a senha do site, porque roda comandos do projeto. O que não foi enviado ao GitHub não vai junto, e repositório privado precisa do GitHub conectado naquela máquina.

### Corrigido

- **O nome que você dá à máquina vale em toda parte:** a Nova sessão e outras telas mostravam o nome da configuração dela, e parecia que o antigo tinha voltado.
- **O mesmo projeto tem um nome só em todas as máquinas**, reconhecido pelo repositório.
- **Corrigir avisos sozinho diz por que não corrigiu:** sem o ajudante do sistema ou sem o Claude conectado na máquina, o aviso explica isso, sem gastar tentativa nem consultar a IA à toa.

## 0.7.5

### Antes de atualizar

- **Atualize o painel e as máquinas:** trazer uma conversa do terminal e encerrar a que tem pergunta aberta dependem da versão nova na máquina.

### Novo

- **Quantos núcleos e quantos GB, no Painel:** embaixo de cada porcentagem da máquina aparece a quantidade: a carga e a CPU dizem de quantos núcleos, e RAM, swap e disco, quanto está em uso e o total.

- **`/btw` falado, em todo lugar:** diga ou digite “barra by the way” e a pergunta, no relógio, na notificação, no iOS, no Android ou no computador. Ela é respondida à parte na hora, sem entrar na fila, e o relógio mostra a resposta na conversa. Com a pergunta já escrita, não precisa mais confirmar.

### Mudou

- **A mesma conversa no terminal e aqui, sem cópia:** começou no Claude Code, no Codex ou no Antigravity, é só enviar pelo OTG. O programa de lá fecha e a conversa segue nela mesma; para voltar, copie o comando e continue no terminal. Se a IA estiver trabalhando lá, o OTG pergunta antes de interromper. O `/fork` continua criando uma cópia quando você quiser.

### Corrigido

- **Concluir não trava mais quando a máquina caiu:** com a última notícia dizendo que a IA trabalhava, o card recusava ser concluído até com a confirmação. Agora ele diz o que não se sabe e conclui. Ao voltar, a máquina não reabre o card só para contar como aquilo parou.
- **Encerrar uma conversa com pergunta em aberto:** “Já terminou” retira a pergunta e para a conversa, também na aberta em um terminal. Com a IA trabalhando, pergunta antes de interromper.
- **Conversa que não existe mais ou máquina sem conexão** não impedem de concluir o card.

## 0.7.4

### Novo

- **Rever o que você anexou:** toque num anexo do campo de mensagem para abrir a imagem em tela cheia, ler o texto ou o código, ouvir ou assistir, antes de enviar e também depois de recarregar a página. Vale igual para as mensagens da fila e as já enviadas.

### Mudou

- **Subagentes recolhidos:** a conversa mostra só o botão, com quantos trabalham. Um toque abre ali mesmo o que cada um faz, há quanto tempo e em que modelo; outro recolhe. A faixa que ocupava a tela saiu.

## 0.7.3

### Corrigido

- **“Um comando ficou em segundo plano, sem resultado” não aparece mais em conversa concluída:** quando o comando termina, o resultado dele entra na conversa, e testes e deploys feitos assim passam a contar. Ler um arquivo que fala disso também não gera mais o aviso.
- **Reinício do serviço não encerra pela metade:** se a IA só esperava um comando em segundo plano, a conversa volta sozinha e confere o que foi cortado, em vez de aparecer como concluída.
- **Comando demorado que o Claude Code passou para segundo plano** não conta mais como terminado antes da hora.

## 0.7.2

### Corrigido

- **A pergunta de uma conversa em segundo plano some junto com ela:** tirada da lista do Claude Code, ela continuava em Sessões como se esperasse resposta.

## 0.7.1

### Antes de atualizar

- **Atualize o painel antes das máquinas:** é ele que conclui os cards das conversas arquivadas quando cada máquina volta.

### Corrigido

- **Responder não cria mais uma “Cópia” a cada vez:** uma conversa do Claude Code em segundo plano que já parou, sem programa aberto, continua nela mesma. A que está mesmo aberta num terminal ganha uma cópia só, e as respostas seguintes vão para ela. Para outra de propósito, use `/fork`.
- **Conversa arquivada ou encerrada não pede mais atenção:** o card dela é concluído e sai de Sessões, do Painel e do quadro, também os que já tinham ficado para trás. Se você escrever nela, ela volta à lista.
- **“Já terminou” vale para a pergunta esquecida** numa conversa em segundo plano, que antes voltava sempre.
- **Menos “Falta terminar” sem motivo:** quem confere vê o que a IA respondeu a cada pedido, e não só a última resposta. Um plano entregue antes não aparece mais como não feito.

## 0.7.0

### Antes de atualizar

- **A Sala agora se chama Escritório.** O endereço antigo (`#/sala`) continua abrindo.
- **Atualize as máquinas para ver a aba Gerados.** Uma máquina ainda não atualizada avisa isso na própria aba.

### Novo

- **Escritório com cubículos:** quando uma conversa abre outras, a sala do projeto mostra a equipe em um cubículo, com a **Líder** e cada **Subagente de…**; quem só está no mesmo projeto fica fora dele. O Escritório está no menu da esquerda e nos atalhos do Painel, e o botão dele é **Novo agente**. [Como funciona](docs/uso.md#lista-quadro-e-escritório).
- **Quem é subagente de quem, a um toque:** na barra lateral, nos cartões e na conversa aberta, a subagente leva à líder, e a líder lista as conversas que abriu e os subagentes de dentro dela.
- **Aba Gerados na conversa:** as imagens e os arquivos que a IA criou, reunidos, com galeria, prévia e download. [Como funciona](docs/uso.md#o-que-a-conversa-gerou).
- **Painel reorganizado:** as máquinas em cartões lado a lado, com as medidas em grade e os botões à esquerda.
- **Um ícone só para começar uma sessão** em todas as telas.
- **Limites dos planos sempre à vista:** no Painel, em Sessões e na máquina, sem abrir nada. O Antigravity mostra a cota do Gemini e a do Claude separadas, cada uma com as janelas dela.
- **Máquinas conectadas primeiro:** na lista do topo e no Painel, as conectadas ficam juntas no começo.
- **Pasta raiz dos projetos:** a pasta que guarda outros projetos aparece marcada como **Raiz** na Nova sessão. Serve para trabalhar em vários de uma vez ou criar um projeto novo; o repositório criado por uma conversa entra na lista quando a IA termina, sem reiniciar o OTG.
- **Andamento em linha própria:** spinner azul, barra, feito/total e percentual, iguais no cartão da sessão, no card do quadro, na conversa e no Escritório. O total é o da lista de tarefas da IA e cresce quando aparece trabalho novo.

### Corrigido

- **Pedido enviado não volta mais para o rascunho da Nova sessão:** com a máquina ocupada, a resposta de que a conversa começou demorava, o console desistia e devolvia o texto e os anexos ao rascunho com a conversa já criada. Agora ele espera a resposta da mesma operação.

## 0.6.1

### Corrigido

- **Uma conversa não é mais cobrada pelo trabalho de outra.** Com duas conversas na mesma pasta, **Já terminou** e **Terminar a entrega** pediam a uma o commit e o push da outra. Agora cada uma responde só pelos commits e arquivos dela.
- Publicar por um roteiro no servidor, como `ssh … publicar.sh`, conta como deploy.

## 0.6.0

### Novo

- **Corrigir avisos sozinho:** ligado na máquina, um agente cuida dos avisos dela. Uma IA escolhe a correção, uma segunda, de outro modelo, lê os comandos exatos e pode recusar, e só rodam operações de uma lista curta: religar serviço que caiu, limpar caches, criar swap e instalar correções de segurança, estas de madrugada. O aviso diz o que está sendo feito ou por que precisa de você. Vem desligado. [Como funciona](docs/uso.md#corrigir-avisos-sozinho).
- **Terminar a entrega:** ligado na máquina, a IA que para antes do commit, do push, da branch principal, do deploy ou da versão nova do aplicativo volta sozinha para terminar, uma vez por pedido. A conversa diz o que faltava. Vem desligado, porque ligar autoriza tudo isso sem perguntar. [Como funciona](docs/uso.md#terminar-a-entrega).

- **Fica claro quando uma conversa saiu de outra.** A sub-sessão diz **Sub-sessão de…** na barra lateral, nos cartões, na Sala e em **Vez e recursos**, e na barra lateral vem logo abaixo da conversa de onde saiu.
- **O projeto vem antes da máquina** em todo lugar que mostra uma conversa: barra lateral, topo da conversa, pedidos da IA, busca e notificações.
- **Nome e ícone da máquina** no menu dela, em dois toques, com 16 ícones. O ícone aparece em todo lugar que mostra a máquina. [Como funciona](docs/uso.md#nome-e-ícone-da-máquina).

### Corrigido

- **Um pedido interrompido não se perde mais.** Com **Enviar agora**, a IA parava o que fazia, atendia a mensagem nova e nunca voltava à anterior. Agora ela recebe as duas, atende a nova e depois termina a que ficou pela metade. A mensagem mostra **Depois volta ao pedido anterior**.
- Depois de **Parar**, a IA sabe qual pedido ficou parado, e só o retoma se você pedir.

## 0.5.0

### Antes de atualizar

- **Atualize o painel antes das máquinas.** Uma máquina ainda não atualizada não confere o fim da conversa: concluir um card dela passa a pedir confirmação.
- **A conferência usa o Claude Code da máquina**, com o Haiku e, na dúvida, o Sonnet. Sem ele, o card nunca se dá por terminado sozinho.
- **Para a IA falar, rode `scripts/install-voice.sh` de novo** em pelo menos uma máquina, mesmo se ela já transcreve. São mais 150 MB, e a voz tem [uma licença com restrições de uso](THIRD-PARTY-NOTICES.md).
- **A IA passa a criar menos subagentes sozinha:** 1 Fable, 3 Opus, 4 Sonnet e 4 Haiku por pedido, até o esforço médio. Um número pedido por você vale. Mude em **Vez e recursos**, **Limites**.
- **Criar cards de uma conversa pede o painel novo.** Com o painel antigo, a máquina avisa que ele precisa ser atualizado.

### Novo

- **O card só fica pronto quando o trabalho terminou mesmo.** A IA parou sem fazer o commit, o push ou o deploy? O card diz **Falta terminar**, com a lista, e fica pronto sozinho quando o que faltava aparece. [Como ele confere](docs/kanban.md#estado-e-progresso).
- **Concluir, Abrir conversa e Copiar SSH à vista no card**, no quadro e no card aberto. O SSH copiado já abre aquela conversa.
- **Conversa que falhou ou parou tem duas saídas:** a IA continua de onde estava, ou **Já terminou**, e ela não aparece mais. Também dá para encerrar todas as que pararam de uma vez. [Como funciona](docs/uso.md#conversa-que-parou-continuar-ou-encerrar).
- **A fila não para mais por causa de um comando em segundo plano.** Antes ela esperava o comando acabar, e continuar a conversa o encerrava. Agora as mensagens seguem enquanto ele roda. Vale para o Claude Code.
- **Conversar por voz, de mãos livres, com qualquer agente.** O ícone no campo abre uma conversa falada: você fala, a mensagem vai quando você para, e a resposta é lida em voz alta. Falar por cima cala a IA. O som não sai das suas máquinas. [Como funciona](docs/uso.md#conversar-por-voz).
- **A Sala:** uma terceira forma de ver o trabalho, além da Lista e do Quadro. Cada conversa é uma pessoa na mesa do projeto dela, e quem terminou descansa na poltrona, com quando e quanto trabalhou. [Como funciona](docs/uso.md#lista-quadro-e-sala).
- **Enviar agora**, escrito no botão, em cada mensagem da fila e **Continuar a fila** quando ela para. [Como a fila funciona](docs/uso.md#fila-de-mensagens).
- **O medidor de contexto abre de verdade:** do que ele é feito, compactar na hora dizendo o que guardar, e em que ponto a conversa se compacta sozinha. [O que cada agente permite](docs/uso.md#contexto-ver-compactar-e-escolher-quando).
- **Todos os comandos de cada agente no campo de mensagem.** `/` mostra os que o Claude Code, o Codex e o Antigravity têm naquela pasta, com busca, e os seus separados. O que só existia na tela do terminal abre a do OTG. [Como funciona](docs/uso.md#comandos-dos-agentes).
- **Perguntar à parte (`/btw`):** o ícone no campo tira uma dúvida a qualquer hora, sem parar a IA e sem entrar na conversa. [Como funciona](docs/uso.md#perguntar-à-parte).
- **Revisões viram trabalho.** O que `/code-review` e parecidos acham aparece em um quadro, e cada achado vira card ou pedido de correção. **Procurar bugs e criar cards** deixa a IA criar os cards sozinha. [Como funciona](docs/uso.md#revisões-bugs-e-cards).
- **Afiar:** a IA confere cada pedido com o projeto antes de trabalhar, e corrige o que a transcrição da voz trocou. A conversa guarda o que você disse. [Como funciona](docs/uso.md#afiar-o-pedido-certo-mesmo-com-a-transcrição-errada).
- **A máquina não estoura mais.** Perto do limite de memória, processador ou disco, os pedidos novos esperam; no limite, quem tem menos prioridade pausa e depois continua de onde parou. [Como funciona](docs/uso.md#vez-e-recursos).
- **Máquina cheia manda o pedido novo para outra.** Se outra máquina ligada tem o mesmo repositório, folga e o mesmo agente pronto, a conversa começa lá, com o projeto atualizado. A tela avisa antes de enviar, e **Ficar em…** mantém o pedido na fila. [Como funciona](docs/uso.md#máquina-cheia-o-pedido-vai-para-outra).
- **Prioridades:** agora, normal, pode esperar ou à noite, por conversa ou projeto. Mudam na tela, por voz ou pedindo na conversa geral.
- **Sub-sessões:** a IA abre outra conversa quando o pedido é de outra frente, e avisa quando ela termina. [Como funciona](docs/uso.md#sub-sessões).
- **`/ultrareview` pede confirmação do preço**, de US$ 5 a 25 fora do plano, antes de enviar.
- **O Painel aproveita melhor a tela.** As máquinas ficam no topo, uma linha para cada, com endereço, medidas e atalhos. O que espera você vem logo abaixo, e o detalhe continua em **Máquinas**.
- **A conversa que terminou não some mais da barra lateral.** Ela tem agora três grupos que abrem e fecham: **Espera você**, **Em andamento** e **Concluído**, este com há quanto tempo cada uma terminou.
- **Conversa aberta na pasta pessoal continua pelo OTG.** Quem administra a máquina manda mensagem e usa a fila de uma conversa que começou no terminal, direto em `~`. Se ela ainda está aberta lá, a mensagem segue em uma cópia. Os arquivos e o git dessa pasta continuam fechados.
- **Subagentes à vista:** peça para dividir o trabalho, uma tarefa por linha, e abra a conversa de cada um enquanto ele trabalha. [O que cada agente permite](docs/uso.md#subagentes).

## 0.4.1

### Antes de atualizar

- **Os agentes deixam de pedir permissão por padrão.** Vale para as conversas em que ninguém escolheu um modo, também as que já existem, e para a IA que programa os cards. Para continuar sendo perguntado, mude **Ajustes** da máquina, **Permissões dos agentes**, para **Pedir permissão**. [O que muda em cada agente](docs/uso.md#permissões-que-o-agente-pede).

### Novo

- Modo **Sem pedir permissão** no Claude Code, no Codex e no Antigravity. Perguntas do agente continuam chegando, e quem revisa um card continua só lendo.
- Depois de aprovado um plano, a conversa segue no modo padrão da máquina.
- O app Android deixa tirar print da tela também com **Pedir desbloqueio ao abrir** ligado. No Android 13 ou mais novo, o bloqueio continua escondendo o app em Recentes.

## 0.4.0

A primeira versão feita para mais de uma pessoa e mais de uma máquina: contas com papel, painel de cada máquina, projetos, ferramentas, nuvem e um instalador. Uma instalação da 0.3.1 continua funcionando depois de atualizada, com os mesmos cards, conversas e logins.

### Antes de atualizar

1. **Atualize primeiro o painel, depois as máquinas, depois os apps.** A ordem não é obrigatória, porque a 0.3.1 e a 0.4.0 se entendem nos dois sentidos, mas é a que dá menos passos. Faça antes a cópia da [parte 7 da implantação](docs/implantacao-v2.md#7-da-031-para-esta-versão-e-de-volta), que também ensina a voltar.
2. **A senha única da 0.3.1 vira a da conta de administrador.** Entre com ela e crie uma conta para cada pessoa em **Ajustes**, **Usuários e grupos**. Navegadores já abertos continuam dentro.
3. **Em cada máquina na 0.3.1, use o comando `curl ... | sh` da tela Conectar**, e não o `scripts/atualizar-pc.sh` do clone: o antigo não devolve o banco quando a versão nova não conecta. [Como atualizar e voltar](docs/instalacao.md#atualizar-e-voltar).
4. **Se você já usa o ajudante com root, rode o instalador de novo nas máquinas que o têm.** O ajudante é um arquivo do sistema: atualizar só o OTG não o troca, e as recusas novas dele só passam a valer depois disso.

### O que passa a se comportar de outro jeito

- **Aparelhos criados na 0.3.1 valem só na máquina que os criou**, também os criados com a senha, porque foi ela que fez a credencial. Eles continuam entrando, mas veem o quadro só daquela máquina e não usam a pausa geral. Para voltarem a alcançar tudo, atualize a máquina e o app e entre de novo com a senha; o app 0.3.1 não faz essa troca sozinho. O login do navegador não muda.
- **O app 0.3.1 continua entrando com a senha, mas com menos alcance até ser atualizado.** Cada máquina abre como antes: conversas, avisos, terminal e rede local. O quadro mostra só os cards de uma das máquinas, sem dizer que faltam os outros, e a pausa geral é recusada. O motivo: na rede local ele entrega à própria máquina a credencial que recebeu, então ela agora só abre aquela máquina. Atualize o app no celular e no relógio e entre de novo com a senha para voltar a ver tudo.
- **Em conta que não é de administrador, o celular fala com a máquina só pelo painel**, mesmo na mesma rede. O app 0.3.1 não entra com esse tipo de conta.
- **Duas máquinas que se dão o mesmo nome aparecem com o código ao lado**, como `servidor (vps-dev)`. Para escolher outro nome, mude-o em **Máquinas**.
- **`"ops": false` no `host.json` agora também impede gravar arquivo, mudar o git e mudar chaves e ajustes pelo painel.** Antes fechava só as operações da máquina. Começar e continuar conversas segue aberto.
- **Máquina sem papel escolhido conta como produção**: só para com o nome digitado, e nunca sozinha. Escolha o papel de cada uma em **Máquinas**.
- **HSTS vale para o nome inteiro.** Por um ano depois da primeira visita, o navegador só abre aquele endereço por HTTPS, em qualquer porta. Se outro serviço seu responde por HTTP no mesmo nome, ponha-o em outro antes de atualizar.
- **Uma chave da Hostinger nova se grava só no painel**, abrindo uma máquina e indo em **Ajustes**, **Provedor**. A máquina não aceita mais uma, e usa a que já tinha.
- **Uma máquina ainda na 0.3.1 não diz o que roda nela.** Medidas, serviços e ferramentas pedem para atualizá-la, e o que é da 0.3.1 continua funcionando.
- **Quem erra a senha espera cada vez mais** antes da tentativa seguinte, por endereço e por conta.

### Novo

- **Painel**: o que espera você, cada máquina com carga, CPU, memória, swap, disco e rede, e o que está no ar com o endereço para copiar. Todo cartão diz em que máquina está.
- **Pessoas**: contas e grupos com os papéis Administrador, Dev, QA, Suporte e Vendas, alcance por máquina, projeto e pasta, convite, segundo fator e registro do que cada um fez.
- **Máquinas**: contêineres, serviços, sites e processos com log e ações; ferramentas e agentes instalados e atualizados pelo painel; firewall, SSH, swap e atualizações com prévia e volta.
- **Projetos**: linguagem, versões, dependências com falha conhecida, disco e desempenho de cada um.
- **Conversa geral** com a máquina, fora de projeto, e **uso** por conversa, modelo, projeto e máquina, com o que falta do limite do plano.
- **Terminal** com abas e divisões, e a **área de trabalho** da máquina no navegador.
- **Nuvem** (Hostinger, Magalu Cloud, AWS, Azure e Google Cloud): ligar, parar e reiniciar pelo provedor, parada por falta de uso, pedido que liga a máquina, e o que cada uma custa.
- **Continuidade**: depois de queda, reinício ou falta de internet, conversas, fila e cards seguem de onde pararam.
- **Endereços**: DNS pelo painel e servidores de desenvolvimento com endereço próprio, só para a equipe ou por link com prazo.
- **Instalador** de um comando para Linux, macOS e Termux, com conferência de soma, `otg doctor` e volta para a versão anterior.
- **Quatro idiomas**: português, espanhol, inglês e francês.
- Os apps levam a licença de cada biblioteca que usam.

### Limites conhecidos

- **Uma máquina tem um só usuário Linux para todos.** Terminais, agentes e o ajudante com root rodam com ele e se alcançam. O papel limita o que o painel aceita, não o que um agente faz. Para separar pessoas de verdade, use outro usuário Linux ou outra máquina.
- **O pacote do OTG não é assinado.** O instalador confere a soma, que pega um arquivo trocado no caminho, mas não quem tomasse a conta do projeto. [O que a soma garante](SECURITY.md#o-que-a-soma-garante).
- Ainda não dá para desligar o segundo fator de outra pessoa pelo painel.
- Provedores de nuvem, DNS e contas de agentes foram provados com serviços falsos, sem nenhuma conta real. Os textos em espanhol, inglês e francês não foram revisados por quem fala a língua.

## 0.3.1 e anteriores

Veja as [versões publicadas](../../releases).
