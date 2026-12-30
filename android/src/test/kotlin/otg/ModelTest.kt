package otg

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ModelTest {
    private fun of(vararg more: Pair<String, Any?>) = Card.of(card("c1", "working", 1, *more))!!

    private fun labels(vararg more: Pair<String, Any?>) = of(*more).actions.map { it.label }

    @Test
    fun `sessão traz estado, progresso, testes e card`() {
        val session = Session.of(
            row(
                "s1", "blocked", 50, "situationText" to "Limite de uso até 14:30", "progress" to json("percent" to 40, "done" to 2, "total" to 5, "label" to "Tela"),
                "tests" to json("state" to "failed", "total" to 130, "failed" to 2, "failures" to org.json.JSONArray(listOf("a", "b")), "source" to "agent"),
                "cardRef" to json("id" to "c1", "number" to 7, "title" to "Login"),
            ),
        )!!
        assertEquals(listOf(Situation.BLOCKED, "Limite de uso até 14:30", 50L), listOf(session.situation, session.headline, session.situationAt))
        assertEquals(Progress(40, 2, 5, "Tela"), session.progress)
        assertEquals("2 de 130 falharam" to listOf("a", "b"), session.tests!!.let { it.text to it.failures })
        assertFalse(session.tests.official)
        assertEquals(CardRef("c1", 7, "Login"), session.cardRef)
        assertFalse(session.active)
    }

    @Test
    fun `concluída só depois da conferência, como no Kanban`() {
        fun of(state: String, dismissed: Boolean = false) =
            Session.of(row("s1", "done", 50, "situationText" to "Pronto.", "check" to json("state" to state, "items" to org.json.JSONArray(listOf("Falta o push."))), "dismissed" to dismissed))!!
        assertEquals(listOf(Situation.WORKING, Situation.DONE), listOf("checking", "complete").map { of(it).situation })
        assertEquals(listOf(Situation.BLOCKED to "Falta o push.", Situation.BLOCKED to "Falta o push."), listOf("pending", "unsure").map { of(it).situation to of(it).headline })
        assertEquals("a pessoa disse que já terminou", Situation.DONE to "Pronto.", of("pending", dismissed = true).let { it.situation to it.headline })
        val kept = Trim.inventory(json("sessions" to org.json.JSONArray(listOf(json("id" to "s1", "situation" to "done", "check" to json("state" to "pending"))))))
        assertEquals("o relógio recebe a conferência pelo celular", "pending", kept.getJSONArray("sessions").getJSONObject(0).getJSONObject("check").getString("state"))
    }

    @Test
    fun `card que parou espera o dono, fora do que está em andamento`() {
        fun of(situation: String, column: String = "coding") = Card.of(card("c1", situation, 1, "column" to column))!!.stopped
        assertEquals(listOf(true, true, true, false, false), listOf("blocked", "interrupted", "paused", "working", "queued").map { of(it) })
        assertFalse(of("interrupted", "delivered"))
    }

    @Test
    fun `PC antigo sem estado único continua sendo lido`() {
        fun old(vararg more: Pair<String, Any?>) = Session.of(json("id" to "s1", *more))!!.situation
        assertEquals(Situation.WORKING, old("state" to "running"))
        assertEquals(Situation.QUESTION, old("state" to "waiting_input"))
        assertEquals(Situation.DONE, old("state" to "completed"))
        assertEquals(Situation.ERROR, old("status" to "erro"))
        assertEquals(Situation.INTERRUPTED, old("status" to "interrompida"))
        assertEquals(Situation.WORKING, old("live" to "busy"))
        assertEquals("estado que este app ainda não conhece", Situation.WORKING, old("situation" to "futuro", "state" to "running"))
    }

    @Test
    fun `progresso sem lista de tarefas fica desconhecido, nunca zero`() {
        assertNull(Progress.of(json("percent" to null, "done" to 0, "total" to 0, "label" to ""))!!.percent)
        assertNull(Progress.of(null))
        assertEquals(100, Progress.of(json("percent" to 140))!!.percent)
    }

    @Test
    fun `testes viram uma frase curta`() {
        fun text(vararg more: Pair<String, Any?>) = Tests.of(json(*more))?.text
        assertEquals("128 testes passaram", text("state" to "passed", "total" to 128, "passed" to 128))
        assertEquals("1 teste passou", text("state" to "passed", "passed" to 1))
        assertEquals("1 de 9 falhou", text("state" to "failed", "total" to 9, "failed" to 1))
        assertEquals("3 testes falharam", text("state" to "failed", "failed" to 3))
        assertEquals("Testes falharam", text("state" to "failed"))
        assertEquals("Testes rodando", text("state" to "running", "total" to 9))
        assertNull(text("state" to "outro"))
        assertNull(Tests.of(null))
    }

    @Test
    fun `testes da tentativa anterior dizem de quando são e perdem a cor`() {
        val tests = Tests.of(json("state" to "failed", "total" to 9, "failed" to 1, "previous" to true))!!
        assertEquals("Tentativa anterior: 1 de 9 falhou" to Tone.MUTED, tests.text to tests.tone)
        assertEquals("Tentativa anterior: testes passaram", Tests.of(json("state" to "passed", "previous" to true))!!.text)
        assertEquals(TestState.FAILED.tone, Tests.of(json("state" to "failed"))!!.tone)
    }

    @Test
    fun `custo que a IA não informa não vira zero`() {
        assertEquals("não informado", of("costUsd" to null).price)
        assertEquals("não informado", of().price)
        assertEquals("US$ 0,42", of("costUsd" to 0.42).price)
        assertEquals("US$ 0,00", of("costUsd" to 0).price)
    }

    @Test
    fun `card traz agentes, critérios e o que a IA faz agora`() {
        val card = of(
            "now" to "Rodando bun test", "coder" to json("agent" to "claude", "model" to "opus", "effort" to "high"), "reviewer" to json("agent" to "antigravity"),
            "acceptance" to list(json("text" to "Entra com senha", "done" to true)), "tests" to json("state" to "passed", "source" to "engine"),
        )
        assertEquals("Claude Code · opus · high" to "Antigravity", card.coder!!.text to card.reviewer!!.text)
        assertEquals(listOf(Criterion("Entra com senha", true)), card.criteria)
        assertEquals("Rodando bun test", card.headline)
        assertTrue(card.tests!!.official)
    }

    @Test
    fun `cada etapa do card oferece só o que o servidor aceita`() {
        val session = "session" to json("id" to "s1", "host" to "casa")
        assertEquals(listOf("Mover para A fazer", "Arquivar"), labels("column" to "ideas"))
        assertEquals(listOf("Começar", "Cancelar"), labels("column" to "todo", "stage" to "idle"))
        assertEquals(listOf("Pausar", "Cancelar"), labels("column" to "todo", "stage" to "queued"))
        assertEquals(listOf("Pausar", "Assumir", "Cancelar"), labels("stage" to "coding", session))
        assertEquals(listOf("Enviar para review", "Cancelar"), labels("column" to "ready", "stage" to "waiting_review"))
        assertEquals(listOf("Publicar"), labels("column" to "review", "stage" to "waiting_publish", "pr" to json("state" to "merged")))
        assertEquals(listOf("Tentar de novo", "Cancelar"), labels("flag" to "failed"))
        assertEquals(listOf("Retomar", "Cancelar"), labels("flag" to "paused", "hold" to "taken_over", session))
        assertEquals(listOf("Aprovar", "Cancelar"), labels("flag" to "needs_you", "hold" to "sensitive"))
        assertEquals(listOf("Aprovar", "Tentar de novo", "Cancelar"), labels("flag" to "needs_you", "hold" to "spec_changed"))
        assertEquals("a resposta vai na conversa", listOf("Cancelar"), labels("flag" to "needs_you", "hold" to "question"))
        assertEquals(listOf("Arquivar"), labels("column" to "delivered"))
        assertEquals(emptyList<String>(), labels("archivedAt" to 5))
    }

    @Test
    fun `card de sessão só conclui, reabre e arquiva`() {
        val origin = "origin" to "session"
        assertEquals(emptyList<String>(), labels(origin))
        assertEquals(listOf("Concluir", "Arquivar"), Card.of(card("c1", "done", 1, origin, "column" to "ready"))!!.actions.map { it.label })
        assertEquals(listOf("Reabrir", "Arquivar"), labels(origin, "column" to "delivered"))
    }

    @Test
    fun `mover usa a versão do card e as outras ações, o nome delas`() {
        val card = of("version" to 9)
        val (path, body) = CardAction.REVIEW.request(card)
        assertEquals("/cards/c1/move" to """{"column":"review","version":9}""", path to body.toString())
        assertEquals("""{"action":"conclude","force":true}""", CardAction.CONCLUDE.request(card, force = true).second.toString())
        assertFalse(CardAction.CONCLUDE.request(card).second.has("force"))
        assertEquals("/cards/c1/action" to """{"action":"resume"}""", CardAction.APPROVE.request(card).let { it.first to it.second.toString() })
        assertTrue(CardAction.REVIEW.confirm && CardAction.PUBLISH.confirm && CardAction.CANCEL.confirm)
        assertFalse(CardAction.PAUSE.confirm)
    }

    @Test
    fun `várias perguntas, com uma ou mais escolhas, viram uma resposta só`() {
        val pending = Pending.of(
            json(
                "id" to "q1", "session" to "s1", "kind" to "question",
                "questions" to list(
                    json("question" to "Banco?", "options" to list(json("label" to "Postgres", "description" to "Já usado aqui"), json("label" to "SQLite"))),
                    json("question" to "Telas?", "multiSelect" to true, "options" to list(json("label" to "Web"), json("label" to "Relógio"))),
                ),
            ),
        )!!
        assertEquals(mapOf("Postgres" to "Já usado aqui"), pending.questions[0].hints)
        assertNull("falta uma resposta", pending.answersBody(mapOf("Banco?" to listOf("Postgres"))))
        val body = pending.answersBody(mapOf("Banco?" to listOf("Postgres"), "Telas?" to listOf("Web", "Relógio")))!!
        assertEquals("""{"pending":"q1","answers":{"Banco?":"Postgres","Telas?":["Web","Relógio"]}}""", body.toString())
    }

    @Test
    fun `opção desligada vem com o motivo`() {
        val inventory = json(
            "agents" to list(
                json("id" to "claude", "name" to "Claude Code", "available" to true, "capabilities" to json("ready" to true, "modes" to org.json.JSONArray(listOf("default", "plan")), "questions" to true, "cards" to json("coder" to true, "reviewer" to true))),
                json("id" to "antigravity", "available" to true, "capabilities" to json("ready" to false, "reason" to "Entre na conta na máquina.")),
                json("id" to "codex", "available" to false),
            ),
            "projects" to list(json("id" to "p1", "name" to "OTG"), json("id" to "p2", "name" to "Velho", "available" to false, "reason" to "A pasta não existe mais.")),
            "capabilities" to json("transcription" to json("ready" to false, "reason" to "Configure a transcrição.")),
        )
        val abilities = Abilities.of(inventory)
        assertEquals(listOf(true, false, false), abilities.agents.map { it.ability.ready })
        assertEquals("Entre na conta na máquina.", abilities.agents[1].ability.reason)
        assertEquals("Codex" to "Não está instalado nesta máquina.", abilities.agents[2].let { it.name to it.ability.reason })
        assertEquals(listOf("default", "plan") to true, abilities.agents[0].let { it.modes to it.coder })
        assertEquals(Ability(false, "A pasta não existe mais."), abilities.projects[1].ability)
        assertEquals(Ability(false, "Configure a transcrição."), abilities.transcription)
        assertTrue("PC antigo não informa", abilities.command.ready)
    }

    @Test
    fun `evidência do card vira imagem com legenda`() {
        val event = CardEvent.of(json("author" to "coder", "kind" to "evidence", "text" to "Tela pronta", "images" to list(json("id" to "i1", "width" to 800, "height" to 600, "caption" to "Login"))))
        assertEquals(listOf(Picture("i1", 800, 600, "Login")), event.images)
        assertEquals(emptyList<Picture>(), Picture.attached(list(json("id" to "a", "kind" to "pdf"))))
    }

    @Test
    fun `valor nulo no JSON não vira a palavra null`() {
        val row = JSONObject("""{"a":null,"b":"x"}""")
        assertEquals("" to "x", row.text("a") to row.text("b"))
        assertNull(row.number("a"))
        assertNull(row.number("b"))
    }
}
