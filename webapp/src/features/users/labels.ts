import { opVerb } from '@/features/ops/verbs'
import type { AuditEntry, Capability, OpId, User } from '@/lib/contract'
import { msg } from '@/lib/i18n'

type Tone = 'busy' | 'warn' | 'done' | 'error' | 'idle'
export const userStates: Record<User['state'], { label: string; tone: Tone }> = { active: { label: msg('ativo'), tone: 'done' }, invited: { label: msg('convidado'), tone: 'warn' }, disabled: { label: msg('desativado'), tone: 'idle' } }
export const results: Record<AuditEntry['result'], { label: string; tone: Tone }> = { ok: { label: msg('feito'), tone: 'done' }, started: { label: msg('começou'), tone: 'busy' }, denied: { label: msg('negado'), tone: 'error' }, failed: { label: msg('falhou'), tone: 'error' } }

/** O que um administrador soma ao papel, dito pelo que a pessoa passa a fazer. */
export const extras: Partial<Record<Capability, { label: string; hint: string }>> = {
  'sessions.general': { label: msg('Conversa geral'), hint: msg('Conversar com a IA fora de um projeto, na pasta dela nesta máquina.') },
  'services.control': { label: msg('Ligar e parar serviços'), hint: msg('Contêineres, serviços e sites que ela alcança.') },
  'tools.manage': { label: msg('Instalar ferramentas'), hint: msg('Linguagens, bancos e agentes de IA.') },
  'system.manage': { label: msg('Mudar o sistema'), hint: msg('Swap, atualizações, firewall e reinício da máquina inteira.') },
  'terminal.open': { label: msg('Terminal'), hint: msg('Roda qualquer comando com o usuário Linux do OTG: alcança todos os arquivos dele e os terminais das outras pessoas.') },
  'desktop.open': { label: msg('Área de trabalho'), hint: msg('Vê e usa a tela da máquina, com tudo o que estiver aberto nela.') },
  'devices.connect': { label: msg('Ligar aparelhos por adb'), hint: msg('Liga um celular Android a esta máquina. Os agentes e os programas dela passam a controlar o aparelho.') },
  'machines.power': { label: msg('Ligar e parar a máquina'), hint: msg('Liga, para e reinicia a máquina inteira pelo provedor de nuvem.') },
  'settings.manage': { label: msg('Ajustes da máquina'), hint: msg('Chaves, voz, limites de aviso e domínios.') },
}

/** O nome do que ficou no registro. O que não está aqui aparece como veio. */
const actions: Record<string, string> = {
  login: msg('Entrou'), device: msg('Entrou pelo aplicativo'), setup: msg('Ativou este OTG'), invite: msg('Usou um convite'), elevate: msg('Confirmou a senha'),
  'PATCH me': msg('Mudou a própria conta'), 'me/password': msg('Trocou a senha'), 'me/totp': msg('Mudou o segundo fator'), 'DELETE me/logins/:id': msg('Encerrou um acesso'),
  users: msg('Convidou uma pessoa'), 'PATCH users/:id': msg('Mudou uma pessoa'), 'DELETE users/:id': msg('Removeu uma pessoa'), 'users/:id/invite': msg('Gerou um link de acesso'),
  groups: msg('Criou um grupo'), 'PATCH groups/:id': msg('Mudou um grupo'), 'DELETE groups/:id': msg('Removeu um grupo'),
  machines: msg('Cadastrou uma máquina'), 'PATCH machines/:id': msg('Mudou uma máquina'), 'DELETE machines/:id': msg('Removeu uma máquina'), 'hosts/:id/enrollment': msg('Gerou um código de instalação'), 'DELETE hosts/:id/enrollment': msg('Cancelou um código de instalação'),
  pair: msg('Pareou um aparelho'), recover: msg('Recuperou o acesso pelo servidor'), 'host enroll': msg('Conectou com o código de instalação'), 'host devices': msg('Apresentou um acesso de outro lugar'), 'me/request-access': msg('Pediu acesso'),
  'terminal open': msg('Abriu um terminal'), 'desktop open': msg('Abriu a área de trabalho'), 'devices/adb pair': msg('Pareou um aparelho por adb'), 'devices/adb open': msg('Ligou um aparelho por adb'), 'devices/adb close': msg('Desligou um aparelho por adb'), 'devices/adb end': msg('Acabou o acesso de um aparelho por adb'), 'devices approve': msg('Aprovou um aparelho'), 'devices revoke': msg('Revogou um aparelho'), 'devices terminal': msg('Mudou o terminal de um aparelho'), 'devices create': msg('Pareou um aparelho'),
  'finance/items': msg('Informou um custo'), 'PATCH finance/items': msg('Mudou um custo'), 'DELETE finance/items': msg('Apagou um custo'), 'finance/prices': msg('Mudou o preço de um custo'), 'DELETE finance/prices': msg('Tirou um preço de um custo'),
  'finance/devices': msg('Informou um aparelho'), 'PATCH finance/devices': msg('Mudou um aparelho'), 'DELETE finance/devices': msg('Apagou um aparelho'), 'finance/energy': msg('Informou a energia de uma máquina'), 'DELETE finance/energy': msg('Apagou a energia de uma máquina'),
  'cloud/accounts': msg('Conectou uma conta de nuvem'), 'PATCH cloud/accounts/:id': msg('Mudou uma conta de nuvem'), 'DELETE cloud/accounts/:id': msg('Desconectou uma conta de nuvem'), 'machines/:id/cloud': msg('Mudou o vínculo da máquina com a nuvem'),
  'machines/:id/power/start': msg('Ligou a máquina'), 'machines/:id/power/run': msg('Parou ou reiniciou a máquina'), 'machines/:id/power/hold': msg('Mudou até quando a máquina fica ligada'), 'PATCH machines/:id/power': msg('Mudou a regra de parada da máquina'),
  'GET machines/:id/power/log': msg('Leu o log da máquina no provedor'), 'machines/:id/snapshots': msg('Criou uma cópia da máquina'), 'machines/:id/wake': msg('Guardou um pedido para a máquina'), 'DELETE machines/:id/wake/:job': msg('Cancelou um pedido guardado'),
  'names/run': msg('Mudou um endereço (DNS)'), 'machine prepare-stop': msg('Preparou a máquina para parar'), 'machine cancel-stop': msg('Cancelou a parada da máquina'),
  'dev up': msg('Ligou um servidor de desenvolvimento'), 'dev down': msg('Parou um servidor de desenvolvimento'), 'dev restart': msg('Reiniciou um servidor de desenvolvimento'), 'dev configure': msg('Mudou um servidor de desenvolvimento'), 'dev share': msg('Mudou quem abre um servidor de desenvolvimento'),
  'finance/settings': msg('Mudou as moedas do Financeiro'), 'finance/sources': msg('Mudou qual valor de uma máquina conta no total'), 'finance/clouds': msg('Mudou a consulta de custo da Amazon'), 'finance/access': msg('Mudou quem vê o Financeiro'),
}
/** O nome do que foi feito; uma operação da máquina usa o verbo do botão dela. Sem nome conhecido, a tela mostra como veio. */
export const actionLabel = (action: string): string | undefined => actions[action] ?? opVerb[/^ops run (.+)$/.exec(action)?.[1] as OpId]
