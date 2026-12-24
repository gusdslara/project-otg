package otg

import androidx.core.content.ContextCompat
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

@RunWith(RobolectricTestRunner::class)
class SituationTest {
    private val table = JSONObject(File("../shared/situations.json").readText())

    private fun hex(color: Int) = "#%06X".format(color and 0xFFFFFF)

    private fun icon(id: Int, name: String) {
        assertEquals("otg_" + name.replace('-', '_'), context.resources.getResourceEntryName(id))
        // Um caminho que o Android não entende só falharia na tela do dono.
        assertNotNull(ContextCompat.getDrawable(context, id))
    }

    @Test
    fun `todo estado da tabela existe no app com o mesmo rótulo, cor, ícone e regra de aviso`() {
        val rows = table.getJSONObject("situations")
        assertEquals(rows.keys().asSequence().toList(), Situation.entries.map { it.id })
        for (situation in Situation.entries) {
            val row = rows.getJSONObject(situation.id)
            assertEquals(
                listOf(row["label"], row["short"], row["tone"], row["needsYou"], row["rank"], row["sound"], row.optBoolean("spin")),
                listOf(situation.label, situation.short, situation.tone.id, situation.needsYou, situation.rank, situation.sound, situation.spin),
            )
            icon(situation.icon, row.getString("icon"))
        }
    }

    @Test
    fun `as cores e os estados de teste seguem a tabela`() {
        val tones = table.getJSONObject("tones")
        assertEquals(tones.keys().asSequence().toList(), Tone.entries.map { it.id })
        for (tone in Tone.entries) assertEquals(tones.getJSONObject(tone.id).let { it["light"] to it["dark"] }, hex(tone.light) to hex(tone.dark))
        val tests = table.getJSONObject("tests")
        assertEquals(tests.keys().asSequence().toList(), TestState.entries.map { it.id })
        for (state in TestState.entries) {
            val row = tests.getJSONObject(state.id)
            assertEquals(row["label"] to row["tone"], state.label to state.tone.id)
            icon(state.icon, row.getString("icon"))
        }
    }

    @Test
    fun `estado desconhecido não vira outro`() {
        assertEquals(null, Situation.of("novo"))
        assertEquals(null, Situation.of(""))
    }
}
