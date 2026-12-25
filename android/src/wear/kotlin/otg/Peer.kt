package otg

import android.content.ComponentName
import android.content.Context
import android.os.Build
import androidx.core.content.edit
import androidx.wear.tiles.TileService
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.CapabilityInfo
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataMap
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

    /** O telefone está por perto e já avisa: as notificações dele aparecem aqui sozinhas. Null até a primeira consulta. */
    @Volatile private var covered: Boolean? = null

    /** O relógio sabe que está sem o celular: os avisos dependem só dele. */
    val alone: Boolean get() = covered == false

    val deviceName: String get() = "Relógio · " + Build.MODEL.take(60)

    fun bridge(context: Context): Bridge? = GmsBridge(context)

    fun shouldNotify(context: Context) = covered != true

    /** Consulta quem está por perto antes de gastar rede. Fora da thread principal. */
    fun shouldPoll(context: Context): Boolean {
        val near = runCatching {
            Tasks.await(Wearable.getCapabilityClient(context).getCapability(ALERTS, CapabilityClient.FILTER_REACHABLE), 5, TimeUnit.SECONDS).nodes.isNotEmpty()
        }.getOrDefault(false)
        covered(context, near)
        return !near
    }

    /** O celular apareceu ou sumiu. */
    fun covered(context: Context, near: Boolean) {
        covered = near
        review(context)
    }

    fun announce(context: Context) = Unit

    /** A contagem dos avisos deste relógio. Com o app aberto vale a da tela, mais completa, que ele mesmo grava. */
    fun publish(context: Context, counts: Counts) {
        if (!AlertCenter.visible) store(context, counts, System.currentTimeMillis())
        review(context)
    }

    private fun file(context: Context) = context.getSharedPreferences("glance", Context.MODE_PRIVATE)

    fun glance(context: Context): Pair<Counts, Long> {
        val file = file(context)
        fun brief(name: String) = file.getString(name, null)?.let { runCatching { Brief.load(JSONObject(it)) }.getOrNull() }
        return Counts(file.getInt("needs", 0), file.getInt("running", 0), brief("urgent"), brief("active")) to file.getLong("at", 0)
    }

    fun store(context: Context, counts: Counts, at: Long) {
        val (before, _) = glance(context)
        file(context).edit {
            putInt("needs", counts.needs)
            putInt("running", counts.running)
            putString("urgent", counts.urgent?.save()?.toString())
            putString("active", counts.active?.save()?.toString())
            putLong("at", at)
        }
        if (before != counts) refreshGlances(context)
    }

    /** A fala vai gravada para o PC transcrever, em vez do reconhecimento de voz do relógio. */
    fun byPc(context: Context) = file(context).getBoolean("byPc", false)

    fun setByPc(context: Context, on: Boolean) = file(context).edit { putBoolean("byPc", on) }

    /** Avisos na hora quando o relógio está sem o celular. Ligado de fábrica; o dono desliga nos Ajustes. */
    fun immediate(context: Context) = file(context).getBoolean("immediate", true)

    fun setImmediate(context: Context, on: Boolean) {
        synchronized(AlertCenter) {
            file(context).edit {
                putBoolean("immediate", on)
                // A escolha é de agora: um "Desligar" anterior, ainda não conferido, não pode desfazê-la.
                if (!AlertCenter.live(context)) putBoolean("raised", false)
            }
            review(context)
        }
    }

    /**
     * Liga a conexão contínua só enquanto ela faz falta: relógio sem o celular e com credencial própria. Não depende de já
     * haver algo rodando: quem contaria que um trabalho começou é a própria conexão. Se o sistema recusou ligar em segundo
     * plano, tenta de novo a cada chamada. Usa a mesma trava do AlertCenter, que chama aqui já com ela na mão.
     */
    fun review(context: Context, direct: (Context) -> Boolean = { Otg.api(it).vault.machines().any { machine -> !machine.viaPhone } }) {
        synchronized(AlertCenter) {
            if (!AlertCenter.enabled(context)) return
            val file = file(context)
            val live = AlertCenter.live(context)
            var raised = file.getBoolean("raised", false)
            // "Desligar", no aviso fixo da conexão, vale como desligar os avisos imediatos: senão ela voltaria sozinha.
            if (raised && !live) {
                file.edit { putBoolean("immediate", false).putBoolean("raised", false) }
                raised = false
            }
            // Sem saber ainda do celular, fica como está: desligar para religar um instante depois derrubava a conexão a cada abertura.
            val far = covered?.not() ?: live
            val want = immediate(context) && far && direct(context)
            if (want && live && !LiveService.running) LiveService.insist(context)
            // Só mexe na conexão que ele mesmo ligou: a que foi ligada de outro jeito fica como está.
            if (want == live || live && !raised) return
            file.edit { putBoolean("raised", want) }
            AlertCenter.configure(context, enabled = true, live = want)
        }
    }

    private fun refreshGlances(context: Context) {
        runCatching { TileService.getUpdater(context).requestUpdate(OtgTile::class.java) }
        runCatching { ComplicationDataSourceUpdateRequester.create(context, ComponentName(context, OtgComplication::class.java)).requestUpdateAll() }
    }

    /** O que o telefone manda quando algo muda: as contagens, o mais urgente e o trabalho mais recente. */
    fun received(context: Context, data: DataMap) {
        fun brief(name: String) = data.getString(name)?.let { runCatching { Brief.load(JSONObject(it)) }.getOrNull() }
        store(context, Counts(data.getInt("needs"), data.getInt("running"), brief("urgent"), brief("active")), data.getLong("at"))
        covered(context, true)
    }
}

/** O telefone conta na hora o que mudou, e o sistema conta quando ele aparece ou some. */
class StateListener : WearableListenerService() {
    override fun onDataChanged(events: DataEventBuffer) {
        for (event in events) {
            if (event.type != DataEvent.TYPE_CHANGED || event.dataItem.uri.path != "/project-otg/state") continue
            Peer.received(this, DataMapItem.fromDataItem(event.dataItem).dataMap)
            WearModel.nudge()
        }
    }

    override fun onCapabilityChanged(info: CapabilityInfo) {
        if (info.name == "otg_alerts") Peer.covered(this, info.nodes.isNotEmpty())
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
                throw Failure(0, "O celular demorou a responder.", unsure = payload.optJSONObject("body") != null)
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
