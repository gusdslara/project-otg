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

    private var book: AlertBook? = null

    /** Qual ocorrência está em cada etiqueta da bandeja, para a resposta a uma não cobrir nem levar embora a seguinte. */
    private val showing = mutableMapOf<String, String>()

    /** Última contagem mandada ao relógio e quando. */
    private var told: Counts? = null
    private var toldAt = 0L

    private val denied = MutableStateFlow(emptySet<String>())

    /** PCs que recusaram a credencial ("conta" é a sessão da senha): a tela oferece entrar de novo assim que muda. */
    val refusals: StateFlow<Set<String>> = denied

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

    fun enabled(context: Context) = prefs(context).getBoolean("enabled", false)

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
            book = AlertBook()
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
                channel(Channel.NEEDS.id, "Precisa de você", "Perguntas, permissões, falhas e cards parados à sua espera", NotificationManager.IMPORTANCE_HIGH),
                channel(Channel.RESULTS.id, "Interrupções e acesso", "Trabalho interrompido sem você pedir e acesso expirado", NotificationManager.IMPORTANCE_DEFAULT),
                channel(Channel.DONE.id, "Concluídas e entregues", "Conversas e cards que terminaram", NotificationManager.IMPORTANCE_DEFAULT),
                channel(Channel.QUIET.id, "Sem som", "PC fora do ar e outras informações", NotificationManager.IMPORTANCE_LOW),
                channel(LINK_CHANNEL, "Conexão", "Mostra que os avisos quase imediatos estão ligados", NotificationManager.IMPORTANCE_MIN),
            ),
        )
        // "done" nasceu sem som e um canal não ganha som depois de criado.
        for (old in listOf("activity", "done")) manager.deleteNotificationChannel(old)
    }

    fun inventory(context: Context, machine: Machine, snapshot: JSONObject) = apply(context) { it.inventory(machine, snapshot) }

    fun event(context: Context, machine: Machine, item: JSONObject) = apply(context) { it.event(machine, item) }

    fun board(context: Context, data: JSONObject) = apply(context) { it.board(data) }

    fun boardEvent(context: Context, item: JSONObject) = apply(context, save = item.text("type") != "card.live") { it.boardEvent(item) }

    fun refused(context: Context, machine: Machine) = apply(context) { it.refused(machine) }

    /** O servidor respondeu que o PC está desligado. */
    fun away(context: Context, machine: Machine, since: Long) = apply(context) {
        it.away(machine, since)
        emptyList()
    }

    /** O PC respondeu: está ligado e a credencial vale. */
    fun back(context: Context, machine: Machine) = apply(context) { it.back(machine) }

    /** Esquece o PC e até onde os eventos dele foram lidos: se ele voltar, o que espera resposta avisa de novo. */
    fun forget(context: Context, id: String) {
        val file = cursorFile(context)
        file.edit { for (source in file.all.keys) if (source.startsWith("pc:$id ")) remove(source) }
        apply(context) { it.forget(id) }
    }

    fun answered(context: Context, alert: Alert) = apply(context) {
        it.answered(alert)
        emptyList()
    }

    fun hush(context: Context, alert: Alert) = apply(context) {
        it.hush(alert)
        emptyList()
    }

    /** Solta os avisos que dependem de tempo. Chamado de vez em quando por quem mantém a conexão. */
    fun tick(context: Context) = apply(context) { emptyList() }

    @Synchronized
    fun counts(context: Context): Counts = load(context).counts

    @Synchronized
    fun isRefused(context: Context, id: String): Boolean = load(context).refused(id)

    private fun load(context: Context): AlertBook = book ?: runCatching { AlertBook(JSONObject(prefs(context).getString("book", null) ?: "{}")) }
        .getOrElse { AlertBook() }.also { book = it }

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
                    is Change.Show -> if (!visible || change.alert.channel != Channel.DONE) show(app, change.alert, quiet = change.quiet)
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
    }

    /** No relógio, avisar também quando o celular está por perto duplicaria a notificação que ele já espelha. */
    @Synchronized
    fun show(context: Context, alert: Alert, quiet: Boolean = false, status: String? = null, step: Step = Step.OPEN) {
        if (!Peer.shouldNotify(context)) return
        // A IA pode terminar de novo antes de o envio ser confirmado: a novidade fica.
        if (status != null && showing.getOrDefault(alert.tag, alert.key) != alert.key) return
        showing[alert.tag] = alert.key
        channels(context)
        manager(context).notify(alert.tag, 1, build(context, alert, quiet, status, step))
    }

    /** `OPEN` aceita ação; `SENDING` espera o PC; `SENT` só confirma, até [settle]. */
    enum class Step { OPEN, SENDING, SENT }

    @Synchronized
    fun cancel(context: Context, tag: String) {
        showing.remove(tag)
        manager(context).cancel(tag, 1)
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
            Channel.NEEDS -> "Um agente precisa de você"
            Channel.RESULTS, Channel.QUIET -> "Há uma novidade em um projeto"
            Channel.DONE -> "Um agente terminou"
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
        // Um grupo em que só o resumo toca, sem resumo: a notificação entra calada.
        if (quiet) builder.setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY).setGroup("quiet")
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
            if (alert.risk == null) list += button(context, alert, "allow", "Permitir desta vez", R.drawable.otg_check)
            list += button(context, alert, "deny", "Negar", R.drawable.otg_x)
            if (alert.risk != null) list += action("Abrir para ler", R.drawable.otg_message, open(context, alert.link)).build()
            return list
        }
        val options = pending?.simpleQuestion?.options.orEmpty()
        // Poucas respostas viram botões; com mais, elas aparecem como sugestões prontas da resposta escrita.
        val buttons = options.takeIf { it.size <= room }.orEmpty()
        for ((index, option) in buttons.withIndex()) list += button(context, alert, "answer$index", option, R.drawable.otg_check, option)
        if (alert.situation == Situation.ERROR && alert.card.isNotEmpty() && !alert.reply) list += button(context, alert, "retry", CardAction.RETRY.label, R.drawable.otg_refresh)
        if (alert.reply) {
            val input = RemoteInput.Builder(ActionReceiver.TEXT).setLabel(if (alert.sticky) "Sua resposta" else "Mensagem")
                .setChoices(options.takeIf { buttons.isEmpty() && it.isNotEmpty() }?.toTypedArray<CharSequence>())
                .setEditChoicesBeforeSending(RemoteInput.EDIT_CHOICES_BEFORE_SENDING_DISABLED).build()
            val intent = broadcast(context, alert, "reply", null, if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
            list += action("Responder", R.drawable.otg_send, intent).addRemoteInput(input).build()
        }
        if (list.isEmpty()) list += action("Abrir", R.drawable.otg_message, open(context, alert.link)).build()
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

    const val COLOR = 0xFF2F8F72.toInt()

    /** Quantas opções de resposta cabem como botão, junto com "Responder". */
    private const val BUTTONS = 2
    private const val WATCH_BUTTONS = 4
}
