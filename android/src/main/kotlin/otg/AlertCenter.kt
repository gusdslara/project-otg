package otg

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.service.notification.StatusBarNotification
import androidx.core.content.edit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject
import otg.project.R

/** Liga o AlertBook à bandeja do sistema e guarda as preferências de aviso. */
object AlertCenter {
    const val LINK_CHANNEL = "link"
    private const val PREFS = "sessionAlerts"

    /** O console está aberto na frente do usuário: o que apenas informa não precisa de notificação. */
    @Volatile var visible = false

    /** Endereço da tela aberta no console, que diz qual conversa ou card está à vista. */
    @Volatile var page = ""

    /** O pedido já está na frente de quem usa: tocar por cima dele só cobriria a conversa. */
    private fun seen(alert: Alert) = visible && listOf(alert.session, alert.card).any { it.isNotEmpty() && it in page }

    private var book: AlertBook? = null

    /** Qual ocorrência está em cada etiqueta da bandeja, para a resposta a uma não cobrir nem levar embora a seguinte. */
    private val showing = mutableMapOf<String, String>()

    /** O que o resumo do grupo precisa saber de cada aviso da bandeja. */
    private class Entry(val alert: Alert, val at: Long)

    private val tray = mutableMapOf<String, Entry>()

    /** O resumo que está na bandeja, para não publicar de novo o mesmo. */
    private var summed = ""

    /** Última contagem mandada ao relógio e quando. */
    private var told: Counts? = null
    private var toldAt = 0L

    private val denied = MutableStateFlow(emptySet<String>())

    /** Máquinas que recusaram a credencial ("conta" é a sessão da senha): a tela oferece entrar de novo assim que muda. */
    val refusals: StateFlow<Set<String>> = denied

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

    fun enabled(context: Context) = prefs(context).getBoolean("enabled", false)

    /** Os avisos já foram ligados ou desligados alguma vez. Sem isso, estar desligado não é uma escolha do dono. */
    fun decided(context: Context) = prefs(context).contains("enabled")

    /** Os avisos estão ligados aqui, mas o Android não mostra nada: falta a permissão. */
    fun blocked(context: Context) = enabled(context) && !manager(context).areNotificationsEnabled()

    /** Fluxo contínuo (serviço em primeiro plano) em vez da verificação a cada 15 minutos. */
    fun live(context: Context) = enabled(context) && prefs(context).getBoolean("live", false)

    @Synchronized
    fun configure(context: Context, enabled: Boolean, live: Boolean) {
        val app = context.applicationContext
        val fresh = enabled && !enabled(app)
        prefs(app).edit(commit = true) {
            putBoolean("enabled", enabled)
            putBoolean("live", live)
        }
        channels(app)
        if (!enabled) clear(app)
        if (fresh) {
            // Mostra o que já está esperando; o resto conta a partir de agora.
            book = AlertBook(names = named(app))
            cursorFile(app).edit { clear() }
        }
        LiveService.sync(app)
        Peer.announce(app)
    }

    fun channels(context: Context) {
        val manager = manager(context)
        fun channel(id: String, name: String, about: String, importance: Int) = NotificationChannel(id, name, importance).apply {
            description = about
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            setShowBadge(id == Channel.NEEDS.id)
            if (id == Channel.NEEDS.id) enableVibration(true)
        }
        manager.createNotificationChannels(
            listOf(
                channel(Channel.NEEDS.id, tr(R.string.channel_needs), tr(R.string.channel_needs_about), NotificationManager.IMPORTANCE_HIGH),
                channel(Channel.RESULTS.id, tr(R.string.channel_results), tr(R.string.channel_results_about), NotificationManager.IMPORTANCE_DEFAULT),
                channel(Channel.DONE.id, tr(R.string.channel_done), tr(R.string.channel_done_about), NotificationManager.IMPORTANCE_DEFAULT),
                channel(Channel.QUIET.id, tr(R.string.channel_quiet), tr(R.string.channel_quiet_about), NotificationManager.IMPORTANCE_LOW),
                channel(LINK_CHANNEL, tr(R.string.channel_link), tr(R.string.channel_link_about), NotificationManager.IMPORTANCE_MIN),
            ),
        )
        // "done" nasceu sem som e um canal não ganha som depois de criado.
        for (old in listOf("activity", "done")) manager.deleteNotificationChannel(old)
    }

    fun inventory(context: Context, machine: Machine, snapshot: JSONObject) = apply(context) { it.inventory(machine, snapshot) }

    fun event(context: Context, machine: Machine, item: JSONObject) = apply(context) { it.event(machine, item) }

    fun board(context: Context, data: JSONObject) = apply(context) { it.board(data) }

    fun boardEvent(context: Context, item: JSONObject) = apply(context, save = item.text("type") != "card.live") { it.boardEvent(item) }

    /** Uma máquina não respondeu. Recusa e máquina desligada mudam a conta e o que avisar; uma queda de rede não diz nada sobre ele. */
    fun failed(context: Context, machine: Machine, error: Failure) {
        if (error.status == 401) refused(context, machine)
        if (error.pcOff) away(context, machine, error.data.optLong("since"))
    }

    /** Completa o login das máquinas que faltavam. Quando nada mais depende da sessão que venceu, o aviso dela sai, seja quem for que tenha pedido. */
    fun complete(context: Context, api: Api): Enrollment.Result {
        val result = Enrollment(api, Peer.deviceName).complete()
        if (result.renewed) forget(context, "conta")
        return result
    }

    fun refused(context: Context, machine: Machine) = apply(context) { it.refused(machine) }

    /** O servidor respondeu que a máquina está desligada. */
    fun away(context: Context, machine: Machine, since: Long) = apply(context) {
        it.away(machine, since)
        emptyList()
    }

    /** A máquina respondeu: está ligado e a credencial vale. */
    fun back(context: Context, machine: Machine) = apply(context) { it.back(machine) }

    /** Esquece a máquina e até onde os eventos dela foram lidos: se ela voltar, o que espera resposta avisa de novo. */
    fun forget(context: Context, id: String) {
        val file = cursorFile(context)
        file.edit { for (source in file.all.keys) if (source.startsWith("pc:$id ")) remove(source) }
        apply(context) { it.forget(id) }
    }

    /** Outra pessoa entrou: os avisos das conversas e dos cards da anterior saem daqui, e o que espera a nova chega com o estado dela. */
    fun swapped(context: Context, machines: Set<String>) {
        for (id in machines) forget(context, id)
        forget(context, "conta")
        apply(context) { it.board(JSONObject()) }
        Pictures.clear()
    }

    fun answered(context: Context, alert: Alert) = apply(context) {
        it.answered(alert)
        emptyList()
    }

    @Synchronized
    fun hush(context: Context, alert: Alert) {
        apply(context) {
            it.hush(alert)
            emptyList()
        }
        if (showing[alert.tag] == alert.key) {
            showing.remove(alert.tag)
            tray.remove(alert.tag)
            removed[alert.tag] = SystemClock.elapsedRealtime()
        }
        group(context)
    }

    /** Solta os avisos que dependem de tempo. Chamado de vez em quando por quem mantém a conexão. */
    @Synchronized
    fun tick(context: Context) {
        apply(context) { emptyList() }
        group(context)
    }

    @Synchronized
    fun counts(context: Context): Counts = load(context).counts

    @Synchronized
    fun isRefused(context: Context, id: String): Boolean = load(context).refused(id)

    private fun load(context: Context): AlertBook = book ?: named(context).let { names ->
        runCatching { AlertBook(JSONObject(prefs(context).getString("book", null) ?: "{}"), names = names) }.getOrElse { AlertBook(names = names) }.also { book = it }
    }

    private fun named(context: Context): (String) -> String? {
        val app = context.applicationContext
        return { id -> Otg.api(app).vault.machine(id)?.name }
    }

    @Synchronized
    private fun apply(context: Context, save: Boolean = true, work: (AlertBook) -> List<Change>) {
        val app = context.applicationContext
        val current = load(app)
        val changes = work(current) + current.overdue()
        if (save || changes.isNotEmpty()) prefs(app).edit { putString("book", current.save().toString()) }
        denied.value = current.refusals
        if (enabled(app)) {
            for (change in changes) {
                when (change) {
                    is Change.Show -> if (!visible || change.alert.channel != Channel.DONE) show(app, change.alert, quiet = change.quiet || seen(change.alert))
                    is Change.Cancel -> cancel(app, change.tag)
                }
            }
        }
        publish(app, current.counts)
    }

    /** O andamento muda a toda hora: ele vai junto com o resto ou, sozinho, no máximo a cada meio minuto. */
    private fun publish(context: Context, counts: Counts) {
        val before = told
        val now = SystemClock.elapsedRealtime()
        if (before == counts || before != null && before.alike(counts) && now - toldAt < 30_000) return
        told = counts
        toldAt = now
        Peer.publish(context, counts)
    }

    /**
     * Repõe, sem tocar, os avisos que ainda valem e não estão na bandeja. Reiniciar o aparelho, atualizar o app ou só
     * depois conceder a permissão esvazia tudo; fora isso, faltam só os que o sistema levou junto com o app.
     */
    @Synchronized
    fun restore(context: Context) {
        val app = context.applicationContext
        val manager = manager(app)
        if (!enabled(app) || !manager.areNotificationsEnabled()) return prefs(app).edit { remove("tray") }
        val tray = "${Settings.Global.getInt(app.contentResolver, Settings.Global.BOOT_COUNT, 0)}/${app.packageManager.getPackageInfo(app.packageName, 0).lastUpdateTime}"
        val emptied = prefs(app).getString("tray", null) != tray
        prefs(app).edit { putString("tray", tray) }
        val shown = manager.activeNotifications.mapNotNull { it.tag }.toSet()
        for (alert in load(app).standing()) if (alert.tag !in shown && (emptied || alert.sticky)) show(app, alert, quiet = true)
        group(app)
    }

    /** No relógio, avisar também quando o celular está por perto duplicaria a notificação que ele já espelha. */
    @Synchronized
    fun show(context: Context, alert: Alert, quiet: Boolean = false, status: String? = null, step: Step = Step.OPEN) {
        if (!Peer.shouldNotify(context)) return
        // A IA pode terminar de novo antes de o envio ser confirmado: a novidade fica.
        if (status != null && showing.getOrDefault(alert.tag, alert.key) != alert.key) return
        showing[alert.tag] = alert.key
        channels(context)
        val notice = build(context, alert, quiet, status, step)
        manager(context).notify(alert.tag, 1, notice)
        tray[alert.tag] = Entry(alert, SystemClock.elapsedRealtime())
        removed.remove(alert.tag)
        group(context)
    }

    /**
     * O resumo do grupo. Sem ele, com vários avisos o Android cria um por conta própria, com o ícone de um aviso qualquer:
     * uma lista de falhas podia aparecer como concluída. Aqui ele leva o ícone e o canal do mais grave.
     */
    @Synchronized
    private fun group(context: Context) {
        val manager = manager(context)
        val now = SystemClock.elapsedRealtime()
        val there = manager.activeNotifications.filter { it.tag != null && it.notification.group == GROUP }.associateBy { it.tag }
        // O que acabou de ser publicado pode ainda não constar; o que foi tocado sai da bandeja sem avisar o app.
        tray.entries.removeAll { it.key !in there && now - it.value.at > SETTLING }
        for ((tag, item) in there) if (tag !in tray && tag !in gone(now)) saved(item.notification)?.let { tray[tag] = Entry(it, 0) }
        val alerts = tray.values.map { it.alert }.sortedBy { it.situation?.rank ?: Int.MAX_VALUE }
        if (alerts.size < 2) {
            if (summed.isNotEmpty() || manager.activeNotifications.any { it.id == SUMMARY }) manager.cancel(SUMMARY)
            summed = ""
            return
        }
        val state = alerts.joinToString("|") { it.tag + it.key + it.title + it.name }
        if (state == summed) return
        summed = state
        manager.notify(SUMMARY, summary(context, alerts))
    }

    /** Avisos tirados há pouco: a bandeja ainda pode mostrá-los. */
    private val removed = mutableMapOf<String, Long>()

    private fun gone(now: Long): Set<String> {
        removed.values.removeAll { now - it > SETTLING }
        return removed.keys
    }

    private fun saved(notice: Notification): Alert? =
        notice.extras.getString(SAVED)?.let { text -> runCatching { Alert.load(JSONObject(text)) }.getOrNull() }

    private fun summary(context: Context, alerts: List<Alert>): Notification {
        val worst = alerts.first()
        val waiting = alerts.count { it.channel == Channel.NEEDS }
        val text = if (waiting == 0) tr(R.string.tap_for_news) else trn(R.plurals.needs_you, waiting)
        val lines = Notification.InboxStyle().setSummaryText(text)
        for (alert in alerts.take(6)) lines.addLine(alert.title + if (alert.name.isBlank()) "" else ": " + alert.name)
        fun builder() = Notification.Builder(context, worst.channel.id).setSmallIcon(worst.situation?.icon ?: R.drawable.otg_notification)
            .setColor(worst.situation?.tone?.light ?: COLOR).setContentTitle(trn(R.plurals.alerts_count, alerts.size)).setContentText(text)
        return builder().setStyle(lines).setGroup(GROUP).setGroupSummary(true).setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
            .setOnlyAlertOnce(true).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(builder().build())
            .setContentIntent(open(context, Links.HOME)).build()
    }

    /** `OPEN` aceita ação; `SENDING` espera a máquina; `SENT` só confirma, até [settle]. */
    enum class Step { OPEN, SENDING, SENT }

    @Synchronized
    fun cancel(context: Context, tag: String) {
        showing.remove(tag)
        tray.remove(tag)
        removed[tag] = SystemClock.elapsedRealtime()
        manager(context).cancel(tag, 1)
        group(context)
    }

    /**
     * Tira a confirmação de envio, se ela ainda estiver lá. O prazo do próprio Android (setTimeoutAfter) não serve: ele
     * continua valendo para a etiqueta e apagaria também o aviso novo da mesma conversa.
     */
    @Synchronized
    fun settle(context: Context, alert: Alert) {
        if (showing[alert.tag] == alert.key) cancel(context, alert.tag)
    }

    /** Tira da bandeja tudo o que este app avisou, menos o serviço e o atualizador. */
    private fun clear(context: Context) {
        for (item: StatusBarNotification in manager(context).activeNotifications) if (item.tag != null) manager(context).cancel(item.tag, item.id)
        manager(context).cancel(SUMMARY)
        tray.clear()
        showing.clear()
        summed = ""
    }

    fun cursors(context: Context, source: String): CursorStore = object : CursorStore {
        private val file = cursorFile(context)

        override fun load() = file.getString(source, null)?.split(" ")?.takeIf { it.size == 2 }?.let { Cursor(it[0], it[1].toLongOrNull() ?: 0) }

        override fun save(cursor: Cursor?) = file.edit { if (cursor == null) remove(source) else putString(source, "${cursor.epoch} ${cursor.seq}") }
    }

    private fun cursorFile(context: Context) = context.applicationContext.getSharedPreferences("cursors", Context.MODE_PRIVATE)

    fun open(context: Context, link: String): PendingIntent = PendingIntent.getActivity(
        context, link.hashCode(),
        Intent(Intent.ACTION_VIEW, Uri.parse(link), context, OtgActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    fun build(context: Context, alert: Alert, quiet: Boolean = false, status: String? = null, step: Step = Step.OPEN): Notification {
        val choices = alert.pending?.simpleQuestion?.options.orEmpty()
        val text = listOfNotNull(alert.name, alert.body, *choices.map { "• $it" }.toTypedArray(), alert.risk).filter { it.isNotBlank() }
        val hidden = when (alert.channel) {
            Channel.NEEDS -> tr(R.string.hidden_needs)
            Channel.RESULTS, Channel.QUIET -> tr(R.string.hidden_news)
            Channel.DONE -> tr(R.string.hidden_done)
        }
        val icon = alert.situation?.icon ?: R.drawable.otg_notification
        val color = alert.situation?.tone?.light ?: COLOR
        // Na tela de bloqueio só aparece que há algo: nem comando, nem projeto, nem nome da conversa.
        val public = Notification.Builder(context, alert.channel.id).setSmallIcon(icon).setColor(color)
            .setContentTitle("Project OTG").setContentText(hidden).build()
        val builder = Notification.Builder(context, alert.channel.id).setSmallIcon(icon).setColor(color)
            .setContentTitle(alert.title).setContentText(status ?: alert.body.ifBlank { alert.name })
            .setStyle(Notification.BigTextStyle().bigText((listOfNotNull(status) + text).joinToString("\n")))
            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(public)
            .setContentIntent(open(context, alert.link)).setAutoCancel(!alert.sticky).setOnlyAlertOnce(quiet || status != null)
            .setCategory(if (alert.channel == Channel.NEEDS) Notification.CATEGORY_REMINDER else Notification.CATEGORY_STATUS)
        // O resumo nunca toca. Deixar o som por conta dele é o jeito de um aviso entrar calado.
        builder.setGroup(GROUP).setGroupAlertBehavior(if (quiet) Notification.GROUP_ALERT_SUMMARY else Notification.GROUP_ALERT_CHILDREN)
        builder.addExtras(Bundle().apply { putString(SAVED, alert.copy(pending = null).save().toString()) })
        if (step == Step.SENT) return builder.build()
        builder.setDeleteIntent(broadcast(context, alert, "hush", null, PendingIntent.FLAG_IMMUTABLE))
        alert.pending?.expiry?.takeIf { it > System.currentTimeMillis() }?.let { builder.setTimeoutAfter(it - System.currentTimeMillis()) }
        if (step == Step.OPEN) {
            for (action in actions(context, alert, BUTTONS)) builder.addAction(action)
            // O relógio mostra uma lista: lá cada opção cabe como um botão.
            if (choices.size > BUTTONS) builder.extend(Notification.WearableExtender().addActions(actions(context, alert, WATCH_BUTTONS)))
        }
        return builder.build()
    }

    private fun actions(context: Context, alert: Alert, room: Int): List<Notification.Action> {
        val list = mutableListOf<Notification.Action>()
        val pending = alert.pending
        if (pending != null && pending.permission) {
            if (alert.risk == null) list += button(context, alert, "allow", tr(R.string.allow_once), R.drawable.otg_check)
            list += button(context, alert, "deny", tr(R.string.deny), R.drawable.otg_x)
            if (alert.risk != null) list += action(tr(R.string.open_to_read), R.drawable.otg_message, open(context, alert.link)).build()
            return list
        }
        val options = pending?.simpleQuestion?.options.orEmpty()
        // Poucas respostas viram botões; com mais, elas aparecem como sugestões prontas da resposta escrita.
        val buttons = options.takeIf { it.size <= room }.orEmpty()
        for ((index, option) in buttons.withIndex()) list += button(context, alert, "answer$index", option, R.drawable.otg_check, option)
        if (alert.situation == Situation.ERROR && alert.card.isNotEmpty() && !alert.reply) list += button(context, alert, "retry", CardAction.RETRY.label, R.drawable.otg_refresh)
        if (alert.reply) {
            val input = RemoteInput.Builder(ActionReceiver.TEXT).setLabel(if (alert.sticky) tr(R.string.your_answer) else tr(R.string.message))
                .setChoices(options.takeIf { buttons.isEmpty() && it.isNotEmpty() }?.toTypedArray<CharSequence>())
                .setEditChoicesBeforeSending(RemoteInput.EDIT_CHOICES_BEFORE_SENDING_DISABLED).build()
            val intent = broadcast(context, alert, "reply", null, if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
            list += action(tr(R.string.answer), R.drawable.otg_send, intent).addRemoteInput(input).build()
        }
        if (list.isEmpty()) list += action(tr(R.string.open), R.drawable.otg_message, open(context, alert.link)).build()
        return list
    }

    private fun button(context: Context, alert: Alert, kind: String, label: String, icon: Int, value: String? = null): Notification.Action =
        action(label, icon, broadcast(context, alert, kind, value, PendingIntent.FLAG_IMMUTABLE)).build()

    /** O aviso vai inteiro no pedido: a ação vale para o que estava escrito quando o dono tocou. */
    private fun broadcast(context: Context, alert: Alert, kind: String, value: String?, flags: Int): PendingIntent =
        PendingIntent.getBroadcast(context, 0, ActionReceiver.intent(context, alert, kind, value), flags or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun action(label: String, icon: Int, intent: PendingIntent) =
        Notification.Action.Builder(Icon.createWithResource("", icon), label, intent).apply {
            // Com o aparelho bloqueado, decidir exige desbloquear antes.
            if (Build.VERSION.SDK_INT >= 31) setAuthenticationRequired(true)
        }

    private const val GROUP = "alerts"
    private const val SUMMARY = 41
    private const val SAVED = "otg.alert"

    /** Quanto a lista da bandeja pode demorar a refletir o que o app acabou de fazer. */
    private const val SETTLING = 2_000L

    const val COLOR = 0xFF2F8F72.toInt()

    /** Quantas opções de resposta cabem como botão, junto com "Responder". */
    private const val BUTTONS = 2
    private const val WATCH_BUTTONS = 4
}
