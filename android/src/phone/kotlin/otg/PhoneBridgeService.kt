package otg

import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONArray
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

        /** O sistema leva até 100 mil bytes por mensagem entre os aparelhos. */
        const val LIMIT = 85_000

        fun pack(status: Int, body: JSONObject): ByteArray {
            val bytes = json("status" to status, "body" to body).toString().toByteArray()
            if (bytes.size <= LIMIT) return bytes
            return json("status" to 413, "body" to json("error" to "Conteúdo grande demais. Abra no celular.")).toString().toByteArray()
        }
    }
}

/** Regras da ponte: só estas operações passam, e a resposta sai do tamanho que cabe no relógio. */
class BridgeServer(private val api: Api) {
    fun answer(bytes: ByteArray): ByteArray = try {
        if (bytes.size > ROOM) throw Failure(413, "Grande demais para enviar pelo relógio. Fale por menos tempo ou use o celular.")
        PhoneBridgeService.pack(200, handle(JSONObject(String(bytes))))
    } catch (error: Failure) {
        // 504 diz ao relógio que o pedido pode ter chegado: ele confere antes de afirmar que não foi enviado.
        PhoneBridgeService.pack(if (error.unsure) 504 else if (error.status == 0) 503 else error.status, json("error" to error.message))
    } catch (_: Exception) {
        PhoneBridgeService.pack(503, json("error" to "O celular não conseguiu alcançar o PC."))
    }

    private fun handle(payload: JSONObject): JSONObject {
        val body = payload.optJSONObject("body")
        val key = payload.text("requestId").ifEmpty { java.util.UUID.randomUUID().toString() }
        when (payload.text("operation")) {
            "machines" -> return json(
                "machines" to JSONArray(api.vault.machines().filter { !it.viaPhone }.map { json("id" to it.id, "name" to it.name) }),
                // Para o relógio já abrir o formulário dele no mesmo servidor.
                "server" to api.vault.server,
            )
            "kanban" -> {
                val path = payload.getString("path")
                val allowed = if (body == null) READ_BOARD.matches(path) else WRITE_BOARD.matches(path)
                if (!allowed) throw Failure(404, "Operação indisponível no relógio.")
                val result = api.kanban(path, body, key = key)
                return when {
                    path == "/board" -> Trim.board(result)
                    path == "/projects" -> projects(result)
                    path.startsWith("/evidence/") -> picture(result)
                    body == null -> Trim.card(result)
                    else -> result
                }
            }
        }
        val machine = api.vault.machine(payload.getString("machine"))?.takeIf { !it.viaPhone } ?: throw Failure(404, "PC indisponível no celular.")
        val path = payload.getString("path")
        if (!(if (body == null) READ else WRITE).matches(path)) throw Failure(404, "Operação indisponível no relógio.")
        if (path.endsWith("?size=full")) return Pictures.shrink(Pictures.original(api, machine, path.split("/")[3]), SCREEN, PICTURE)
        val result = api.request(machine, path, body, if (body == null) null else key)
        return when {
            path == "/v1/inventory" -> Trim.inventory(result)
            path.endsWith("?size=thumb") -> picture(result)
            body == null -> Trim.detail(result, older = "before" in path)
            else -> result
        }
    }

    /** Para escolher onde criar um card. */
    private fun projects(result: JSONObject) = json(
        "projects" to JSONArray(result.optJSONArray("projects").objects().map { JSONObject(it, arrayOf("id", "name", "host", "available", "enabled", "autoStart")) }),
    )

    /** O print inteiro não passa na ponte: vai do tamanho que a tela do relógio mostra. */
    private fun picture(result: JSONObject): JSONObject {
        val data = result.text("data")
        return if (data.length <= PICTURE) result else Pictures.shrink(data, SCREEN, PICTURE)
    }

    private companion object {
        /** Maior pedido aceito. Um áudio curto (uns 40 s de voz) cabe em uma parte só de `/v1/uploads`. */
        const val ROOM = 96_000

        /** Imagem em base64, com folga para o resto da resposta. */
        const val PICTURE = PhoneBridgeService.LIMIT - 1_000

        /** Maior lado da imagem que o relógio amplia. */
        const val SCREEN = 640
        const val NAME = "[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}"
        val READ = Regex("/v1/(inventory|sessions/$NAME(/before/[0-9]{1,10}|\\?full=1(&before=[0-9]{1,15})?)?|uploads/$NAME/content\\?size=(thumb|full))")
        val WRITE = Regex("/v1/(start|resume|message|queue|decision|interrupt|command|transcribe|uploads(/$NAME/(part|complete|cancel))?)")
        val READ_BOARD = Regex("/(board|projects|cards/$NAME|evidence/$NAME\\?size=(thumb|full))")
        val WRITE_BOARD = Regex("/(controls|cards|cards/$NAME/(action|comment|move))")
    }
}
