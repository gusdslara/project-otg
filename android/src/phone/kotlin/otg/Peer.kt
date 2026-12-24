package otg

import android.content.Context
import android.os.Build
import androidx.core.content.edit
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import java.util.concurrent.TimeUnit

/** O lado do telefone na dupla telefone + relógio. */
object Peer {
    const val STATE = "/project-otg/state"
    private const val ALERTS = "otg_alerts"

    val deviceName: String get() = "Android · " + Build.MODEL.take(60)

    fun bridge(context: Context): Bridge? = null

    fun shouldNotify(context: Context) = true

    fun shouldPoll(context: Context) = true

    private fun prefs(context: Context) = context.getSharedPreferences("bridge", Context.MODE_PRIVATE)

    fun sharing(context: Context) = prefs(context).getBoolean("enabled", false)

    /** O dono ainda não respondeu se o relógio pode usar este telefone. */
    fun undecided(context: Context) = !prefs(context).contains("enabled")

    fun share(context: Context, enabled: Boolean) {
        prefs(context).edit { putBoolean("enabled", enabled) }
        publish(context, AlertCenter.counts(context))
    }

    /** Nomes dos relógios pareados e conectados agora. Fora da thread principal. */
    fun watches(context: Context): List<String> =
        runCatching { Tasks.await(Wearable.getNodeClient(context).connectedNodes, 5, TimeUnit.SECONDS).map { it.displayName } }.getOrDefault(emptyList())

    /** O relógio só avisa por conta própria quando não há um telefone por perto fazendo isso. */
    fun announce(context: Context) {
        runCatching {
            val client = Wearable.getCapabilityClient(context)
            if (AlertCenter.enabled(context)) client.addLocalCapability(ALERTS) else client.removeLocalCapability(ALERTS)
        }
    }

    /** Conta ao relógio na hora quando algo muda, para o bloco e a complicação não dependerem da consulta deles. */
    fun publish(context: Context, counts: Counts) {
        if (!sharing(context)) return
        val request = PutDataMapRequest.create(STATE).apply {
            dataMap.putInt("needs", counts.needs)
            dataMap.putInt("running", counts.running)
            // O mais urgente e o que está andando, para o bloco dizer o quê e não só quantos.
            counts.urgent?.let { dataMap.putString("urgent", it.save().toString()) }
            counts.active?.let { dataMap.putString("active", it.save().toString()) }
            dataMap.putLong("at", System.currentTimeMillis())
        }.asPutDataRequest().setUrgent()
        // Sem Play Services ou sem relógio, simplesmente não há a quem contar.
        runCatching { Wearable.getDataClient(context).putDataItem(request) }
    }
}
