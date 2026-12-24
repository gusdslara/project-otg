import { pcCapability } from '@/lib/agents'
import type { Inventory } from '@/lib/types'

type Source = Pick<Inventory, 'settings' | 'capabilities'>
type Provider = 'gemini' | 'openai'
const NAMES: Record<Provider, string> = { gemini: 'Gemini', openai: 'OpenAI' }
const provider = (value: unknown): Provider | undefined => value === 'gemini' || value === 'openai' ? value : undefined
const keyed = (inventory: Source, kind: Provider) => inventory.settings?.configured?.includes(kind + 'Key') ?? false

/**
 * Quem interpreta o comando rápido de verdade. O PC só usa o Gemini ou a OpenAI quando há chave e modelo;
 * sem um dos dois quem responde é o Claude do próprio PC, e a tela diz isso em vez de mostrar o provedor escolhido.
 */
export function commandVoice(inventory: Source): { value: Provider | 'claude'; hint: string } {
  const kind = provider(inventory.settings?.voiceKind)
  const model = inventory.settings?.voiceModel?.trim()
  if (kind && keyed(inventory, kind) && model) return { value: kind, hint: 'Quem interpreta os comandos é o ' + NAMES[kind] + ', com o modelo ' + model + '.' }
  const ability = pcCapability(inventory, 'command')
  if (!ability.ready) return { value: kind ?? 'claude', hint: ability.reason || 'O comando rápido não está pronto neste PC.' }
  const missing = !kind ? '' : !keyed(inventory, kind) ? ' Para usar o ' + NAMES[kind] + ', salve a chave dele em Integrações.' : ' Para usar o ' + NAMES[kind] + ', informe o modelo abaixo.'
  return { value: 'claude', hint: 'Quem interpreta os comandos agora é o Claude deste PC.' + missing }
}

/**
 * O ajuste de transcrição como ele vale de verdade. Sem escolha salva o PC dita com a primeira chave que houver
 * (Gemini, depois OpenAI), mas informa "off": quando o ditado está pronto mesmo assim, a tela mostra "Automática".
 */
export function transcriptionVoice(inventory: Source): { value: Provider | 'auto' | 'off'; auto: string; hint: string } {
  const ability = pcCapability(inventory, 'transcription')
  const first = (['gemini', 'openai'] as const).find(kind => keyed(inventory, kind))
  const auto = 'Automática' + (first ? ' (' + NAMES[first] + ')' : '')
  const chosen = provider(inventory.settings?.transcription)
  const usual = 'Usada no microfone dos campos de texto e nos áudios anexados. O áudio vai ao serviço escolhido, com a chave deste PC.'
  if (chosen) return { value: chosen, auto, hint: ability.ready ? usual : ability.reason || usual }
  if (ability.ready) return { value: 'auto', auto, hint: 'O ditado usa a chave ' + (first ? 'do ' + NAMES[first] + ' ' : '') + 'salva neste PC. Áudios anexados só são transcritos quando você escolhe um serviço.' }
  return { value: 'off', auto, hint: 'O ditado por este PC está desligado. Automática usa a primeira chave salva (Gemini ou OpenAI).' }
}
