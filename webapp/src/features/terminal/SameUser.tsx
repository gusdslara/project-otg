import { useT } from '@/lib/i18n'

/** Os terminais são separados por pessoa no painel, não na máquina: quem usa um precisa saber disso antes de digitar um segredo. */
export function SameUser() {
  const t = useT()
  return <>{t('O painel só abre cada terminal para quem o criou, mas na máquina todos rodam com o mesmo usuário Linux. Um programa desse usuário, como um agente de IA, um teste ou outro terminal, consegue ler e digitar aqui. Não deixe senha à vista nem o sudo aberto.')}</>
}
