package otg

import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Atende os pedidos do relógio pareado com as credenciais do telefone, que nunca saem daqui. */
class PhoneBridgeService : WearableListenerService() {
    private val workers = Executors.newFixedThreadPool(3)

    override fun onRequest(node: String, path: String, bytes: ByteArray): Task<ByteArray>? {
        if (path != PATH) return null
        return Tasks.call(workers) {
            val nearby = Tasks.await(Wearable.getNodeClient(this).connectedNodes, 5, TimeUnit.SECONDS)
            if (!Peer.sharing(this) || nearby.none { it.id == node }) {
                pack(403, json("error" to "Habilite o acesso do relógio no celular."))
            } else {
                BridgeServer(Otg.api(this)).answer(bytes)
            }
        }
    }

    override fun onDestroy() {
        workers.shutdownNow()
        super.onDestroy()
    }

    companion object {
        const val PATH = "/project-otg/v1"
        private const val LIMIT = 85_000

        fun pack(status: Int, body: JSONObject): ByteArray {
            val bytes = json("status" to status, "body" to body).toString().toByteArray()
            if (bytes.size <= LIMIT) return bytes
            return json("status" to 413, "body" to json("error" to "Conteúdo grande demais. Abra no celular.")).toString().toByteArray()
        }
    }
}

/** Regras da ponte, sem nada de Android: só estas operações passam, e a resposta sai do tamanho que cabe no relógio. */
class BridgeServer(private val api: Api) {
    fun answer(bytes: ByteArray): ByteArray = try {
        if (bytes.size > 54_000) throw Failure(413, "Mensagem grande demais para o relógio.")
        PhoneBridgeService.pack(200, handle(JSONObject(String(bytes))))
    } catch (error: Failure) {
        PhoneBridgeService.pack(if (error.status == 0) 503 else error.status, json("error" to error.message))
    } catch (_: Exception) {
        PhoneBridgeService.pack(503, json("error" to "O celular não conseguiu alcançar o PC."))
    }

    private fun handle(payload: JSONObject): JSONObject {
        val body = payload.optJSONObject("body")
        val key = payload.text("requestId").ifEmpty { java.util.UUID.randomUUID().toString() }
        when (payload.text("operation")) {
            "machines" -> return json(
                "machines" to org.json.JSONArray(api.vault.machines().filter { !it.viaPhone }.map { json("id" to it.id, "name" to it.name) }),
            )
            "kanban" -> {
                val path = payload.getString("path")
                val allowed = if (body == null) READ_BOARD.matches(path) else WRITE_BOARD.matches(path)
                if (!allowed) throw Failure(404, "Operação indisponível no relógio.")
                val result = api.kanban(path, body, key = key)
                return if (path == "/board") Trim.board(result) else if (body == null) Trim.card(result) else result
            }
        }
        val machine = api.vault.machine(payload.getString("machine"))?.takeIf { !it.viaPhone } ?: throw Failure(404, "PC indisponível no celular.")
        val path = payload.getString("path")
        if (!(if (body == null) READ else WRITE).matches(path)) throw Failure(404, "Operação indisponível no relógio.")
        val result = api.request(machine, path, body, if (body == null) null else key)
        return when {
            path == "/v1/inventory" -> Trim.inventory(result)
            body == null -> Trim.detail(result)
            else -> result
        }
    }

    private companion object {
        const val NAME = "[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}"
        val READ = Regex("/v1/(inventory|sessions/$NAME(/before/[0-9]{1,10}|\\?full=1(&before=[0-9]{1,15})?)?)")
        val WRITE = Regex("/v1/(start|resume|message|decision|interrupt|settings|github|command)")
        val READ_BOARD = Regex("/(board|cards/$NAME)")
        val WRITE_BOARD = Regex("/(controls|cards/$NAME/(action|comment))")
    }
}
