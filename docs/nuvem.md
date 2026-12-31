# Ligar e parar a máquina pelo provedor

Com a conta do provedor conectada, o painel liga, para e reinicia a máquina inteira, e mostra o que o provedor sabe dela quando o OTG de lá não responde. Funciona com **Hostinger**, **Magalu Cloud**, **Amazon EC2**, **Amazon Lightsail**, **Microsoft Azure** e **Google Cloud**. Os exemplos usam máquinas chamadas `vps-dev` e `vps-deploy` e o IP `203.0.113.10`: troque pelos seus.

1. [O que o OTG faz e o que ele nunca faz](#1-o-que-o-otg-faz-e-o-que-ele-nunca-faz)
2. [Antes de começar](#2-antes-de-começar)
3. [Criar a chave](#3-criar-a-chave)
4. [Conectar e vincular](#4-conectar-e-vincular)
5. [Onde o painel roda](#5-onde-o-painel-roda)
6. [Parar, ligar e reiniciar](#6-parar-ligar-e-reiniciar)
7. [A primeira prova, começando só por ler](#7-a-primeira-prova-começando-só-por-ler)
8. [Quando algo não funciona](#8-quando-algo-não-funciona)
9. [Desconectar](#9-desconectar)

## 1. O que o OTG faz e o que ele nunca faz

| Faz | Nunca faz |
| --- | --- |
| Lê as máquinas da conta: nome, IP, região, tamanho e estado | Criar, apagar, recriar, redimensionar ou comprar máquina |
| Liga, para e reinicia a máquina que você vinculou | Forçar a parada de uma máquina que não quer parar, ou jogar fora o disco dela para isso |
| Lê o console e as ações, onde o provedor entrega | Voltar uma cópia por cima da máquina |
| Lê CPU e rede medidos pelo provedor (menos na Magalu), só com a máquina sem responder | Trocar senha, chave ssh, disco, rede ou firewall |
| Faz uma cópia da máquina, na Hostinger e na Magalu | Parar a máquina em que o painel roda |

A lista do que pode sair do painel está fixa no código (`src/cloud`). Um pedido fora dela é recusado antes de sair, mesmo quando a chave permitiria. A IA não liga nem para máquina: isso é de uma pessoa ou de uma regra que uma pessoa criou.

**Parar nem sempre baixa a conta.**

| Provedor | Parada, o que continua cobrado | IP ao ligar de novo | Cópia | Console |
| --- | --- | --- | --- | --- |
| Hostinger | o plano inteiro | confira: o OTG avisa se mudar | uma só, vale 1 dia, e a nova apaga a anterior | só no painel deles |
| Magalu Cloud | volumes extras (regra de hoje, pode mudar) | o mesmo: o IP público é um recurso à parte. O OTG avisa se mudar | várias; voltar uma cria outra máquina | só com a máquina ligada |
| Amazon EC2 | discos e IP fixo | muda, se não for um IP fixo (Elastic IP) | não faz | minutos depois de ligar ou parar |
| Amazon Lightsail | o plano inteiro, até a máquina ser apagada | muda, se não for um IP estático | não faz | só no painel deles |
| Microsoft Azure | discos e IP fixo, **se a máquina for liberada** (é o que o OTG faz) | não muda, se for um IP estático | não faz | com o diagnóstico de inicialização ligado |
| Google Cloud | discos e IP fixo | pode mudar: o Google não diz se é fixo | não faz | só com a máquina ligada |

**Azure: desligada não é liberada.** Quem desliga o sistema por dentro (`shutdown`) deixa a máquina **desligada e cobrada por inteiro**. O painel mostra **Desligada, mas cobrando** e oferece **Liberar a máquina**. Para o OTG, parar na Azure é sempre liberar. O disco temporário é apagado ao liberar: não guarde nada nele.

**Google: reiniciar pelo provedor é forçar.** É como tirar da tomada, e pode estragar arquivos. O painel usa o sistema da própria máquina quando ela responde, e só sem isso oferece **Forçar reinício**. Uma máquina com disco SSD local não para pelo OTG: o disco se perderia.

## 2. Antes de começar

- O painel precisa do **Postgres** (o instalador já o monta). Sem banco, a parte Provedor não aparece.
- Quem conecta contas e vincula máquinas é quem administra as máquinas. Quem liga e para precisa da permissão **Ligar e parar a máquina**. As duas pedem a senha de novo.
- A chave fica só no painel, cifrada no banco. Ela não vai para as máquinas, não aparece em log e não volta para a tela: dela só se veem os quatro últimos caracteres.
- A chave do cofre fica na pasta de `OTG_STATE_DIR` do painel, fora do banco. Restaurou o banco em outro servidor sem essa pasta? O painel pede as chaves de novo.

## 3. Criar a chave

Crie uma chave **só para o OTG**, com o menor acesso que serve, e anote a validade: o painel avisa antes de vencer. Vencida, ele não consegue religar a máquina.

### Hostinger

1. No hPanel, abra a página [API](https://hpanel.hostinger.com/api) e crie um token.
2. Escolha a validade e copie o token. Ele aparece uma vez só.
3. No OTG, informe também a data: a Hostinger não diz a validade pela API.

A mesma conta serve aos domínios, para você e para as IAs das conversas, como em [Servidores de dev e nomes no DNS](servidores-de-dev.md#em-uma-conversa).

Quem já tem o token em um arquivo pode conectar pelo terminal do servidor do painel, sem o token aparecer na tela nem no histórico. Depois, reinicie o painel:

```sh
docker compose exec -T relay node src/main.ts setup hostinger --stdin < arquivo-do-token
docker compose restart relay
```

> **O token da Hostinger pode tudo na conta**, inclusive comprar e apagar máquinas. Não existe um com acesso menor. Quem tiver o token tem a conta: não o reaproveite em outros programas, e revogue-o no hPanel se deixar de usar.

### Magalu Cloud

1. No console, crie uma **conta de serviço** só para o OTG, em vez de usar a sua.
2. Crie a [chave de API](https://docs.magalu.cloud/docs/account-management/turia/turia-iam/organization/how-to/manage-sa-apikes) dela com os dois escopos do começo da lista, e dê a ela só as permissões que vêm depois:

```text magalu
virtual-machine.read
virtual-machine.write

vm_instance_list
vm_instance_get
vm_machine_type_list
vm_instance_action
vm_snapshot_list
vm_snapshot_get
vm_snapshot_create
```

O escopo `virtual-machine.write` é o que liga e desliga, e é o mesmo que cria e apaga. Por isso as permissões da conta de serviço importam: **não** dê `vm_instance_create` nem `vm_instance_delete`.

### Amazon EC2

1. No [IAM](https://console.aws.amazon.com/iam/home#/users), crie um usuário só para o OTG, **sem** acesso ao console.
2. Crie uma política com o texto abaixo, com o número da sua conta no lugar de `123456789012`, e anexe a ele.
3. Ponha a etiqueta `otg` = `sim` em cada máquina que o OTG pode ligar e parar. Sem ela, a Amazon recusa.
4. Crie uma chave de acesso para o usuário e copie as duas partes.

```json aws-ec2
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "OtgVer",
      "Effect": "Allow",
      "Action": ["ec2:DescribeInstances", "ec2:DescribeRegions", "cloudwatch:GetMetricStatistics"],
      "Resource": "*"
    },
    {
      "Sid": "OtgLigarParar",
      "Effect": "Allow",
      "Action": ["ec2:StartInstances", "ec2:StopInstances", "ec2:RebootInstances", "ec2:GetConsoleOutput"],
      "Resource": "arn:aws:ec2:*:123456789012:instance/*",
      "Condition": { "StringEquals": { "aws:ResourceTag/otg": "sim" } }
    }
  ]
}
```

Para ver no Financeiro o gasto medido, anexe também esta. A Amazon cobra US$ 0,01 por página de cada consulta, e por isso ela fica desligada até alguém ligar no Financeiro:

```json aws-ec2-custo
{
  "Version": "2012-10-17",
  "Statement": [
    { "Sid": "OtgCusto", "Effect": "Allow", "Action": ["ce:GetCostAndUsage"], "Resource": "*" }
  ]
}
```

### Amazon Lightsail

O mesmo caminho, com esta política:

```json aws-lightsail
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "OtgVer",
      "Effect": "Allow",
      "Action": ["lightsail:GetRegions", "lightsail:GetInstances", "lightsail:GetInstance", "lightsail:GetInstanceMetricData", "lightsail:GetOperationsForResource", "lightsail:GetBundles", "lightsail:GetCostEstimate"],
      "Resource": "*"
    },
    {
      "Sid": "OtgLigarParar",
      "Effect": "Allow",
      "Action": ["lightsail:StartInstance", "lightsail:StopInstance", "lightsail:RebootInstance"],
      "Resource": "arn:aws:lightsail:*:123456789012:Instance/*",
      "Condition": { "StringEquals": { "aws:ResourceTag/otg": "sim" } }
    }
  ]
}
```

Nos dois da Amazon você pode informar as regiões, como `sa-east-1, us-east-1`. Em branco, o OTG procura em todas as que a conta usa, e demora mais.

### Microsoft Azure

1. No [Microsoft Entra](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade), em **Registros de aplicativo**, crie um só para o OTG. Copie o **ID do aplicativo** e o **ID do diretório**.
2. Em **Certificados e segredos**, crie um segredo, anote a validade e copie o **valor**. Ele aparece uma vez só.
3. No Cloud Shell, salve cada papel em um arquivo, com a sua assinatura e o seu grupo de recursos no lugar das chaves, e crie: `az role definition create --role-definition @arquivo.json`.
4. No **grupo de recursos**, em **Controle de acesso (IAM)**, atribua os dois papéis ao aplicativo.

```json azure-ver
{
  "Name": "Project OTG - ver",
  "IsCustom": true,
  "Description": "list, state, address, metrics, console",
  "Actions": [
    "Microsoft.Compute/virtualMachines/read",
    "Microsoft.Compute/virtualMachines/instanceView/read",
    "Microsoft.Compute/virtualMachines/retrieveBootDiagnosticsData/action",
    "Microsoft.Network/networkInterfaces/read",
    "Microsoft.Network/publicIPAddresses/read",
    "Microsoft.Insights/metrics/read"
  ],
  "NotActions": [], "DataActions": [], "NotDataActions": [],
  "AssignableScopes": ["/subscriptions/{assinatura}/resourceGroups/{grupo}"]
}
```

```json azure-agir
{
  "Name": "Project OTG - ligar e parar",
  "IsCustom": true,
  "Description": "start, deallocate, restart",
  "Actions": [
    "Microsoft.Compute/virtualMachines/start/action",
    "Microsoft.Compute/virtualMachines/deallocate/action",
    "Microsoft.Compute/virtualMachines/restart/action"
  ],
  "NotActions": [], "DataActions": [], "NotDataActions": [],
  "AssignableScopes": ["/subscriptions/{assinatura}/resourceGroups/{grupo}"]
}
```

`powerOff` fica de fora de propósito: ele desliga sem liberar, e a conta continua igual. Informe no painel o nome de cada grupo, separado por vírgula: o OTG só enxerga as máquinas deles. O segredo sempre vence, e a Azure não diz quando pela API. Informe a data: o painel avisa 30, 7 e 1 dia antes.

### Google Cloud

1. No projeto das máquinas, crie uma [conta de serviço](https://console.cloud.google.com/iam-admin/serviceaccounts) só para o OTG. O projeto precisa ter a Compute Engine API e a Cloud Monitoring API ligadas.
2. No Cloud Shell, salve cada papel em um arquivo e crie no mesmo projeto: `gcloud iam roles create otgVer --project=exemplo-projeto --file=ver.yaml`, e o mesmo com `otgLigarParar`.
3. Dê à conta o papel de ver no projeto. O de ligar e parar pode ter uma condição, para valer só em uma máquina: `resource.name == "projects/exemplo-projeto/zones/southamerica-east1-b/instances/vps-dev"`.
4. Na conta de serviço, em **Chaves**, crie uma chave do tipo **JSON** e entregue o arquivo ao painel.

```yaml google-ver
title: Project OTG - ver
stage: GA
includedPermissions:
- compute.instances.list
- compute.instances.get
- compute.instances.getSerialPortOutput
- compute.zoneOperations.get
- monitoring.timeSeries.list
```

```yaml google-agir
title: Project OTG - ligar e parar
stage: GA
includedPermissions:
- compute.instances.start
- compute.instances.stop
- compute.instances.reset
```

Do arquivo o painel guarda só o projeto, a conta e a chave. O endereço que vem nele é ignorado: a assinatura vai sempre ao endereço oficial do Google. Com **Só ver**, a chave pede acesso só de leitura e nada liga nem para com ela.

**O Google não deixou criar a chave?** As organizações criadas desde maio de 2024 já vêm com isso bloqueado. Quem administra a organização pode abrir uma exceção para o projeto na política `iam.managed.disableServiceAccountKeyCreation`. Entrar sem chave (Workload Identity Federation) ainda não existe no OTG.

## 4. Conectar e vincular

1. Abra a máquina no painel, **Ajustes**, parte **Provedor**, e toque em **Conectar provedor**.
2. Escolha o provedor, cole a chave e toque em **Testar e conectar**. O teste só lê.
3. O painel mostra as máquinas da conta e marca a que parece ser esta, pelo IP ou pelo que a própria máquina diz. Confira o nome, o IP e a região e toque em **É esta**.

Em **Ajustes, Provedor**, a linha **Vínculo** diz se a própria máquina confirmou qual ela é. No EC2, na Azure e no Google ela confirma sozinha. Nos outros três não há como, e vale a escolha da pessoa.

**Máquina de produção.** A máquina com o papel Deploy, a que tem site público no ar e a que ficou sem papel escolhido são tratadas como produção: para só com o nome digitado, e nunca sozinha. A marca não sai por engano: tirar pede a senha e o nome da máquina.

**Dois OTGs na mesma máquina.** Um OTG que diz rodar na mesma máquina que outro já vinculado não recebe o vínculo dele sozinho: qualquer programa de lá poderia dizer isso. Quem administra as máquinas é avisado. Se for verdade, abra **Provedor** nesse OTG e escolha a mesma máquina do provedor. Se não for, confira o que roda nele e gere outro código. Até alguém confirmar, ele não liga nem mostra a outra máquina, mas entra na conta da parada, por cautela. Depois de confirmado, liga, para e reinicia só quem tem a permissão nos dois.

**Quem vê o quê.** Quem só vê a máquina recebe o provedor e o estado dela. O nome da conta, o IP e o tamanho lidos no provedor e a validade da chave são de quem pode ligar e parar.

## 5. Onde o painel roda

O painel é a tela em que você aperta **Ligar**. Se a máquina dele parar, ninguém a liga de volta por ali. Por isso o OTG pergunta, antes da primeira parada, em que máquina ele roda e de quais outras depende (a do banco, a que recebe o endereço). Essas não param pelo painel. Até a pergunta ser respondida, nenhuma para.

O OTG também confere para onde aponta o endereço por onde o painel é aberto. Se o DNS falha, vale o último endereço conhecido. Se nunca deu para conferir, nenhuma máquina para até o nome responder ou você dizer de novo onde o painel roda.

A do painel ainda pode **reiniciar** pelo próprio sistema, se [Sempre ligado](continuidade.md) estiver sem pendências.

## 6. Parar, ligar e reiniciar

No menu da máquina, **Parar a máquina** abre uma prévia: qual máquina é no provedor, o que está rodando, quem está com ela aberta, os sites que saem do ar e o que continua cobrado. Com trabalho em andamento há duas saídas:

- **Esperar terminarem**: para quando tudo acabar, por até 4 horas. Enquanto espera, dá para cancelar.
- **Parar**: pede que cada conversa feche a etapa em que está, e então para. Ao ligar, as conversas e os cards retomam de onde pararam.

Uma **publicação** em andamento nunca é cortada: a parada espera.

Se a máquina não diz o que está rodando nela (sem resposta, ou com um OTG anterior à versão 3), **Esperar terminarem** não aparece: não há como saber quando terminou.

Se algo muda entre a prévia e o clique, a parada não sai e a prévia volta atualizada: outro trabalho, outra pessoa com a máquina aberta ou outro vínculo com o provedor.

A prévia lista os endereços que apontam para a máquina. Os de projetos que você não alcança entram só na conta.

Cada ação aparece em etapas no bloco da máquina. Se o provedor não confirmar no prazo, o painel diz **sem confirmação** e continua conferindo. Ele não manda o pedido de novo: repetir uma parada às cegas poderia derrubar uma máquina que você acabou de ligar.

## 7. A primeira prova, começando só por ler

Faça nesta ordem, com o painel do provedor aberto em outra aba. Use uma máquina que **não** é de produção e que não guarda nada único. Pare na primeira diferença entre as duas telas.

**Só leitura. Nada muda na conta.**

1. Na Amazon, crie a política primeiro só com o bloco `OtgVer`. Na Azure e no Google, atribua primeiro só o papel de ver. Na Magalu, dê só as permissões que terminam em `_list` e `_get`. Na Hostinger isso não existe: siga só os passos de leitura.
2. Conecte a conta. A lista tem de mostrar as mesmas máquinas do provedor, com o mesmo nome, IP, região e estado.
3. Vincule `vps-dev`. Em **Ajustes, Provedor**, confira IP, tamanho e a linha **Vínculo**.
4. Abra **Ver log do provedor**. Compare as ações com as do provedor.
5. Responda onde o painel roda. Na máquina dele, **Parar a máquina** tem de ficar fechado, com o motivo.
6. Em `vps-dev`, toque em **Parar a máquina**, leia a prévia inteira e toque em **Cancelar**. O estado no provedor não pode mudar. No EC2 com a chave só de leitura, a prévia já avisa que ela não pode parar.

**A primeira parada.**

7. Dê à chave o resto da política. Anote o IP e feche o que importa em `vps-dev`.
8. Pare `vps-dev`. O bloco passa por **Preparando a parada** e **Parando** até **Parada por** você. Confira no provedor: um pedido de parada, e só um.
9. Toque em **Ligar a máquina**. Espere o bloco voltar às medidas. Confira o IP, o ssh e um site.
10. Repita com uma conversa trabalhando: ela tem de continuar de onde parou depois de ligar.
11. Reinicie pelo menu e confira o tempo que levou.

**As recusas.**

12. No EC2, tire `ec2:StartInstances` da política, espere um minuto e tente parar. O painel tem de recusar, porque a máquina não voltaria. Devolva a permissão. No Google o painel também pergunta antes. Nos outros provedores não há como: até a primeira vez que o OTG ligar a máquina, a prévia avisa que não sabe se a chave pode. Se o provedor recusar uma vez ligar a máquina, o painel anota e não a para mais com aquela chave: corrija a permissão e informe a chave de novo, ou ligue a máquina pelo painel do OTG.
13. Troque a chave por uma errada em **Trocar a chave**. O painel recusa e mantém a anterior.

**Se algo der errado**, ligue a máquina pelo painel do próprio provedor: o OTG percebe e se acerta sozinho. Só depois de uma semana sem surpresa vincule uma máquina de produção.

## 8. Quando algo não funciona

| O painel diz | O que fazer |
| --- | --- |
| O provedor recusou a chave | Crie outra e use **Trocar a chave**. Na Amazon, confira também se as duas partes são do mesmo par |
| A chave não tem permissão para isto | Compare a política com a desta página. Na Amazon, veja se a máquina tem a etiqueta `otg` = `sim` |
| O relógio da máquina do painel está errado | Acerte a hora do servidor do painel: a Amazon e o Google recusam pedidos com mais de 5 minutos de diferença |
| Desligada, mas cobrando | Só na Azure: alguém desligou o sistema por dentro. Use **Liberar a máquina** |
| A Azure não entregou o console | Ligue o **diagnóstico de inicialização** da máquina, com a conta de armazenamento gerenciada |
| O provedor está sem vaga | Na nuvem pública a região pode lotar. Tente de novo em alguns minutos, ou ligue pelo provedor |
| Sem confirmação | Abra o log do provedor. O painel continua conferindo e avisa quando souber |
| A máquina ligou, mas o OTG não respondeu | A máquina está no ar sem o OTG. Entre por ssh e rode `otg doctor` |
| O provedor recusou ligar esta máquina com a chave desta conta | Corrija a permissão no provedor e use **Trocar a chave**, mesmo com a mesma chave. Um **Ligar** que o provedor aceite também resolve |
| Diz rodar nesta mesma máquina, e ninguém confirmou | Outro OTG diz ser desta máquina. Veja [Dois OTGs na mesma máquina](#4-conectar-e-vincular) |
| Os OTGs desta máquina têm vínculos diferentes | Dois OTGs da mesma máquina foram vinculados a máquinas diferentes. Desvincule o errado |
| Pelo IP, esta é outra máquina do painel | O vínculo aponta para a máquina de outro bloco. Confira e vincule a certa |
| Não deu para conferir para onde o endereço do painel aponta | Confira o DNS do nome mostrado, ou responda outra vez onde o painel roda |
| O IP mudou | Atualize o DNS e o ssh. Um IP fixo evita isso |
| No provedor, este nome agora é de outra máquina | Alguém recriou a máquina. Confira e vincule de novo |

## 9. O gasto medido no Financeiro

O OTG pergunta ao provedor **uma vez por dia por conta**, por mais que a tela seja aberta, e guarda o valor com a origem, o período e a hora da consulta. O período vai até ontem. Depois que o mês acaba, ele é lido mais uma vez a partir do dia 5, porque os provedores ainda lançam coisas nele. Até essa leitura a tela diz que o valor está incompleto. Um mês que ficou para trás é lido quando a consulta volta, até 12 meses depois; se ele não puder ser lido, o mês corrente continua, em dias alternados. Uma recusa ou um limite só do gasto não impede ligar nem parar as máquinas.

| Provedor | O que aparece | O que a chave precisa |
| --- | --- | --- |
| Magalu Cloud | O consumo, por máquina, e o preço de lista como sugestão | A consulta de consumo é da API pública. Se ela recusar a conta de serviço, a tela diz |
| Amazon EC2 | O gasto do Cost Explorer. **Desligado** até um administrador ligar em **Financeiro, Moedas e quem vê**: a Amazon cobra US$ 0,01 por página, cerca de US$ 0,30 por mês | `ce:GetCostAndUsage`, na política à parte |
| Amazon Lightsail | A estimativa de cada máquina, e o preço do plano como sugestão | `GetCostEstimate` e `GetBundles`, já na política |
| Microsoft Azure | O custo de cada máquina, com o disco, a rede e o IP dela | O papel pronto **Cost Management Reader** no grupo de recursos |
| Hostinger | Só o preço do plano e o da renovação, como sugestão | O mesmo token |
| Google Cloud | Nada: ele não informa o gasto pela API. Use o valor da fatura | |

- **Um valor só conta.** Com o informado e o medido da mesma máquina, conta o informado, até alguém trocar. A troca vale do mês escolhido em diante, e os meses de antes ficam como foram. Sem informado, conta o medido, e a tela diz isso. Domínio, assinatura de IA, programa e manutenção informados contam sempre, porque não vêm na conta do provedor.
- **Sugestão não conta.** **Usar este valor** copia o preço para um custo informado.
- **Outros da conta** são créditos, impostos e serviços que não são de uma máquina. O OTG não divide. Eles ficam fora do total quando uma máquina daquela conta usa o valor informado, que já pode incluir isso. Vale para todas as máquinas vinculadas à mesma conta do provedor, também por outra ligação ou pelo outro serviço da Amazon.
- **EC2 e Lightsail da mesma conta:** cada máquina do Lightsail aparece com a estimativa dela, e o resto do que a fatura cobra pelo Lightsail entra em **Outros da conta**.
- **Dois OTGs na mesma máquina** têm um custo só. O informado em qualquer um deles vale para os dois.
- **Na Amazon, por máquina**, ponha em cada uma a etiqueta `otg-maquina` com um nome só dela e ative essa etiqueta em **Billing, Cost allocation tags**. Leva até 24 horas para valer, e não vale para trás. Sem ela, tudo aparece em **Outros da conta**.
- Moedas diferentes nunca são somadas nem comparadas.

## 10. Desconectar

**Ajustes, Provedor, Desvincular** solta só aquela máquina. Para apagar a chave do painel, abra **Trocar a conta ou a máquina** e use a lixeira da conta. As máquinas continuam como estão. Depois, **revogue a chave também no provedor**: apagar aqui não a cancela lá.
