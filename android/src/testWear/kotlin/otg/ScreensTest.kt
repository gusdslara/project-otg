package otg

import org.json.JSONArray
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner

/** As telas do relógio de ponta a ponta, nos dois tamanhos de tela redonda e com a letra em 1,3. */
@RunWith(ParameterizedRobolectricTestRunner::class)
class ScreensTest(private val dp: Int) {
    private val server = FakeServer()
    private val desk = Desk(server)
    private val passed = json("state" to "passed", "total" to 128, "passed" to 128, "failed" to 0)
    private val working = row("s2", "working", 9, "updated" to 9, "progress" to json("percent" to 62, "done" to 5, "total" to 8, "label" to "Rodando os testes"), "tests" to passed)

    private var open: Stage? = null

    private fun stage() = Stage(dp, server = server).also { open = it }

    private fun allow(summary: String) = permission("p1", "s1", summary).put(
        "options", list(json("id" to "allow", "kind" to "once", "label" to "Permitir"), json("id" to "allow_session", "kind" to "session", "label" to "Nesta conversa"), json("id" to "deny", "kind" to "deny", "label" to "Negar")),
    )

    @After
    fun close() {
        open?.close() ?: server.close()
    }

    @Test
    fun `o início mostra primeiro o que espera, o que roda com a porcentagem e o botão Falar`() {
        desk.sessions = listOf(row("s1", "question", 5), working)
        desk.pending = listOf(question("p1", "s1", "Postgres", "SQLite"))
        val stage = stage()
        assertTrue(stage.shows("1 espera você"))
        assertTrue("o botão Falar fica à mão sem rolar", stage.shows("Falar"))
        assertTrue("a área de toque do botão principal", stage.target("Falar").height >= 44f)
        assertEquals(emptyList<String>(), stage.broken())
        stage.see("62%")
        stage.see("Nova sessão")
        stage.see("Novo card")
        assertEquals(emptyList<String>(), stage.broken())
    }

    @Test
    fun `responder uma pergunta de escolha única custa dois toques`() {
        desk.sessions = listOf(row("s1", "question", 5))
        desk.pending = listOf(question("p1", "s1", "Postgres", "SQLite"))
        val stage = stage()
        stage.tap("Conversa s1")
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Postgres")
        stage.until("a resposta chegar ao PC") { server.posts("/v1/decision").isNotEmpty() }
        assertEquals("Postgres", server.posts("/v1/decision").single().body.getJSONObject("answers").getString("Qual banco usar?"))
    }

    @Test
    fun `a pergunta de várias escolhas marca as opções e envia todas`() {
        desk.sessions = listOf(row("s1", "question", 5))
        desk.pending = listOf(question("p1", "s1", "Postgres", "SQLite", "Redis").apply { getJSONArray("questions").getJSONObject(0).put("multiSelect", true) })
        val stage = stage()
        stage.link.value = Glance.NEEDS
        stage.settle()
        stage.tap("Postgres")
        stage.tap("Redis")
        stage.tap("Enviar")
        stage.until("as respostas chegarem ao PC") { server.posts("/v1/decision").isNotEmpty() }
        val sent = server.posts("/v1/decision").single().body.getJSONObject("answers").get("Qual banco usar?").toString()
        assertTrue(sent, "Postgres" in sent && "Redis" in sent && "SQLite" !in sent)
    }

    @Test
    fun `a permissão mostra o comando antes do botão e deixa permitir só nesta conversa`() {
        desk.sessions = listOf(row("s1", "permission", 5))
        desk.pending = listOf(allow("bun test"))
        val stage = stage()
        // Um pedido só: o endereço do bloco e da complicação abre direto nele.
        stage.link.value = Glance.NEEDS
        stage.settle()
        assertTrue("o comando aparece sem rolar, junto com Permitir", stage.shows("bun test") && stage.shows("Permitir"))
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Nesta conversa")
        stage.until("a decisão chegar ao PC") { server.posts("/v1/decision").isNotEmpty() }
        assertEquals("allow_session", server.posts("/v1/decision").single().body.getString("option"))
    }

    @Test
    fun `o comando de risco não oferece a conversa inteira e pede confirmação antes de permitir`() {
        desk.sessions = listOf(row("s1", "permission", 5))
        desk.pending = listOf(allow("rm -rf build"))
        val stage = stage()
        stage.link.value = Glance.NEEDS
        stage.settle()
        stage.tap("Permitir")
        assertTrue(stage.asking())
        assertTrue(server.posts("/v1/decision").isEmpty())
        stage.confirm()
        stage.until("a decisão chegar ao PC") { server.posts("/v1/decision").isNotEmpty() }
        assertEquals("allow", server.posts("/v1/decision").single().body.getString("option"))
    }

    @Test
    fun `o comando de risco não mostra Nesta conversa`() {
        desk.sessions = listOf(row("s1", "permission", 5))
        desk.pending = listOf(allow("rm -rf build"))
        val stage = stage()
        stage.link.value = Glance.NEEDS
        stage.settle()
        stage.see("Negar")
        stage.see("Ver conversa")
        assertFalse(stage.texts().toString(), stage.texts().any { "Nesta conversa" in it })
    }

    @Test
    fun `a conversa abre na última mensagem, resume as ferramentas e deixa tirar da fila e interromper`() {
        desk.sessions = listOf(working)
        val messages = (1..6).map { json("sequence" to it * 2, "role" to if (it % 2 == 1) "user" else "assistant", "text" to "Mensagem $it " + "bem longa ".repeat(12), "at" to it) } +
            json("sequence" to 11, "role" to "tool", "text" to "", "tool" to json("title" to "bun test", "state" to "done"))
        desk.details["s2"] = json(
            "session" to working, "running" to true, "messages" to JSONArray(messages.sortedBy { it.getLong("sequence") }), "pending" to JSONArray(),
            "queue" to list(json("id" to "q1", "text" to "Depois rode o lint")),
        )
        val stage = stage()
        stage.tap("Conversa s2")
        stage.until("a conversa carregar") { stage.model.state.value.chat?.loaded == true && stage.texts().any { "Mensagem 6" in it } }
        assertTrue("abre na última mensagem", stage.shows("Mensagem 6"))
        assertFalse("as antigas ficam para cima", stage.shows("Mensagem 3"))
        assertEquals(emptyList<String>(), stage.broken())
        assertTrue(stage.shows("1 ferramenta · bun test"))
        stage.see("62% · 5 de 8 · Rodando os testes")
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Depois rode o lint")
        assertTrue(server.posts("/v1/queue").isEmpty())
        stage.confirm()
        stage.until("a fila mudar no PC") { server.posts("/v1/queue").isNotEmpty() }
        assertEquals("remove q1", server.posts("/v1/queue").single().body.let { it.getString("action") + " " + it.getString("id") })
        stage.idle()
        stage.tap("Interromper")
        stage.until("a interrupção chegar ao PC") { server.posts("/v1/interrupt").isNotEmpty() }
        assertEquals("s2", server.posts("/v1/interrupt").single().body.getString("session"))
    }

    @Test
    fun `o kanban mostra seções, andamento e testes, e pausar tudo pede confirmação`() {
        desk.cards = listOf(
            card("c1", "working", 5, "number" to 7, "title" to "Fila editável", "progress" to json("percent" to 40, "done" to 2, "total" to 5), "tests" to passed),
            card("c2", "idle", 3, "number" to 8, "title" to "Tema escuro", "column" to "ideas"),
        )
        val stage = stage()
        stage.tap("Kanban")
        stage.see(Card.column("coding"), exact = true)
        stage.see("#7 Fila editável")
        assertTrue(stage.texts().toString(), stage.texts().any { "40%" in it && "testes ok" in it })
        assertEquals(emptyList<String>(), stage.broken())
        stage.see(Card.column("ideas"), exact = true)
        stage.tap("Pausar tudo")
        assertTrue(stage.asking())
        stage.dismiss()
        stage.settle()
        assertTrue("desistir não pausa nada", server.posts("/controls").isEmpty())
        stage.tap("Pausar tudo")
        stage.confirm()
        stage.until("a pausa chegar ao servidor") { server.posts("/controls").isNotEmpty() }
        assertTrue(server.posts("/controls").single().body.getBoolean("paused"))
    }

    @Test
    fun `o card mostra andamento, testes, critérios e atividades, e a ação certa pede confirmação`() {
        val ready = card(
            "c1", "working", 5, "number" to 7, "title" to "Reconexão", "column" to "ready", "version" to 4, "progress" to json("percent" to 73, "done" to 1, "total" to 2), "tests" to passed,
            "acceptance" to list(json("text" to "Nenhuma mensagem some", "done" to true), json("text" to "Reconecta em 2 s", "done" to false)),
            "coder" to json("agent" to "claude", "model" to "opus", "effort" to "high"),
        )
        desk.cards = listOf(ready)
        desk.pages["c1"] = json("card" to ready, "events" to list(json("seq" to 1, "author" to "coder", "kind" to "plan", "text" to "Vou confirmar cada entrega.", "at" to 1_700_000_000_000, "important" to true)))
        val stage = stage()
        stage.link.value = Links.card("c1")
        stage.until("o card carregar") { stage.model.state.value.card?.events?.isNotEmpty() == true }
        assertTrue(stage.shows("73% concluído"))
        assertTrue("a ação do momento fica à mão", stage.shows("Review"))
        assertEquals(emptyList<String>(), stage.broken())
        stage.see("128 testes")
        stage.see("Critérios · 1 de 2")
        stage.see("Reconecta em 2 s")
        stage.see("Programa: ")
        stage.see("IA · Plano · ")
        stage.see("Vou confirmar cada entrega.")
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Review")
        assertTrue(stage.asking())
        assertTrue(server.posts("/cards/c1/move").isEmpty())
        stage.confirm()
        stage.until("o card ir para review") { server.posts("/cards/c1/move").isNotEmpty() }
        assertEquals("review 4", server.posts("/cards/c1/move").single().body.let { it.getString("column") + " " + it.getInt("version") })
    }

    @Test
    fun `a sessão nova já vem com a pasta e o agente usados por último e começa com o que foi dito`() {
        desk.sessions = listOf(row("s9", "done", 1, "updated" to 50, "agent" to "codex", "project" to "loja"), row("s8", "done", 1, "updated" to 20))
        val stage = stage()
        stage.tap("Nova sessão")
        assertTrue(stage.shows("Loja") && stage.texts().any { it == "Codex" })
        assertEquals(emptyList<String>(), stage.broken())
        // O ditado do sistema devolve o texto; aqui ele chega pelo mesmo caminho do resultado.
        stage.model.compose(stage.model.state.value.draft.copy(text = "Corrija a busca de lojas"))
        stage.settle()
        stage.tap("Começar")
        stage.until("a sessão começar no PC") { server.posts("/v1/start").isNotEmpty() }
        assertEquals("loja codex Corrija a busca de lojas", server.posts("/v1/start").single().body.let { it.getString("project") + " " + it.getString("agent") + " " + it.getString("text") })
    }

    @Test
    fun `o agente que não pode ser usado aparece desligado com o motivo`() {
        val stage = stage()
        stage.tap("Nova sessão")
        stage.tap("Agente · tocar troca")
        stage.see("Não está instalado neste PC")
        assertFalse(stage.enabled("Antigravity"))
        assertTrue(stage.enabled("Codex"))
    }

    @Test
    fun `o card novo nasce em Ideias no projeto mexido por último`() {
        desk.cards = listOf(card("c1", "idle", 5))
        val stage = stage()
        stage.tap("Novo card")
        assertTrue(stage.shows("OTG"))
        stage.model.compose(stage.model.state.value.draft.copy(text = "Exportar relatório em PDF"))
        stage.settle()
        stage.tap("Criar")
        stage.until("o card chegar ao servidor") { server.posts("/v1/kanban/cards").isNotEmpty() }
        assertEquals("Exportar relatório em PDF r-otg ideas", server.posts("/v1/kanban/cards").single().body.let { it.getString("title") + " " + it.getString("project") + " " + it.getString("column") })
    }

    @Test
    fun `remover um PC pede confirmação e os avisos imediatos têm uma chave`() {
        val stage = stage()
        stage.tap("Ajustes")
        assertTrue(Peer.immediate(context))
        stage.tap("Avisos imediatos")
        assertFalse(Peer.immediate(context))
        stage.tap("Casa")
        stage.see("Claude Code: pronto")
        stage.see("Antigravity: desligado")
        stage.tap("Remover")
        assertTrue(stage.asking())
        assertEquals(1, vault().machines().size)
        stage.confirm()
        stage.until("o PC sair do relógio") { vault().machines().isEmpty() }
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} dp")
        fun sizes() = listOf(192, 227)
    }
}
