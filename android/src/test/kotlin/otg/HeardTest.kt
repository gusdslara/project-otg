package otg

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File

/** O que o servidor manda pronto em português, no idioma do aparelho. Os casos são os de webapp/src/lib/heard.test.ts. */
@RunWith(RobolectricTestRunner::class)
class HeardTest {
    @Test
    fun `a frase montada com nomes volta traduzida, com os mesmos nomes`() {
        RuntimeEnvironment.setQualifiers("en")
        val expected = mapOf(
            "3 de 12 testes falharam." to "3 of 12 tests failed.",
            "Não foi possível ler esta conversa na máquina." to "Couldn't read this conversation on the machine.",
            "PR #12 mesclado em main. Commit: 0a1b2c3" to "PR #12 merged into main. Commit: 0a1b2c3",
            // Uma frase dentro da outra, e várias coladas.
            "A IA parou por um motivo desconhecido: A IA recusou o pedido." to "The AI stopped for an unknown reason: The AI refused the request.",
            "A IA recusou o pedido. Segue o que ela disse. O turno foi interrompido." to "The AI refused the request. Segue o que ela disse. The turn was interrupted.",
            "A publicação falhou.\n\nexit 1" to "Publishing failed.\n\nexit 1",
            // O que não é do servidor fica como veio, também com os sinais das expressões regulares.
            "error: cannot find module ./x" to "error: cannot find module ./x",
            "O Docker respondeu $1 (a|b)." to "Docker answered $1 (a|b).",
            "" to "",
        )
        for ((text, said) in expected) assertEquals(said, said(text))
        // O texto próprio do app vem antes.
        assertEquals(tr(otg.project.R.string.said_wrong_password), said("Senha inválida."))
    }

    @Test
    fun `em português nada muda, e a troca de idioma vale na hora`() {
        assertEquals("3 de 12 testes falharam.", said("3 de 12 testes falharam."))
        for ((language, text) in mapOf("fr" to "Docker a répondu 500.", "en" to "Docker answered 500.", "pt-rBR" to "O Docker respondeu 500.", "de" to "O Docker respondeu 500.")) {
            RuntimeEnvironment.setQualifiers(language)
            assertEquals(language, text, said("O Docker respondeu 500."))
        }
    }

    @Test
    fun `o app reconhece todas as frases da tradução do console`() {
        val hole = Regex("\\{\\{\\s*(\\w+)\\s*\\}\\}")
        for (language in listOf("en", "es", "fr")) {
            RuntimeEnvironment.setQualifiers(language)
            val table = JSONObject(File("../shared/i18n/$language/frases.json").readText())
            val phrases = checkNotNull(Phrases.here())
            fun fill(text: String) = hole.replace(text) { "x" + it.groupValues[1].length }
            val lost = table.keys().asSequence().filter { phrases.hear(fill(it)) != fill(table.getString(it)) }.toList()
            assertEquals(language, emptyList<String>(), lost)
            assertTrue(table.length() > 700)
        }
    }
}
