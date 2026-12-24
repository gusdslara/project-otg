package otg

import android.app.Notification
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class ActionReceiverTest {
    private val server = FakeServer()
    private val machine = server.machine()
    private lateinit var api: Api

    @Before
    fun start() {
        Otg.sealer = TestSealer
        vault().save(machine)
        api = Api(vault())
        AlertCenter.visible = false
        AlertCenter.configure(context, enabled = false, live = false)
        AlertCenter.configure(context, enabled = true, live = false)
        server.answer = { FakeServer.ok() }
    }

    @After
    fun stop() = server.close()

    /** A sessão trabalha e termina; devolve o aviso que ficou na bandeja. */
    private fun finish(at: Long): Alert {
        AlertCenter.event(context, machine, json("type" to "session", "at" to at, "session" to row("s1", "working", at)))
        AlertCenter.event(context, machine, json("type" to "session", "at" to at + 1, "session" to row("s1", "done", at + 1)))
        return alert("s/casa/s1")
    }

    private fun ask(pending: org.json.JSONObject): Alert {
        AlertCenter.event(context, machine, json("type" to "pending", "pending" to pending))
        return alert("p/casa/" + pending.text("id"))
    }

    private fun alert(tag: String): Alert = Alert.load(org.json.JSONObject(sent(shown().getValue(tag).deleteIntent).getStringExtra("alert")!!))!!

    private fun sent(intent: PendingIntent): Intent = shadowOf(intent).savedIntent

    private fun keys(path: String) = server.posts(path).map { it.key }

    @Test
    fun `a mesma resposta a duas conclusões são duas mensagens`() {
        assertTrue(ActionReceiver.perform(context, api, finish(100), "reply", "continue"))
        assertTrue(ActionReceiver.perform(context, api, finish(200), "reply", "continue"))
        val keys = keys("/v1/message")
        assertEquals(2, keys.size)
        assertNotEquals(keys[0], keys[1])
    }

    @Test
    fun `repetir o envio do mesmo aviso usa a mesma chave`() {
        val alert = finish(100)
        server.answer = { FakeServer.status(503, "PC offline.") }
        assertFalse(ActionReceiver.perform(context, api, alert, "reply", "continue"))
        val failed = shown().getValue("s/casa/s1")
        assertEquals("Não foi enviado: PC offline.", failed.text)
        // O botão do aviso que falhou leva a mesma ocorrência, mesmo depois de o app reiniciar.
        val again = Alert.load(org.json.JSONObject(sent(failed.actions.single().actionIntent).getStringExtra("alert")!!))!!
        server.answer = { FakeServer.ok() }
        assertTrue(ActionReceiver.perform(context, api, again, "reply", "continue"))
        assertEquals(1, keys("/v1/message").toSet().size)
        assertTrue(ActionReceiver.perform(context, api, again, "reply", "outra coisa"))
        assertEquals(2, keys("/v1/message").toSet().size)
    }

    @Test
    fun `o comentário no card também tem chave por ocorrência e diz quando a IA vai ler`() {
        val card = { at: Long -> json("type" to "card", "card" to card("c1", "question", at, "situationText" to "Pergunta: qual cor?")) }
        AlertCenter.boardEvent(context, card(1))
        server.answer = { FakeServer.ok(json("delivered" to "next_round")) }
        assertTrue(ActionReceiver.perform(context, api, alert("c/c1"), "reply", "azul"))
        assertEquals("Enviado: a IA lê na próxima rodada", shown().getValue("c/c1").text)
        AlertCenter.boardEvent(context, card(2))
        assertTrue(ActionReceiver.perform(context, api, alert("c/c1"), "reply", "azul"))
        val calls = server.posts("/v1/kanban/cards/c1/comment")
        assertEquals(2, calls.map { it.key }.toSet().size)
        assertEquals("azul", calls[0].body["text"])
    }

    @Test
    fun `depois de responder o aviso confirma, perde os botões e some sozinho`() {
        val alert = ask(question("q1", "s1", "Postgres", "SQLite", "Outro"))
        assertTrue(ActionReceiver.perform(context, api, alert, "reply", " Postgres "))
        assertEquals("Postgres", server.posts("/v1/decision").single().body.getJSONObject("answers")["Qual banco usar?"])
        val notice = shown().getValue(alert.tag)
        assertEquals("Enviado", notice.text)
        assertEquals(null, notice.actions)
        assertEquals(null, notice.deleteIntent)
        AlertCenter.settle(context, alert)
        // Repor avisos não traz de volta o que já foi respondido.
        AlertCenter.restore(context)
        assertEquals(emptySet<String>(), shown().keys)
    }

    @Test
    fun `pendência já resolvida em outro lugar avisa e some`() {
        val alert = ask(question("q1", "s1"))
        server.answer = { FakeServer.status(409, "Pendência expirada ou já resolvida.") }
        assertTrue(ActionReceiver.perform(context, api, alert, "reply", "Postgres"))
        assertEquals("Já foi resolvido em outro lugar.", shown().getValue(alert.tag).text)
        AlertCenter.settle(context, alert)
        assertEquals(emptySet<String>(), shown().keys)
    }

    @Test
    fun `a conclusão que chega logo depois da resposta não some com a confirmação`() {
        val first = finish(100)
        // Resposta rápida: a IA termina de novo antes de o PC confirmar o envio.
        server.answer = {
            finish(200)
            FakeServer.ok()
        }
        assertTrue(ActionReceiver.perform(context, api, first, "reply", "continue"))
        AlertCenter.settle(context, first)
        assertEquals("sem a confirmação por cima e ainda na bandeja", listOf("Responder"), shown().getValue("s/casa/s1").actions.map { it.title })
        // E a que chega depois da confirmação não herda prazo nenhum dela.
        val second = alert("s/casa/s1")
        server.answer = { FakeServer.ok() }
        assertTrue(ActionReceiver.perform(context, api, second, "reply", "continue"))
        assertEquals(0, shown().getValue("s/casa/s1").timeoutAfter)
        finish(300)
        AlertCenter.settle(context, second)
        assertEquals(listOf("Responder"), shown().getValue("s/casa/s1").actions.map { it.title })
    }

    @Test
    fun `queda de rede deixa o aviso com os botões para tentar de novo`() {
        val alert = ask(permission("p1", "s1"))
        server.close()
        assertFalse(ActionReceiver.perform(context, api, alert, "allow", null))
        val notice = shown().getValue(alert.tag)
        assertEquals("Não foi enviado: Sem conexão com o servidor.", notice.text)
        assertEquals(listOf("Permitir desta vez", "Negar"), notice.actions.map { it.title })
    }

    @Test
    fun `permitir e negar mandam a opção certa e comando perigoso não passa`() {
        assertTrue(ActionReceiver.perform(context, api, ask(permission("p1", "s1")), "allow", null))
        assertTrue(ActionReceiver.perform(context, api, ask(permission("p2", "s1")), "deny", null))
        assertEquals(listOf("allow", "deny"), server.posts("/v1/decision").map { it.body["option"] })
        val risky = ask(permission("p3", "s1", "git push --force"))
        assertFalse(ActionReceiver.perform(context, api, risky, "allow", null))
        assertEquals(2, server.posts("/v1/decision").size)
    }

    @Test
    fun `card que falhou é tentado de novo pelo aviso`() {
        AlertCenter.boardEvent(context, json("type" to "card", "card" to card("c1", "error")))
        assertEquals(listOf("Tentar de novo"), shown().getValue("c/c1").actions.map { it.title })
        assertTrue(ActionReceiver.perform(context, api, alert("c/c1"), "retry", null))
        assertEquals("retry", server.posts("/v1/kanban/cards/c1/action").single().body["action"])
    }

    @Test
    fun `o toque na notificação chega ao PC com o texto digitado`() {
        ask(question("q1", "s1"))
        val action = shown().getValue("p/casa/q1").actions.single()
        val intent = Intent(sent(action.actionIntent))
        RemoteInput.addResultsToIntent(action.remoteInputs, intent, Bundle().apply { putCharSequence(ActionReceiver.TEXT, "Postgres") })
        ActionReceiver().onReceive(context, intent)
        wait("a resposta chegar") { shown()["p/casa/q1"]?.text == "Enviado" }
        assertEquals("Postgres", server.posts("/v1/decision").single().body.getJSONObject("answers")["Qual banco usar?"])
    }

    @Test
    fun `aviso dispensado não volta para a bandeja, mas continua contando`() {
        ask(question("q1", "s1"))
        val gone: Notification = shown().getValue("p/casa/q1")
        manager.cancelAll()
        ActionReceiver().onReceive(context, sent(gone.deleteIntent))
        AlertCenter.restore(context)
        assertEquals(emptySet<String>(), shown().keys)
        assertEquals(1, AlertCenter.counts(context).needs)
    }
}
