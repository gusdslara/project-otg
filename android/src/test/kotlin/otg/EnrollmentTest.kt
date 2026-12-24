package otg

import mockwebserver3.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class EnrollmentTest {
    private val server = FakeServer()
    private val vault = vault()
    private val api = Api(vault)
    private val enrollment = Enrollment(api, "Android de teste")

    /** Credenciais que os PCs aceitam. */
    private val valid = mutableSetOf("conta")
    private var online = setOf("casa", "notebook")
    private var elevate: () -> MockResponse = { FakeServer.ok() }

    init {
        server.answer = { call ->
            val pc = Regex("/pc/([^/]+)/").find(call.path)?.groupValues?.get(1)
            when {
                call.path == "/v1/login" ->
                    FakeServer.ok(json("token" to "conta", "machines" to list(json("id" to "casa", "online" to ("casa" in online)), json("id" to "notebook", "online" to ("notebook" in online)))))
                call.path == "/v1/elevate" -> elevate()
                call.path == "/v1/logout" -> FakeServer.ok()
                pc !in online -> FakeServer.status(503, "PC offline.", "offline" to true)
                call.token !in valid -> FakeServer.status(401)
                call.path.endsWith("/v1/devices") -> {
                    valid += "nova-$pc"
                    FakeServer.ok(json("token" to "nova-$pc", "id" to "aparelho", "machine" to json("id" to pc, "name" to "PC $pc")), 201)
                }
                else -> FakeServer.ok()
            }
        }
    }

    @After
    fun stop() = server.close()

    private fun tokens() = vault.machines().associate { it.id to it.token }

    @Test
    fun `credencial recusada é renovada no primeiro login, mesmo sem a tela saber`() {
        vault.save(server.machine("casa", "vencida"))
        vault.save(server.machine("notebook", "boa"))
        valid += "boa"
        val result = enrollment.login(server.address, "senha", false, renew = emptySet())
        assertEquals(listOf("PC casa"), result.added)
        assertEquals("a que funciona não é trocada", mapOf("casa" to "nova-casa", "notebook" to "boa"), tokens())
    }

    @Test
    fun `primeiro login cria uma credencial por PC e encerra a sessão da senha`() {
        val result = enrollment.login(server.address, "senha", true)
        assertEquals(listOf("PC casa", "PC notebook") to emptyList<String>(), result.added to result.waiting)
        assertEquals(mapOf("casa" to "nova-casa", "notebook" to "nova-notebook"), tokens())
        assertEquals(null, vault.account())
        assertEquals(1, server.posts("/v1/logout").size)
        val asked = server.posts("/pc/casa/v1/devices").map { it.body["action"] }
        assertEquals(listOf("create", "terminal"), asked)
    }

    @Test
    fun `PC desligado entra depois, com a mesma chave a cada tentativa`() {
        online = setOf("casa")
        assertEquals(listOf("notebook"), enrollment.login(server.address, "senha", false).waiting)
        assertTrue(vault.machine("notebook")!!.account)
        enrollment.complete()
        online = setOf("casa", "notebook")
        assertEquals(listOf("PC notebook"), enrollment.complete().added)
        assertEquals("nova-notebook", tokens()["notebook"])
        assertEquals(1, server.posts("/pc/notebook/v1/devices").map { it.key }.toSet().size)
    }

    @Test
    fun `PC desligado com credencial boa não é mexido`() {
        vault.save(server.machine("casa", "boa"))
        valid += "boa"
        online = setOf("notebook")
        enrollment.login(server.address, "senha", false)
        assertEquals("boa", tokens()["casa"])
    }

    @Test
    fun `servidor antigo segue com a sessão da senha`() {
        elevate = { FakeServer.status(404) }
        assertEquals(listOf("casa", "notebook"), enrollment.login(server.address, "senha", false).waiting)
        assertTrue(vault.machines().all { it.account && it.token == "conta" })
    }

    @Test
    fun `senha errada não apaga nada`() {
        vault.save(server.machine("casa", "vencida"))
        server.answer = { FakeServer.status(401, "Senha incorreta.") }
        assertEquals("Senha incorreta.", assertThrows(Failure::class.java) { enrollment.login(server.address, "errada", false) }.message)
        assertEquals(mapOf("casa" to "vencida"), tokens())
    }
}
