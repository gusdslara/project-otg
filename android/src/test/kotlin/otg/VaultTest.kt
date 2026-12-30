package otg

import android.content.Context
import org.junit.Assert.assertEquals
import otg.project.BuildConfig
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class VaultTest {
    private val vault = vault()

    @Test
    fun `grava cifrado e lê de volta`() {
        val machine = Machine("casa", "Casa", "https://a.test", "https://203.0.113.2:8443", "ab".repeat(32), "segredo-123")
        vault.save(machine)
        assertEquals(machine, vault().machine("casa"))
        assertFalse("segredo" in context.getSharedPreferences("machines", Context.MODE_PRIVATE).all.values.toString())
        assertFalse("segredo" in machine.toString())
        vault.forget("casa")
        assertEquals(emptyList<Machine>(), vault().machines())
    }

    /** Conta as idas ao cofre de chaves: no aparelho, cada uma é uma chamada a outro processo, que pode demorar. */
    private class Counting : Sealer() {
        var trips = 0

        override fun key(): javax.crypto.SecretKey {
            trips++
            return javax.crypto.spec.SecretKeySpec(ByteArray(32) { it.toByte() }, "AES")
        }
    }

    @Test
    fun `reler as credenciais não volta ao cofre de chaves`() {
        // Gravadas por outra execução do app: nesta, nada foi aberto ainda.
        Vault(context, TestSealer).apply {
            for (id in listOf("casa", "notebook", "vps")) save(Machine(id, id, "https://a.test", token = "t-$id"))
            saveAccount(Vault.Account("https://a.test", "conta", listOf("casa", "novo"), false))
        }
        val sealer = Counting()
        val first = Vault(context, sealer).machines()
        assertEquals("a primeira leitura abre cada credencial e a sessão", 4, sealer.trips)
        // Telas, console e serviço criam o próprio Vault e releem a cada mudança, vários na thread principal.
        repeat(5) { assertEquals(first, Vault(context, sealer).machines()) }
        assertEquals("abrir o app relê as credenciais várias vezes, e só a primeira pode custar", 4, sealer.trips)
        // Trocar uma credencial vale na leitura seguinte, sem abrir as outras de novo.
        Vault(context, sealer).save(Machine("casa", "Casa", "https://a.test", token = "nova"))
        val before = sealer.trips
        assertEquals("nova", Vault(context, sealer).machine("casa")?.token)
        assertEquals("o que acabou de ser gravado já é conhecido", before, sealer.trips)
    }

    @Test
    fun `uma falha do cofre de chaves não fica guardada`() {
        Vault(context, TestSealer).save(casa)
        var broken = true
        val sealer = object : Sealer() {
            override fun key(): javax.crypto.SecretKey = if (broken) throw IllegalStateException("cofre ocupado") else javax.crypto.spec.SecretKeySpec(ByteArray(32) { it.toByte() }, "AES")
        }
        assertEquals(emptyList<Machine>(), Vault(context, sealer).machines())
        broken = false
        assertEquals(listOf("casa"), Vault(context, sealer).machines().map { it.id })
    }

    @Test
    fun `lê o que a versão 0,1 gravou`() {
        val old = """{"id":"casa","name":"Casa","remote":"https://a.test","local":"","pin":"","token":"t1"}"""
        context.getSharedPreferences("machines", Context.MODE_PRIVATE).edit().putString("casa", TestSealer.seal(old)).commit()
        val login = """{"remote":"https://a.test","token":"conta","machines":[{"id":"casa"},{"id":"novo"}]}"""
        context.getSharedPreferences("relayLogin", Context.MODE_PRIVATE).edit().putString("session", TestSealer.seal(login)).commit()
        val machines = vault.machines().associateBy { it.id }
        assertEquals("t1" to false, machines.getValue("casa").let { it.token to it.account })
        assertEquals("conta" to true, machines.getValue("novo").let { it.token to it.account })
    }

    @Test
    fun `o servidor digitado fica, e o de fábrica só aparece enquanto não há outro`() {
        assertEquals(BuildConfig.DEFAULT_SERVER, vault.server)
        vault.save(casa)
        assertEquals(casa.remote, vault.server)
        // Tirar o último PC não traz o endereço de fábrica de volta.
        vault.forget("casa")
        assertEquals(casa.remote, vault().server)
        vault.server = " https://meu.test "
        vault.suggest("https://outro.test")
        assertEquals("o app reaberto lê o que o dono digitou", "https://meu.test", vault().server)
        vault.saveAccount(Vault.Account("https://conta.test", "t", listOf("casa"), false))
        vault.saveAccount(null)
        assertEquals("a sessão acaba, o servidor fica", "https://conta.test", vault().server)
        vault.server = ""
        assertEquals("campo apagado continua vazio", "", vault().server)
    }

    @Test
    fun `credencial gravada antes de os cards serem separados por PC conta como de um PC só`() {
        val old = """{"id":"casa","name":"Casa","remote":"https://a.test","local":"","pin":"","token":"t1"}"""
        context.getSharedPreferences("machines", Context.MODE_PRIVATE).edit().putString("casa", TestSealer.seal(old)).commit()
        vault.save(Machine("notebook", "Notebook", "https://a.test", token = "t2"))
        assertEquals(mapOf("casa" to true, "notebook" to false), vault().machines().associate { it.id to it.limited })
        assertEquals("o quadro usa a que vê todas as máquinas", "notebook", vault.machines().forBoard().first().id)
    }

    @Test
    fun `uma linha ilegível não esconde as outras`() {
        vault.save(casa)
        context.getSharedPreferences("machines", Context.MODE_PRIVATE).edit().putString("ruim", "lixo").commit()
        assertEquals(listOf("casa"), vault.machines().map { it.id })
    }

    @Test
    fun `só aceita HTTPS`() {
        assertEquals("https://a.test", Vault.endpoint(" a.test/ "))
        for (bad in listOf("http://a.test", "https://u:p@a.test", "https://a.test?x=1", "ftp://a.test")) assertThrows(bad, Failure::class.java) { Vault.endpoint(bad) }
    }
}
