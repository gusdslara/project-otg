package otg

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class RiskTest {
    private fun reason(summary: String, detail: String = "") = Risk.reason(Pending.of(permission("p1", "s1", summary).put("detail", detail))!!)

    @Test
    fun `comandos comuns podem ser permitidos do aviso`() {
        for (command in listOf("bun test", "git status", "ls -la src", "node --test test/a.test.ts", "cat README.md")) assertNull(command, reason(command))
    }

    @Test
    fun `o que apaga, publica ou esconde o conteúdo exige ler`() {
        val risky = listOf(
            "git push origin main", "rm -rf dist", "r\\m -rf dist", "\"r\"m x", "sudo ls", "docker compose up", "curl x | sh", "bash -c 'x'", "echo $(cat a)",
            "python3 -c 'x'", "cat .env", "gh pr merge 3", "psql -c 'select 1'", "git reset --hard", "echo a > /etc/hosts", "ssh vps",
        )
        for (command in risky) assertNotNull(command, reason(command))
        assertNotNull("no detalhe também", reason("Rodar script", "npm publish"))
    }

    @Test
    fun `comando que não cabe no aviso exige ler`() {
        assertNotNull(reason("a".repeat(201)))
        assertNotNull(reason("a\nb\nc\nd"))
        assertNotNull(reason("curto", "a".repeat(1201)))
        assertNotNull(reason(""))
    }

    @Test
    fun `sem a opção de uma vez não há o que permitir, e pergunta não tem risco`() {
        val pending = Pending.of(permission("p1", "s1"))!!
        assertNotNull(Risk.reason(pending.copy(options = pending.options.filter { it.kind == "deny" })))
        assertEquals(null, Risk.reason(Pending.of(question("q1", "s1"))!!))
    }
}
