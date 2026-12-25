package otg

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class TrimTest {
    private fun said(sequence: Int, role: String = "assistant", text: String = "fala $sequence", vararg more: Pair<String, Any?>) =
        json("sequence" to sequence, "role" to role, "text" to text, "at" to sequence, *more)

    private fun tool(sequence: Int, title: String, state: String = "done", vararg more: Pair<String, Any?>) =
        said(sequence, "tool", title, "tool" to json("name" to "Bash", "title" to title, "state" to state), *more)

    private fun image(id: String) = "attachments" to list(json("id" to id, "name" to "tela.png", "mime" to "image/png", "kind" to "image", "size" to 9))

    @Test
    fun `o cursor aponta para a primeira mensagem que ficou`() {
        val source = json("messages" to JSONArray((1..9).map { said(it) }), "before" to null, "session" to row("s1", "working"))
        val result = Trim.detail(source)
        assertEquals(listOf(5L, 6L, 7L, 8L, 9L), result.getJSONArray("messages").objects().map { it.getLong("sequence") })
        assertEquals(5L, result.getLong("before"))
        assertEquals("working", result.getJSONObject("session")["situation"])
        assertTrue(Trim.detail(json("messages" to list(said(1)), "before" to null)).isNull("before"))
    }

    @Test
    fun `as mais antigas vêm em blocos maiores, que cabem na ponte e não deixam buraco`() {
        val short = Trim.detail(json("messages" to JSONArray((1..40).map { said(it) }), "before" to null), older = true)
        assertEquals((21L..40L).toList(), short.getJSONArray("messages").objects().map { it.getLong("sequence") })
        assertEquals(21L, short.getLong("before"))
        val long = Trim.detail(json("messages" to JSONArray((1..40).map { said(it, text = "é".repeat(3000)) }), "before" to null), older = true)
        val kept = long.getJSONArray("messages").objects().map { it.getLong("sequence") }
        assertTrue(kept.toString(), kept.size in 6..12 && kept.last() == 40L)
        assertEquals("a próxima leitura continua daí", kept.first(), long.getLong("before"))
        assertTrue(long.toString().toByteArray().size < 60_000)
    }

    @Test
    fun `ferramentas viram um resumo e as imagens delas não se perdem`() {
        val rows = list(said(1, "user"), tool(2, "ls"), tool(3, "bun test", "error", image("i1")), said(4), tool(5, "captura", "running", image("i2")))
        val result = Trim.detail(json("messages" to rows, "before" to null))
        val messages = result.getJSONArray("messages").objects()
        assertEquals(listOf(1L, 4L), messages.map { it.getLong("sequence") })
        val tools = messages[1].getJSONObject("tools")
        assertEquals(listOf(2, 1, "bun test"), listOf(tools["count"], tools["failed"], tools["last"]))
        assertEquals(listOf("i1"), Picture.attached(tools.getJSONArray("images")).map { it.id })
        assertEquals(listOf("i2"), Picture.attached(result.getJSONObject("tools").getJSONArray("images")).map { it.id })
    }

    private fun edited(sequence: Int, path: String, patch: String, state: String = "done") = said(
        sequence, "tool", path, "tool" to json("name" to "Edit", "title" to path, "state" to state, "diff" to list(json("path" to path, "added" to 2, "removed" to 1, "patch" to patch))),
    )

    @Test
    fun `o plano e os arquivos mudados chegam ao relógio em trechos curtos`() {
        val long = "--- a\n+++ b\n@@ -1,40 +1,41 @@\n" + (1..40).joinToString("\n") { if (it % 2 == 0) "+linha $it " + "x".repeat(300) else " igual $it" }
        val rows = list(edited(1, "src/a.ts", "@@ -1 +1 @@\n longe\n perto\n-velha\n+nova"), edited(2, "src/quebrou.ts", "+não valeu", "error"), edited(3, "src/a.ts", long), edited(4, "b.ts", "+só esta"), said(5))
        val result = Trim.detail(json("messages" to rows, "todos" to list(json("text" to "t".repeat(900), "state" to "completed", "id" to 1))))
        assertEquals(160 to "completed", result.getJSONArray("todos").getJSONObject(0).let { it.text("text").length to it.text("state") })
        val changes = result.getJSONArray("messages").getJSONObject(0).getJSONObject("tools").getJSONObject("changes")
        assertEquals(listOf(2, 6, 3), listOf(changes["files"], changes["added"], changes["removed"]))
        val (b, a) = changes.getJSONArray("items").objects()
        assertEquals(listOf("b.ts", "+só esta", false), listOf(b["path"], b["patch"], b["more"]))
        assertEquals(listOf("src/a.ts", 4, true), listOf(a["path"], a["added"], a["more"]))
        assertTrue(a.text("patch"), a.text("patch").startsWith("@@") && a.text("patch").lines().let { lines -> lines.size == 16 && lines.all { it.length <= 161 } })
        // Muitos arquivos grandes, na página maior, continuam cabendo na ponte.
        val many = JSONArray((1..40).flatMap { turn -> (1..12).map { edited(turn * 20 + it, "src/$turn/$it.ts", long) } + said(turn * 20 + 15, text = "é".repeat(900)) })
        assertTrue(Trim.detail(json("messages" to many), older = true).toString().toByteArray().size < 60_000)
        assertTrue(Trim.detail(json("messages" to many)).toString().toByteArray().size < 60_000)
    }

    @Test
    fun `mudanças grandes em letras largas não tiram a conversa da ponte e só os trechos mais antigos saem`() {
        val patch = "@@ -1,16 +1,16 @@\n" + (1..16).joinToString("\n") { "+// 変更の説明 $it " + "語".repeat(120) }
        val rows = (1..6).flatMap { turn -> (1..8).map { edited(turn * 20 + it, "src/$turn/arquivo$it.ts", patch) } + said(turn * 20 + 15, text = "説".repeat(3400)) }
        val result = Trim.detail(json("messages" to JSONArray(rows + edited(190, "src/fim.ts", patch)), "todos" to JSONArray((1..10).map { json("text" to "語".repeat(200), "state" to "pending") })))
        assertTrue("cabe na ponte: " + result.toString().toByteArray().size, result.toString().toByteArray().size < 85_000)
        val messages = result.getJSONArray("messages").objects()
        assertEquals("nenhuma mensagem sai por causa disso", 5, messages.size)
        fun items(tools: JSONObject) = tools.getJSONObject("changes").getJSONArray("items").objects()
        val oldest = items(messages.first().getJSONObject("tools"))
        assertTrue("os mais antigos ficam sem trecho, e avisam", oldest.all { it.text("patch").isEmpty() && it.getBoolean("more") })
        assertEquals("o arquivo e as linhas continuam lá", listOf("src/2/arquivo8.ts", 2, 1), oldest.first().let { listOf(it["path"], it["added"], it["removed"]) })
        assertTrue("o mais novo continua com o trecho", items(result.getJSONObject("tools")).single().text("patch").startsWith("@@"))
    }

    @Test
    fun `mensagem só com imagem aparece e texto longo avisa que foi cortado`() {
        val rows = list(said(1, "user", "", image("i1")), said(2, text = "a".repeat(4000)))
        val messages = Trim.detail(json("messages" to rows)).getJSONArray("messages").objects()
        assertEquals("i1" to 1, Picture.attached(messages[0].getJSONArray("images")).single().id to messages[0]["files"])
        assertEquals(true to Trim.TEXT + 1, messages[1]["truncated"] to messages[1].text("text").length)
    }

    @Test
    fun `o que o celular já recortou passa pelo relógio sem perder nada`() {
        val detail = Trim.detail(json("messages" to list(said(1), tool(2, "ls", "done", image("i1")), said(3, "user", "veja", image("i2")))))
        assertEquals(detail.toString(), Trim.detail(JSONObject(detail.toString())).toString())
        val card = Trim.card(json("card" to card("c1", "done"), "events" to list(json("seq" to 1, "text" to "oi", "images" to list(json("id" to "i1"))))))
        assertEquals(card.toString(), Trim.card(JSONObject(card.toString())).toString())
    }

    @Test
    fun `inventário leva estado, progresso, testes, card e capacidades`() {
        val session = row(
            "s1", "done", 9, "situationText" to "Pronto", "progress" to json("percent" to 100), "cardRef" to json("id" to "c1", "number" to 1, "title" to "x"),
            "tests" to json("state" to "failed", "failed" to 2, "summary" to "s".repeat(900), "command" to "bun test"), "stoppedBy" to "user", "segredo" to "não",
        )
        val source = json(
            "now" to 10, "sessions" to list(session), "agents" to list(json("id" to "claude", "models" to list(json("id" to "m")), "capabilities" to json("ready" to true))),
            "projects" to list(json("id" to "p", "name" to "P", "available" to false, "reason" to "sumiu")), "capabilities" to json("command" to json("ready" to true)),
        )
        val result = Trim.inventory(source)
        val kept = Session.of(result.getJSONArray("sessions").objects().single())!!
        assertEquals(Session.of(session)!!.copy(tests = null), kept.copy(tests = null))
        assertEquals("2 testes falharam" to 80, kept.tests!!.let { it.text to it.summary.length })
        assertFalse("segredo" in result.toString() || "models" in result.toString())
        assertEquals("sumiu" to true, Abilities.of(result).let { it.projects.single().ability.reason to it.command.ready })
    }

    @Test
    fun `quem espera ou trabalha vem antes das antigas`() {
        val old = (1..40).map { row("velha$it", "done", 1, "updated" to 1000 + it) }
        val rows = old + row("impedida", "blocked", 1, "updated" to 1) + row("rodando", "working", 1, "updated" to 2) + row("pergunta", "idle", 1, "updated" to 3)
        val ids = Trim.inventory(json("sessions" to JSONArray(rows), "pending" to list(question("q", "pergunta")))).getJSONArray("sessions").objects().map { it.text("id") }
        assertEquals(33, ids.size)
        assertEquals(setOf("impedida", "rodando", "pergunta"), ids.take(3).toSet())
        assertEquals("velha40", ids[3])
    }

    @Test
    fun `quadro cheio cabe na ponte e fica com o mais urgente`() {
        val cards = (1..300).map { card("c$it", if (it == 300) "permission" else "queued", 1, "excerpt" to "ação ".repeat(100), "acceptance" to list(json("text" to "x".repeat(900)))) }
        val result = Trim.board(json("cards" to JSONArray(cards), "controls" to json("paused" to false)))
        assertTrue(result.toString().toByteArray().size < 85_000)
        assertEquals("c300", result.getJSONArray("cards").getJSONObject(0)["id"])
        assertTrue(result.getJSONArray("cards").length() > 50)
    }

    @Test
    fun `card leva critérios, agentes, testes e os prints mais novos`() {
        val source = json(
            "card" to card("c1", "working", 1, "acceptance" to list(json("text" to "Entra", "done" to true)), "coder" to json("agent" to "codex"), "spec" to "Descrição", "now" to "Testando", "progress" to json("percent" to 60)),
            "events" to JSONArray((1..20).map { json("seq" to it, "kind" to if (it < 3) "evidence" else "comment", "text" to "e$it", "images" to if (it < 3) list(json("id" to "i$it")) else null) }),
        )
        val result = Trim.card(source)
        val card = Card.of(result.getJSONObject("card"))!!
        assertEquals(listOf(Criterion("Entra", true)) to "Codex", card.criteria to card.coder!!.text)
        assertEquals(listOf("Descrição", "Testando", 60), listOf(card.excerpt, card.now, card.progress!!.percent))
        assertEquals(12, result.getJSONArray("events").length())
        assertEquals(listOf("i1", "i2"), result.getJSONArray("evidence").objects().mapNotNull(Picture::of).map { it.id })
    }

    @Test
    fun `o custo, os testes da tentativa anterior e o limite do quadro chegam ao relógio`() {
        val source = card("c1", "working", 1, "costUsd" to 0.42, "tests" to json("state" to "failed", "previous" to true))
        val board = Trim.board(json("cards" to list(source), "limited" to true))
        assertTrue(board.getBoolean("limited"))
        for (row in listOf(board.getJSONArray("cards").getJSONObject(0), Trim.card(json("card" to source)).getJSONObject("card"))) {
            assertTrue(Card.of(row)!!.tests!!.previous)
        }
        assertEquals(0.42, Card.of(Trim.card(json("card" to source)).getJSONObject("card"))!!.cost!!, 0.0)
        assertEquals(null, Card.of(Trim.card(json("card" to source.put("costUsd", null as Any?))).getJSONObject("card"))!!.cost)
    }

    @Test
    fun `pedido longo cortado continua proibido de aprovar`() {
        val pending = permission("p1", "s1").put("detail", "a".repeat(5000))
        val cut = Trim.inventory(json("pending" to list(pending))).getJSONArray("pending").objects().single()
        assertTrue(Risk.reason(Pending.of(cut)!!) != null)
    }
}
