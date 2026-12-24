package otg

import android.annotation.SuppressLint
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
import android.provider.Settings
import android.service.notification.StatusBarNotification
import androidx.core.content.edit
import org.json.JSONObject
import otg.project.R

/** Liga o AlertBook à bandeja do sistema e guarda as preferências de aviso. */
object AlertCenter {
    const val LINK_CHANNEL = "link"
    private const val PREFS = "sessionAlerts"

    /** O console está aberto na frente do usuário: o que apenas informa não precisa de notificação. */
    @Volatile var visible = false

    private var book: AlertBook? = null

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
            forgetCursors(app)
        }
        SessionAlerts.schedule(app)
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
                channel(Channel.NEEDS.id, "Precisa de você", "Perguntas, permissões e cards parados à sua espera", NotificationManager.IMPORTANCE_HIGH),
                channel(Channel.RESULTS.id, "Falhas e publicações", "Erros, acesso expirado e projetos publicados", NotificationManager.IMPORTANCE_DEFAULT),
                channel(Channel.DONE.id, "Concluídas", "Conversas e cards que terminaram, sem som", NotificationManager.IMPORTANCE_LOW),
                channel(LINK_CHANNEL, "Conexão", "Mostra que os avisos quase imediatos estão ligados", NotificationManager.IMPORTANCE_MIN),
            ),
        )
        manager.deleteNotificationChannel("activity")
    }

    fun inventory(context: Context, machine: Machine, snapshot: JSONObject) = apply(context) { it.inventory(machine, snapshot) }

    fun event(context: Context, machine: Machine, item: JSONObject) = apply(context) { it.event(machine, item) }

    fun board(context: Context, data: JSONObject) = apply(context) { it.board(data) }

    fun boardEvent(context: Context, item: JSONObject) = apply(context) { it.boardEvent(item) }

    fun refused(context: Context, machine: Machine) = apply(context) { it.refused(machine) }

    fun forget(context: Context, id: String) = apply(context) { it.forget(id) }

    @Synchronized
    fun counts(context: Context): Counts = load(context).counts

    @Synchronized
    fun find(context: Context, tag: String): Alert? = load(context).find(tag)

    @Synchronized
    fun isRefused(context: Context, id: String): Boolean = load(context).refused(id)

    private fun load(context: Context): AlertBook = book ?: AlertBook(
        runCatching { JSONObject(prefs(context).getString("book", null) ?: "{}") }.getOrDefault(JSONObject()),
    ).also { book = it }

    @Synchronized
    private fun apply(context: Context, work: (AlertBook) -> List<Change>) {
        val app = context.applicationContext
        val current = load(app)
        val before = current.counts
        val changes = work(current)
        prefs(app).edit { putString("book", current.save().toString()) }
        if (enabled(app)) {
            for (change in changes) {
                when (change) {
                    is Change.Show -> if (!visible || change.alert.channel != Channel.DONE) show(app, change.alert)
                    is Change.Cancel -> cancel(app, change.tag)
                }
            }
        }
        if (changes.isNotEmpty() || before != current.counts) Peer.publish(app, current.counts)
    }

    /** Repõe os avisos pendentes quando o aparelho reiniciou e a bandeja foi apagada. */
    @Synchronized
    fun restore(context: Context) {
        val app = context.applicationContext
        val boot = Settings.Global.getInt(app.contentResolver, Settings.Global.BOOT_COUNT, 0)
        if (prefs(app).getInt("boot", -1) == boot) return
        prefs(app).edit { putInt("boot", boot) }
        if (enabled(app)) for (alert in load(app).standing()) show(app, alert, quiet = true)
    }

    /** No relógio, avisar também quando o celular está por perto duplicaria a notificação que ele já espelha. */
    fun show(context: Context, alert: Alert, quiet: Boolean = false, status: String? = null, sending: Boolean = false) {
        if (!Peer.shouldNotify(context)) return
        channels(context)
        manager(context).notify(alert.tag, 1, build(context, alert, quiet, status, sending))
    }

    fun cancel(context: Context, tag: String) = manager(context).cancel(tag, 1)

    /** Tira da bandeja tudo o que este app avisou, menos o serviço e o atualizador. */
    private fun clear(context: Context) {
        for (item: StatusBarNotification in manager(context).activeNotifications) if (item.tag != null) manager(context).cancel(item.tag, item.id)
    }

    fun cursors(context: Context, source: String): CursorStore = object : CursorStore {
        private val file = context.applicationContext.getSharedPreferences("cursors", Context.MODE_PRIVATE)

        override fun load() = file.getString(source, null)?.split(" ")?.takeIf { it.size == 2 }?.let { Cursor(it[0], it[1].toLongOrNull() ?: 0) }

        override fun save(cursor: Cursor?) = file.edit { if (cursor == null) remove(source) else putString(source, "${cursor.epoch} ${cursor.seq}") }
    }

    fun forgetCursors(context: Context) = context.applicationContext.getSharedPreferences("cursors", Context.MODE_PRIVATE).edit { clear() }

    fun open(context: Context, link: String): PendingIntent = PendingIntent.getActivity(
        context, link.hashCode(),
        Intent(Intent.ACTION_VIEW, Uri.parse(link), context, OtgActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    @SuppressLint("NewApi")
    fun build(context: Context, alert: Alert, quiet: Boolean = false, status: String? = null, sending: Boolean = false): Notification {
        val open = open(context, alert.link)
        val body = listOfNotNull(status, alert.body.ifBlank { null }, alert.risk).joinToString("\n")
        val hidden = when (alert.channel) {
            Channel.NEEDS -> "Um agente precisa de você"
            Channel.RESULTS -> "Há uma novidade em um projeto"
            Channel.DONE -> "Um agente terminou"
        }
        // Na tela de bloqueio só aparece que há algo: nem comando, nem projeto, nem nome da conversa.
        val public = Notification.Builder(context, alert.channel.id).setSmallIcon(R.drawable.otg_notification).setColor(COLOR)
            .setContentTitle("Project OTG").setContentText(hidden).build()
        val builder = Notification.Builder(context, alert.channel.id).setSmallIcon(R.drawable.otg_notification).setColor(COLOR)
            .setContentTitle(alert.title).setContentText(status ?: alert.body.lineSequence().lastOrNull().orEmpty())
            .setStyle(Notification.BigTextStyle().bigText(body)).setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(public)
            .setContentIntent(open).setAutoCancel(alert.channel != Channel.NEEDS).setOnlyAlertOnce(true)
            .setCategory(if (alert.channel == Channel.NEEDS) Notification.CATEGORY_REMINDER else Notification.CATEGORY_STATUS)
        if (quiet) builder.setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY).setGroup("restored")
        alert.pending?.expiry?.takeIf { it > System.currentTimeMillis() }?.let { builder.setTimeoutAfter(it - System.currentTimeMillis()) }
        if (!sending) for (action in actions(context, alert)) builder.addAction(action)
        return builder.build()
    }

    private fun actions(context: Context, alert: Alert): List<Notification.Action> {
        val list = mutableListOf<Notification.Action>()
        val pending = alert.pending
        if (pending != null && pending.permission) {
            if (alert.risk == null) list += button(context, alert, "allow", "Permitir desta vez", R.drawable.otg_check)
            list += button(context, alert, "deny", "Negar", R.drawable.otg_x)
            if (alert.risk != null) list += action("Abrir para ler", R.drawable.otg_message, open(context, alert.link)).build()
            return list
        }
        val question = pending?.simpleQuestion
        // Até duas respostas curtas viram botões; o resto fica na lista de sugestões da resposta escrita.
        val short = question?.options?.takeIf { row -> row.size in 1..2 && row.all { it.length <= 28 } }.orEmpty()
        for ((index, option) in short.withIndex()) list += button(context, alert, "answer", option, R.drawable.otg_check, option, index)
        if (alert.reply) {
            val input = RemoteInput.Builder(ActionReceiver.TEXT).setLabel(if (question != null) "Sua resposta" else "Mensagem")
                .setChoices(question?.options?.takeIf { short.isEmpty() && it.isNotEmpty() }?.toTypedArray<CharSequence>()).build()
            val intent = PendingIntent.getBroadcast(
                context, 0, ActionReceiver.intent(context, alert.tag, "reply", null).putExtra(ActionReceiver.ALERT, alert.save().toString()),
                PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0,
            )
            list += action("Responder", R.drawable.otg_send, intent).addRemoteInput(input).build()
        }
        if (list.isEmpty()) list += action("Abrir", R.drawable.otg_message, open(context, alert.link)).build()
        return list
    }

    private fun button(context: Context, alert: Alert, kind: String, label: String, icon: Int, value: String? = null, index: Int = 0): Notification.Action =
        action(
            label, icon,
            PendingIntent.getBroadcast(
                context, 0,
                ActionReceiver.intent(context, alert.tag, "$kind$index", value).putExtra(ActionReceiver.ALERT, alert.save().toString()),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            ),
        ).build()

    private fun action(label: String, icon: Int, intent: PendingIntent) =
        Notification.Action.Builder(Icon.createWithResource("", icon), label, intent).apply {
            // Com o aparelho bloqueado, decidir exige desbloquear antes.
            if (Build.VERSION.SDK_INT >= 31) setAuthenticationRequired(true)
        }

    const val COLOR = 0xFF2F8F72.toInt()
}
