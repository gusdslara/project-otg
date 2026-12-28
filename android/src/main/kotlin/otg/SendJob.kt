package otg

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.PersistableBundle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Mantém o app vivo enquanto uma resposta dada pela notificação ainda não foi confirmada. Se mesmo assim o sistema o
 * encerrar, a tarefa volta e repete o envio com a mesma chave: a máquina responde o que já fez, sem fazer em dobro.
 */
class SendJob : JobService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    override fun onStartJob(params: JobParameters): Boolean {
        val alert = runCatching { Alert.load(JSONObject(params.extras.getString("alert").orEmpty())) }.getOrNull() ?: return false
        val sending = ActionReceiver.send(applicationContext, alert, params.extras.getString("kind").orEmpty(), params.extras.getString("text"))
        scope.launch {
            sending.join()
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters) = true

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private fun id(alert: Alert) = 0x0A000000 or (alert.tag.hashCode() and 0xFFFFFF)

        fun schedule(context: Context, alert: Alert, kind: String, text: String?) {
            val extras = PersistableBundle().apply {
                putString("alert", alert.save().toString())
                putString("kind", kind)
                putString("text", text)
            }
            val job = JobInfo.Builder(id(alert), ComponentName(context, SendJob::class.java)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setExtras(extras)
            if (Build.VERSION.SDK_INT >= 31) job.setExpedited(true)
            context.getSystemService(JobScheduler::class.java).schedule(job.build())
        }

        fun cancel(context: Context, alert: Alert) = context.getSystemService(JobScheduler::class.java).cancel(id(alert))
    }
}
