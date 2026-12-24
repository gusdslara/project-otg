package otg

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import otg.project.R

/**
 * Avisos quase imediatos sem Firebase: mantém abertos os eventos de cada PC e do Kanban. É opcional; desligado, fica a
 * verificação periódica. Não segura o processador acordado: o rádio acorda o aparelho quando chega um evento.
 */
class LiveService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val jobs = HashMap<String, Job>()

    /** Estado da conexão com cada PC que este aparelho deveria alcançar agora. */
    private val states = HashMap<String, LinkState>()

    /** Muda quando vale a pena tentar de novo já, sem esperar o fim da pausa. */
    private val nudge = MutableStateFlow(0)
    private var network: Network? = null
    private var shown = ""

    private val power = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = refresh()
    }
    private val networks = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(next: Network) {
            val changed = network != next
            network = next
            if (!changed) return
            nudge.value++
            // As conexões abertas pela rede antiga morreriam só no tempo limite.
            Api.shared.connectionPool.evictAll()
            synchronized(this@LiveService) { restart() }
        }

        override fun onLost(gone: Network) {
            if (network == gone) network = null
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        AlertCenter.channels(this)
        foreground("Conectando…")
        registerReceiver(power, IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED))
        val connectivity = getSystemService(ConnectivityManager::class.java)
        network = connectivity.activeNetwork
        connectivity.registerDefaultNetworkCallback(networks)
        scope.launch {
            while (true) {
                delay(TICK)
                AlertCenter.tick(this@LiveService)
            }
        }
    }

    @Synchronized
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) AlertCenter.configure(this, enabled = AlertCenter.enabled(this), live = false)
        if (!AlertCenter.live(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        foreground(shown.ifEmpty { "Conectando…" })
        // O app foi aberto ou algo mudou: vale tentar já os PCs que estavam desligados.
        nudge.value++
        refresh()
        return START_STICKY
    }

    override fun onDestroy() {
        streaming = false
        unregisterReceiver(power)
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(networks)
        scope.cancel()
        super.onDestroy()
    }

    private fun saving() = getSystemService(PowerManager::class.java).isPowerSaveMode

    @Synchronized
    private fun restart() {
        jobs.values.forEach { it.cancel() }
        jobs.clear()
        refresh()
    }

    /** Abre o que falta e fecha o que não vale mais (PC removido, credencial trocada, economia de bateria). */
    @Synchronized
    private fun refresh() {
        val api = Otg.api(this)
        val machines = if (saving()) emptyList() else api.vault.machines().filter { !it.viaPhone }
        val wanted = machines.associateBy { it.id + " " + digest(it.token).take(12) }
        val servers = machines.filter { it.remote.isNotEmpty() }.groupBy { it.remote }.mapKeys { "kanban " + it.key }
        streaming = machines.isNotEmpty()
        for (key in jobs.keys - wanted.keys - servers.keys) jobs.remove(key)?.cancel()
        synchronized(states) {
            states.keys.retainAll(wanted.keys)
            for (key in wanted.keys) states.putIfAbsent(key, LinkState.CONNECTING)
        }
        for ((key, machine) in wanted) if (jobs[key]?.isActive != true) jobs[key] = scope.launch { follow(key, machine, api) }
        for ((key, list) in servers) if (jobs[key]?.isActive != true) jobs[key] = scope.launch { followBoard(list, api) }
        if (api.vault.account() != null) {
            scope.launch(Dispatchers.IO) { if (Enrollment(api, Peer.deviceName).complete().added.isNotEmpty()) refresh() }
        }
        describe()
    }

    /** `key` inclui a credencial: com uma nova, o estado do PC é lido de novo em vez de seguir de onde a antiga parou. */
    private suspend fun follow(key: String, machine: Machine, api: Api) {
        val direct = machine.route.isEmpty()
        val base = if (direct) Api.lan[machine.id] ?: machine.local else machine.route
        stream(Api.client(if (direct) machine.pin else ""), "$base/v1/events", machine.token, "pc:$key", object : Feed {
            override suspend fun snapshot() = AlertCenter.inventory(this@LiveService, machine, api.get(machine, "/v1/inventory"))

            override suspend fun item(item: JSONObject) = AlertCenter.event(this@LiveService, machine, item)

            override fun state(state: LinkState, since: Long) {
                when (state) {
                    LinkState.LIVE -> AlertCenter.back(this@LiveService, machine)
                    LinkState.PC_OFF -> AlertCenter.away(this@LiveService, machine, since)
                    LinkState.EXPIRED -> AlertCenter.refused(this@LiveService, machine)
                    else -> Unit
                }
                report(key, state)
            }
        })
    }

    private suspend fun followBoard(machines: List<Machine>, api: Api) {
        val feed = object : Feed {
            override suspend fun snapshot() = AlertCenter.board(this@LiveService, api.kanban("/board"))

            override suspend fun item(item: JSONObject) = AlertCenter.boardEvent(this@LiveService, item)
        }
        // Qualquer credencial do servidor serve: se uma foi revogada, segue com a próxima.
        for (machine in machines.sortedBy { it.account }) {
            stream(Api.shared, machine.remote + "/v1/kanban/events", machine.token, "kanban:" + machine.remote, feed)
        }
    }

    private suspend fun stream(http: okhttp3.OkHttpClient, url: String, token: String, source: String, feed: Feed) =
        EventStream(http, { url }, token, AlertCenter.cursors(this, source), feed, { millis ->
            val now = nudge.value
            withTimeoutOrNull(millis) { nudge.first { it != now } }
        }).run()

    /** Uma conexão que já foi encerrada ainda pode dar notícia: só conta a dos PCs atuais. */
    private fun report(key: String, state: LinkState) {
        synchronized(states) { if (key in states) states[key] = state }
        describe()
    }

    /** Conta e publica de uma vez só: senão a contagem mais antiga de duas conexões poderia ficar por último. */
    @Synchronized
    private fun describe() {
        val text = if (saving()) "Economia de bateria: verificando a cada 15 minutos" else summary(synchronized(states) { states.values.toList() })
        if (text != shown) foreground(text)
    }

    private fun foreground(text: String) {
        shown = text
        val stop = PendingIntent.getService(this, 0, Intent(this, LiveService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, AlertCenter.LINK_CHANNEL).setSmallIcon(R.drawable.otg_notification).setColor(AlertCenter.COLOR)
            .setContentTitle("Avisos ligados").setContentText(text).setContentIntent(AlertCenter.open(this, Links.HOME)).setOngoing(true)
            .setShowWhen(false).setVisibility(Notification.VISIBILITY_SECRET)
            .addAction(Notification.Action.Builder(null, "Desligar", stop).build()).build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(ID, notification)
        }
    }

    companion object {
        private const val ID = 40
        private const val STOP = "otg.STOP"

        /** De quanto em quanto tempo conferir os avisos que dependem do relógio. */
        private const val TICK = 30_000L

        /** O que o aviso fixo diz sobre as conexões. */
        fun summary(pcs: List<LinkState>): String {
            val live = pcs.count { it == LinkState.LIVE }
            fun all(state: LinkState) = pcs.all { it == state }
            return when {
                pcs.isEmpty() -> "Nenhum PC conectado a este aparelho"
                live == pcs.size -> if (live == 1) "Conectado a 1 PC" else "Conectado a $live PCs"
                live > 0 -> "Conectado a $live de ${pcs.size} PCs"
                all(LinkState.EXPIRED) -> "Acesso recusado: entre de novo no app"
                all(LinkState.PC_OFF) -> if (pcs.size == 1) "O PC está desligado" else "Os PCs estão desligados"
                all(LinkState.CONNECTING) -> "Conectando…"
                else -> "Sem conexão com os PCs, tentando de novo"
            }
        }

        /** Há um fluxo aberto cuidando dos avisos: a verificação periódica pode descansar. */
        @Volatile var streaming = false
            private set

        /**
         * Põe os avisos em dia: verificação agendada, avisos que faltam na bandeja e o serviço, ligado ou não conforme as
         * preferências e as credenciais atuais. Chamado sempre que o app abre, porque forçar a parada apaga os três.
         */
        fun sync(context: Context) {
            SessionAlerts.schedule(context)
            AlertCenter.restore(context)
            val intent = Intent(context, LiveService::class.java)
            if (!AlertCenter.live(context)) {
                context.stopService(intent)
                return
            }
            // Em segundo plano o sistema pode recusar; a verificação periódica cobre até o app abrir de novo.
            runCatching { context.startForegroundService(intent) }
        }
    }
}

/** Volta a avisar depois de reiniciar o aparelho ou atualizar o app. */
class StartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        AlertCenter.channels(context)
        LiveService.sync(context)
        Peer.announce(context)
    }
}
