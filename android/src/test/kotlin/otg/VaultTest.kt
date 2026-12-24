package otg

import android.content.Context
import org.junit.Assert.assertEquals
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
        val machine = Machine("casa", "Casa", "https://a.test", "https://192.168.0.2:8443", "ab".repeat(32), "segredo-123")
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
