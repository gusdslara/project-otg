/** Quando o pedido vai com a instrução de afiar: sempre, só o que foi falado, ou nunca. */
export const SHARPEN = ['all', 'voice', 'off'] as const
export type Sharpen = typeof SHARPEN[number]
export const isSharpen = (value: unknown): value is Sharpen => SHARPEN.includes(value as Sharpen)
