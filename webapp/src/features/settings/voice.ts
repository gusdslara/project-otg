import { pcCapability } from '@/lib/agents'
import type { Inventory } from '@/lib/types'

type Source = Pick<Inventory, 'settings' | 'capabilities'>
type Provider = 'gemini' | 'openai'
const NAMES: Record<Provider, string> = { gemini: 'Gemini', openai: 'OpenAI' }
const provider = (value: unknown): Provider | undefined => value === 'gemini' || value === 'openai' ? value : undefined
const keyed = (inventory: Source, kind: Provider) => inventory.settings?.configured?.includes(kind + 'Key') ?? false

/**
 * Quem interpreta o comando rápido de verdade. O PC diz em settings.effective.command (gemini, openai, claude ou null);
 * um PC antigo não diz, e aí vale a mesma regra dele: Gemini ou OpenAI só com chave e modelo, senão o Claude do próprio PC.
 * chooseClaude: o PC aceita "Claude deste PC" como escolha salva (os antigos recusam).
 */
export function commandVoice(inventory: Source): { value: Provider | 'claude'; hint: string; chooseClaude: boolean } {
  const settings = inventory.settings, effective = settings?.effective
  const chosen = provider(settings?.voiceKind)
  const model = settings?.voiceModel?.trim()
  const ability = pcCapability(inventory, 'command')
  const chooseClaude = effective !== undefined
  const used = effective ? effective.command ?? null : chosen && keyed(inventory, chosen) && model ? chosen : ability.ready ? 'claude' : null
  const real = provider(used)
  if (real) return { value: real, chooseClaude, hint: 'Quem interpreta os comandos é o ' + NAMES[real] + (model && real === chosen ? ', com o modelo ' + model : '') + '.' }
  if (used !== 'claude') return { value: chosen ?? 'claude', chooseClaude, hint: ability.reason || 'O comando rápido não está pronto neste PC.' }
  const missing = !chosen ? '' : !keyed(inventory, chosen) ? ' Para usar o ' + NAMES[chosen] + ', salve a chave dele em Integrações.' : !model ? ' Para usar o ' + NAMES[chosen] + ', informe o modelo abaixo.' : ''
  return { value: 'claude', chooseClaude, hint: 'Quem interpreta os comandos agora é o Claude deste PC.' + missing }
}

/**
 * O ajuste de transcrição como ele vale de verdade. Sem escolha salva o PC dita com a primeira chave que houver
 * (Gemini, depois OpenAI), mas informa "off": quando o ditado está pronto mesmo assim, a tela mostra "Automática".
 * Quem dita vem de settings.effective.dictation; um PC antigo não diz, e aí vale a primeira chave salva.
 */
export function transcriptionVoice(inventory: Source): { value: Provider | 'auto' | 'off'; auto: string; hint: string } {
  const ability = pcCapability(inventory, 'transcription')
  const effective = inventory.settings?.effective
  const first = effective ? provider(effective.dictation) : (['gemini', 'openai'] as const).find(kind => keyed(inventory, kind))
  const dictates = effective ? Boolean(first) : ability.ready
  // Sem ninguém ditando, "Automática" ainda diz de quem seria a chave, quando há uma salva.
  const named = first ?? (['gemini', 'openai'] as const).find(kind => keyed(inventory, kind))
  const auto = 'Automática' + (named ? ' (' + NAMES[named] + ')' : '')
  const chosen = provider(inventory.settings?.transcription)
  const usual = 'Usada no microfone dos campos de texto e nos áudios anexados. O áudio vai ao serviço escolhido, com a chave deste PC.'
  if (chosen) {
    const works = effective ? effective.transcription === chosen : ability.ready
    return { value: chosen, auto, hint: works ? usual : ability.reason || 'O ' + NAMES[chosen] + ' foi escolhido, mas este PC não consegue transcrever com ele agora. Confira a chave em Integrações.' }
  }
  if (dictates) return { value: 'auto', auto, hint: 'O ditado usa a chave ' + (first ? 'do ' + NAMES[first] + ' ' : '') + 'salva neste PC. Áudios anexados só são transcritos quando você escolhe um serviço.' }
  return { value: 'off', auto, hint: 'O ditado por este PC está desligado. Automática usa a primeira chave salva (Gemini ou OpenAI).' }
}
