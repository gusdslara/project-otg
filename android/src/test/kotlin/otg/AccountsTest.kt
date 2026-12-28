package otg

import mockwebserver3.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Duas pessoas no mesmo servidor e no mesmo aparelho: quem entra por último é quem o aparelho passa a ser. */
@RunWith(RobolectricTestRunner::class)
class AccountsTest {
    private val server = FakeServer()
    private val vault = vault()
    private val api = Api(vault)
    private val swaps = mutableListOf<Set<String>>()
    private val enrollment = Enrollment(api, "Android de teste") { _, machines -> swaps += machines }

    /** De quem é cada credencial aceita. */
    private val people = mutableMapOf("sessao-ana" to "ana", "sessao-bia" to "bia")
    private val reach = mutableMapOf("ana" to listOf("casa", "notebook", "estudio"), "bia" to listOf("casa", "notebook"))
    private var offline = setOf("notebook")
    private var elevate: () -> MockResponse = { FakeServer.ok() }
    private var me: (FakeServer.Call) -> MockResponse = { call -> people[call.token]?.let { FakeServer.ok(json("user" to json("id" to it))) } ?: FakeServer.status(401) }

    init {
        server.answer = { call ->
            val pc = Regex("/pc/([^/]+)/").find(call.path)?.groupValues?.get(1)
            when {
                call.path == "/v1/login" -> call.body.getString("email").substringBefore("@").let { who ->
                    val rows = reach.getValue(who).map { json("id" to it, "online" to (it !in offline)) }
                    FakeServer.ok(json("token" to "sessao-$who", "user" to json("id" to who), "machines" to list(*rows.toTypedArray())))
                }
                call.path == "/v1/me" -> me(call)
                call.path == "/v1/elevate" -> elevate()
                call.path == "/v1/logout" -> FakeServer.ok()
                pc in offline -> FakeServer.status(503, "Esta máquina está fora do ar.", "offline" to true)
                call.token !in people -> FakeServer.status(401)
                call.path.endsWith("/v1/devices") -> {
                    val who = people.getValue(call.token)
                    people["$pc-$who"] = who
                    FakeServer.ok(json("token" to "$pc-$who", "direct" to "$pc-$who-na-rede", "id" to "aparelho"), 201)
                }
                else -> FakeServer.ok()
            }
        }
    }

    @After
    fun stop() = server.close()

    private fun saved(id: String, who: String, owner: String = who) {
        people["$id-$who"] = who
        vault.save(server.machine(id, "$id-$who").copy(owner = owner))
    }

    private fun enter(who: String) = enrollment.login(server.address, "senha", false, email = "$who@exemplo.com")

    private fun tokens() = vault().machines().associate { it.id to it.token }

    private fun asked() = server.calls.count { it.path == "/v1/me" }

    @Test
    fun `outra pessoa troca todas as credenciais do servidor, e nada fica em nome da anterior`() {
        for (id in listOf("casa", "notebook", "estudio")) saved(id, "ana")
        vault.save(Machine("fora", "Fora", "https://outro.test", token = "de-outro-servidor"))
        vault.save(Machine("rede", "Rede", local = "https://203.0.113.2:8443", pin = "ab".repeat(32), token = "so-na-rede"))
        assertEquals(listOf("casa"), enter("bia").added)
        val now = mapOf("casa" to "casa-bia", "notebook" to "sessao-bia", "fora" to "de-outro-servidor", "rede" to "so-na-rede")
        assertEquals("a máquina que Bia não alcança saiu, e a desligada espera na sessão dela", now, tokens())
        assertEquals("as telas são avisadas", listOf(setOf("casa", "notebook", "estudio")), swaps)
        assertEquals("a credencial anterior é revogada nas que respondem", setOf("casa-ana", "estudio-ana"), server.posts("/v1/revoke").map { it.token }.toSet() - "notebook-ana")
        offline = emptySet()
        enrollment.complete()
        assertEquals("notebook-bia", tokens()["notebook"])
        // De novo a mesma pessoa: fica tudo como está, sem nem perguntar.
        val before = asked()
        enter("bia")
        assertEquals("casa-bia" to "notebook-bia", tokens().let { it["casa"] to it["notebook"] })
        assertEquals(before to 1, asked() to swaps.size)
    }

    @Test
    fun `credencial de versão anterior, sem dono anotado, só fica se o servidor disser que é da mesma pessoa`() {
        saved("casa", "ana", owner = "")
        enter("ana")
        assertEquals("casa-ana" to "ana", vault().machine("casa")!!.let { it.token to it.owner })
        assertTrue(swaps.isEmpty())
        vault.save(vault.machine("casa")!!.copy(owner = ""))
        enter("bia")
        assertEquals("casa-bia" to "bia", vault().machine("casa")!!.let { it.token to it.owner })
        assertEquals(1, swaps.size)
        vault.save(vault.machine("casa")!!.copy(owner = "", token = "sem-resposta"))
        me = { FakeServer.status(503) }
        enter("bia")
        assertEquals("sem prova, uma nova é emitida", "casa-bia", tokens()["casa"])
    }

    @Test
    fun `a sessão da senha de quem saiu não serve a quem entra`() {
        offline = setOf("casa", "notebook", "estudio")
        enter("ana")
        assertEquals("sessao-ana", tokens()["estudio"])
        enter("bia")
        assertEquals(mapOf("casa" to "sessao-bia", "notebook" to "sessao-bia"), tokens())
        assertEquals(listOf(setOf("casa", "notebook", "estudio")), swaps)
        assertEquals("a sessão da anterior é encerrada", listOf("sessao-ana"), server.posts("/v1/logout").map { it.token })
    }

    @Test
    fun `a troca vale mesmo quando o resto da entrada falha`() {
        saved("casa", "ana")
        elevate = { FakeServer.status(500) }
        assertThrows(Failure::class.java) { enter("bia") }
        assertFalse(tokens().toString(), tokens().values.any { "ana" in it })
        assertEquals(1, swaps.size)
    }

    @Test
    fun `conta sem máquina nenhuma não entra e não mexe no que há`() {
        saved("casa", "ana")
        reach["bia"] = emptyList()
        assertEquals(tr(otg.project.R.string.no_machines_server), assertThrows(Failure::class.java) { enter("bia") }.message)
        assertEquals(mapOf("casa" to "casa-ana"), tokens())
        assertEquals("a sessão aberta à toa é encerrada", listOf("sessao-bia"), server.posts("/v1/logout").map { it.token })
    }

    @Test
    fun `o código pedido a uma pessoa não vale para outra nem para outro servidor`() {
        val asks = Enrollment.Asks(email = true).after(Failure(401, "Falta o código.", json("needsCode" to true)), "https://a.test/", "Ana@exemplo.com ")
        assertTrue(asks.code)
        assertTrue("o mesmo, escrito de outro jeito", asks.of("a.test", "ana@exemplo.com").code)
        assertFalse(asks.of("https://a.test", "bia@exemplo.com").code)
        assertFalse(asks.of("https://b.test", "ana@exemplo.com").code)
        assertTrue("outra consulta ao mesmo servidor não o esquece", Enrollment.Asks(email = true).keeping(asks).code)
    }
}
