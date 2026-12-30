package otg

import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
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
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowService

@RunWith(RobolectricTestRunner::class)
class LiveServiceTest {
    private val server = FakeServer()
    private val service: ServiceController<LiveService> = Robolectric.buildService(LiveService::class.java).create()
    private var inventory = snapshot(100)

    /** Resposta de cada máquina ao pedido de eventos. */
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
        wait({ "dois PCs: " + text() }) { text() == "Conectado a 2 máquinas" }
        vault().forget("notebook")
        service.startCommand(0, 2)
        assertEquals("Conectado a 1 máquina", text())
        // Credencial nova é outra conexão, não uma máquina a mais.
        vault().save(server.machine("casa", "outra"))
        service.startCommand(0, 3)
        wait("a nova conexão") { text() == "Conectado a 1 máquina" }
        assertEquals("a credencial nova lê o estado do começo", 2, server.calls.count { it.path == "/pc/casa/v1/inventory" })
    }

    @Test
    fun `com outra credencial, a conexão do quadro não segue com a anterior`() {
        vault().save(server.machine("casa", "da-ana"))
        val answer = server.answer
        server.answer = { call -> if (call.path.startsWith("/v1/kanban/events")) server.stream(json("type" to "hello", "epoch" to "e", "seq" to 1)) else if (call.path == "/v1/kanban/board") FakeServer.ok(json("cards" to list())) else answer(call) }
        fun board() = server.calls.filter { it.path.startsWith("/v1/kanban/events") }.map { it.token }
        run()
        wait("a conexão do quadro") { board() == listOf("da-ana") }
        vault().save(server.machine("casa", "da-bia"))
        service.startCommand(0, 2)
        wait({ "a conexão da Bia: " + board() }) { board().last() == "da-bia" }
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

    /** O Android 12 ou mais novo recusa o aviso fixo de um serviço que ele mesmo religou com o app em segundo plano. */
    @Implements(Service::class)
    class RefusedForeground : ShadowService() {
        @Implementation(minSdk = 29)
        override fun startForeground(id: Int, notification: Notification, foregroundServiceType: Int): Unit =
            throw ForegroundServiceStartNotAllowedException("Service.startForeground() not allowed due to mAllowStartForeground false")
    }

    @Test
    @Config(shadows = [RefusedForeground::class])
    fun `religado em segundo plano, o aviso fixo recusado encerra o serviço sem derrubar o app`() {
        vault().save(server.machine())
        // O serviço já foi criado sem cair. A partida que o sistema entrega em seguida não traz pedido nenhum.
        assertEquals(android.app.Service.START_NOT_STICKY, service.get().onStartCommand(null, 0, 1))
        assertEquals(true, shadowOf(service.get() as Service).isStoppedBySelf)
        assertEquals("sem conexão aberta, a verificação periódica continua valendo", false, LiveService.streaming)
        assertEquals("nenhuma conexão foi aberta por um serviço que vai parar", emptyList<String>(), server.calls.map { it.path })
    }

    @Test
    fun `acesso recusado não promete tentar de novo e avisa`() {
        vault().save(server.machine())
        feeds["casa"] = { FakeServer.status(401) }
        run()
        wait("a recusa") { text() == "Acesso recusado: entre de novo no app" }
        assertEquals("Acesso a Casa recusado", shown().getValue("x/casa").title)
        // Entrou de novo: o aviso some sozinho assim que a máquina aceita.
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
        feeds["casa"] = { FakeServer.status(503, "Esta máquina está fora do ar.", "offline" to true, "since" to System.currentTimeMillis() - AlertBook.AWAY) }
        run()
        wait("o aviso") { "h/casa" in shown() }
        assertEquals("Casa · Sem conexão" to "quiet", shown().getValue("h/casa").let { it.title to it.channelId })
        wait("o texto") { text() == "Sem conexão com a máquina" }
        // Abrir o app tenta na hora, sem esperar o fim da pausa.
        feeds.clear()
        service.startCommand(0, 2)
        wait("a volta") { text() == "Conectado a 1 máquina" }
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
        assertEquals("Nenhuma máquina conectada a este aparelho", text())
        assertEquals("Conectado a 1 de 3 máquinas", text(LinkState.LIVE, LinkState.PC_OFF, LinkState.EXPIRED))
        assertEquals("Sem conexão com as máquinas", text(LinkState.PC_OFF, LinkState.PC_OFF))
        assertEquals("Conectando…", text(LinkState.CONNECTING))
        assertEquals(tr(otg.project.R.string.waiting_approval), text(LinkState.WAITING))
        assertEquals("Sem conexão com as máquinas, tentando de novo", text(LinkState.OFFLINE, LinkState.EXPIRED))
    }
}
