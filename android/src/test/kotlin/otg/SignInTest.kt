package otg

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

/** Um servidor da v3 de mentira, com as respostas que o de verdade deu (`resources/v3/respostas.json`). */
class Recorded(private val server: FakeServer) {
    private val all = JSONObject(File("src/test/resources/v3/respostas.json").readText())

    /** Nome da resposta que cada rota dá. A rota que falta responde como se não existisse. */
    val routes = mutableMapOf<String, (FakeServer.Call) -> String>()

    fun body(name: String): JSONObject = all.getJSONObject(name).getJSONObject("body")

    init {
        server.answer = { call ->
            val name = routes[call.method + " " + call.path.substringBefore("?")]?.invoke(call)
            if (name == null) FakeServer.status(404) else all.getJSONObject(name).let { FakeServer.ok(it.getJSONObject("body"), it.getInt("status")) }
        }
        routes["POST /v1/elevate"] = { "elevate" }
        routes["POST /v1/logout"] = { "logout" }
        routes["POST /pc/casa/v1/devices"] = { if (it.body.getString("action") == "create") "devices.create" else "devices.terminal" }
        routes["GET /pc/casa/v1/inventory"] = { if (it.token == "token-do-aparelho") "inventory" else "inventory.refused" }
    }

    /** Uma instalação que só tem a senha do console, como a da versão anterior. */
    fun alone() = apply {
        routes["GET /v1/access"] = { "access.one" }
        routes["POST /v1/login"] = { if (it.body.has("email") || it.body.getString("password") != "certa") "login.wrong" else "login.password" }
    }

    /** Uma instalação com contas, em que a pessoa ligou o segundo fator. */
    fun accounts() = apply {
        routes["GET /v1/access"] = { "access.many" }
        routes["POST /v1/login"] = {
            when {
                !it.body.has("email") -> "login.many"
                it.body.text("code").isEmpty() -> "login.needsCode"
                it.body.text("code") != "123456" -> "login.badCode"
                else -> "login.code"
            }
        }
    }

    /** O aparelho pareado com código que ainda espera um administrador. */
    fun waiting(approved: () -> Boolean) = apply {
        routes["POST /pc/casa/v1/pair"] = { "pair.pending" }
        routes["GET /pc/casa/v1/inventory"] = { if (approved()) "inventory" else "inventory.waiting" }
        routes["GET /v1/kanban/board"] = { "board.waiting" }
    }
}

@RunWith(RobolectricTestRunner::class)
class SignInTest {
    private val server = FakeServer()
    private val v3 = Recorded(server)
    private val api = Api(vault())
    private val enrollment = Enrollment(api, "Android de teste")

    @After
    fun stop() = server.close()

    @Test
    fun `só com a senha entra como antes, sem mandar e-mail nem código`() {
        v3.alone()
        assertEquals(Enrollment.Asks(), enrollment.asks(server.address))
        val result = enrollment.login(server.address, "certa", false)
        assertEquals(listOf("Casa") to listOf("outro"), result.added to result.waiting)
        assertEquals(setOf("password"), server.posts("/v1/login").single().body.keys().asSequence().toSet())
        assertEquals("token-do-aparelho", vault().machine("casa")!!.token)
        // O que a máquina da v3 responde a mais não atrapalha quem não conhece.
        assertEquals("Casa", api.get(vault().machine("casa")!!, "/v1/inventory").getJSONObject("machine").getString("name"))
    }

    @Test
    fun `com contas e segundo fator, cada recusa diz o que falta, e com o código entra`() {
        v3.accounts()
        fun refused(email: String = "", code: String = "") = assertThrows(Failure::class.java) { enrollment.login(server.address, "certa", false, email = email, code = code) }
        val first = refused()
        assertTrue("falta o e-mail", first.needsEmail && !first.needsCode)
        var form = Enrollment.Asks().after(first)
        assertEquals(Enrollment.Asks(email = true), form)
        val second = refused(" ana@exemplo.com ")
        assertEquals("Digite o código do aplicativo autenticador.", second.message)
        form = form.after(second)
        assertEquals(Enrollment.Asks(email = true, code = true), form)
        val third = refused("ana@exemplo.com", "000000")
        assertTrue(third.needsCode)
        assertEquals("o campo do código continua", form, form.after(third))
        assertEquals(listOf("Casa"), enrollment.login(server.address, "certa", false, email = "ana@exemplo.com", code = " 123456 ").added)
        val sent = server.posts("/v1/login").last().body
        assertEquals(listOf("ana@exemplo.com", "certa", "123456"), listOf("email", "password", "code").map(sent::getString))
        assertNotNull(vault().machine("casa"))
    }

    @Test
    fun `o servidor diz se quer o e-mail, e um antigo ou fora do ar pede só a senha`() {
        v3.accounts()
        assertEquals(Enrollment.Asks(email = true), enrollment.asks(server.address))
        v3.routes.remove("GET /v1/access")
        assertEquals(Enrollment.Asks(), enrollment.asks(server.address))
        assertEquals(Enrollment.Asks(), enrollment.asks("isto não é um endereço"))
    }

    private fun pair() = api.pair(
        android.net.Uri.Builder().scheme("otg").authority("pair").appendQueryParameter("remote", server.address).appendQueryParameter("id", "casa").appendQueryParameter("code", "abcdef012345").build(),
        "Celular",
    )

    @Test
    fun `pareado à espera de aprovação guarda a máquina e entra sozinho quando aprovam`() {
        var approved = false
        v3.waiting { approved }
        assertTrue(pair().machine.pending)
        val error = assertThrows(Failure::class.java) { api.get(vault().machine("casa")!!, "/v1/inventory") }
        assertTrue("não é uma recusa", error.unapproved && error.status == 403)
        assertThrows(Failure::class.java) { api.kanban("/board") }
        val kept = vault().machine("casa")!!
        assertEquals("a máquina e a credencial continuam", "token-pendente" to true, kept.token to kept.pending)
        approved = true
        api.get(kept, "/v1/inventory")
        assertFalse("aprovado", vault().machine("casa")!!.pending)
    }

    @Test
    fun `parear de novo não troca a credencial que funciona por uma que ainda espera`() {
        v3.waiting { false }
        val waiting = server.answer
        server.answer = { if (it.token == "boa") FakeServer.ok() else waiting(it) }
        vault().save(server.machine("casa", "boa"))
        val paired = pair()
        assertTrue(paired.kept)
        assertEquals("boa" to false, vault().machine("casa")!!.let { it.token to it.pending })
        // A que o servidor já não aceita dá lugar à nova.
        vault().save(server.machine("casa", "vencida"))
        assertFalse(pair().kept)
        assertEquals("token-pendente" to true, vault().machine("casa")!!.let { it.token to it.pending })
        // Sem espera, a nova entra no lugar da antiga, como antes.
        vault().save(server.machine("casa", "boa"))
        server.answer = { if (it.path.endsWith("/v1/pair")) FakeServer.ok(json("token" to "nova", "machine" to json("id" to "casa"))) else FakeServer.ok() }
        assertFalse(pair().kept)
        assertEquals("nova", vault().machine("casa")!!.token)
    }

    @Test
    fun `outra falta de permissão não é confundida com a espera`() {
        v3.waiting { false }
        pair()
        server.answer = { FakeServer.status(403, "Seu acesso não permite isto. Peça a um administrador.") }
        assertFalse(assertThrows(Failure::class.java) { api.get(vault().machine("casa")!!, "/v1/inventory") }.unapproved)
    }
}
