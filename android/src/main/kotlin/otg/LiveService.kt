package otg

import android.app.AlarmManager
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
import android.os.SystemClock
import android.util.Log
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
 * Avisos quase imediatos sem Firebase: mantém abertos os eventos de cada máquina e do Kanban. É opcional; desligado, fica a
 * verificação periódica. Não segura o processador acordado: o rádio acorda o aparelho quando chega um evento.
 */
class LiveService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val jobs = HashMap<String, Job>()

    /** Estado da conexão com cada máquina que este aparelho deveria alcançar agora. */
    private val states = HashMap<String, LinkState>()

    /** Muda quando vale a pena tentar de novo já, sem esperar o fim da pausa. */
    private val nudge = MutableStateFlow(0)
    private var network: Network? = null

    /** A última partida já atendida. Parar por ela deixa de pé o serviço que tem outra partida a caminho. */
    @Volatile private var latest = 0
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
        current = this
        AlertCenter.channels(this)
        // Recusado aqui, a partida que vem logo depois encerra o serviço.
        foreground(tr(R.string.connecting))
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
        latest = startId
        // Cada pedido de partida exige o aviso fixo, até o que já vai desligar: sem ele o Android derruba o app inteiro.
        if (!foreground(shown.ifEmpty { tr(R.string.connecting) })) {
            // Sem o aviso fixo o Android encerra o serviço de qualquer jeito. A verificação periódica cobre até o app ser aberto.
            stopSelf()
            return START_NOT_STICKY
        }
        if (intent?.action == STOP) AlertCenter.configure(this, enabled = AlertCenter.enabled(this), live = false)
        if (!AlertCenter.live(this)) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        // O app foi aberto ou algo mudou: vale tentar já as máquinas que estavam desligadas.
        nudge.value++
        refresh()
        return START_STICKY
    }

    override fun onDestroy() {
        streaming = false
        current = null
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

    /** Abre o que falta e fecha o que não vale mais (máquina removida, credencial trocada, economia de bateria). */
    @Synchronized
    private fun refresh() {
        val api = Otg.api(this)
        val machines = if (saving()) emptyList() else api.vault.machines().filter { !it.viaPhone }
        val wanted = machines.associateBy { it.id + " " + digest(it.token).take(12) }
        val servers = machines.filter { it.remote.isNotEmpty() }.groupBy { it.remote }
            // Com as credenciais: a conexão aberta com a de antes não segue valendo para quem entrou depois.
            .mapKeys { (remote, list) -> "kanban " + remote + " " + digest(list.joinToString { it.token }).take(12) }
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

    /** `key` inclui a credencial: com uma nova, o estado da máquina é lido de novo em vez de seguir de onde a antiga parou. */
    private suspend fun follow(key: String, machine: Machine, api: Api) {
        val direct = machine.route.isEmpty()
        val base = if (direct) Api.lan[machine.id] ?: machine.local else machine.route
        stream(Api.client(if (direct) machine.pin else ""), "$base/v1/events", if (direct) machine.near else machine.token, "pc:$key", object : Feed {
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
        for (machine in machines.forBoard()) {
            stream(Api.shared, machine.remote + "/v1/kanban/events", machine.token, "kanban:" + machine.remote + " " + digest(machine.token).take(12), feed)
        }
    }

    private suspend fun stream(http: okhttp3.OkHttpClient, url: String, token: String, source: String, feed: Feed) =
        EventStream(http, { url }, token, AlertCenter.cursors(this, source), feed, { millis ->
            val now = nudge.value
            withTimeoutOrNull(millis) { nudge.first { it != now } }
        }).run()

    /** Uma conexão que já foi encerrada ainda pode dar notícia: só conta a das máquinas atuais. */
    private fun report(key: String, state: LinkState) {
        synchronized(states) { if (key in states) states[key] = state }
        describe()
    }

    /** Conta e publica de uma vez só: senão a contagem mais antiga de duas conexões poderia ficar por último. */
    @Synchronized
    private fun describe() {
        val text = if (saving()) tr(R.string.battery_saving) else summary(synchronized(states) { states.values.toList() })
        if (text != shown) foreground(text)
    }

    /**
     * Mostra o aviso fixo e devolve se o sistema aceitou. Ele recusa quando o serviço é religado com o app em segundo plano
     * (o Android 12 ou mais novo faz isso depois de encerrar o processo): a recusa vem como exceção e derrubaria o app.
     */
    private fun foreground(text: String): Boolean {
        shown = text
        val stop = PendingIntent.getService(this, 0, Intent(this, LiveService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, AlertCenter.LINK_CHANNEL).setSmallIcon(R.drawable.otg_notification).setColor(AlertCenter.COLOR)
            .setContentTitle(tr(R.string.alerts_on)).setContentText(text).setContentIntent(AlertCenter.open(this, Links.HOME)).setOngoing(true)
            .setGroup("link")
            .setShowWhen(false).setVisibility(Notification.VISIBILITY_SECRET)
            .addAction(Notification.Action.Builder(null, tr(R.string.turn_off), stop).build()).build()
        return try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(ID, notification)
            }
            true
        } catch (error: IllegalStateException) {
            refused(error)
        } catch (error: SecurityException) {
            refused(error)
        }
    }

    private fun refused(error: Exception): Boolean {
        Log.w("otg", "Aviso fixo recusado pelo sistema: " + error.javaClass.simpleName)
        // O texto não chegou à bandeja: o próximo é publicado mesmo que seja igual.
        shown = ""
        return false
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
                pcs.isEmpty() -> tr(R.string.no_machine_device)
                live == pcs.size -> trn(R.plurals.connected_all, live)
                live > 0 -> tr(R.string.connected_some, live, pcs.size)
                all(LinkState.EXPIRED) -> tr(R.string.refused_in_app)
                all(LinkState.PC_OFF) -> trn(R.plurals.offline_all, pcs.size)
                all(LinkState.WAITING) -> tr(R.string.waiting_approval)
                all(LinkState.CONNECTING) -> tr(R.string.connecting)
                else -> tr(R.string.offline_retrying)
            }
        }

        /** Há um fluxo aberto cuidando dos avisos: a verificação periódica pode descansar. */
        @Volatile var streaming = false
            private set

        /** O serviço está de pé. Querer que ele esteja (a preferência) não basta: em segundo plano o sistema pode recusar. */
        val running get() = current != null

        @Volatile private var current: LiveService? = null

        /** Pede o serviço, se for o caso. Devolve se o sistema aceitou. */
        fun start(context: Context): Boolean =
            AlertCenter.live(context) && runCatching { context.startForegroundService(Intent(context, LiveService::class.java)) }.isSuccess

        /**
         * Pede o serviço e, se o sistema recusar por o app estar em segundo plano, pede de novo por um alarme exato: é uma das
         * poucas horas em que o Android deixa ligar daqui. O relógio perde o celular quase sempre com o app fechado, e nele
         * não existe tela para liberar o uso em segundo plano.
         */
        fun insist(context: Context) {
            if (!AlertCenter.live(context) || start(context)) return
            val alarms = context.getSystemService(AlarmManager::class.java)
            if (Build.VERSION.SDK_INT >= 31 && !alarms.canScheduleExactAlarms()) return
            val again = PendingIntent.getBroadcast(context, 0, Intent(context, StartReceiver::class.java).setAction(START), PendingIntent.FLAG_IMMUTABLE)
            alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 1000, again)
        }

        const val START = "otg.project.START"

        /**
         * Põe os avisos em dia: verificação agendada, avisos que faltam na bandeja e o serviço, ligado ou não conforme as
         * preferências e as credenciais atuais. Chamado sempre que o app abre, porque forçar a parada apaga os três.
         */
        fun sync(context: Context) {
            SessionAlerts.schedule(context)
            AlertCenter.restore(context)
            if (!AlertCenter.live(context)) {
                // Nunca por stopService: com uma partida ainda a caminho, o Android derrubaria o app. Ela mesma vê que não é mais para ficar.
                current?.let { it.stopSelf(it.latest) }
                return
            }
            // Se nem assim ligar, a verificação periódica cobre até a próxima tentativa.
            insist(context)
        }
    }
}

/** Volta a avisar depois de reiniciar o aparelho, atualizar o app ou o sistema recusar a conexão em segundo plano. */
class StartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == LiveService.START) {
            LiveService.start(context)
            return
        }
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        AlertCenter.channels(context)
        LiveService.sync(context)
        Peer.announce(context)
    }
}
