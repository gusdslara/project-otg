package otg

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class OverviewTest {
    private fun talk(row: JSONObject, project: String = "Project OTG") = Talk(casa, Session.of(row)!!, project)

    private fun ask(pending: JSONObject, session: JSONObject) = Ask(casa, Pending.of(pending)!!, Session.of(session))

    private val abilities = Abilities.of(
        json(
            "agents" to list(json("id" to "claude", "name" to "Claude Code", "available" to true), json("id" to "codex", "name" to "Codex", "available" to true), json("id" to "agy", "name" to "Antigravity", "available" to false)),
            "projects" to list(json("id" to "otg", "name" to "Project OTG", "available" to true), json("id" to "loja", "name" to "Loja", "available" to true), json("id" to "velho", "name" to "Arquivo", "available" to false, "reason" to "Pasta não encontrada")),
            "capabilities" to json("command" to json("ready" to false, "reason" to "Falta a chave do interpretador")),
        ),
    )

    @Test
    fun `o que espera o dono conta uma vez só e vem do mais urgente para o menos`() {
        val asked = row("s1", "question", 5)
        val state = WearState(
            machines = listOf(casa), asks = listOf(ask(question("p1", "s1", "Sim", "Não"), asked)),
            sessions = listOf(talk(asked), talk(row("s3", "blocked", 9)), talk(row("s4", "working", 9)), talk(row("s5", "error", 4, "card" to "c2"))),
            cards = listOf(
                Card.of(card("c1", "question", 5, "session" to json("id" to "s1", "host" to "casa")))!!,
                Card.of(card("c2", "error", 4, "number" to 9, "session" to json("id" to "s5", "host" to "casa")))!!,
            ),
        )
        val needs = Overview.needs(state, now = 10)
        // s1 aparece pelo pedido aberto (não pelo card nem pela conversa); s5 pelo card; s3, sem card, pela conversa.
        assertEquals(listOf("Asked", "Held", "Stuck"), needs.map { it::class.simpleName.orEmpty() }.sorted())
        assertEquals(needs.map { it.situation.rank }.sorted(), needs.map { it.situation.rank })
        val counts = Overview.counts(state, now = 10)
        assertEquals(3 to 1, counts.needs to counts.running)
        assertEquals(needs.first().brief, counts.urgent)
        assertEquals("Conversa s4", counts.active?.title)
    }

    @Test
    fun `a tela e os avisos fazem a mesma conta, com e sem card, com PC desligado e com histórico`() {
        val now = System.currentTimeMillis()
        val longe = Machine("longe", "Longe", "https://exemplo.test", token = "t")
        val here = listOf(
            row("s1", "question", now), row("s2", "blocked", now - 1), row("s3", "working", now, "updated" to now, "progress" to json("percent" to 63, "done" to 5, "total" to 8)), row("s4", "error", now - Tally.WINDOW - 5), row("s5", "error", now - 9, "card" to "c2"),
            row("t1", "question", now - 3, "external" to true), row("s6", "working", now, "updated" to now - 5), row("s7", "done", now),
        )
        val far = listOf(row("l1", "working", now, "updated" to now + 9), row("l2", "blocked", now))
        val cards = listOf(
            card("c1", "working", now, "session" to json("id" to "s3", "host" to "casa")), card("c2", "error", now - 9, "session" to json("id" to "s5", "host" to "casa")), card("c3", "review", now - 2), card("c4", "working", now - 8),
        )
        val book = AlertBook()
        book.inventory(casa, snapshot(now, here, listOf(question("p1", "s1", "Sim", "Não"))))
        book.inventory(longe, snapshot(now, far))
        book.board(json("cards" to org.json.JSONArray(cards)))
        val state = WearState(
            machines = listOf(casa, longe), asks = listOf(ask(question("p1", "s1", "Sim", "Não"), here[0])), cards = cards.map { Card.of(it)!! },
            sessions = here.map { talk(it) } + far.map { Talk(longe, Session.of(it)!!, "") },
        )
        // Pedido, impedida, terminal, impedida do outra máquina e os cards c2 e c3; andam c1 (com s3), c4, s6 e l1.
        assertEquals(6 to 4, Overview.counts(state).let { it.needs to it.running })
        assertEquals(Overview.counts(state), book.counts)
        assertEquals(Overview.needs(state).size, book.counts.needs)
        book.away(longe, now)
        val near = state.copy(sessions = state.sessions.filter { it.machine == casa })
        assertEquals(5 to 3, book.counts.let { it.needs to it.running })
        assertEquals(Overview.counts(near), book.counts)
    }

    @Test
    fun `o trabalho de um card e o da conversa dele aparecem como um só, com o andamento`() {
        val state = WearState(
            machines = listOf(casa), sessions = listOf(talk(row("s2", "working", 9, "updated" to 9))),
            cards = listOf(Card.of(card("c1", "working", 7, "session" to json("id" to "s2", "host" to "casa"), "progress" to json("percent" to 40, "done" to 2, "total" to 5)))!!),
        )
        val work = Overview.works(state).single()
        assertEquals("#5 Tela de login" to 40, work.title to work.percent)
        val busy = state.copy(sessions = listOf(talk(row("s2", "working", 9, "updated" to 9, "progress" to json("percent" to 63, "done" to 5, "total" to 8)))))
        assertEquals("o número é o do card; as tarefas vão por escrito", 40 to "5 de 8 tarefas", Overview.works(busy).single().let { it.percent to it.tasks })
        assertEquals(40 to "5 de 8 tarefas", Overview.counts(busy).active!!.let { it.percent to it.tasks })
        val counts = Overview.counts(state)
        assertEquals("um trabalho só na conta também", 1 to Links.card("c1"), counts.running to counts.active?.link)
    }

    @Test
    fun `a sessão nova sugere a pasta e o agente usados por último e nunca um desligado`() {
        val state = WearState(
            machines = listOf(casa), pcs = mapOf("casa" to abilities),
            sessions = listOf(talk(row("s1", "done", 1, "updated" to 10, "agent" to "agy", "project" to "velho")), talk(row("s2", "done", 1, "updated" to 5, "agent" to "codex", "project" to "loja"))),
        )
        assertEquals(Draft("casa", "loja", "codex"), Overview.session(state, Draft()))
        assertEquals("Uma escolha válida do dono fica", Draft("casa", "otg", "claude"), Overview.session(state, Draft("casa", "otg", "claude")))
        assertEquals("Falta a chave do interpretador", Overview.voiceOff(state))
        assertNull(Overview.voiceOff(state.copy(pcs = mapOf("casa" to Abilities.of(json())))))
    }

    @Test
    fun `a pasta usada por último vem primeiro na sessão nova, mesmo fora da ordem do nome`() {
        val state = WearState(machines = listOf(casa), pcs = mapOf("casa" to abilities), sessions = listOf(talk(row("s1", "done", 1, "updated" to 10, "project" to "otg")), talk(row("s2", "done", 1, "updated" to 5, "project" to "loja"))))
        assertEquals("otg", Overview.session(state, Draft()).project)
        assertEquals(listOf("otg", "loja", "velho"), Overview.folders(state).map { it.project.id })
    }

    @Test
    fun `o projeto em duas máquinas aparece uma vez, com o nome do repositório, na que responde e foi usada por último`() {
        fun about(vararg projects: JSONObject) = Abilities.of(Trim.inventory(json("projects" to list(*projects), "agents" to list(json("id" to "claude", "name" to "Claude Code", "available" to true)))))
        val vps = Machine("vps", "VPS", "https://exemplo.test", token = "t")
        val state = WearState(
            machines = listOf(casa, vps),
            pcs = mapOf(
                "casa" to about(json("id" to "a", "name" to "dev/ctrlb-projects", "repos" to JSONArray(listOf("dono/ctrlb-projects"))), json("id" to "dev", "name" to "dev", "repos" to JSONArray(listOf("dono/x")), "root" to true), json("id" to "n", "name" to "notas")),
                "vps" to about(json("id" to "b", "name" to "ctrlb-projects", "repos" to JSONArray(listOf("Dono/ctrlb-projects"))), json("id" to "m", "name" to "Notas")),
            ),
            sessions = listOf(Talk(vps, Session.of(row("s1", "done", 1, "updated" to 10, "project" to "b"))!!, "")),
        )
        assertEquals(listOf("ctrlb-projects" to "vps", "notas" to "casa", "dev" to "casa"), Overview.folders(state).map { it.project.name to it.machine.id })
        assertEquals("a máquina fora do ar dá lugar à outra", "casa", Overview.folders(state.copy(errors = mapOf("VPS" to "Sem conexão"))).first { it.project.name == "ctrlb-projects" }.machine.id)
        assertEquals("quem já escolheu a outra máquina fica nela", "casa" to "a", Overview.session(state, Draft("casa", "a")).let { it.pc to it.project })
        assertEquals("casa", Command.resolve(json("action" to "start", "project" to "ctrlb-projects", "machine" to "casa", "text" to "x"), state).let { (it as Destination.NewSession).draft.pc })
    }

    @Test
    fun `o quadro mostra o repositório uma vez, na máquina com a automação ligada`() {
        val state = WearState(repos = listOf(Repo("r1", "Project OTG", "casa", false, "dono/project-otg"), Repo("r2", "project-otg", "vps", true, "dono/project-otg"), Repo("r3", "solto", "casa", true)))
        assertEquals(listOf("project-otg" to "r2", "solto" to "r3"), Overview.repos(state).map { it.name to it.id })
    }

    @Test
    fun `o card novo sugere o projeto mexido por último, mesmo havendo projeto sem card`() {
        val state = WearState(
            repos = listOf(Repo("r-a", "Arquivo", "casa", true), Repo("r-otg", "OTG", "casa", true)),
            cards = listOf(Card.of(card("c1", "idle", 5))!!),
        )
        assertEquals("r-otg", Overview.card(state, Draft()).repo)
        assertEquals("r-a", Overview.card(state, Draft(repo = "r-a")).repo)
    }

    @Test
    fun `o comando por voz abre a tela certa já preenchida`() {
        val state = WearState(
            machines = listOf(casa), pcs = mapOf("casa" to abilities), repos = listOf(Repo("r-otg", "OTG", "casa", true)),
            sessions = listOf(talk(row("s2", "working", 9, "updated" to 9, "title" to "Fila de mensagens"))),
            cards = listOf(Card.of(card("c1", "idle", 5))!!),
        )
        assertEquals(Destination.NewSession(Draft("casa", "loja", "codex", text = "corrija o login")), Command.resolve(json("action" to "start", "project" to "loja", "agent" to "codex", "text" to "corrija o login"), state))
        assertEquals(Destination.NewCard(Draft(repo = "r-otg", text = "exportar em PDF")), Command.resolve(json("action" to "card_create", "project" to "otg", "text" to "exportar em PDF"), state))
        assertEquals(Destination.Conversation(casa, "s2", "rode o lint"), Command.resolve(json("action" to "message", "session" to "fila", "text" to "rode o lint"), state))
        assertEquals(Destination.OfCard("c1"), Command.resolve(json("action" to "card_start", "session" to "login"), state))
        assertEquals(Destination.Needs, Command.resolve(json("action" to "list_pending"), state))
        assertTrue(Command.resolve(json("action" to "unknown"), state) is Destination.Unknown)
    }

    @Test
    fun `quem interpreta é um PC que sabe, e recebe projetos, conversas e cards pelo nome`() {
        val other = casa.copy(id = "loja", name = "Loja")
        val able = Abilities.of(json("projects" to list(json("id" to "site", "name" to "Site")), "capabilities" to json("command" to json("ready" to true))))
        val state = WearState(
            machines = listOf(casa, other), pcs = mapOf("casa" to abilities, "loja" to able), repos = listOf(Repo("r-otg", "Project OTG", "casa", true)),
            sessions = listOf(talk(row("s1", "done", 1, "updated" to 1, "title" to "Antiga")), talk(row("s2", "working", 9, "updated" to 9, "title" to "Fila"))),
            cards = listOf(Card.of(card("c1", "idle", 5))!!),
        )
        assertEquals(other, Command.reader(state))
        assertEquals(casa, Command.reader(state.copy(errors = mapOf("Loja" to "fora do ar"))))
        val names = Command.names(state)
        assertEquals(setOf("Project OTG", "Loja", "Arquivo", "Site"), (0 until names.getJSONArray("projects").length()).map { names.getJSONArray("projects").getString(it) }.toSet())
        assertEquals(JSONArray(listOf("Fila", "Antiga")).toString(), names.getJSONArray("sessions").toString())
        assertEquals(state.cards.single().name, names.getJSONArray("cards").getString(0))
    }

    @Test
    fun `em inglês, o relógio diz em inglês por que a conversa e o card pararam e por que a pasta não abre`() {
        val server = FakeServer()
        val stopped = card("c1", "blocked", 9, "title" to "Search", "situationText" to "3 de 12 testes falharam.")
        val events = list(json("author" to "system", "kind" to "state", "text" to "A conversa continuou.", "at" to 1), json("author" to "user", "kind" to "comment", "text" to "A conversa continuou.", "at" to 2))
        Desk(server).apply {
            sessions = listOf(row("s1", "blocked", System.currentTimeMillis(), "title" to "Queue", "situationText" to "Não foi possível ler esta conversa na máquina."))
            cards = listOf(stopped)
            pages["c1"] = json("card" to stopped, "events" to events)
        }
        Stage(227, 1f, server, "en").use { stage ->
            assertTrue(stage.texts().toString(), stage.texts().any { "Couldn't read this conversation" in it })
            stage.link.value = Links.card("c1")
            stage.until("o card") { stage.model.state.value.card != null }
            assertTrue(stage.texts().toString(), "3 of 12 tests failed." in stage.texts())
            val read = (0..12).flatMap { stage.texts().also { stage.drag(90f) } }.toSet()
            assertTrue(read.toString(), read.none { "testes falharam" in it })
            // O que o OTG registrou se traduz; o que a pessoa escreveu, com as mesmas palavras, não.
            assertTrue(read.toString(), "The conversation went on." in read && "A conversa continuou." in read)
        }
        assertEquals("Couldn't read this conversation on the machine.", Ability.of(json("ready" to false, "reason" to "Não foi possível ler esta conversa na máquina.")).reason)
    }
}
