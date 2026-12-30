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

    /** Credenciais que as máquinas aceitam. */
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
                pc !in online -> FakeServer.status(503, "Esta máquina está fora do ar.", "offline" to true)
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
    fun `entrar de novo marcando o terminal libera o terminal nos PCs que já estavam no aparelho`() {
        vault.save(server.machine("casa", "boa"))
        vault.save(server.machine("notebook", "boa-também"))
        valid += setOf("boa", "boa-também")
        online = setOf("casa")
        enrollment.login(server.address, "senha", true)
        assertEquals(listOf("create", "terminal"), server.posts("/pc/casa/v1/devices").map { it.body["action"] })
        assertEquals("o desligado segue com a credencial que funciona", mapOf("casa" to "nova-casa", "notebook" to "boa-também"), tokens())
        assertEquals("a antiga sai da máquina", listOf("boa"), server.posts("/pc/casa/v1/revoke").map { it.token })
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
        assertEquals("e o servidor digitado fica", server.address, vault().server)
    }

    @Test
    fun `sem PC nenhum, a senha errada também não traz o endereço de fábrica de volta`() {
        server.answer = { FakeServer.status(401, "Senha incorreta.") }
        assertThrows(Failure::class.java) { enrollment.login(server.address, "errada", false) }
        assertEquals(server.address, vault().server)
    }

    @Test
    fun `trocar de conta passa o formulário para o servidor novo`() {
        vault.save(casa)
        vault.server = casa.remote
        enrollment.login(server.address, "senha", false)
        assertEquals(server.address, vault().server)
    }

    @Test
    fun `a senha troca a credencial do código por uma que vê todos os PCs, sem perder a rede local`() {
        vault.save(server.machine("casa", "do-codigo").copy(local = "https://203.0.113.2:8443", pin = "ab".repeat(32), limited = true))
        vault.save(server.machine("notebook", "boa"))
        valid += listOf("do-codigo", "boa")
        online = setOf("notebook")
        assertEquals("a máquina desligada espera com a credencial que tem", listOf("casa"), enrollment.login(server.address, "senha", false).waiting)
        assertEquals("do-codigo", tokens()["casa"])
        online = setOf("casa", "notebook")
        enrollment.complete()
        val home = vault.machine("casa")!!
        assertEquals(listOf("nova-casa", "https://203.0.113.2:8443", false), listOf(home.token, home.local, home.limited))
        assertEquals("a antiga é revogada na máquina", listOf("do-codigo"), server.posts("/v1/revoke").map { it.token })
        assertEquals("boa", tokens()["notebook"])
    }

    @Test
    fun `a credencial feita por uma versão anterior do PC só vale nele, e a senha a troca quando o servidor diz isso`() {
        vault.save(server.machine("casa", "de-antes"))
        vault.save(server.machine("notebook", "boa"))
        valid += listOf("de-antes", "boa")
        val before = server.answer
        server.answer = { call ->
            when {
                call.path == "/v1/me" -> FakeServer.ok(json("limited" to (call.token == "de-antes")))
                call.path == "/pc/casa/v1/devices" && "nova-casa" !in valid -> {
                    valid += "nova-casa"
                    FakeServer.ok(json("token" to "nova-casa", "direct" to "so-na-casa", "id" to "aparelho", "machine" to json("id" to "casa", "name" to "Casa")), 201)
                }
                else -> before(call)
            }
        }
        assertEquals(listOf("Casa"), enrollment.login(server.address, "senha", false).added)
        assertEquals(mapOf("casa" to "nova-casa", "notebook" to "boa"), tokens())
        assertEquals(listOf("so-na-casa", "boa"), listOf("casa", "notebook").map { vault().machine(it)!!.near })
        assertEquals("sem dizer que chama a máquina pelo nome, o servidor só daria uma que vale nela", listOf(true), server.posts("/pc/casa/v1/devices").map { it.body["direct"] })
        assertEquals(listOf("de-antes"), server.posts("/v1/revoke").map { it.token })
    }

    @Test
    fun `enquanto o PC for da versão anterior, a credencial nova também é só dele, e o próximo login tenta de novo`() {
        val before = server.answer
        server.answer = { call -> if (call.path == "/pc/casa/v1/devices") FakeServer.ok(json("token" to "nova-casa", "limited" to true, "id" to "aparelho"), 201) else before(call) }
        enrollment.login(server.address, "senha", false)
        assertEquals(mapOf("casa" to true, "notebook" to false), vault().machines().associate { it.id to it.limited })
    }

    @Test
    fun `na rede local o PC recebe o nome que o servidor deu à credencial, e nunca ela`() {
        server.answer = { FakeServer.ok() }
        val home = server.machine("casa", "vale-em-todas").copy(direct = "so-na-casa", local = server.address, pin = "ab".repeat(32))
        api.get(home, "/v1/inventory")
        assertEquals("/v1/inventory" to "so-na-casa", server.calls.last().let { it.path to it.token })
        api.get(home.copy(local = ""), "/v1/inventory")
        assertEquals("/pc/casa/v1/inventory" to "vale-em-todas", server.calls.last().let { it.path to it.token })
        api.get(home.copy(direct = ""), "/v1/inventory")
        assertEquals("a pareada com código é a da própria máquina", "vale-em-todas", server.calls.last().token)
    }

    @Test
    fun `a credencial que nenhuma máquina conhece não é mostrada a ela na rede local`() {
        val before = server.answer
        server.answer = { call -> if (call.path == "/pc/casa/v1/devices") FakeServer.ok(json("token" to "so-pelo-servidor", "direct" to org.json.JSONObject.NULL, "id" to "aparelho"), 201) else before(call) }
        vault.save(server.machine("casa", "do-codigo").copy(local = "https://203.0.113.2:8443", pin = "ab".repeat(32), limited = true))
        valid += "do-codigo"
        // Entrou com ela desligada: a do código espera a vez.
        online = setOf("notebook")
        enrollment.login(server.address, "senha", false)
        online = setOf("casa", "notebook")
        enrollment.complete()
        val home = vault().machine("casa")!!
        assertEquals(listOf("so-pelo-servidor", "", ""), listOf(home.token, home.local, home.pin))
        assertEquals(server.address, home.remote)
    }

    @Test
    fun `servidor antigo não chama de desligado o PC pareado com código`() {
        vault.save(server.machine("casa", "do-codigo").copy(limited = true))
        valid += "do-codigo"
        elevate = { FakeServer.status(404) }
        assertEquals(listOf("notebook"), enrollment.login(server.address, "senha", false).waiting)
        assertEquals("do-codigo", tokens()["casa"])
    }

    @Test
    fun `parear com código marca a credencial como de um PC só e guarda o servidor`() {
        server.answer = { FakeServer.ok(json("token" to "novo", "machine" to json("id" to "casa", "name" to "Casa")), 201) }
        val link = android.net.Uri.Builder().scheme("otg").authority("pair").appendQueryParameter("remote", server.address).appendQueryParameter("id", "casa").appendQueryParameter("code", "abcdef012345").build()
        assertTrue(api.pair(link, "Android de teste").machine.limited)
        assertTrue(vault().machine("casa")!!.limited)
        assertEquals(server.address, vault().server)
    }

    @Test
    fun `o quadro usa a credencial que vê todos os PCs e diz quando não vê`() {
        vault.save(server.machine("casa", "do-codigo").copy(limited = true))
        server.answer = { FakeServer.ok(json("cards" to list())) }
        assertTrue(api.kanban("/board").getBoolean("limited"))
        vault.save(server.machine("notebook", "da-senha"))
        assertEquals(false, api.kanban("/board").getBoolean("limited"))
        assertEquals("da-senha", server.calls.last().token)
    }

    @Test
    fun `quando o servidor diz que a credencial só vê o PC dela, o quadro tenta a próxima e guarda isso`() {
        vault.save(server.machine("casa", "de-antes"))
        vault.save(server.machine("notebook", "da-senha"))
        server.answer = { call -> FakeServer.ok(json("cards" to list()).apply { if (call.token == "de-antes") put("limited", true) }) }
        assertEquals(false, api.kanban("/board").getBoolean("limited"))
        assertEquals("da-senha", server.calls.last().token)
        assertEquals(mapOf("casa" to true, "notebook" to false), vault().machines().associate { it.id to it.limited })
        // Só com ela, ou com a outra fora do ar, mostra o que ela vê.
        server.answer = { call -> if (call.token == "de-antes") FakeServer.ok(json("cards" to list(), "limited" to true)) else FakeServer.status(401) }
        assertTrue(api.kanban("/board").getBoolean("limited"))
    }

    @Test
    fun `sessão da senha vencida pede para entrar de novo`() {
        vault.saveAccount(Vault.Account(server.address, "vencida", listOf("casa"), false))
        server.answer = { FakeServer.status(401, "Dispositivo não pareado.") }
        assertEquals("Sessão expirada. Entre de novo.", assertThrows(Failure::class.java) { api.get(vault.machine("casa")!!, "/v1/inventory") }.message)
        assertEquals("Sessão expirada. Entre de novo.", assertThrows(Failure::class.java) { api.kanban("/board") }.message)
    }

    /** O servidor de agora: dá a credencial do aparelho, e a sessão da senha acaba depois de um tempo. */
    private fun modern(session: () -> Boolean = { true }) {
        val before = server.answer
        server.answer = { call ->
            when {
                call.token == "conta" && call.path != "/v1/logout" && !session() -> FakeServer.status(401, "Sessão expirada. Entre de novo.")
                call.path == "/v1/device" -> FakeServer.ok(json("token" to "do-aparelho", "id" to "x"), 201).also { valid += "do-aparelho" }
                call.path == "/v1/me" -> if (call.token in valid) FakeServer.ok() else FakeServer.status(401)
                else -> before(call)
            }
        }
    }

    @Test
    fun `R110 máquina desligada no login não pede a senha de novo quando a sessão vence`() {
        var open = true
        modern { open }
        online = setOf("casa")
        enrollment.login(server.address, "senha", false)
        val off = vault().machine("notebook")!!
        assertEquals("do-aparelho" to true, off.token to off.lasting)
        assertEquals("a chave é a mesma na repetição", 1, server.posts("/v1/device").size)
        open = false
        enrollment.complete()
        enrollment.complete()
        assertEquals("a do aparelho continua", "do-aparelho", vault().machine("notebook")!!.token)
        assertEquals("", vault().account()!!.session)
        online = setOf("casa", "notebook")
        api.authorized(vault.machine("notebook")!!).let(::assertTrue)
    }

    @Test
    fun `R110 a máquina que volta enquanto a sessão vale ganha a própria, e a do aparelho é encerrada`() {
        modern()
        online = setOf("casa")
        enrollment.login(server.address, "senha", true)
        online = setOf("casa", "notebook")
        assertEquals(listOf("PC notebook"), enrollment.complete().added)
        assertEquals(mapOf("casa" to "nova-casa", "notebook" to "nova-notebook"), tokens())
        assertEquals(null, vault.account())
        assertEquals(setOf("conta", "do-aparelho"), server.posts("/v1/logout").map { it.token }.toSet())
        assertEquals("o terminal pedido no login vale também para ela", listOf("create", "terminal"), server.posts("/pc/notebook/v1/devices").map { it.body["action"] }.takeLast(2))
    }

    @Test
    fun `R110 a sessão vencida de uma versão anterior do app dá lugar à credencial de outra máquina, sem a senha`() {
        vault.save(server.machine("casa", "boa"))
        valid += "boa"
        vault.saveAccount(Vault.Account(server.address, "conta", listOf("notebook"), false))
        modern { false }
        val result = enrollment.complete()
        assertTrue(result.renewed && result.changed)
        assertEquals("boa" to true, vault().machine("notebook")!!.let { it.token to it.lasting })
        // Tirar uma das duas não derruba a outra; tirar a última encerra a credencial.
        assertTrue(enrollment.remove(vault.machine("casa")!!))
        assertEquals(0, server.posts("/pc/casa/v1/revoke").size)
        assertTrue(enrollment.remove(vault.machine("notebook")!!))
        assertEquals(listOf("boa"), server.posts("/v1/logout").map { it.token }.filter { it == "boa" })
        assertTrue(vault().machines().isEmpty())
    }

    @Test
    fun `R110 sem outra credencial que valha em todas, a sessão vencida ainda pede para entrar`() {
        vault.save(server.machine("casa", "do-codigo").copy(limited = true))
        valid += "do-codigo"
        vault.saveAccount(Vault.Account(server.address, "conta", listOf("notebook"), false))
        modern { false }
        assertTrue(!enrollment.complete().changed)
        assertEquals("conta" to false, vault().machine("notebook")!!.let { it.token to it.lasting })
    }

    @Test
    fun `R110 entrar de novo encerra a credencial do aparelho anterior`() {
        modern()
        online = emptySet()
        vault.saveAccount(Vault.Account(server.address, "do-aparelho-antigo", listOf("casa", "notebook"), false, lasting = true))
        enrollment.login(server.address, "senha", false)
        assertEquals(setOf("do-aparelho"), tokens().values.toSet())
        assertEquals(listOf("do-aparelho-antigo"), server.posts("/v1/logout").map { it.token })
    }
}
