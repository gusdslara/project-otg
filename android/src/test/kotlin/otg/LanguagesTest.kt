package otg

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

@RunWith(RobolectricTestRunner::class)
class LanguagesTest {
    /** Cada texto do arquivo; o plural conta uma vez por quantidade. */
    private fun words(source: String, folder: String): Map<String, String> {
        val root = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/$source/res/$folder/strings.xml")).documentElement
        val rows = (0 until root.childNodes.length).mapNotNull { root.childNodes.item(it) as? Element }.filter { it.getAttribute("translatable") != "false" }
        return rows.flatMap { row ->
            val items = row.getElementsByTagName("item")
            if (items.length == 0) {
                listOf(row.getAttribute("name") to row.textContent)
            } else {
                (0 until items.length).map { items.item(it) as Element }.map { row.getAttribute("name") + "/" + it.getAttribute("quantity") to it.textContent }
            }
        }.toMap()
    }

    private fun holes(text: String) = Regex("%\\d\\$[a-z]|%%").findAll(text).map { it.value }.toList().sorted()

    @Test
    fun `os quatro idiomas têm os mesmos textos e os mesmos encaixes`() {
        for (source in listOf("main", "phone", "wear")) {
            val portuguese = words(source, "values")
            assertTrue(portuguese.isNotEmpty())
            for (folder in listOf("values-es", "values-en", "values-fr")) {
                val other = words(source, folder)
                assertEquals("$source/$folder", portuguese.keys, other.keys)
                for ((key, text) in other) {
                    assertTrue("$source/$folder/$key vazio", text.isNotBlank())
                    assertEquals("$source/$folder/$key", holes(portuguese.getValue(key)), holes(text))
                }
            }
        }
    }

    private fun states(language: String): List<String> {
        RuntimeEnvironment.setQualifiers(language)
        return (Situation.entries.map { it.label } + Situation.entries.map { it.short } + TestState.entries.map { it.label }).map { it.replace(Char(0xA0), ' ') }
    }

    @Test
    fun `os estados têm em cada idioma o texto da tradução compartilhada com o console`() {
        val portuguese = states("pt-rBR")
        for (language in listOf("es", "en", "fr")) {
            val shared = checkNotNull(File("../shared/i18n/$language").listFiles()).map { JSONObject(it.readText()) }
            val here = states(language)
            for ((index, text) in portuguese.withIndex()) {
                val options = shared.map { it.text(text).replace(Char(0xA0), ' ').replace(Char(0x202F), ' ') }.filter { it.isNotEmpty() }
                assertTrue("$language: $text -> ${here[index]}, e o console diz $options", here[index] in options)
            }
        }
    }

    @Test
    fun `o texto segue o idioma do aparelho, com a quantidade certa`() {
        val one = mapOf("pt-rBR" to "Conectado a 1 máquina", "es" to "Conectado a 1 máquina", "en" to "Connected to 1 machine", "fr" to "Connecté à 1 machine", "de" to "Conectado a 1 máquina")
        for ((language, text) in one) {
            RuntimeEnvironment.setQualifiers(language)
            assertEquals(language, text, LiveService.summary(listOf(LinkState.LIVE)))
            assertEquals(language, text.replace("1", "2") + "s", LiveService.summary(listOf(LinkState.LIVE, LinkState.LIVE)))
        }
    }

    @Test
    fun `nenhum texto em português ficou no código`() {
        // Words.kt tem o que o servidor responde, para traduzir; Risk.kt, o que ele procura nos comandos.
        val known = setOf("Words.kt", "Risk.kt")
        val accent = Regex("\"[^\"]*[áàâãéêíóôõúçÁÉÍÓÚÇ][^\"]*\"")
        val left = listOf("main", "phone", "wear").flatMap { source -> File("src/$source/kotlin").walk().filter { it.extension == "kt" && it.name !in known } }.flatMap { file ->
            // A recusa de quem espera aprovação e as de quem entra são reconhecidas pelo texto do servidor (classe Failure); "em execução" é o estado das máquinas de antes da tabela única.
            file.readLines().map { it.trim() }.filter { !it.startsWith("//") && !it.startsWith("*") && !it.startsWith("/*") && "Log." !in it && "get() = status == 40" !in it && "status == \"em execução\"" !in it && accent.containsMatchIn(it) }.map { file.name + ": " + it }
        }
        assertEquals(emptyList<String>(), left)
    }
}
