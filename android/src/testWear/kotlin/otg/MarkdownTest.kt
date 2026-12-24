package otg

import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownTest {
    private val code = SpanStyle(fontFamily = FontFamily.Monospace)

    @Test
    fun `títulos, listas, caixas e código viram texto limpo`() {
        val text = Markdown.render("## Plano\n\n\n- [x] ler a fila\n- [ ] gravar\n* item com **força** e `bun test`\n\nVeja [o PR](https://exemplo.test/pr/1).\n```ts\nconst a = 1\n```\n", code)
        assertEquals("Plano\n\n✓ ler a fila\n○ gravar\n• item com força e bun test\n\nVeja o PR.\nconst a = 1", text.text)
        val bold = text.spanStyles.filter { it.item.fontWeight == FontWeight.Bold }.map { text.text.substring(it.start, it.end) }
        assertEquals(listOf("Plano", "força"), bold)
        val mono = text.spanStyles.filter { it.item.fontFamily == FontFamily.Monospace }.map { text.text.substring(it.start, it.end) }
        assertEquals(listOf("bun test", "const a = 1"), mono)
    }

    @Test
    fun `a tabela vira uma linha por registro, com o nome de cada coluna`() {
        val text = Markdown.render("| Caso | Antes | Depois |\n|---|:---:|---|\n| Queda no meio | perdia | entrega de novo |\n| Rede lenta | | espera |", code)
        assertEquals("Queda no meio — Antes: perdia · Depois: entrega de novo\nRede lenta — Depois: espera", text.text)
    }

    @Test
    fun `o que não é marcação fica como está`() {
        val plain = "2 * 3 = 6 e a_b_c ficam; snake_case também."
        assertEquals(plain, Markdown.render(plain, code).text)
        assertTrue(Markdown.render("", code).isEmpty())
    }
}
