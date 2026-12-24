package otg

import android.app.Service
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ServiceController

@RunWith(RobolectricTestRunner::class)
class LiveServiceTest {
    private val server = FakeServer()
    private val service: ServiceController<LiveService> = Robolectric.buildService(LiveService::class.java).create()
    private var inventory = snapshot(100)

    /** Resposta de cada PC ao pedido de eventos. */
    private val feeds = mutableMapOf<String, () -> mockwebserver3.MockResponse>()

    @Before
    fun start() {
        Otg.sealer = TestSealer
        AlertCenter.visible = false
        AlertCenter.configure(context, enabled = false, live = false)
        AlertCenter.configure(context, enabled = true, live = true)
        server.answer = { call ->
            val pc = Regex("/pc/([^/]+)/").find(call.path)?.groupValues?.get(1)
            when {
                call.path.startsWith("/v1/kanban/") -> FakeServer.status(503, "O Kanban ainda não foi configurado.")
                call.path.endsWith("/v1/inventory") -> FakeServer.ok(inventory)
                else -> feeds[pc]?.invoke() ?: server.stream(json("type" to "hello", "epoch" to "e", "seq" to 1))
            }
        }
    }

    @After
    fun stop() {
        service.destroy()
        server.close()
        AlertCenter.configure(context, enabled = false, live = false)
    }

    private fun run() = service.startCommand(0, 1)

    private fun text() = shadowOf(service.get() as Service).lastForegroundNotification.text

    @Test
    fun `conta só os PCs deste aparelho e não os que saíram`() {
        for (id in listOf("casa", "notebook")) vault().save(server.machine(id))
        run()
        wait({ "dois PCs: " + text() }) { text() == "Conectado a 2 PCs" }
        vault().forget("notebook")
        service.startCommand(0, 2)
        assertEquals("Conectado a 1 PC", text())
        // Credencial nova é outra conexão, não um PC a mais.
        vault().save(server.machine("casa", "outra"))
        service.startCommand(0, 3)
        wait("a nova conexão") { text() == "Conectado a 1 PC" }
        assertEquals("a credencial nova lê o estado do começo", 2, server.calls.count { it.path == "/pc/casa/v1/inventory" })
    }

    @Test
    fun `desligar com uma partida a caminho não derruba o app`() {
        vault().save(server.machine())
        run()
        val app = shadowOf(context as android.app.Application)
        while (app.nextStoppedService != null) Unit
        AlertCenter.configure(context, enabled = true, live = false)
        assertEquals("parar de fora, com uma partida pendente, o Android não perdoa", null, app.nextStoppedService)
        // A partida que já estava a caminho chega depois: mostra o aviso fixo que o sistema exige e só então para por ela.
        val seen = shadowOf(service.get() as Service)
        (service.get() as Service).stopForeground(Service.STOP_FOREGROUND_REMOVE)
        assertEquals(true, seen.isForegroundStopped)
        service.startCommand(0, 7)
        assertEquals("o aviso fixo voltou antes de parar", false, seen.isForegroundStopped)
        assertEquals(true, seen.isStoppedBySelf)
        assertEquals(7, seen.stopSelfId)
    }

    @Test
    fun `acesso recusado não promete tentar de novo e avisa`() {
        vault().save(server.machine())
        feeds["casa"] = { FakeServer.status(401) }
        run()
        wait("a recusa") { text() == "Acesso recusado: entre de novo no app" }
        assertEquals("Acesso a Casa recusado", shown().getValue("x/casa").title)
        // Entrou de novo: o aviso some sozinho assim que o PC aceita.
        feeds.clear()
        vault().save(server.machine("casa", "nova"))
        service.startCommand(0, 2)
        wait("o aviso sumir") { "x/casa" !in shown() }
        assertEquals(emptySet<String>(), AlertCenter.refusals.value)
    }

    @Test
    fun `PC desligado há mais de 5 minutos avisa sem som e some na volta`() {
        vault().save(server.machine())
        AlertCenter.inventory(context, server.machine(), snapshot(100))
        feeds["casa"] = { FakeServer.status(503, "PC offline.", "offline" to true, "since" to System.currentTimeMillis() - AlertBook.AWAY) }
        run()
        wait("o aviso") { "h/casa" in shown() }
        assertEquals("PC Casa saiu do ar" to "quiet", shown().getValue("h/casa").let { it.title to it.channelId })
        wait("o texto") { text() == "O PC está desligado" }
        // Abrir o app tenta na hora, sem esperar o fim da pausa.
        feeds.clear()
        service.startCommand(0, 2)
        wait("a volta") { text() == "Conectado a 1 PC" }
        assertEquals(false, "h/casa" in shown())
    }

    @Test
    fun `pergunta que chega pelo fluxo vira aviso`() {
        vault().save(server.machine())
        inventory = snapshot(100, listOf(row("s1", "working", 50)))
        feeds["casa"] = { server.stream(json("type" to "hello", "epoch" to "e", "seq" to 1), json("type" to "pending", "seq" to 2, "pending" to question("q1", "s1"))) }
        run()
        wait("a pergunta") { "p/casa/q1" in shown() }
        assertEquals("Casa · Tem pergunta", shown().getValue("p/casa/q1").title)
    }

    @Test
    fun `o texto do aviso fixo diz a verdade em cada caso`() {
        fun text(vararg states: LinkState) = LiveService.summary(states.toList())
        assertEquals("Nenhum PC conectado a este aparelho", text())
        assertEquals("Conectado a 1 de 3 PCs", text(LinkState.LIVE, LinkState.PC_OFF, LinkState.EXPIRED))
        assertEquals("Os PCs estão desligados", text(LinkState.PC_OFF, LinkState.PC_OFF))
        assertEquals("Conectando…", text(LinkState.CONNECTING))
        assertEquals("Sem conexão com os PCs, tentando de novo", text(LinkState.OFFLINE, LinkState.EXPIRED))
    }
}
