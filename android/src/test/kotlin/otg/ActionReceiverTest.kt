package otg

import android.app.Notification
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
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
import org.robolectric.shadows.ShadowBroadcastPendingResult
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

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
        ActionReceiver.pause = 10
        ActionReceiver.hold = 8_000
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
        server.answer = { FakeServer.status(503, "Esta máquina está fora do ar.") }
        assertFalse(ActionReceiver.perform(context, api, alert, "reply", "continue"))
        val failed = shown().getValue("s/casa/s1")
        assertEquals("Não foi enviado: Esta máquina está fora do ar.", failed.text)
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
        // Resposta rápida: a IA termina de novo antes de a máquina confirmar o envio.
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

    /** O que o sistema entrega junto com um toque de verdade e cobra de volta em 10 segundos. */
    private fun pendingResult(receiver: ActionReceiver): BroadcastReceiver.PendingResult {
        val result = ReflectionHelpers.callStaticMethod<BroadcastReceiver.PendingResult>(
            ShadowBroadcastPendingResult::class.java, "create", ClassParameter.from(Int::class.java, 0), ClassParameter.from(String::class.java, null),
            ClassParameter.from(Bundle::class.java, null), ClassParameter.from(Boolean::class.java, false),
        )
        ReflectionHelpers.callInstanceMethod<Any>(BroadcastReceiver::class.java, receiver, "setPendingResult", ClassParameter.from(BroadcastReceiver.PendingResult::class.java, result))
        return result
    }

    private fun dropped() = mockwebserver3.MockResponse.Builder().onResponseStart(mockwebserver3.SocketEffect.ShutdownConnection).build()

    @Test
    fun `resposta que se perde no caminho é conferida com a mesma chave antes de falar em falha`() {
        val alert = ask(question("q1", "s1"))
        var calls = 0
        server.answer = { if (calls++ == 0) dropped() else FakeServer.ok() }
        assertTrue(ActionReceiver.perform(context, api, alert, "reply", "Postgres"))
        assertEquals("Enviado", shown().getValue(alert.tag).text)
        assertEquals(1, keys("/v1/decision").toSet().size)
    }

    @Test
    fun `sem nenhuma confirmação o aviso não afirma que falhou e devolve os botões`() {
        val alert = ask(question("q1", "s1"))
        server.answer = { FakeServer.status(504, "A máquina não confirmou a operação.") }
        assertFalse(ActionReceiver.perform(context, api, alert, "reply", "Postgres"))
        val notice = shown().getValue(alert.tag)
        assertEquals("Não deu para confirmar o envio. Repetir a mesma resposta não envia em dobro.", notice.text)
        assertEquals(listOf("Responder"), notice.actions.map { it.title })
        assertEquals(3 to 1, keys("/v1/decision").let { it.size to it.toSet().size })
    }

    @Test
    fun `envio demorado solta o toque antes do limite do sistema e segue em um serviço`() {
        val alert = ask(question("q1", "s1"))
        val arrive = java.util.concurrent.CountDownLatch(1)
        server.answer = {
            arrive.await(10, java.util.concurrent.TimeUnit.SECONDS)
            FakeServer.ok()
        }
        ActionReceiver.hold = 200
        val jobs = context.getSystemService(android.app.job.JobScheduler::class.java)
        fun waiting() = jobs.allPendingJobs.filter { it.service.className == SendJob::class.java.name }
        val receiver = ActionReceiver()
        val result = pendingResult(receiver)
        receiver.onReceive(context, ActionReceiver.intent(context, alert, "reply", "Postgres"))
        shadowOf(result).future.get(3, java.util.concurrent.TimeUnit.SECONDS)
        assertEquals("Enviando…", shown().getValue(alert.tag).text)
        wait("o serviço assumir") { waiting().size == 1 }
        val extras = waiting().single().extras
        assertEquals("reply" to "Postgres", extras.getString("kind") to extras.getString("text"))
        // Se o processo morrer, a tarefa volta e repete com a mesma chave; com ele vivo, só acompanha.
        ActionReceiver.send(context, alert, "reply", "Postgres")
        arrive.countDown()
        wait("a confirmação") { shown()[alert.tag]?.text == "Enviado" }
        wait("a tarefa sair") { waiting().isEmpty() }
        assertEquals(1, server.posts("/v1/decision").size)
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
