package otg

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockResponseBody
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import mockwebserver3.SocketEffect
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec

val context: Context get() = ApplicationProvider.getApplicationContext()

/** O cofre de chaves do Android não existe na JVM; o formato gravado é o mesmo. */
object TestSealer : Sealer() {
    override fun key(): SecretKey = SecretKeySpec(ByteArray(32) { it.toByte() }, "AES")
}

fun vault() = Vault(context, TestSealer)

val casa = Machine("casa", "Casa", "https://exemplo.test", token = "token-casa")

fun list(vararg rows: JSONObject) = JSONArray(rows.toList())

fun row(id: String, situation: String, at: Long = 0, vararg more: Pair<String, Any?>) =
    json("id" to id, "title" to "Conversa $id", "agent" to "claude", "project" to "otg", "situation" to situation, "situationAt" to at, *more)

fun question(id: String, session: String, vararg options: String) = json(
    "id" to id, "session" to session, "kind" to "question", "title" to "Qual banco usar?",
    "questions" to list(json("question" to "Qual banco usar?", "multiSelect" to false, "options" to JSONArray(options.map { json("label" to it) }))),
)

fun permission(id: String, session: String, summary: String = "bun test") = json(
    "id" to id, "session" to session, "kind" to "permission", "title" to "Claude pede permissão", "summary" to summary,
    "options" to list(json("id" to "allow", "kind" to "once", "label" to "Permitir"), json("id" to "deny", "kind" to "deny", "label" to "Negar")),
)

fun snapshot(now: Long, sessions: List<JSONObject> = emptyList(), pending: List<JSONObject> = emptyList()) =
    json("now" to now, "sessions" to JSONArray(sessions), "pending" to JSONArray(pending))

fun card(id: String, situation: String, at: Long = 1, vararg more: Pair<String, Any?>) = json(
    "id" to id, "number" to 5, "title" to "Tela de login", "column" to "coding", "situation" to situation, "situationAt" to at,
    "project" to json("name" to "OTG", "host" to "casa"), *more,
)

fun shown(): Map<String, Notification> = manager.activeNotifications.filter { it.tag != null }.associate { it.tag to it.notification }

val manager: NotificationManager get() = context.getSystemService(NotificationManager::class.java)

val Notification.title get() = extras.getCharSequence(Notification.EXTRA_TITLE).toString()
val Notification.text get() = extras.getCharSequence(Notification.EXTRA_TEXT).toString()
val Notification.full get() = extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString()

fun wait(what: String, test: () -> Boolean) = wait({ what }, test)

fun wait(what: () -> String, test: () -> Boolean) {
    val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
    while (!test()) {
        // Esperar é conferir: o que não acontece a tempo é falha do teste, não um erro no meio dele.
        if (System.nanoTime() >= end) throw AssertionError("Tempo esgotado: " + what())
        Thread.sleep(20)
    }
}

/** Servidor OTG de mentira: responde por caminho e guarda o que recebeu. */
class FakeServer : AutoCloseable {
    class Call(val method: String, val path: String, val token: String, val key: String?, val body: JSONObject)

    val calls = CopyOnWriteArrayList<Call>()
    private val open = CountDownLatch(1)

    @Volatile var answer: (Call) -> MockResponse = { status(404) }

    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val text = request.body?.utf8().orEmpty()
                val call = Call(
                    request.method, request.target, request.headers["Authorization"].orEmpty().removePrefix("Bearer "), request.headers["Idempotency-Key"],
                    if (text.isBlank()) JSONObject() else JSONObject(text),
                )
                calls += call
                return answer(call)
            }
        }
        start()
    }

    val address = "http://localhost:" + server.port

    fun machine(id: String = "casa", token: String = "token-$id") = Machine(id, id.replaceFirstChar { it.uppercase() }, address, token = token)

    fun posts(path: String) = calls.filter { it.method == "POST" && it.path.endsWith(path) }

    /** Fluxo de eventos que fica aberto depois de mandar os itens; `close` o encerra como uma queda. */
    fun stream(vararg items: JSONObject, close: Boolean = false): MockResponse = MockResponse.Builder().addHeader("Content-Type", "text/event-stream")
        .body(object : MockResponseBody {
            override val contentLength = -1L

            override fun writeTo(sink: BufferedSink) {
                for (item in items) sink.writeUtf8((if (item.has("seq")) "id: ${item.getLong("seq")}\n" else "") + "data: $item\n\n")
                sink.flush()
                if (!close) open.await(20, TimeUnit.SECONDS)
            }
        }).onResponseEnd(SocketEffect.ShutdownConnection).build()

    override fun close() {
        open.countDown()
        server.close()
    }

    companion object {
        fun ok(body: JSONObject = json("ok" to true), code: Int = 200): MockResponse =
            MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body.toString()).build()

        fun status(code: Int, message: String = "Erro $code", vararg more: Pair<String, Any?>) = ok(json("error" to message, *more), code)
    }
}
