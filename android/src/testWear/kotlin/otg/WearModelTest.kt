package otg

import android.os.Looper
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** O que o relógio pede à máquina e ao Kanban, e o que ele conta ao dono depois. */
@RunWith(RobolectricTestRunner::class)
class WearModelTest {
    private val server = FakeServer()
    private val desk = Desk(server)
    private val opened = mutableListOf<String>()
    private lateinit var model: WearModel

    @Before
    fun start() {
        AlertCenter.visible = true
        val vault = vault()
        vault.save(server.machine())
        model = WearModel(context, Api(vault))
        model.open = { opened += it }
    }

    @After
    fun close() {
        AlertCenter.visible = false
        server.close()
    }

    private fun done() = wait("a ação terminar") { !model.state.value.busy }

    @Test
    fun `com a IA ocupada, a mensagem entra na fila e o dono fica sabendo`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/message")) FakeServer.ok(json("queued" to true), 202) else null }
        model.message(server.machine(), "s1", "rode o lint")
        done()
        assertEquals("Na fila: a IA lê quando terminar", model.state.value.notice)
        assertEquals("s1 rode o lint", server.posts("/v1/message").single().body.let { it.getString("session") + " " + it.getString("text") })
    }

    @Test
    fun `a sessão nova começa no PC e abre a conversa criada`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/start")) FakeServer.ok(json("session" to json("id" to "s77")), 201) else null }
        model.start(Draft("casa", "otg", "claude", text = "corrija o login"))
        done()
        assertEquals(listOf(Links.session("casa", "s77")), opened)
    }

    @Test
    fun `o card novo usa o que foi dito como título e, se for longo, guarda tudo na descrição`() {
        desk.reply = { call -> if (call.method == "POST" && call.path.endsWith("/v1/kanban/cards")) FakeServer.ok(json("card" to json("id" to "c9")), 201) else null }
        val long = "Quero exportar os relatórios do mês em PDF " + "com gráficos e totais por loja ".repeat(5)
        model.createCard(Draft(repo = "r-otg", text = long))
        done()
        val body = server.posts("/v1/kanban/cards").single().body
        assertTrue(body.getString("title").length <= 120 && body.getString("title").endsWith("…"))
        assertEquals(long.trim(), body.getString("spec"))
        assertEquals("r-otg ideas", body.getString("project") + " " + body.getString("column"))
        assertEquals(listOf(Links.card("c9")), opened)
    }

    @Test
    fun `o comando dito vai com os nomes que o relógio conhece, e a conversa de nome inteiro ganha da parecida`() {
        desk.sessions = listOf(row("s1", "working", 9, "updated" to 9, "title" to "Fila de mensagens"), row("s2", "done", 5, "updated" to 5, "title" to "Fila"))
        desk.reply = { call -> if (call.path.endsWith("/v1/command")) FakeServer.ok(json("action" to "message", "session" to "Fila", "text" to "rode o lint")) else null }
        runBlocking { model.refresh() }
        var place: Destination? = null
        model.command("manda na fila rode o lint") { place = it }
        wait("a tela certa") { shadowOf(Looper.getMainLooper()).idle(); place != null }
        val sent = server.posts("/v1/command").single().body
        assertEquals("manda na fila rode o lint", sent.getString("text"))
        assertEquals(JSONArray(listOf("Fila de mensagens", "Fila")).toString(), sent.getJSONObject("names").getJSONArray("sessions").toString())
        assertEquals("s2" to "rode o lint", (place as Destination.Conversation).let { it.session to it.draft })
    }

    @Test
    fun `o comentário diz quando a IA vai ler`() {
        desk.reply = { call -> if (call.path.endsWith("/comment")) FakeServer.ok(json("delivered" to "next_round")) else null }
        model.comment("c1", "troque a cor")
        done()
        assertEquals("A IA lê na próxima rodada", model.state.value.notice)
        assertTrue(server.posts("/cards/c1/comment").single().body.getBoolean("toSession"))
    }

    @Test
    fun `arquivar tira o card da lista e volta uma tela`() {
        val card = Card.of(card("c1", "idle", 5, "column" to "ideas"))!!
        model.state.value = model.state.value.copy(cards = listOf(card), card = CardPage(card))
        model.cardAction(card, CardAction.ARCHIVE)
        done()
        assertEquals("archive", server.posts("/cards/c1/action").single().body.getString("action"))
        assertEquals(listOf(WearModel.BACK), opened)
        assertNull(model.state.value.card)
        assertTrue(model.state.value.cards.isEmpty())
    }

    @Test
    fun `pedido já resolvido em outro lugar some daqui com a explicação`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/decision")) FakeServer.status(409) else null }
        val ask = Ask(server.machine(), Pending.of(permission("p1", "s1"))!!, null)
        model.state.value = model.state.value.copy(asks = listOf(ask))
        model.decide(ask, ask.pending.allowBody()!!, "Permitido")
        done()
        assertEquals("Já foi resolvido em outro lugar.", model.state.value.notice)
        assertTrue(model.state.value.asks.isEmpty())
    }

    @Test
    fun `uma queda de rede não fecha a resposta pela metade, e o PC desligado sai`() {
        desk.sessions = listOf(row("s1", "question", 5))
        desk.pending = listOf(question("p1", "s1", "Sim", "Não"))
        runBlocking { model.refresh() }
        model.answer("p1")
        desk.reply = { FakeServer.status(502) }
        runBlocking { model.refresh() }
        assertEquals("p1", model.state.value.ask()?.pending?.id)
        assertEquals(setOf("Casa"), model.state.value.errors.keys)
        desk.reply = { FakeServer.status(503, "Esta máquina está fora do ar.", "offline" to true) }
        runBlocking { model.refresh() }
        assertNull(model.state.value.ask())
    }

    @Test
    fun `o que estava aberto volta depois de o sistema encerrar o app`() {
        desk.sessions = listOf(row("s1", "question", 5))
        desk.details["s1"] = json("session" to row("s1", "question", 5), "messages" to list(json("sequence" to 1, "role" to "user", "text" to "oi")))
        desk.pages["c1"] = json("card" to card("c1", "working"))
        model.openChat(server.machine(), "s1")
        model.openCard("c1")
        model.answer("p1")
        val draft = Draft("casa", "otg", "claude", text = "corrija o login", model = "opus", effort = "high")
        model.compose(draft)
        model.propose("rode o lint")
        model.show(Shot(server.machine(), Picture("i1", 10, 20, "tela")))
        val again = WearModel(context, Api(vault())).apply { restore(model.save()) }
        wait("a conversa e o card voltarem") { again.state.value.let { it.chat?.loaded == true && it.card != null } }
        val state = again.state.value
        assertEquals(listOf("s1", "c1", "p1", draft, "rode o lint"), listOf(state.chat?.id, state.card?.card?.id, state.asking, state.draft, state.proposal))
        assertEquals(Shot(server.machine(), Picture("i1", 10, 20, "tela")), state.shot)
        // Sem nada aberto, também não quebra.
        assertNull(WearModel(context, Api(vault())).apply { restore(WearModel(context, Api(vault())).save()) }.state.value.chat)
    }

    @Test
    fun `com o app aberto e sem o celular, a leitura liga a conexão que faltava`() {
        Otg.sealer = TestSealer
        AlertCenter.configure(context, enabled = false, live = false)
        Peer.setImmediate(context, true)
        Peer.covered(context, false)
        AlertCenter.configure(context, enabled = true, live = false)
        assertTrue(!AlertCenter.live(context))
        runBlocking { model.refresh() }
        assertTrue(AlertCenter.live(context))
        assertTrue("querer não é estar: a tela só diz que avisa na hora com o serviço de pé", !model.state.value.live)
        AlertCenter.configure(context, enabled = false, live = false)
    }

    @Test
    fun `um 409 de outro motivo mostra o que o servidor disse, sem oferecer forçar`() {
        val card = Card.of(card("c1", "working", 5, "origin" to "session"))!!
        desk.pages["c1"] = json("card" to card("c1", "working", 5, "origin" to "session"))
        desk.reply = { call -> if (call.path.endsWith("/action")) FakeServer.status(409, "A IA ainda está trabalhando.") else null }
        model.state.value = model.state.value.copy(card = CardPage(card))
        model.cardAction(card, CardAction.CONCLUDE)
        done()
        assertEquals("A IA ainda está trabalhando." to "", model.state.value.notice to model.state.value.concluding)
    }

    @Test
    fun `login que caiu no meio não deixa os avisos desligados, e quem desligou fica como escolheu`() {
        assertTrue(!AlertCenter.decided(context))
        val asked = mutableListOf<Boolean>()
        model.permit = { asked += it }
        runBlocking { model.refresh() }
        assertTrue(AlertCenter.enabled(context))
        assertEquals(listOf(false), asked)
        AlertCenter.configure(context, enabled = false, live = false)
        runBlocking { model.refresh() }
        assertTrue("a escolha do dono vale", !AlertCenter.enabled(context))
    }

    @Test
    fun `o bloco recebe a contagem da tela mesmo com um PC fora do ar, e não com todos`() {
        vault().save(Machine("longe", "Longe", "http://localhost:9", token = "t"))
        desk.sessions = listOf(row("s1", "question", 5), row("s2", "working", 9))
        desk.pending = listOf(question("p1", "s1", "Sim", "Não"))
        runBlocking { model.refresh() }
        assertEquals(setOf("Longe"), model.state.value.errors.keys)
        val (counts, at) = Peer.glance(context)
        assertEquals(1 to 1, counts.needs to counts.running)
        assertEquals("Conversa s1", counts.urgent?.title)
        desk.reply = { FakeServer.status(503) }
        runBlocking { model.refresh() }
        assertEquals("sem resposta de ninguém, fica o último número", counts to at, Peer.glance(context))
    }
}
