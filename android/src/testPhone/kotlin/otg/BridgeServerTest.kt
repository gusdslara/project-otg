package otg

import android.graphics.Bitmap
import android.graphics.Color
import android.util.Base64
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BridgeServerTest {
    private val server = FakeServer()
    private val bridge = BridgeServer(Api(vault().also { it.save(server.machine()) }))

    init {
        server.answer = { FakeServer.ok(json("ok" to true)) }
    }

    @After
    fun stop() = server.close()

    private fun ask(vararg fields: Pair<String, Any?>): Pair<Int, JSONObject> {
        val bytes = bridge.answer(json(*fields).toString().toByteArray())
        assertTrue("cabe na ponte: ${bytes.size}", bytes.size <= 85_000)
        return JSONObject(String(bytes)).let { it.getInt("status") to it.getJSONObject("body") }
    }

    private fun pc(path: String, body: JSONObject? = null) = ask("machine" to "casa", "path" to path, "body" to body, "requestId" to "r-1")

    private fun board(path: String, body: JSONObject? = null) = ask("operation" to "kanban", "path" to path, "body" to body, "requestId" to "r-1")

    @Test
    fun `o relógio cria e move card, começa sessão e manda áudio com a credencial do telefone`() {
        val sent = listOf("/cards", "/cards/c-1/move", "/cards/c-1/action", "/cards/c-1/comment", "/controls")
        for (path in sent) assertEquals(path, 200, board(path, json("title" to "Login")).first)
        assertEquals(sent.map { "/v1/kanban$it" }, server.calls.map { it.path })
        server.calls.clear()
        val direct = listOf("start", "message", "queue", "decision", "interrupt", "command", "uploads", "uploads/a-1/part", "uploads/a-1/complete", "transcribe")
        for (path in direct) assertEquals(path, 200, pc("/v1/$path", json("text" to "oi")).first)
        assertEquals(direct.map { "/pc/casa/v1/$it" }, server.calls.map { it.path })
        // A chave que o relógio escolheu segue adiante: repetir o pedido não cria duas vezes.
        assertEquals(setOf("r-1" to "token-casa"), server.calls.map { it.key to it.token }.toSet())
    }

    @Test
    fun `o relógio recebe os PCs e o servidor do dono`() {
        val (status, body) = ask("operation" to "machines")
        assertEquals(200, status)
        assertEquals("casa" to server.address, body.getJSONArray("machines").getJSONObject(0).getString("id") to body.getString("server"))
    }

    @Test
    fun `a espera por aprovação chega ao relógio como espera, em qualquer idioma`() {
        server.answer = { FakeServer.status(403, "Espere um administrador aprovar este aparelho.") }
        org.robolectric.RuntimeEnvironment.setQualifiers("fr")
        val (status, body) = pc("/v1/inventory")
        assertTrue(body.toString(), Failure(status, body.getString("error"), body).unapproved)
    }

    @Test
    fun `o que não está na lista não passa`() {
        for (path in listOf("settings", "github", "terminal", "files", "git", "devices", "elevate", "revoke", "uploads/a-1/../../settings", "start?x=1")) {
            assertEquals(path, 404, pc("/v1/$path", json()).first)
        }
        for (path in listOf("devices", "settings", "uploads/a-1/content", "uploads/a-1/content?part=0")) assertEquals(path, 404, pc("/v1/$path").first)
        for (path in listOf("/projects/p-1", "/projects/p-1/domain", "/cards/c-1", "/host/casa/kanban/session")) assertEquals(path, 404, board(path, json()).first)
        assertEquals(404, ask("machine" to "outro", "path" to "/v1/inventory").first)
        assertTrue(server.calls.isEmpty())
    }

    @Test
    fun `um áudio de 40 segundos passa e um longo diz o que fazer`() {
        assertEquals(200, pc("/v1/uploads/a-1/part", json("index" to 0, "data" to "A".repeat(93_000))).first)
        val (status, body) = pc("/v1/uploads/a-1/part", json("index" to 0, "data" to "A".repeat(97_000)))
        assertEquals(413, status)
        assertTrue(body.text("error").contains("Fale por menos tempo"))
    }

    /** Uma foto cheia de detalhe, que não encolhe só por ser comprimida. */
    private fun noisy(side: Int): String {
        val image = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
        val random = java.util.Random(1)
        for (x in 0 until side) for (y in 0 until side) image.setPixel(x, y, Color.rgb(random.nextInt(256), random.nextInt(256), random.nextInt(256)))
        val out = ByteArrayOutputStream()
        image.compress(Bitmap.CompressFormat.PNG, 100, out)
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    @Test
    fun `o print chega reduzido ao que cabe e a miniatura pequena passa intacta`() {
        val small = noisy(20)
        server.answer = { FakeServer.ok(json("data" to small, "mime" to "image/png", "width" to 20, "height" to 20)) }
        assertEquals(small, pc("/v1/uploads/a-1/content?size=thumb").second.text("data"))
        assertEquals(small, board("/evidence/e-1?size=thumb").second.text("data"))
        val large = noisy(500)
        server.answer = { FakeServer.ok(json("data" to large, "mime" to "image/png", "width" to 500, "height" to 500)) }
        val (status, body) = board("/evidence/e-1?size=full")
        assertEquals(200, status)
        assertEquals("image/jpeg", body.text("mime"))
        assertTrue(body.getInt("width") in 100..500)
        val bytes = Base64.decode(body.text("data"), Base64.DEFAULT)
        assertEquals(body.getInt("width"), android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size).width)
    }

    @Test
    fun `a imagem inteira da conversa é montada no celular e sai do tamanho do relógio`() {
        val bytes = Base64.decode(noisy(900), Base64.DEFAULT)
        val size = 1_000_000
        server.answer = { call ->
            val part = call.path.substringAfter("part=").toInt()
            val piece = bytes.copyOfRange(part * size, minOf(bytes.size, (part + 1) * size))
            FakeServer.ok(json("data" to Base64.encodeToString(piece, Base64.NO_WRAP), "part" to part, "parts" to (bytes.size + size - 1) / size))
        }
        val (status, body) = pc("/v1/uploads/a-1/content?size=full")
        assertEquals(200, status)
        assertTrue(server.calls.size > 1)
        assertTrue(body.getInt("width") in 100..640)
    }

    @Test
    fun `envio sem confirmação chega ao relógio como dúvida, não como falha`() {
        server.answer = { mockwebserver3.MockResponse.Builder().onResponseStart(mockwebserver3.SocketEffect.ShutdownConnection).build() }
        assertEquals(504, pc("/v1/message", json("text" to "oi")).first)
        assertEquals(503, pc("/v1/inventory").first)
    }

    @Test
    fun `a lista de projetos vai só com o que a escolha precisa`() {
        server.answer = { FakeServer.ok(json("projects" to list(json("id" to "p-1", "name" to "OTG", "enabled" to true, "deployCommand" to "segredo")))) }
        val row = board("/projects").second.getJSONArray("projects").getJSONObject(0)
        assertEquals("OTG", row.text("name"))
        assertTrue(!row.has("deployCommand"))
    }
}
