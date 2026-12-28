import { msg } from '@/lib/i18n'

/** O que a máquina escreve na conversa ao continuar depois de uma queda (WENT_ON em src/retries.ts), em português: a tela traduz com shared/i18n/<idioma>/sempre.json. */
export const said = [
  msg('O serviço do OTG reiniciou no meio do trabalho. A IA continuou de onde parou.'),
  msg('A IA tinha ficado sem rede. Ela continuou de onde parou.'),
  msg('O limite de uso da IA voltou. Ela continuou de onde parou.'),
  msg('O turno estava sem sinal. A IA continuou de onde parou.'),
]
