# O que mudou

Cada versão, do mais novo para o mais antigo. O que é preciso fazer ou saber antes de atualizar vem primeiro.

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
