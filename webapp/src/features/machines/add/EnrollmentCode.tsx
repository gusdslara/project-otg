import { Expires } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { CodeBlock } from '@/features/chat/CodeBlock'
import { copy } from '@/features/shell/feedback'
import { useT } from '@/lib/i18n'

/** O comando e, separado dele, o código que o instalador pede. */
export function EnrollmentCode({ command, code, expiresAt }: { command: string; code: string; expiresAt: number }) {
  const t = useT()
  return (
    <>
      <CodeBlock language="bash" code={command} wrap />
      <div className="grid gap-1.5">
        <p className="text-sm text-muted">{t('Quando o instalador pedir, digite este código. Ele vale uma vez.')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <output aria-label={t('Código da máquina')} className="font-mono text-base font-semibold select-all [overflow-wrap:anywhere]">{code}</output>
          <Button size="sm" onClick={() => void copy(code)}>{t('Copiar código')}</Button><Expires until={expiresAt} />
        </div>
      </div>
    </>
  )
}
