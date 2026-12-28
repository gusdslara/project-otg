import { pcCapability } from '@/lib/agents'
import { msg, tr } from '@/lib/i18n'
import type { Inventory } from '@/lib/types'

type Source = Pick<Inventory, 'settings' | 'capabilities'>
type Provider = 'gemini' | 'openai'
const NAMES: Record<Provider, string> = { gemini: 'Gemini', openai: 'OpenAI' }
const phrases = (...items: string[]) => items.filter(Boolean).join(' ')
const provider = (value: unknown): Provider | undefined => value === 'gemini' || value === 'openai' ? value : undefined
const keyed = (inventory: Source, kind: Provider) => inventory.settings?.configured?.includes(kind + 'Key') ?? false

/**
 * Quem interpreta o comando rápido de verdade. A máquina diz em settings.effective.command (gemini, openai, claude ou null);
 * uma máquina antiga não diz, e aí vale a mesma regra dele: Gemini ou OpenAI só com chave e modelo, senão o Claude da própria máquina.
 * chooseClaude: a máquina aceita "Claude desta máquina" como escolha salva (as antigas recusam).
 */
export function commandVoice(inventory: Source): { value: Provider | 'claude'; hint: string; chooseClaude: boolean } {
  const settings = inventory.settings, effective = settings?.effective
  const chosen = provider(settings?.voiceKind)
  const model = settings?.voiceModel?.trim()
  const ability = pcCapability(inventory, 'command')
  const chooseClaude = effective !== undefined
  const used = effective ? effective.command ?? null : chosen && keyed(inventory, chosen) && model ? chosen : ability.ready ? 'claude' : null
  const real = provider(used)
  if (real) return { value: real, chooseClaude, hint: model && real === chosen ? tr('Quem interpreta os comandos é o {{name}}, com o modelo {{model}}.', { name: NAMES[real], model }) : tr('Quem interpreta os comandos é o {{name}}.', { name: NAMES[real] }) }
  if (used !== 'claude') return { value: chosen ?? 'claude', chooseClaude, hint: ability.reason || tr('O comando rápido não está pronto nesta máquina.') }
  const missing = !chosen ? '' : !keyed(inventory, chosen) ? tr('Para usar o {{name}}, salve a chave dele em Integrações.', { name: NAMES[chosen] }) : !model ? tr('Para usar o {{name}}, informe o modelo abaixo.', { name: NAMES[chosen] }) : ''
  return { value: 'claude', chooseClaude, hint: phrases(tr('Quem interpreta os comandos agora é o Claude desta máquina.'), missing) }
}

const HERE = msg('A fala vira texto nesta máquina, sem chave, e o áudio não sai dela. Vale para o microfone dos campos de texto e para os áudios e vídeos anexados.')

/**
 * O ajuste de transcrição como ele vale de verdade. Sem escolha salva a máquina usa o motor instalado nela ou, para o ditado,
 * a primeira chave que houver (Gemini, depois OpenAI), mas informa "off": quando o ditado está pronto mesmo assim, a tela mostra "Automática".
 * Quem dita vem de settings.effective.dictation; uma máquina antiga não diz, e aí vale a primeira chave salva.
 * local: o motor da máquina está instalado; undefined numa máquina antiga, que não aceita essa escolha.
 */
export function transcriptionVoice(inventory: Source): { value: Provider | 'local' | 'auto' | 'off'; auto: string; hint: string; local?: boolean } {
  const ability = pcCapability(inventory, 'transcription')
  const effective = inventory.settings?.effective, local = effective?.local
  if (inventory.settings?.transcription === 'local') return { value: 'local', auto: tr('Automática'), local, hint: effective?.transcription === 'local' ? tr(HERE) : ability.reason || tr('O motor de voz desta máquina não está pronto.') }
  if (effective?.dictation === 'local') return { value: 'auto', auto: tr('Automática (nesta máquina)'), local, hint: tr(HERE) }
  const first = effective ? provider(effective.dictation) : (['gemini', 'openai'] as const).find(kind => keyed(inventory, kind))
  const dictates = effective ? Boolean(first) : ability.ready
  // Sem ninguém ditando, "Automática" ainda diz de quem seria a chave, quando há uma salva.
  const named = first ?? (['gemini', 'openai'] as const).find(kind => keyed(inventory, kind))
  const auto = named ? tr('Automática ({{name}})', { name: NAMES[named] }) : tr('Automática')
  const chosen = provider(inventory.settings?.transcription)
  if (chosen) {
    const works = effective ? effective.transcription === chosen : ability.ready
    return { value: chosen, auto, local, hint: works ? tr('Usada no microfone dos campos de texto e nos áudios anexados. O áudio vai ao serviço escolhido, com a chave desta máquina.')
      : ability.reason || tr('O {{name}} foi escolhido, mas esta máquina não consegue transcrever com ele agora. Confira a chave em Integrações.', { name: NAMES[chosen] }) }
  }
  if (dictates) return { value: 'auto', auto, local, hint: phrases(first ? tr('O ditado usa a chave do {{name}} salva nesta máquina.', { name: NAMES[first] }) : tr('O ditado usa a chave salva nesta máquina.'), tr('Áudios anexados só são transcritos quando você escolhe um serviço.')) }
  return { value: 'off', auto, local, hint: phrases(tr('O ditado por esta máquina está desligado.'), local === false ? tr('Para falar sem chave, rode scripts/install-voice.sh na pasta do OTG desta máquina.') : '', local ? tr('Automática transcreve nesta máquina, sem chave.') : tr('Automática usa a primeira chave salva (Gemini ou OpenAI).')) }
}
