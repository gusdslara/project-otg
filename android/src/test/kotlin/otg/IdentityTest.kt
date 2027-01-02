package otg

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import otg.project.BuildConfig
import java.io.File

/**
 * O repositório é público: o endereço de quem publica o app vem de fora, na hora do build.
 * A identidade já publicada (o pacote do atualizador e os nomes que o Android guardou dele) é a exceção, e só ela.
 */
@RunWith(RobolectricTestRunner::class)
class IdentityTest {
    private val files = File(".").walk().onEnter { it.name !in setOf("build", ".gradle", ".kotlin", "test") }
        .filter { it.isFile && it.extension in setOf("kt", "kts", "java", "xml", "js", "properties", "toml", "sh", "pro") }.toList()

    @Test
    fun `nenhum endereço de verdade no código`() {
        val example = Regex("(^|\\.)(exemplo|example|test|localhost|google|android|apache|w3|gradle|mozilla)\\b|^a\\.b$|^(127\\.|0\\.0\\.0\\.0|203\\.0\\.113\\.)")
        // Do app do servidor: o DNS público de dentro da caixa, e de onde vem o código do proot.
        val public = listOf("1.1.1.1", "8.8.8.8").map { "./src/server/kotlin/otg/Box.kt: $it" } + listOf("5.1.107.107", "github.com", "www.samba.org").map { "./servidor/proot.sh: $it" }
        val found = files.flatMap { file ->
            Regex("https?://([a-zA-Z0-9.-]+\\.[a-zA-Z0-9-]+)|\\b(\\d{1,3}(?:\\.\\d{1,3}){3})\\b").findAll(file.readText()).map { it.groupValues.drop(1).first(String::isNotEmpty) }.filterNot(example::containsMatchIn).map { file.path + ": " + it }
        }.filterNot { it in public }
        assertEquals(emptyList<String>(), found)
    }

    @Test
    fun `o build não tem como pôr um servidor no app, que é público`() {
        assertEquals(listOf("BUILD_TYPE", "FLAVOR", "VERSION_NAME", "APPLICATION_ID", "DEBUG", "VERSION_CODE", "UPDATES").sorted(),
            BuildConfig::class.java.fields.map { it.name }.filter { it != "INSTANCE" }.sorted())
    }

    @Test
    fun `sem a variável do build o app não procura atualização`() {
        // O computador que publica a define; quem só compila o código, não.
        if (System.getenv("OTG_UPDATES_URL") == null) assertFalse(BuildConfig.UPDATES)
    }

    @Test
    fun `o pacote e a assinatura são os do app publicado`() {
        val build = File("build.gradle.kts").readText()
        assertEquals(listOf("otg.project", "otg.project.server"), Regex("applicationId = \"([^\"]+)\"").findAll(build).map { it.groupValues[1] }.distinct().toList())
        assertEquals("30", Regex("minSdk = (\\d+)").findAll(build).map { it.groupValues[1] }.distinct().single())
    }
}
