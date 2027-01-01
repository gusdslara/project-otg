package otg

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class AlertBookTest {
    private var now = 1_000_000L
    /** As máquinas que este aparelho conhece, pelo ID. */
    private val names = mutableMapOf("casa" to "Casa")
    private var book = AlertBook(names = names::get, clock = { now })

    private fun session(row: JSONObject, at: Long = row.optLong("situationAt")) = book.event(casa, json("type" to "session", "at" to at, "session" to row))

    private fun pending(row: JSONObject) = book.event(casa, json("type" to "pending", "pending" to row))

    private fun settled(id: String) = book.event(casa, json("type" to "pending.done", "id" to id))

    private fun boardCard(row: JSONObject) = book.boardEvent(json("type" to "card", "card" to row))

    private fun List<Change>.rang() = filterIsInstance<Change.Show>().filter { !it.quiet }.map { it.alert.tag }

    /** O único aviso mostrado: nenhum, ou mais de um, é a falha que o teste quer ver, não um acesso a lista vazia. */
    private fun List<Change>.alert() = filterIsInstance<Change.Show>().also { assertEquals("avisos mostrados", 1, it.size) }.single().alert

    private fun List<Change>.canceled() = filterIsInstance<Change.Cancel>().map { it.tag }

    private fun restart() {
        book = AlertBook(JSONObject(book.save().toString()), names = names::get, clock = { now })
    }

    @Test
    fun `cada fim de trabalho avisa no canal e com o estado certos`() {
        val expected = mapOf("done" to Channel.DONE, "error" to Channel.NEEDS, "blocked" to Channel.NEEDS, "interrupted" to Channel.RESULTS)
        for ((situation, channel) in expected) {
            assertEquals(emptyList<String>(), session(row("s-$situation", "working", 10)).rang())
            val alert = session(row("s-$situation", situation, 20, "situationText" to "Limite de uso até 14:30")).alert()
            assertEquals(channel, alert.channel)
            assertEquals("Casa · " + Situation.of(situation)!!.label, alert.title)
            assertEquals("Conversa s-$situation" to "Limite de uso até 14:30", alert.name to alert.body)
            assertEquals("otg://session/casa/s-$situation", alert.link)
            assertTrue(alert.reply)
        }
        assertEquals(2, book.counts.needs)
    }

    @Test
    fun `interrupção pedida pelo dono e sessão parada não avisam`() {
        session(row("s1", "working", 10))
        assertEquals(emptyList<String>(), session(row("s1", "interrupted", 20, "stoppedBy" to "user")).rang())
        session(row("s1", "working", 30))
        assertEquals(emptyList<String>(), session(row("s1", "idle", 40)).rang())
        session(row("s1", "working", 50))
        assertEquals(listOf("s/casa/s1"), session(row("s1", "interrupted", 60, "stoppedBy" to "restart")).rang())
    }

    @Test
    fun `lote reenviado e reinício do app não tocam de novo`() {
        session(row("s1", "working", 10))
        val end = row("s1", "error", 20)
        assertEquals(1, session(end).rang().size)
        pending(question("q1", "s2"))
        assertEquals(emptyList<String>(), session(end).rang() + pending(question("q1", "s2")).rang())
        restart()
        assertEquals(emptyList<String>(), session(end).rang() + pending(question("q1", "s2")).rang())
        assertEquals(emptyList<String>(), book.inventory(casa, snapshot(30, listOf(end, row("s2", "question", 25)), listOf(question("q1", "s2")))).rang())
        assertEquals(2, book.counts.needs)
        // Falhar outra vez é outra ocorrência.
        assertEquals(1, session(row("s1", "error", 40)).rang().size)
    }

    @Test
    fun `primeira leitura mostra o que espera resposta e ignora o histórico`() {
        val rows = listOf(row("velha", "error", 5), row("feita", "done", 6), row("s1", "permission", 7), row("terminal", "question", 8, "external" to true))
        val changes = book.inventory(casa, snapshot(100, rows, listOf(permission("p1", "s1"))))
        assertEquals(setOf("p/casa/p1", "s/casa/terminal"), changes.rang().toSet())
    }

    @Test
    fun `sessão que terminou sem ter sido vista rodando avisa uma vez`() {
        book.inventory(casa, snapshot(100))
        assertEquals(listOf("s/casa/s1"), book.inventory(casa, snapshot(200, listOf(row("s1", "done", 150)))).rang())
        assertEquals(emptyList<String>(), book.inventory(casa, snapshot(300, listOf(row("s1", "done", 150)))).rang())
        assertEquals(listOf("s/casa/s2"), session(row("s2", "done", 350)).rang())
    }

    @Test
    fun `sessão do terminal que espera avisa uma vez, conta e some quando volta a trabalhar`() {
        session(row("t1", "working", 10, "external" to true))
        val alert = session(row("t1", "question", 20, "external" to true, "situationText" to "Pergunta: qual banco?")).alert()
        assertEquals("Casa · Tem pergunta" to Channel.NEEDS, alert.title to alert.channel)
        assertFalse(alert.reply)
        assertEquals(emptyList<String>(), session(row("t1", "question", 20, "external" to true)).rang())
        assertEquals(1, book.counts.needs)
        assertTrue("s/casa/t1" in session(row("t1", "working", 30, "external" to true)).canceled())
        assertEquals(0, book.counts.needs)
    }

    @Test
    fun `pergunta com pendência avisa só pela pendência, com ou sem ordem`() {
        assertEquals(emptyList<String>(), session(row("s1", "question", 10)).rang())
        val alert = pending(question("q1", "s1", "Postgres", "SQLite")).alert()
        assertEquals("p/casa/q1" to "Conversa s1", alert.tag to alert.name)
        assertEquals(emptyList<String>(), session(row("t1", "question", 11, "external" to true, "hook" to true)).rang())
        session(row("t2", "permission", 12, "external" to true))
        val changes = pending(permission("p2", "t2"))
        assertTrue("s/casa/t2" in changes.canceled())
        assertEquals(listOf("p/casa/p2"), changes.rang())
        // t1 ainda não avisou (o pedido chega em seguida), mas já conta: é o que a tela e o console web mostram.
        assertEquals(3, book.counts.needs)
        pending(question("q3", "t1"))
        assertEquals("o pedido não conta de novo", 3, book.counts.needs)
    }

    @Test
    fun `pedido que chega antes da conversa ganha o nome dela sem tocar de novo`() {
        val first = pending(question("q1", "s1", "Postgres", "SQLite")).alert()
        assertEquals("", first.name)
        val change = session(row("s1", "question", 10)).filterIsInstance<Change.Show>().single()
        assertEquals(Triple("Conversa s1", first.key, true), Triple(change.alert.name, change.alert.key, change.quiet))
        assertEquals(emptyList<Change.Show>(), session(row("s1", "question", 10)).filterIsInstance<Change.Show>())
        // O que o dono dispensou não volta para a bandeja.
        val other = pending(question("q2", "s2")).alert()
        book.hush(other)
        assertEquals(emptyList<Change.Show>(), session(row("s2", "question", 20)).filterIsInstance<Change.Show>())
    }

    @Test
    fun `pendência resolvida em outro lugar some`() {
        pending(question("q1", "s1"))
        assertEquals(listOf("p/casa/q1"), settled("q1").canceled())
        pending(question("q2", "s1"))
        assertEquals(listOf("p/casa/q2"), book.inventory(casa, snapshot(100)).canceled())
        assertEquals(0, book.counts.needs)
    }

    @Test
    fun `card avisa na mudança, uma vez por ocorrência`() {
        boardCard(card("c1", "working", 1))
        for ((index, situation) in listOf("question", "blocked", "error", "publish", "review", "done", "delivered").withIndex()) {
            val row = card("c1", situation, 10L + index, "situationText" to "motivo")
            val alert = boardCard(row).alert()
            assertEquals("Casa · " + Situation.of(situation)!!.label, alert.title)
            assertEquals("OTG · #5 Tela de login" to "otg://card/c1", alert.name to alert.link)
            assertEquals(situation == "question", alert.reply)
            assertEquals(emptyList<String>(), boardCard(row).rang())
            restart()
            assertEquals(emptyList<String>(), book.board(json("cards" to list(row))).rang())
        }
        assertEquals(1, boardCard(card("c1", "error", 90)).rang().size)
        assertEquals(1, boardCard(card("c1", "error", 91)).rang().size)
    }

    @Test
    fun `o aviso de card diz a máquina, mesmo a que este aparelho não conhece pelo nome`() {
        fun title(host: String?) = card("c-$host", "question", 5).put("project", json("name" to "Loja", "host" to host)).let { boardCard(it).alert() }.let { it.title to it.name }
        assertEquals("Casa · Tem pergunta" to "Loja · #5 Tela de login", title("casa"))
        assertEquals("sem nome, o ID que o quadro dá", "vps-dev · Tem pergunta", title("vps-dev").first)
        assertEquals("sem máquina, de onde ele vem", "Kanban · Tem pergunta", title(null).first)
    }

    @Test
    fun `evento e estado que este app não conhece passam sem aviso e sem derrubar`() {
        assertEquals(emptyList<Change>(), book.event(casa, json("type" to "machine.metrics", "at" to 9, "novo" to json("a" to 1))))
        assertEquals(emptyList<Change>(), book.boardEvent(json("type" to "roadmap", "items" to list())))
        assertEquals(emptyList<String>(), session(row("s9", "sonhando", 10, "campo" to list(json("x" to true)))).rang())
        assertEquals(emptyList<String>(), boardCard(card("c9", "sonhando", 10, "campo" to 1)).rang())
        assertEquals("um campo a mais não muda o aviso", "Casa · Tem pergunta", pending(question("q9", "s9").put("campo", json("y" to 2))).alert().title)
    }

    @Test
    fun `card interrompido só avisa quando não foi o dono`() {
        boardCard(card("c1", "working", 1))
        assertEquals(emptyList<String>(), boardCard(card("c1", "interrupted", 2, "stoppedBy" to "user", "situationText" to "Pausado por você.")).rang())
        boardCard(card("c1", "working", 3))
        assertEquals(Channel.RESULTS, boardCard(card("c1", "interrupted", 4, "stoppedBy" to "other", "situationText" to "O serviço reiniciou")).alert().channel)
    }

    @Test
    fun `primeiro quadro mostra o que espera o dono e só conta as falhas antigas`() {
        val changes = book.board(json("cards" to list(card("c1", "review"), card("c2", "error"), card("c3", "delivered"), card("c4", "working"))))
        assertEquals(listOf("c/c1"), changes.rang())
        assertEquals(2, book.counts.needs)
    }

    @Test
    fun `motivo que muda no mesmo estado atualiza o aviso calado`() {
        val first = boardCard(card("c1", "blocked", 1, "situationText" to "um")).alert()
        val change = boardCard(card("c1", "blocked", 1, "situationText" to "dois")).single() as Change.Show
        assertTrue(change.quiet)
        assertEquals("dois" to first.key, change.alert.body to change.alert.key)
    }

    @Test
    fun `card parado pela pendência avisa uma vez e volta se continuar parado`() {
        val bound = "session" to json("id" to "s1", "host" to "casa")
        boardCard(card("c1", "blocked", 1, bound))
        assertEquals(listOf("c/c1"), pending(question("q1", "s1")).canceled())
        assertEquals(1, book.counts.needs)
        settled("q1")
        assertEquals("ainda conta: o card segue parado", 1, book.counts.needs)
        assertEquals(emptyList<Change>(), book.overdue())
        restart()
        now += AlertBook.GRACE
        assertEquals(listOf("c/c1"), book.overdue().rang())
        assertEquals(emptyList<Change>(), book.overdue())
    }

    @Test
    fun `card que voltou a andar depois da resposta não avisa`() {
        val bound = "session" to json("id" to "s1", "host" to "casa")
        boardCard(card("c1", "question", 1, bound))
        pending(question("q1", "s1"))
        settled("q1")
        boardCard(card("c1", "working", 2, bound))
        now += AlertBook.GRACE * 2
        assertEquals(emptyList<Change>(), book.overdue())
    }

    @Test
    fun `card respondido que não anda avisa de novo com outra chave`() {
        val alert = boardCard(card("c1", "question", 1)).alert()
        book.answered(alert)
        assertEquals(emptyList<Alert>(), book.standing())
        now += AlertBook.GRACE
        assertNotEquals(alert.key, book.overdue().alert().key)
    }

    @Test
    fun `pedido da sessão do card espera pelos botões e só avisa pelo card se eles não vierem`() {
        book.inventory(casa, snapshot(1))
        val bound = "session" to json("id" to "s1", "host" to "casa")
        assertEquals(emptyList<String>(), boardCard(card("c1", "permission", 2, bound, "hold" to "pending")).rang())
        assertEquals(listOf("p/casa/p1"), pending(permission("p1", "s1")).rang())
        now += AlertBook.GRACE
        assertEquals(emptyList<Change>(), book.overdue())
        boardCard(card("c2", "permission", 3, "session" to json("id" to "s2", "host" to "casa"), "hold" to "pending"))
        now += AlertBook.GRACE
        assertEquals(listOf("c/c2"), book.overdue().rang())
    }

    @Test
    fun `sessão com card avisa pelo card e abre a conversa`() {
        val bound = arrayOf<Pair<String, Any?>>("origin" to "session", "session" to json("id" to "s1", "host" to "casa"))
        val ref = "cardRef" to json("id" to "c1", "number" to 5, "title" to "Tela de login")
        boardCard(card("c1", "working", 1, *bound))
        session(row("s1", "working", 10, ref))
        assertEquals(emptyList<String>(), session(row("s1", "done", 20, ref)).rang())
        val alert = boardCard(card("c1", "done", 20, *bound)).alert()
        assertEquals("otg://session/casa/s1" to true, alert.link to alert.reply)
        assertEquals("concluir foi o próprio dono", emptyList<String>(), boardCard(card("c1", "delivered", 30, *bound)).rang())
    }

    @Test
    fun `card que chega depois do aviso da sessão troca o aviso sem tocar`() {
        session(row("s1", "working", 10))
        assertEquals(listOf("s/casa/s1"), session(row("s1", "error", 20)).rang())
        val changes = boardCard(card("c1", "error", 21, "origin" to "session", "session" to json("id" to "s1", "host" to "casa")))
        assertEquals(emptyList<String>(), changes.rang())
        assertEquals(listOf("s/casa/s1"), changes.canceled())
        assertEquals("c/c1", changes.alert().tag)
        assertEquals(1, book.counts.needs)
    }

    @Test
    fun `sessão do motor nunca avisa por conta própria`() {
        session(row("s1", "working", 10, "card" to "c9"))
        assertEquals(emptyList<String>(), session(row("s1", "error", 20, "card" to "c9")).rang())
    }

    @Test
    fun `card arquivado ou apagado leva o aviso junto`() {
        boardCard(card("c1", "error", 1))
        assertEquals(listOf("c/c1"), boardCard(card("c1", "error", 1, "archivedAt" to 5)).canceled())
        boardCard(card("c2", "error", 1))
        assertEquals(listOf("c/c2"), book.board(json("cards" to list())).canceled())
        assertEquals(0, book.counts.needs)
    }

    @Test
    fun `andamento ao vivo muda a porcentagem sem avisar`() {
        boardCard(card("c1", "working", 1, "progress" to json("percent" to 20, "done" to 1, "total" to 4, "label" to "Tela")))
        val live = json("type" to "card.live", "card" to "c1", "percent" to 62, "progress" to json("percent" to 62, "done" to 3, "total" to 4), "now" to "Rodando bun test", "situation" to "question")
        assertEquals(emptyList<Change>(), book.boardEvent(live))
        val active = book.counts.active!!
        assertEquals(listOf(62, "Rodando bun test", "#5 Tela de login"), listOf(active.percent, active.text, active.title))
        assertEquals(emptyList<Change>(), book.boardEvent(json("type" to "card.live", "card" to "outro", "percent" to 1)))
    }

    @Test
    fun `PC fora do ar avisa uma vez depois de 5 minutos e some na volta`() {
        book.away(casa, 0)
        now += AlertBook.AWAY
        assertEquals("nunca respondeu a este aparelho", emptyList<Change>(), book.overdue())
        book.inventory(casa, snapshot(100, listOf(row("s1", "working", 90))))
        book.away(casa, 0)
        now += AlertBook.AWAY - 1
        book.away(casa, 0)
        assertEquals(emptyList<Change>(), book.overdue())
        restart()
        now += 1
        val alert = book.overdue().alert()
        assertEquals(listOf("Casa · Sem conexão", Channel.QUIET, Situation.OFFLINE), listOf(alert.title, alert.channel, alert.situation))
        assertEquals("o que rodava lá não conta mais", 0, book.counts.running)
        restart()
        now += AlertBook.AWAY
        assertEquals(emptyList<Change>(), book.overdue())
        assertEquals(listOf("h/casa"), book.back(casa).canceled())
        assertEquals(1, book.counts.running)
        now += AlertBook.AWAY
        assertEquals(emptyList<Change>(), book.overdue())
    }

    @Test
    fun `o tempo fora do ar conta desde quando o servidor diz`() {
        book.inventory(casa, snapshot(100))
        book.away(casa, now - AlertBook.AWAY)
        assertEquals(1, book.overdue().rang().size)
    }

    @Test
    fun `credencial recusada avisa uma vez e some quando o acesso volta`() {
        assertEquals("Acesso a Casa recusado", book.refused(casa).alert().title)
        assertEquals(emptyList<Change>(), book.refused(casa))
        assertTrue(book.refused("casa"))
        assertEquals(setOf("casa"), book.refusals)
        assertEquals(listOf("x/casa"), book.back(casa).canceled())
        assertFalse(book.refused("casa"))
    }

    @Test
    fun `sessão da senha vencida diz para entrar de novo`() {
        val alert = book.refused(Machine("casa", "Casa", "https://a.test", token = "t", account = true)).alert()
        assertEquals("Sessão expirada" to "Entre de novo: os avisos pararam.", alert.title to alert.body)
        assertEquals("otg://login", alert.link)
    }

    @Test
    fun `a conversa de um card usa o percentual dele e as tarefas ficam por escrito`() {
        session(row("s1", "working", 10, "card" to "c1", "progress" to json("percent" to 63, "done" to 5, "total" to 8)))
        assertEquals("sem o card ainda, nenhum número errado", null, book.counts.active!!.percent)
        boardCard(card("c1", "working", 9, "session" to json("id" to "s1", "host" to "casa"), "progress" to json("percent" to 40)))
        assertEquals(40 to "5 de 8 tarefas", book.counts.active!!.let { it.percent to it.tasks })
        assertEquals(book.counts.active, Brief.load(JSONObject(book.counts.active!!.save().toString())))
    }

    @Test
    fun `o mais urgente e o que anda vão para o relógio`() {
        session(row("s1", "working", 10, "progress" to json("percent" to 40, "done" to 2, "total" to 5, "label" to "Testes"), "situationText" to "Executando bun test"))
        assertEquals(Brief(Situation.WORKING, "Conversa s1", "Executando bun test", 40, "otg://session/casa/s1"), book.counts.active)
        boardCard(card("c1", "review", 1))
        pending(permission("p1", "s2"))
        assertEquals(Situation.PERMISSION to "otg://session/casa/s2", book.counts.urgent!!.let { it.situation to it.link })
        assertEquals("2 esperam, 1 rodando", book.counts.text)
    }

    @Test
    fun `só a porcentagem mudando é quase igual`() {
        val brief = Brief(Situation.WORKING, "Card", "um", 10, "x")
        assertTrue(Counts(1, 1, null, brief).alike(Counts(1, 1, null, brief.copy(percent = 20, text = "dois"))))
        assertFalse(Counts(1, 1, null, brief).alike(Counts(2, 1, null, brief)))
        assertFalse(Counts(1, 1, null, brief).alike(Counts(1, 1, null, brief.copy(link = "y"))))
    }

    @Test
    fun `o que é gravado não leva o detalhe do pedido`() {
        pending(permission("p1", "s1").put("detail", "SENHA=123"))
        assertFalse("SENHA" in book.save().toString())
    }

    @Test
    fun `impedida sem card conta desde a primeira leitura, sai com o PC desligado e envelhece`() {
        now = 500 * 3_600_000L
        val rows = listOf(row("s1", "blocked", now - 1000), row("velha", "error", now - Tally.WINDOW - 1), row("s2", "working", now))
        assertEquals("o histórico não toca", emptyList<String>(), book.inventory(casa, snapshot(now, rows)).rang())
        assertEquals(Triple(1, 1, "Conversa s1"), book.counts.let { Triple(it.needs, it.running, it.urgent?.title) })
        restart()
        assertEquals(1 to 1, book.counts.let { it.needs to it.running })
        // O card que nasce da conversa conta no lugar dela, não junto.
        boardCard(card("c1", "blocked", now, "session" to json("id" to "s1", "host" to "casa")))
        assertEquals(1, book.counts.needs)
        book.away(casa, now)
        assertEquals("da máquina desligada sobra só o card, que o servidor conhece", 1 to 0, book.counts.let { it.needs to it.running })
        book.back(casa)
        assertEquals(1 to 1, book.counts.let { it.needs to it.running })
        book.refused(casa)
        assertEquals(0, book.counts.running)
    }

    private fun low(free: String, mount: String = "/") = json(
        "id" to "space:$mount", "level" to "danger", "value" to free,
        "what" to json("text" to "Pouco espaço no disco {{mount}}: {{value}} livres.", "params" to json("mount" to mount, "value" to free)),
    )

    private fun alerts(vararg rows: JSONObject) = book.event(casa, json("type" to "machine.alerts", "alerts" to org.json.JSONArray(rows.toList())))

    @Test
    fun `pouco espaço toca uma vez, muda calado e sai quando o espaço volta`() {
        assertEquals("os outros avisos da máquina ficam na tela", emptyList<Change>(), alerts(json("id" to "ram", "level" to "danger", "what" to json("text" to "RAM em 95%."))))
        val alert = alerts(low("9,5 GB")).also { assertEquals(listOf("d/casa"), it.rang()) }.alert()
        assertEquals(listOf("Casa · Pouco espaço", "Pouco espaço no disco /: 9,5 GB livres.", "otg://alerts/casa"), listOf(alert.title, alert.body, alert.link))
        assertEquals(Channel.NEEDS, alert.channel)
        restart()
        assertEquals("a mesma medida não muda nada", emptyList<Change>(), alerts(low("9,5 GB")))
        val less = alerts(low("3,0 GB"), low("8,0 GB", "/dados"))
        assertEquals(emptyList<String>(), less.rang())
        assertEquals("Pouco espaço no disco /: 3,0 GB livres.\nPouco espaço no disco /dados: 8,0 GB livres.", less.alert().body)
        assertEquals(listOf("d/casa"), book.standing().map { it.tag })
        assertEquals(listOf("d/casa"), alerts().canceled())
        assertEquals(emptyList<Alert>(), book.standing())
        assertEquals("de novo sem espaço é outra ocorrência", listOf("d/casa"), alerts(low("9,0 GB")).rang())
        assertEquals(listOf("d/casa"), book.forget("casa").canceled())
    }

    @Test
    fun `pouco espaço dispensado não volta enquanto durar`() {
        book.hush(alerts(low("9,5 GB")).alert())
        assertEquals(emptyList<Change>(), alerts(low("9,0 GB")))
        restart()
        assertEquals(emptyList<Change>(), alerts(low("8,0 GB")))
        alerts()
        assertEquals(listOf("d/casa"), alerts(low("9,0 GB")).rang())
    }

    @Test
    fun `a leitura da máquina também avisa do espaço, e a de uma máquina antiga não o dá por resolvido`() {
        fun read(vararg rows: JSONObject) = book.inventory(casa, snapshot(now).put("alerts", org.json.JSONArray(rows.toList())))
        assertEquals(listOf("d/casa"), read(low("9,5 GB")).rang())
        assertEquals(emptyList<Change>(), book.inventory(casa, snapshot(now)))
        assertEquals(listOf("d/casa"), read().canceled())
    }

    @Test
    @org.robolectric.annotation.Config(qualifiers = "en")
    fun `em inglês, o aviso de espaço vem em inglês`() {
        val alert = alerts(low("9,5 GB")).alert()
        assertEquals("Casa · Low disk space", alert.title)
        assertFalse(alert.body, "livres" in alert.body)
    }

    @Test
    fun `toda rota que o app abre existe no console`() {
        val source = java.io.File("../webapp/src/app.tsx").readText()
        val routes = Regex("path: '([^']+)'").findAll(source).map { it.groupValues[1] }.filter { it != "*" }.toList()
        assertTrue(routes.toString(), "kanban/:card?" in routes)
        fun known(hash: String): Boolean {
            val parts = hash.removePrefix("#/").substringBefore("?").split("/").filter { it.isNotEmpty() }
            if (parts.isEmpty()) return true
            return routes.any { route ->
                val names = route.split("/")
                parts.size <= names.size && names.withIndex().all { (at, name) -> if (at < parts.size) name.startsWith(":") || name == parts[at] else name.endsWith("?") }
            }
        }
        val hosts = mapOf("session" to listOf("casa", "s1"), "card" to listOf("c1"), "alerts" to listOf("casa"), "kanban" to emptyList(), "home" to emptyList(), "new" to emptyList(), "sessions" to emptyList())
        for ((host, path) in hosts) {
            val hash = Links.hash("otg", host, path)!!
            assertTrue("$host abre $hash, que não é uma rota do console", known(hash))
        }
        assertFalse(known("#/inexistente"))
        // O endereço da conversa é o final: um desvio montaria a tela de novo.
        assertTrue("s/:pc/:id" in routes)
    }

    @Test
    fun `endereços internos viram rotas do console`() {
        assertEquals("#/s/casa/s1", Links.hash("otg", "session", listOf("casa", "s1")))
        assertEquals("#/s/casa/s1", Links.hash("otg-session", "open", listOf("casa", "s1")))
        assertEquals("#/kanban/c1", Links.hash("otg", "card", listOf("c1")))
        assertEquals("#/?lado=avisos:casa", Links.hash("otg", "alerts", listOf("casa")))
        assertEquals(null, Links.hash("otg", "card", listOf("../x")))
        assertEquals(null, Links.hash("https", "card", listOf("c1")))
    }

    @Test
    fun `em inglês, o aviso da conversa e o do card dizem o motivo em inglês`() {
        RuntimeEnvironment.setQualifiers("en")
        session(row("s1", "working", 10))
        assertEquals("Couldn't read this conversation on the machine.", session(row("s1", "error", 20, "situationText" to "Não foi possível ler esta conversa na máquina.")).alert().body)
        assertEquals("3 of 12 tests failed.", boardCard(card("c1", "blocked", 1, "situationText" to "3 de 12 testes falharam.")).alert().body)
        assertEquals("3 of 12 tests failed.", book.counts.urgent?.text)
    }
}
