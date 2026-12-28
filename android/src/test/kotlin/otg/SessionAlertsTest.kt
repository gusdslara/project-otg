package otg

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A verificação de 15 minutos, que cobre a economia de bateria e o relógio sem celular. */
@RunWith(RobolectricTestRunner::class)
class SessionAlertsTest {
    private val server = FakeServer()
    private val api = Api(vault())

    @Before
    fun start() {
        AlertCenter.visible = false
        AlertCenter.configure(context, enabled = false, live = false)
        AlertCenter.configure(context, enabled = true, live = false)
        for (id in listOf("casa", "notebook", "velho")) api.vault.save(server.machine(id))
    }

    @After
    fun stop() = server.close()

    @Test
    fun `lê cada PC e o quadro, e um PC com problema não esconde os outros`() {
        for (id in listOf("casa", "notebook")) AlertCenter.inventory(context, server.machine(id), snapshot(100))
        server.answer = { call ->
            when {
                call.path.startsWith("/pc/casa/") -> FakeServer.ok(snapshot(200, listOf(row("s1", "done", 150)), listOf(question("q1", "s2"))))
                call.path.startsWith("/pc/notebook/") -> FakeServer.status(503, "Esta máquina está fora do ar.", "offline" to true, "since" to 1000)
                call.path.startsWith("/pc/velho/") -> FakeServer.status(401)
                else -> FakeServer.ok(json("cards" to list(card("c1", "publish"))))
            }
        }
        SessionAlerts.check(context, api)
        assertEquals(setOf("p/casa/q1", "s/casa/s1", "h/notebook", "x/velho", "c/c1"), shown().keys)
        manager.cancelAll()
        SessionAlerts.check(context, api)
        assertEquals("a mesma leitura não avisa outra vez", emptySet<String>(), shown().keys)
    }
}
