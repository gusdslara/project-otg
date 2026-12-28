import type { Text } from '../../shared/contract.ts'
import { HttpError, type Data } from '../common.ts'

export const text = (words: string, params?: Text['params']): Text => ({ text: words, ...(params ? { params } : {}) })
export const say = ({ text, params }: Text) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params?.[name] ?? ''))
/** Refused with a sentence that carries values: the screen gets the sentence and the values apart, to say it in the language of who reads. */
export const refusal = (status: number, words: string, params: NonNullable<Text['params']>, data: Data = {}) => new HttpError(status, say({ text: words, params }), { template: words, params, ...data })
/** The sentence of an error, to be shown later. */
export const whyOf = ({ message, data }: HttpError): Text => typeof data.template === 'string' ? text(data.template, data.params) : text(message)

/** Said in more than one place, on the relay and on the machine. */
export const DISABLED = '{{name}} já existe, mas está desativado no painel da Hostinger. Ative-o lá, ou apague-o para o OTG criar outro.'
export const IN_USE = '{{name}} já está em uso ({{records}}).'
export const NOT_IN_ACCOUNT = 'O domínio {{zone}} não está na conta conectada ao painel.'
export const NOT_SHOWN = 'A Hostinger aceitou o pedido, mas ainda não mostra {{name}} como pedido. Confira de novo em alguns minutos.'
export const HOSTINGER_HERE = 'A chave da Hostinger não fica mais nas máquinas. Abra uma máquina no painel e conecte a conta em Ajustes, Provedor. Ela vale para todas.'
