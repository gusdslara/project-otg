package otg

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** O que o relógio acrescentou ao modelo e ao recorte que ele divide com o celular. */
@RunWith(RobolectricTestRunner::class)
class SharedTest {
    @Test
    fun `permitir nesta conversa usa a opção que o agente ofereceu, e some quando ele não oferece`() {
        val options = list(json("id" to "accept", "kind" to "once"), json("id" to "acceptForSession", "kind" to "session"), json("id" to "always", "kind" to "always"), json("id" to "decline", "kind" to "deny"))
        val pending = Pending.of(permission("p1", "s1").put("options", options))!!
        assertEquals("acceptForSession", pending.sessionBody()!!.getString("option"))
        assertEquals("p1", pending.sessionBody()!!.getString("pending"))
        assertNull(Pending.of(permission("p2", "s1"))!!.sessionBody())
    }

    @Test
    fun `o recorte do quadro leva os projetos, para o relógio criar card pelo celular`() {
        val board = Trim.board(
            json(
                "controls" to json("paused" to false), "cards" to JSONArray(),
                "projects" to list(json("id" to "r-otg", "name" to "OTG", "host" to "casa", "enabled" to false, "path" to "/home/demo/otg", "testCommand" to "bun test"), json("id" to "", "name" to "sem id")),
            ),
        )
        val rows = board.getJSONArray("projects")
        assertFalse("caminhos e comandos da máquina não vão para o relógio", rows.getJSONObject(0).has("path") || rows.getJSONObject(0).has("testCommand"))
        assertEquals(listOf(Repo("r-otg", "OTG", "casa", false)), rows.objects().mapNotNull(Repo::of))
    }

    @Test
    fun `só o pedido que chegou inteiro pode ser lido e decidido no relógio`() {
        fun cut(summary: String, detail: String) = Pending.of(Trim.inventory(json("sessions" to JSONArray(), "pending" to list(permission("p1", "s1", summary).put("detail", detail)))).getJSONArray("pending").getJSONObject(0))!!
        assertTrue(Trim.whole(cut("bun test", "bun test --watch")))
        assertFalse(Trim.whole(cut("bun test", "x".repeat(1300))))
        assertFalse(Trim.whole(cut("y".repeat(700), "curto")))
    }
}
