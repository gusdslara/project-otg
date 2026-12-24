package otg

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Verificação periódica. Continua agendada com o serviço ligado: é a rede de segurança se o sistema o encerrar e a
 * forma de avisar durante a economia de bateria. O nome da classe é o da versão 0.1 porque a tarefa já agendada o usa.
 */
class SessionAlerts : JobService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var work: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        work = scope.launch {
            try {
                if (!LiveService.streaming) check(this@SessionAlerts, Otg.api(this@SessionAlerts))
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        work?.cancel()
        return true
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val JOB = 7313

        fun schedule(context: Context) {
            val scheduler = context.getSystemService(JobScheduler::class.java)
            if (!AlertCenter.enabled(context)) return scheduler.cancel(JOB)
            if (scheduler.getPendingJob(JOB) != null) return
            scheduler.schedule(
                JobInfo.Builder(JOB, ComponentName(context, SessionAlerts::class.java)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(15 * 60_000L).setPersisted(true).build(),
            )
        }

        /** Lê o estado de cada PC e do quadro uma vez. */
        fun check(context: Context, api: Api) {
            if (!Peer.shouldPoll(context)) return
            runCatching { Enrollment(api, Peer.deviceName).complete() }
            val machines = api.vault.machines()
            for (machine in machines) {
                if (Thread.currentThread().isInterrupted) return
                try {
                    AlertCenter.inventory(context, machine, api.get(machine, "/v1/inventory"))
                } catch (error: Failure) {
                    // Antes a recusa era ignorada e os avisos paravam sem ninguém saber.
                    if (error.status == 401) AlertCenter.refused(context, machine)
                    if (error.pcOff) AlertCenter.away(context, machine, error.data.optLong("since"))
                }
            }
            if (machines.any { it.remote.isNotEmpty() }) runCatching { AlertCenter.board(context, api.kanban("/board")) }
        }
    }
}
