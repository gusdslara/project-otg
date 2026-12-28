import { msg } from '@/lib/i18n'
import type { CloudAccountInput, CloudProvider } from '../../../../shared/cloud'

/** Um campo da credencial. secret: o que não se mostra enquanto é digitado. file: o conteúdo de um arquivo, colado ou escolhido. choices: uma de algumas, a primeira por padrão. */
export interface GuideField { id: string; label: string; secret?: true; optional?: true; hint?: string; example?: string; file?: true; choices?: { value: string; label: string; hint: string }[] }
/** O menor acesso que serve, pronto para copiar. O mesmo texto está em docs/nuvem.md, no bloco com este id, e um teste compara os dois. */
interface Policy { id: string; language: string; code: string; title: string; optional?: string }
export interface Guide {
  name: string
  /** Onde a chave é criada. */
  site: { label: string; href: string }
  steps: string[]; warning?: string
  policies: Policy[]
  /** O que impede de criar a chave, quando não é culpa de quem a cria. */
  stuck?: { title: string; text: string }
  fields: GuideField[]; expiry: string; /** A chave deste provedor sempre vence. */ expires?: true
}
const aws: GuideField[] = [
  { id: 'accessKeyId', label: msg('Id da chave de acesso'), example: 'AKIA…' }, { id: 'secretAccessKey', label: msg('Chave de acesso secreta'), secret: true },
  { id: 'regions', label: msg('Regiões'), optional: true, example: 'sa-east-1, us-east-1', hint: msg('Separadas por vírgula. Em branco, o OTG procura em todas as que a conta usa.') },
]
const key = { title: msg('Política de acesso'), language: 'json' }, AMAZON = 'https://console.aws.amazon.com/iam/home#/users'
export const EC2_POLICY = `{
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
}`
export const EC2_COST = `{
  "Version": "2012-10-17",
  "Statement": [
    { "Sid": "OtgCusto", "Effect": "Allow", "Action": ["ce:GetCostAndUsage"], "Resource": "*" }
  ]
}`
export const LIGHTSAIL_POLICY = `{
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
}`
export const MAGALU_POLICY = `virtual-machine.read
virtual-machine.write

vm_instance_list
vm_instance_get
vm_machine_type_list
vm_instance_action
vm_snapshot_list
vm_snapshot_get
vm_snapshot_create`
export const AZURE_VIEW = `{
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
}`
export const AZURE_ACT = `{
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
}`
const googleRole = (title: string, permissions: string[]) => 'title: ' + title + '\nstage: GA\nincludedPermissions:\n' + permissions.map(permission => '- ' + permission).join('\n')
export const GOOGLE_VIEW = googleRole('Project OTG - ver', ['compute.instances.list', 'compute.instances.get', 'compute.instances.getSerialPortOutput', 'compute.zoneOperations.get', 'monitoring.timeSeries.list'])
export const GOOGLE_ACT = googleRole('Project OTG - ligar e parar', ['compute.instances.start', 'compute.instances.stop', 'compute.instances.reset'])
const roles = (id: string, language: string, view: string, act: string): Policy[] => [{ id: id + '-ver', title: msg('Papel para ver'), language, code: view }, { id: id + '-agir', title: msg('Papel para ligar e parar'), language, code: act }]
const amazonSteps = [msg('No IAM da Amazon, crie um usuário só para o OTG, sem acesso ao console.'), msg('Anexe a ele a política abaixo, com o número da sua conta no lugar de 123456789012.'), msg('Ponha a etiqueta otg = sim em cada máquina que o OTG pode ligar e parar.'), msg('Crie uma chave de acesso para esse usuário e copie as duas partes: a secreta aparece uma vez só.')]

/** Os provedores a que o OTG se conecta hoje. O que não está aqui não é oferecido. */
export const guides: Partial<Record<CloudProvider, Guide>> = {
  hostinger: {
    name: 'Hostinger', site: { label: msg('Abrir a página API do hPanel'), href: 'https://hpanel.hostinger.com/api' },
    steps: [msg('No hPanel, abra a página API e crie um token só para o OTG.'), msg('Escolha a validade. Com uma data, o OTG avisa antes de vencer.'), msg('Copie o token: ele aparece uma vez só.')],
    policies: [], warning: msg('Este token pode tudo na conta, inclusive comprar e apagar máquinas: a Hostinger não oferece um menor. Quem tiver a chave tem a conta. Guarde-o só aqui.'),
    fields: [{ id: 'token', label: msg('Token da API'), secret: true }], expiry: msg('A Hostinger não informa a validade pela API. Informe a que você escolheu.'),
  },
  magalu: {
    name: 'Magalu Cloud', site: { label: msg('Ver na documentação da Magalu como criar'), href: 'https://docs.magalu.cloud/docs/account-management/turia/turia-iam/organization/how-to/manage-sa-apikes' },
    steps: [msg('No console, crie uma conta de serviço só para o OTG, em vez de usar a sua.'), msg('Dê a ela só as permissões da lista. Não dê as de criar e apagar máquina.'), msg('Crie a chave de API dela com os dois escopos do começo da lista e copie a chave.')],
    policies: [{ id: 'magalu', title: msg('Escopos e permissões'), language: '', code: MAGALU_POLICY }], fields: [{ id: 'key', label: msg('Chave de API'), secret: true }], expiry: msg('Se a chave tiver validade, informe para o OTG avisar antes.'),
  },
  'aws-ec2': { name: 'Amazon EC2', site: { label: msg('Abrir os usuários do IAM'), href: AMAZON }, steps: amazonSteps, policies: [{ ...key, id: 'aws-ec2', code: EC2_POLICY }, { id: 'aws-ec2-custo', title: msg('Política para ler o custo'), language: 'json', code: EC2_COST, optional: msg('Só se você quiser ver o gasto medido. A Amazon cobra US$ 0,01 por consulta, e ela fica desligada até alguém ligar no Financeiro.') }], fields: aws, expiry: msg('Se você troca a chave de tempos em tempos, informe a data para o OTG avisar antes.') },
  'aws-lightsail': { name: 'Amazon Lightsail', site: { label: msg('Abrir os usuários do IAM'), href: AMAZON }, steps: amazonSteps, policies: [{ ...key, id: 'aws-lightsail', code: LIGHTSAIL_POLICY }], fields: aws, expiry: msg('Se você troca a chave de tempos em tempos, informe a data para o OTG avisar antes.') },
  azure: {
    name: 'Microsoft Azure', site: { label: msg('Abrir os registros de aplicativo'), href: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade' },
    steps: [
      msg('No Microsoft Entra, em Registros de aplicativo, crie um só para o OTG. Copie o ID do aplicativo e o ID do diretório.'), msg('Em Certificados e segredos, crie um segredo e anote a validade. Copie o valor: ele aparece uma vez só.'),
      msg('No Cloud Shell, salve cada papel abaixo em um arquivo, com a sua assinatura e o seu grupo de recursos, e crie com az role definition create --role-definition @arquivo.json.'),
      msg('No grupo de recursos, em Controle de acesso (IAM), atribua os dois papéis ao aplicativo. Para o OTG ler o custo, atribua também o papel pronto Cost Management Reader.'),
    ],
    policies: roles('azure', 'json', AZURE_VIEW, AZURE_ACT),
    fields: [
      { id: 'tenant', label: msg('ID do diretório (locatário)'), example: '00000000-0000-0000-0000-000000000000' }, { id: 'client', label: msg('ID do aplicativo (cliente)'), example: '00000000-0000-0000-0000-000000000000' }, { id: 'secret', label: msg('Valor do segredo'), secret: true, hint: msg('É o valor, e não o ID do segredo.') },
      { id: 'subscription', label: msg('ID da assinatura'), example: '00000000-0000-0000-0000-000000000000' }, { id: 'groups', label: msg('Grupos de recursos'), example: 'rg-otg', hint: msg('Separados por vírgula. O OTG só enxerga as máquinas destes grupos.') },
    ],
    expires: true, expiry: msg('O segredo da Azure sempre vence, e ela não diz quando pela API. Informe a data que você escolheu: o OTG avisa 30 dias antes.'),
  },
  google: {
    name: 'Google Cloud', site: { label: msg('Abrir as contas de serviço'), href: 'https://console.cloud.google.com/iam-admin/serviceaccounts' },
    steps: [
      msg('No projeto das máquinas, crie uma conta de serviço só para o OTG.'), msg('No Cloud Shell, salve cada papel abaixo em um arquivo e crie com gcloud iam roles create, no mesmo projeto.'),
      msg('Dê à conta o papel de ver no projeto. O de ligar e parar pode ter uma condição, para valer só em algumas máquinas.'), msg('Na conta de serviço, em Chaves, crie uma chave do tipo JSON. O arquivo desce uma vez só.'),
    ],
    policies: roles('google', 'yaml', GOOGLE_VIEW, GOOGLE_ACT),
    stuck: { title: msg('O Google não deixou criar a chave?'), text: msg('A organização do projeto bloqueia chaves de conta de serviço, como já vem nas criadas desde maio de 2024. Quem administra a organização pode abrir uma exceção para este projeto na política iam.managed.disableServiceAccountKeyCreation. Sem a chave, o OTG não se conecta ao Google.') },
    fields: [
      { id: 'file', label: msg('Arquivo da chave (JSON)'), secret: true, file: true, hint: msg('Dele o OTG guarda só o projeto, a conta e a chave.') },
      { id: 'scope', label: msg('O que o OTG pode pedir'), choices: [{ value: 'act', label: msg('Ver, ligar e parar'), hint: msg('Precisa dos dois papéis.') }, { value: 'view', label: msg('Só ver'), hint: msg('Nem por engano ele liga ou para uma máquina com esta chave.') }] },
    ],
    expiry: msg('A chave do Google não vence sozinha. Se você a troca de tempos em tempos, informe a data para o OTG avisar antes.'),
  },
}
export const providerName = (id: CloudProvider) => guides[id]?.name ?? id
export const offered = Object.keys(guides) as CloudAccountInput['provider'][]
