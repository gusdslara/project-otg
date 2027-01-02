/**
 * Os modelos de cada agente que este programa já conhece. Servem só enquanto o agente instalado nunca disse a própria lista nesta máquina:
 * sem eles a escolha se reduziria a "Padrão", como se não houvesse outro. A lista do agente sempre ganha desta.
 * Do Claude vão os nomes curtos, que ele traduz para a versão de hoje e por isso não envelhecem.
 */
export const KNOWN_MODELS: Record<string, { id: string; label: string; default?: boolean }[]> = {
  claude: [{ id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'haiku', label: 'Haiku' }],
  antigravity: [{ id: 'gemini-4-neon', label: 'Gemini Neon' }, { id: 'gemini-4-helium', label: 'Gemini Helium' }],
  codex: [{ id: 'gpt-6-luna', label: 'GPT-6-Luna' }, { id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna' }],
}

/** De onde veio a lista de modelos de um agente. */
export interface ModelListing {
  /** agent: o agente disse agora. saved: a última que ele disse, guardada na máquina. known: ele nunca disse, e vão os que o OTG conhece. */
  from: 'agent' | 'saved' | 'known'
  /** A máquina está perguntando neste momento. */
  asking: boolean
  /** Quando o agente disse esta lista; null em known. */
  at: number | null
  /** Por que a última pergunta falhou; null quando deu certo ou ainda não terminou. */
  error: string | null
}
/** Resposta de POST agents, ação models. listed: o agente respondeu com a lista. */
export interface ModelsAsked { agent: string; listing: ModelListing }
