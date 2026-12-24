package otg

import android.content.ComponentName
import android.content.Context
import android.os.Build
import androidx.core.content.edit
import androidx.wear.tiles.TileService
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Node
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONObject
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit

/** O lado do relógio na dupla telefone + relógio. */
object Peer {
    private const val ALERTS = "otg_alerts"

    /** O telefone está por perto e já avisa: as notificações dele aparecem aqui sozinhas. */
    @Volatile private var covered = false

    val deviceName: String get() = "Relógio · " + Build.MODEL.take(60)

    fun bridge(context: Context): Bridge? = GmsBridge(context)

    fun shouldNotify(context: Context) = !covered

    /** Consulta quem está por perto antes de gastar rede. Fora da thread principal. */
    fun shouldPoll(context: Context): Boolean {
        covered = runCatching {
            Tasks.await(Wearable.getCapabilityClient(context).getCapability(ALERTS, CapabilityClient.FILTER_REACHABLE), 5, TimeUnit.SECONDS).nodes.isNotEmpty()
        }.getOrDefault(false)
        return !covered
    }

    fun announce(context: Context) = Unit

    fun publish(context: Context, counts: Counts) = store(context, counts, System.currentTimeMillis())

    fun glance(context: Context): Pair<Counts, Long> {
        val file = context.getSharedPreferences("glance", Context.MODE_PRIVATE)
        return Counts(file.getInt("needs", 0), file.getInt("running", 0)) to file.getLong("at", 0)
    }

    fun store(context: Context, counts: Counts, at: Long) {
        val (before, _) = glance(context)
        context.getSharedPreferences("glance", Context.MODE_PRIVATE).edit {
            putInt("needs", counts.needs)
            putInt("running", counts.running)
            putLong("at", at)
        }
        if (before != counts) refreshGlances(context)
    }

    private fun refreshGlances(context: Context) {
        runCatching { TileService.getUpdater(context).requestUpdate(OtgTile::class.java) }
        runCatching { ComplicationDataSourceUpdateRequester.create(context, ComponentName(context, OtgComplication::class.java)).requestUpdateAll() }
    }
}

/** O telefone conta na hora quando o número de pendências ou de agentes rodando muda. */
class StateListener : WearableListenerService() {
    override fun onDataChanged(events: DataEventBuffer) {
        for (event in events) {
            if (event.type != DataEvent.TYPE_CHANGED || event.dataItem.uri.path != "/project-otg/state") continue
            val data = DataMapItem.fromDataItem(event.dataItem).dataMap
            Peer.store(this, Counts(data.getInt("needs"), data.getInt("running")), data.getLong("at"))
            WearModel.nudge()
        }
    }
}

/** Pedidos pelo Data Layer: o telefone usa a credencial dele e devolve só o que cabe no relógio. */
class GmsBridge(private val context: Context) : Bridge {
    override fun call(payload: JSONObject): JSONObject {
        val nodes = try {
            Tasks.await(Wearable.getNodeClient(context).connectedNodes, 5, TimeUnit.SECONDS).sortedByDescending(Node::isNearby)
        } catch (_: Exception) {
            emptyList()
        }
        for (node in nodes) {
            try {
                val bytes = Tasks.await(Wearable.getMessageClient(context).sendRequest(node.id, PATH, payload.toString().toByteArray()), 30, TimeUnit.SECONDS)
                val response = JSONObject(String(bytes))
                val status = response.getInt("status")
                val body = response.getJSONObject("body")
                if (status != 200) throw Failure(status, body.text("error").ifEmpty { "Celular indisponível." })
                return body
            } catch (_: ExecutionException) {
                // Um aparelho pareado sem o Project OTG também aparece na lista.
            } catch (_: java.util.concurrent.TimeoutException) {
                throw Failure(0, "O celular demorou a responder.")
            }
            // Uma ação pode ter chegado mesmo sem resposta: não repetir em outro aparelho.
            if (payload.optJSONObject("body") != null) break
        }
        throw Failure(503, "Aproxime o celular e, no Project OTG dele, permita o relógio pareado.")
    }

    private companion object {
        const val PATH = "/project-otg/v1"
    }
}
