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
