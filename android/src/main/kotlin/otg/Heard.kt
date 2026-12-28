package otg

import org.json.JSONObject
import otg.project.R

/**
 * As frases que o servidor já manda prontas em português: por que a conversa parou, o que a IA faz agora, a recusa de uma máquina.
 * É o mesmo caminho do console (shared/heard.ts), com as mesmas traduções (shared/i18n/<idioma>/frases.json, em assets/frases):
 * a frase é reconhecida por um dos modelos ("{{failed}} de {{total}} …"), e o que preenchia os espaços volta para a tradução.
 * O que não é de nenhum modelo, como a saída de um programa ou o que a pessoa escreveu, fica como veio.
 */
internal class Phrases(private val table: Map<String, String>) {
    private class Model(val names: List<String>, val pattern: Regex, val weight: Int, val said: String)

    /** O modelo com mais palavras próprias primeiro: o começo de uma frase longa não pode passar por outra, mais curta. */
    private val models = table.entries.filter { "{{" in it.key }.map { (key, said) -> modelOf(key, said) }.sortedByDescending { it.weight }

    /** O mesmo texto se repete a cada desenho da tela. */
    private val kept = object : LinkedHashMap<String, String>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: Map.Entry<String, String>?) = size > 500
    }

    private fun modelOf(key: String, said: String): Model {
        val names = mutableListOf<String>()
        val pattern = StringBuilder()
        var at = 0
        for (found in PARAM.findAll(key)) {
            val name = found.groupValues[1]
            names += name
            // Um nome não atravessa o fim de uma frase: senão o começo de uma e o fim de outra pareceriam uma só.
            pattern.append(plain(key.substring(at, found.range.first))).append(if (name in SPOKEN) "([\\s\\S]+?)" else "((?:(?![.!?]\\s+\\p{Lu})[^\\n])+?)")
            at = found.range.last + 1
        }
        return Model(names, Regex(pattern.append(plain(key.substring(at))).toString()), key.replace(PARAM, "").length, said)
    }

    fun hear(text: String): String {
        // Um texto enorme é saída de programa ou conversa, não frase do servidor.
        if (text.isBlank() || text.length > 6000) return text
        synchronized(kept) { kept[text] }?.let { return it }
        return hear(text, 0).also { synchronized(kept) { kept[text] = it } }
    }

    private fun hear(text: String, depth: Int): String = whole(text, depth) ?: text.split("\n").joinToString("\n") { whole(it, depth) ?: pieces(it, depth) }

    private fun whole(text: String, depth: Int): String? {
        if (text.isBlank() || depth > 4) return null
        table[text]?.let { return it }
        for (model in models) {
            val found = model.pattern.matchEntire(text) ?: continue
            val values = model.names.withIndex().associate { (at, name) -> name to found.groupValues[at + 1].let { if (name in SPOKEN) hear(it, depth + 1) else it } }
            return PARAM.replace(model.said) { values[it.groupValues[1]] ?: it.value }
        }
        return null
    }

    /** Várias frases coladas: a maior sequência que forma uma frase conhecida, e o resto como veio. */
    private fun pieces(text: String, depth: Int): String {
        val gaps = GAP.findAll(text).map { it.range }.toList()
        if (gaps.isEmpty() || gaps.size > 20) return text
        val starts = listOf(0) + gaps.map { it.last + 1 }
        val ends = gaps.map { it.first } + text.length
        val out = StringBuilder()
        var from = 0
        while (from < starts.size) {
            // A volta inteira já foi tentada por quem chamou.
            val last = (ends.lastIndex downTo from).firstOrNull { (from > 0 || it < ends.lastIndex) && whole(text.substring(starts[from], ends[it]), depth) != null }
            val to = last ?: from
            val part = text.substring(starts[from], ends[to])
            out.append(if (last == null) part else whole(part, depth))
            if (to < ends.lastIndex) out.append(text, ends[to], starts[to + 1])
            from = to + 1
        }
        return out.toString()
    }

    companion object {
        /** Espaços que levam outra frase, e não um nome, um caminho ou um número: a frase deles também se traduz. Os mesmos de shared/heard.ts. */
        val SPOKEN = setOf("reason", "text", "question", "what", "field", "when")
        private val PARAM = Regex("\\{\\{\\s*(\\w+)\\s*\\}\\}")
        private val GAP = Regex("(?<=[.!?]) +(?=\\p{Lu})")

        private fun plain(text: String) = if (text.isEmpty()) "" else Regex.escape(text)

        private var language = ""
        private var phrases: Phrases? = null

        /** As do idioma em que o app está agora; nulo em português, a língua em que elas já vêm. */
        @Synchronized
        fun here(): Phrases? {
            val now = tr(R.string.language)
            if (now != language) {
                phrases = if (now == "pt-BR") null else read(now)
                language = now
            }
            return phrases
        }

        private fun read(language: String): Phrases {
            val data = JSONObject(OtgApp.app.assets.open("frases/$language.json").bufferedReader().use { it.readText() })
            return Phrases(data.keys().asSequence().associateWith(data::getString))
        }
    }
}
