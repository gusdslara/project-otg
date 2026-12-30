/** #/compartilhado/<endereço>, ou nada. Fica fora da página para o console não a baixar sem precisar. */
export const sharedToken = (hash: string): string | undefined => /^#\/compartilhado\/([A-Za-z0-9_-]{20,})\/?$/.exec(hash)?.[1]
