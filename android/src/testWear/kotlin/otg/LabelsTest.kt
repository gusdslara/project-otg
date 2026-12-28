package otg

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import otg.project.R

/** As ações das listas, medidas com a fonte de verdade: em nenhum idioma o nome de uma delas pode sair cortado. */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LabelsTest(private val dp: Int, private val font: Float, private val language: String) {
    private val cut = sortedSetOf<String>()

    private fun Stage.read(what: String) {
        // Sobe tudo e desce lendo: a lista só monta o que está perto da tela.
        repeat(12) { drag(-dp * 1f) }
        repeat(14) {
            cut += cut().map { "$what: $it" }
            drag(dp * 0.4f)
        }
        repeat(12) { drag(-dp * 1f) }
    }

    private fun stage(set: Desk.() -> Unit, look: Stage.() -> Unit) {
        val server = FakeServer()
        Desk(server).set()
        Stage(dp, font, server, language).use { it.look() }
    }

    @Test
    fun `nenhuma ação das listas sai cortada`() {
        val ask = permission("p1", "s1").put(
            "options", list(
                json("id" to "allow", "kind" to "once", "label" to "Permitir"), json("id" to "allow_session", "kind" to "session", "label" to "Nesta conversa"),
                json("id" to "allow_always", "kind" to "always", "label" to "Sempre"), json("id" to "deny", "kind" to "deny", "label" to "Negar"),
            ),
        )
        stage({
            sessions = listOf(row("s1", "permission", 5).put("title", "Fila"))
            pending = listOf(ask)
        }) {
            read("início")
            link.value = Glance.NEEDS
            settle()
            read("permissão")
        }
        stage({
            sessions = listOf(row("s1", "question", 5).put("title", "Fila"))
            pending = listOf(question("p1", "s1", "Sim", "Não").apply { getJSONArray("questions").getJSONObject(0).put("multiSelect", true) })
        }) {
            link.value = Glance.NEEDS
            settle()
            read("pergunta")
        }
        val talk = row("s2", "working", 9).put("title", "Fila")
        stage({
            sessions = listOf(talk)
            details["s2"] = json("session" to talk, "running" to true, "messages" to list(json("sequence" to 1, "role" to "user", "text" to "oi")), "queue" to list(json("id" to "q1", "text" to "Lint")), "pending" to JSONArray())
        }) {
            link.value = Links.session("casa", "s2")
            until("a conversa") { model.state.value.chat?.loaded == true }
            read("conversa")
        }
        stage({}) {
            tap(tr(R.string.settings))
            read("ajustes")
            tap(tr(R.string.sign_in_password))
            read("entrar")
            tap(tr(R.string.back))
            tap(tr(R.string.pair_with_code))
            read("parear")
        }
        stage({}) {
            tap(tr(R.string.new_session))
            read("sessão nova")
        }
        for (state in Situation.entries) {
            val card = card("c1", state.id, 5, "title" to "Fila", "column" to if (state == Situation.DELIVERED) "delivered" else if (state == Situation.REVIEW) "ready" else "coding")
            stage({
                cards = listOf(card)
                pages["c1"] = json("card" to card)
            }) {
                if (state == Situation.WORKING) {
                    tap("Kanban")
                    read("quadro")
                }
                link.value = Links.card("c1")
                until("o card") { model.state.value.card != null }
                read("card " + state.id)
            }
        }
        assertEquals("$language, $dp dp, letra $font", emptyList<String>(), cut.toList())
    }

    @Test
    fun `a medida reconhece um nome que não cabe`() = stage({ sessions = listOf(row("s1", "question", 5).put("title", "Um título comprido demais para caber em duas linhas de um botão do relógio")) }) {
        tap(tr(R.string.talks))
        assertTrue(cut().toString(), cut().isNotEmpty())
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} dp, letra {1}, {2}")
        fun sizes() = listOf(192, 227).flatMap { dp -> listOf(1f, 1.3f).flatMap { font -> listOf("pt-rBR", "es", "en", "fr").map { arrayOf<Any>(dp, font, it) } } }
    }
}
