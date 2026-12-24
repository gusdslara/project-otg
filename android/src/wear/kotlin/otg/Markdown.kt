package otg

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle

/** Markdown leve para a tela do relógio: negrito, listas, código e tabelas viradas em linhas. O resto sai como texto. */
object Markdown {
    private val STRONG = SpanStyle(fontWeight = FontWeight.Bold)
    private val SLANT = SpanStyle(fontStyle = FontStyle.Italic)
    private val HEADING = Regex("#{1,6}\\s+(.*)")
    private val TASK = Regex("[-*+]\\s+\\[([ xX])]\\s+(.*)")
    private val BULLET = Regex("[-*+]\\s+(.*)")
    private val RULE = Regex(":?-{2,}:?")
    private val INLINE = Regex("\\*\\*(.+?)\\*\\*|`([^`]+)`|\\[([^\\]]+)]\\(([^)\\s]+)\\)|~~(.+?)~~|(?<![\\w*])\\*(?!\\s)([^*]+?)\\*(?!\\w)")

    fun render(source: String, code: SpanStyle): AnnotatedString {
        val lines = mutableListOf<AnnotatedString>()
        var fenced = false
        var columns: List<String>? = null
        for (raw in source.lines()) {
            val line = raw.trim()
            if (line.startsWith("```")) {
                fenced = !fenced
                continue
            }
            if (fenced) {
                lines += AnnotatedString(raw.trimEnd(), code)
                continue
            }
            if (line.length > 1 && line.startsWith("|") && line.endsWith("|")) {
                val cells = line.substring(1, line.length - 1).split("|").map { it.trim() }
                val head = columns
                when {
                    cells.all(RULE::matches) -> Unit
                    head == null -> columns = cells
                    else -> lines += row(head, cells, code)
                }
                continue
            }
            columns = null
            val indent = " ".repeat(raw.length - raw.trimStart().length)
            val task = TASK.matchEntire(line)
            val bullet = BULLET.matchEntire(line)
            val heading = HEADING.matchEntire(line)
            lines += when {
                heading != null -> buildAnnotatedString { withStyle(STRONG) { append(inline(heading.groupValues[1], code)) } }
                task != null -> buildAnnotatedString {
                    append(indent + if (task.groupValues[1].isBlank()) "○ " else "✓ ")
                    append(inline(task.groupValues[2], code))
                }
                bullet != null -> buildAnnotatedString {
                    append("$indent• ")
                    append(inline(bullet.groupValues[1], code))
                }
                else -> inline(indent + line, code)
            }
        }
        return buildAnnotatedString {
            var blank = true
            for (line in lines) {
                // Linhas em branco seguidas viram uma só, e nenhuma abre ou fecha o texto.
                if (line.isBlank() && blank) continue
                if (length > 0) append('\n')
                append(line)
                blank = line.isBlank()
            }
        }.trimEnd()
    }

    private fun AnnotatedString.trimEnd() = subSequence(0, text.trimEnd().length)

    /** "Queda no meio | perdia | entrega de novo" vira "Queda no meio — Antes: perdia · Depois: entrega de novo". */
    private fun row(head: List<String>, cells: List<String>, code: SpanStyle) = buildAnnotatedString {
        withStyle(STRONG) { append(inline(cells.firstOrNull().orEmpty(), code)) }
        val rest = cells.drop(1).mapIndexedNotNull { index, cell -> cell.takeIf { it.isNotEmpty() }?.let { head.getOrNull(index + 1).orEmpty() to it } }
        if (rest.isNotEmpty()) append(" — ")
        for ((index, pair) in rest.withIndex()) {
            if (index > 0) append(" · ")
            if (pair.first.isNotEmpty()) append(pair.first + ": ")
            append(inline(pair.second, code))
        }
    }

    private fun inline(text: String, code: SpanStyle): AnnotatedString = buildAnnotatedString {
        var at = 0
        for (match in INLINE.findAll(text)) {
            append(text, at, match.range.first)
            val (bold, mono, label, _, struck, slanted) = match.destructured
            when {
                bold.isNotEmpty() -> withStyle(STRONG) { append(inline(bold, code)) }
                mono.isNotEmpty() -> withStyle(code) { append(mono) }
                label.isNotEmpty() -> append(label)
                struck.isNotEmpty() -> append(struck)
                else -> withStyle(SLANT) { append(slanted) }
            }
            at = match.range.last + 1
        }
        append(text, at, text.length)
    }
}
