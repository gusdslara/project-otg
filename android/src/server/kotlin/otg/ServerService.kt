package otg

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import org.json.JSONObject
import otg.project.R
import java.util.concurrent.TimeUnit

/** O servidor neste aparelho. Fica em primeiro plano, com o processador acordado: sem isso o Android para os agentes com a tela apagada. */
class ServerService : Service() {
    sealed interface State {
        data object Off : State

        /** Abrindo o sistema que veio no app, com a porcentagem. */
        data class Unpacking(val percent: Int) : State

        /** Ligando. Na primeira vez também instala o OTG e cria o banco. */
        data class Starting(val first: Boolean) : State

        /** `code` só existe enquanto ninguém criou a conta. */
        data class Ready(val address: String, val code: String?) : State

        data class Failed(val reason: String) : State
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null
    private var process: Process? = null
    @Volatile private var stopping = false
    private val box by lazy { Box(this) }
    private val awake by lazy { getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "otg:servidor") }
    private val networks = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { scope.launch { box.network() } }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, tr(R.string.server_channel), NotificationManager.IMPORTANCE_LOW))
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(networks)
        scope.launch { state.collect { getSystemService(NotificationManager::class.java).notify(NOTICE, notice(it)) } }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, id: Int): Int {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) startForeground(NOTICE, notice(state.value), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE) else startForeground(NOTICE, notice(state.value))
        when (intent?.action) {
            STOP -> stop()
            UPDATE -> if (job?.isActive == true) scope.launch { update() }
            // Ligado de novo enquanto desliga: quem desliga cuida disso no fim.
            else -> if (!stopping && job?.isActive != true) job = scope.launch { keep() }
        }
        return START_STICKY
    }

    private suspend fun keep() {
        awake.acquire()
        var pause = 2000L
        while (scope.isActive) {
            val began = System.currentTimeMillis()
            val failure = runCatching { attend() }.exceptionOrNull()
            // Desligado pela pessoa: sair é o esperado, e nada liga de novo.
            if (stopping) return
            currentCoroutineContext().ensureActive()
            Log.w(TAG, "servidor saiu", failure)
            state.value = State.Failed(failure?.message ?: last.ifEmpty { tr(R.string.server_stopped) })
            if (System.currentTimeMillis() - began > 120_000) pause = 2000
            delay(pause)
            pause = (pause * 2).coerceAtMost(300_000)
        }
    }

    /** Uma vida inteira do servidor: volta quando ele sai. */
    private suspend fun attend() {
        if (!box.made) state.value = State.Unpacking(0)
        runInterruptible { box.prepare { percent -> if ((state.value as? State.Unpacking)?.percent?.let { it < percent } == true) state.value = State.Unpacking(percent) } }
        state.value = State.Starting(!box.settled)
        last = ""
        val running = box.run("otg-caixa", "ligar").also { process = it }
        val look = scope.launch { ready() }
        try {
            runInterruptible {
                running.inputStream.bufferedReader().forEachLine { line ->
                    // O endereço da primeira conta leva o código dela, que não fica em log nenhum.
                    if ("#/ativar/" !in line) Log.i(TAG, line)
                    if (line.isNotBlank() && !line.startsWith("etapa:")) last = line.trim().take(300)
                }
                running.waitFor()
            }
        } finally {
            look.cancel()
            running.destroy()
        }
    }

    private suspend fun ready() {
        while (true) {
            if (box.settled && runCatching { Api.fetch(Api.shared, box.address + "/health", "", "GET", null, null) }.isSuccess) break
            delay(1000)
        }
        val said = runInterruptible { box.run("otg-caixa", "endereco").let { asked -> asked.inputStream.bufferedReader().readText().also { asked.waitFor(60, TimeUnit.SECONDS) } } }
        val answer = said.lines().firstNotNullOfOrNull { line -> line.takeIf { it.startsWith("{") }?.let { runCatching { JSONObject(it) }.getOrNull() } }
        val code = answer?.takeIf { it.optBoolean("pending") }?.optString("url")?.substringAfter("#/ativar/", "")?.ifEmpty { null }
        state.value = State.Ready(box.address, code)
    }

    /** Só por um toque da pessoa. O caminho é inteiro porque o otg da conta vem antes, e quem abre o que o app trouxe é o do pacote. Quem troca guarda uma cópia e volta sozinho se a versão nova não ligar. */
    private suspend fun update() {
        state.value = State.Starting(false)
        runInterruptible { box.run("/usr/bin/otg", "atualizar", "--yes").let { asked -> asked.inputStream.bufferedReader().forEachLine { Log.i(TAG, it) }; asked.waitFor() } }
        ready()
    }

    private fun stop() {
        val running = job
        job = null
        stopping = true
        scope.launch {
            // O banco fecha inteiro antes de o processo sair.
            runCatching { box.run("otg-caixa", "desligar").waitFor(80, TimeUnit.SECONDS) }
            running?.cancelAndJoin()
            process?.destroy()
            state.value = State.Off
            stopping = false
            if (isWanted(this@ServerService)) { job = scope.launch { keep() }; return@launch }
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    override fun onDestroy() {
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(networks)
        if (awake.isHeld) awake.release()
        process?.destroy()
        scope.cancel()
        super.onDestroy()
    }

    private fun notice(now: State): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, ServerActivity::class.java).putExtra(ServerActivity.MANAGE, true), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stop = PendingIntent.getService(this, 1, Intent(this, ServerService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.otg_notification).setContentTitle(tr(R.string.server_app_name)).setContentText(tell(now)).setContentIntent(open)
            .setOngoing(true).setShowWhen(false).addAction(Notification.Action.Builder(null, tr(R.string.server_stop), stop).build()).build()
    }

    companion object {
        private const val TAG = "OtgServidor"
        private const val CHANNEL = "servidor"
        private const val NOTICE = 4101
        private const val STOP = "otg.server.STOP"
        private const val UPDATE = "otg.server.UPDATE"
        val state = MutableStateFlow<State>(State.Off)
        @Volatile private var last = ""

        private fun wanted(context: Context) = context.getSharedPreferences("servidor", Context.MODE_PRIVATE)

        /** Ligado pela pessoa uma vez, volta com o aparelho até ela desligar. */
        fun start(context: Context) {
            wanted(context).edit().putBoolean("ligado", true).apply()
            context.startForegroundService(Intent(context, ServerService::class.java))
        }

        fun stop(context: Context) {
            wanted(context).edit().putBoolean("ligado", false).apply()
            context.startForegroundService(Intent(context, ServerService::class.java).setAction(STOP))
        }

        fun update(context: Context) { context.startForegroundService(Intent(context, ServerService::class.java).setAction(UPDATE)) }

        /** A conta nasceu: o código já não vale. */
        fun owned() { state.update { if (it is State.Ready) it.copy(code = null) else it } }

        fun isWanted(context: Context) = wanted(context).getBoolean("ligado", false)

        fun tell(now: State) = when (now) {
            State.Off -> tr(R.string.server_off)
            is State.Unpacking -> tr(R.string.server_unpacking, now.percent)
            is State.Starting -> tr(if (now.first) R.string.server_first else R.string.server_starting)
            is State.Ready -> tr(R.string.server_on)
            is State.Failed -> tr(R.string.server_failed)
        }
    }
}

class ServerStarter : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action in setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED) && ServerService.isWanted(context)) ServerService.start(context)
    }
}
