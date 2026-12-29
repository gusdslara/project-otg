import { KeyRound, SlidersHorizontal } from 'lucide-react'
import { Badge, Field, Hint, Input, Section, Select, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { opsLock } from '@/features/machines/UnitRow'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { Reach } from '@/features/tools/Reach'
import { request } from '@/lib/api'
import { msg, tr, useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { useInventory } from '@/live/hooks'
import { useMachine } from '@/live/machines'
import { commandVoice, transcriptionVoice } from './voice'

const secrets = [
  { key: 'githubToken', label: msg('Token GitHub'), hint: msg('Escopos repo e project') }, { key: 'claudeKey', label: msg('Chave Claude'), hint: msg('Opcional: usa a conta já conectada na máquina') },
  { key: 'geminiKey', label: msg('Chave Gemini'), hint: msg('Para o comando rápido') }, { key: 'openaiKey', label: msg('Chave OpenAI'), hint: msg('Para o comando rápido') },
]

/** As integrações e o comportamento de uma máquina: ficam gravados nela. */
export function PcSettings({ device }: { device: Device }) {
  const t = useT()
  const { data, refetch } = useInventory(device.id)
  const settings = data?.settings
  const machine = useMachine(device.id), lock = opsLock(machine)
  const save = (key: string, value: string) => attempt(async () => { await request(device, 'settings', { key, value }); toast(tr('Salvo na máquina.')); await refetch(); return true })
  if (!data) return <Skeletons />
  const command = commandVoice(data)
  const transcription = transcriptionVoice(data)
  return (
    <>
      {lock ? <Reach machine={machine} needs="settings.manage" /> : null}
      <fieldset disabled={Boolean(lock)} className="contents">
      <Section title={t('Integrações')} icon={KeyRound}>
        <Hint>{t('As chaves ficam guardadas em {{machine}} e nunca voltam para o navegador.', { machine: data.machine.name })}</Hint>
        <div className="grid gap-3">{secrets.map(secret => {
          const on = settings?.configured?.includes(secret.key)
          return <form key={secret.key} className="grid grid-cols-[1fr_auto] items-end gap-2" onSubmit={event => { event.preventDefault(); const form = event.currentTarget; const value = String(new FormData(form).get('value') ?? ''); void attempt(async () => {
            if (!value && !(on && await confirmDialog(tr('Remover {{name}}?', { name: tr(secret.label) }), tr('A integração para de funcionar nesta máquina.'), tr('Remover'), true))) return
            if (await save(secret.key, value)) form.reset()
          }) }}>
            <Field label={t(secret.label) + ' · ' + t(secret.hint)}><Input name="value" type="password" autoComplete="off" placeholder={on ? t('Configurada · digite para trocar') : t('Não configurada')} /></Field><Button type="submit">{t('Salvar')}</Button></form>
        })}</div>
      </Section>
      <Section title={t('Comportamento')} icon={SlidersHorizontal}>
        <div className="grid gap-3 sm:grid-cols-2">
          {settings?.permissions !== undefined ? <Field label={t('Permissões dos agentes')} hint={t('Vale para as conversas em que ninguém escolheu um modo e para a IA que programa os cards.')}><Select value={settings.permissions} onChange={event => void save('permissions', event.target.value)}><option value="skip">{t('Seguir sem pedir')}</option><option value="ask">{t('Pedir permissão')}</option></Select></Field> : null}
          <Field label={t('Aprovação do Codex')}><Select value={settings?.codexPolicy || 'default'} onChange={event => void save('codexPolicy', event.target.value)}><option value="default">{t('Pedir quando necessário')}</option><option value="review">{t('Revisar cada comando')}</option></Select></Field>
          <Field label={t('IA do comando rápido')} hint={command.hint}><Select value={command.value} onChange={event => void save('voiceKind', event.target.value)}>{command.value === 'claude' || command.chooseClaude ? <option value="claude" disabled={!command.chooseClaude}>{t('Claude desta máquina')}</option> : null}<option value="gemini">Gemini</option><option value="openai">OpenAI</option></Select></Field>
          {settings?.autoCards !== undefined ? <Field label={t('Card automático das conversas')} hint={t('Uma conversa iniciada sem card ganha um no Kanban, com o nome dado pela IA.')}><Select value={settings.autoCards} onChange={event => void save('autoCards', event.target.value)}><option value="all">{t('Toda conversa nova')}</option><option value="otg">{t('Só as iniciadas pelo OTG')}</option><option value="off">{t('Não criar')}</option></Select></Field> : null}
          {settings?.sharpen !== undefined ? <Field label={t('Afiar os pedidos')} hint={t('A IA confere o pedido com o projeto e corrige o que a transcrição trocou, antes de trabalhar. Uma skill “afiar” sua, na máquina ou no projeto, vale no lugar da do OTG.')}><Select value={settings.sharpen} onChange={event => void save('sharpen', event.target.value)}><option value="all">{t('Todos')}</option><option value="voice">{t('Só os falados')}</option><option value="off">{t('Nenhum')}</option></Select></Field> : null}
          {settings?.delivery !== undefined ? <Field label={t('Terminar a entrega')} hint={t('Se a IA parar antes do commit, do push, da branch principal, do deploy ou da versão nova do aplicativo, ela volta uma vez para terminar. Ligar autoriza tudo isso nos projetos desta máquina.')}><Select value={settings.delivery} onChange={event => void save('delivery', event.target.value)}><option value="on">{t('Sempre')}</option><option value="off">{t('Só quando eu pedir')}</option></Select></Field> : null}
          {settings?.mend !== undefined ? <Field label={t('Corrigir avisos sozinho')} hint={t('Uma IA escolhe a correção, outra revisa os comandos, e só rodam operações de uma lista curta: religar serviço, limpar cache, criar swap e instalar correções de segurança. O resto espera você.')}><Select value={settings.mend} onChange={event => void save('mend', event.target.value)}><option value="on">{t('Sempre')}</option><option value="off">{t('Só avisar')}</option></Select></Field> : null}
          {settings?.transcription !== undefined ? <Field label={t('Transcrição e ditado por voz')} hint={transcription.hint}><Select value={transcription.value} onChange={event => void save('transcription', event.target.value === 'auto' ? '' : event.target.value)}><option value="auto">{transcription.auto}</option>{transcription.local === undefined ? null : <option value="local" disabled={!transcription.local}>{transcription.local ? t('Nesta máquina, sem chave') : t('Nesta máquina (não instalada)')}</option>}<option value="gemini">Gemini</option><option value="openai">OpenAI</option><option value="off">{t('Desligada')}</option></Select></Field> : null}
          {settings?.autoResume !== undefined ? <Field label={t('Depois de reiniciar o OTG')} hint={t('Vale para conversas interrompidas pelo reinício.')}><Select value={settings.autoResume} onChange={event => void save('autoResume', event.target.value)}><option value="on">{t('Continuar as conversas')}</option><option value="off">{t('Esperar por mim')}</option></Select></Field> : null}
        </div>
        {transcription.local ? <Hint>{t('Voz nesta máquina: modelo Parakeet Ultra, da Moondream, feito sobre o Parakeet da NVIDIA (CC-BY-4.0) e reduzido para int8, com o motor sherpa-onnx (Apache-2.0).')}</Hint> : null}
        <form className="grid grid-cols-[1fr_auto] items-end gap-2" onSubmit={event => { event.preventDefault(); void save('voiceModel', String(new FormData(event.currentTarget).get('model') ?? '')) }}>
          <Field label={t('Modelo do comando rápido')}><Input name="model" key={settings?.voiceModel} defaultValue={settings?.voiceModel ?? ''} placeholder="gemini-flash-latest" /></Field><Button type="submit">{t('Salvar')}</Button></form>
        {data.discovering ? <Badge>{t('Procurando sessões…')}</Badge> : null}
      </Section>
      </fieldset>
    </>
  )
}
