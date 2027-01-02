package otg

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.File
import java.io.IOException
import java.nio.file.Files

class BoxTest {
    @get:Rule
    val folder = TemporaryFolder()

    /** Um tar de mentira, um item por vez. */
    private class Packer {
        private val out = ByteArrayOutputStream()

        fun add(name: String, text: String = "", kind: Char = '0', link: String = "", mode: String = "0000644") = apply {
            val body = text.toByteArray()
            val head = ByteArray(512)
            fun put(at: Int, value: String) = value.toByteArray().copyInto(head, at)
            put(0, name); put(100, mode); put(124, "%011o".format(body.size)); head[156] = kind.code.toByte(); put(157, link); put(257, "ustar\u000000")
            out.write(head); out.write(body); out.write(ByteArray((512 - body.size % 512) % 512))
        }

        fun done() = out.toByteArray() + ByteArray(1024)
    }

    private fun open(tar: ByteArray, wanted: (String) -> Boolean = { true }) = File(folder.root, "caixa").also { Box.unpack(tar.inputStream(), it, wanted) }

    @Test
    fun `um app mais novo pergunta uma vez se troca o servidor, e não insiste`() {
        assertTrue(ServerActivity.offers("0.23.0", "0.22.0", null))
        assertTrue(ServerActivity.offers("0.24.0", "0.22.0", "0.23.0"))
        assertFalse(ServerActivity.offers("0.23.0", "0.22.0", "0.23.0"))
        assertFalse(ServerActivity.offers("0.23.0", "0.23.0", null))
        assertFalse(ServerActivity.offers("0.23.0", null, null))
    }

    @Test
    fun `o app do servidor entra no painel deste aparelho também na versão publicada, e em nenhum outro sem HTTPS`() {
        assertTrue(Vault.ownDevice(debug = false))
        assertFalse(Vault.ownDevice(debug = false, flavor = "phone"))
        assertEquals("http://localhost:8787", Vault.endpoint("http://localhost:8787/", Vault.ownDevice(debug = false)))
        assertThrows(Throwable::class.java) { Vault.endpoint("http://otg.exemplo.com", Vault.ownDevice(debug = false)) }
        assertThrows(Throwable::class.java) { Vault.endpoint("http://localhost:8787", Vault.ownDevice(debug = false, flavor = "phone")) }
    }

    @Test
    fun `abre pastas arquivos links e nomes compridos`() {
        val long = "usr/" + "pasta-comprida/".repeat(9) + "nome.txt"
        val pax = "path=$long-pax\n".let { "${it.length + 4} $it" }
        val root = open(
            Packer().add("usr/", kind = '5').add("usr/programa", "oi", mode = "0000755").add("usr/atalho", kind = '2', link = "programa").add("usr/duro", kind = '1', link = "usr/programa")
                .add("././@LongLink", long + "\u0000", kind = 'L').add("usr/cortado", "longo").add("PaxHeaders/x", pax, kind = 'x').add("usr/cortado2", "pax").add("dev/null", "nada").done(),
        )
        assertEquals("oi", File(root, "usr/programa").readText())
        assertTrue(File(root, "usr/programa").canExecute())
        assertEquals("programa", Files.readSymbolicLink(File(root, "usr/atalho").toPath()).toString())
        assertEquals("oi", File(root, "usr/duro").readText())
        assertFalse(Files.isSymbolicLink(File(root, "usr/duro").toPath()))
        assertEquals("longo", File(root, long).readText())
        assertEquals("pax", File(root, "$long-pax").readText())
        assertFalse(File(root, "dev/null").exists())
    }

    @Test
    fun `nao escreve fora da caixa e acusa arquivo cortado`() {
        assertThrows(IOException::class.java) { open(Packer().add("../fora", "x").done()) }
        assertFalse(File(folder.root, "fora").exists())
        assertThrows(EOFException::class.java) { open(Packer().add("usr/a", "conteúdo").done().copyOf(600)) }
    }

    @Test
    fun `um app mais novo so troca a parte do OTG`() {
        val root = open(Packer().add("usr/bin/otg", "velho").add("usr/bin/meu", "da pessoa").done())
        open(Packer().add("usr/bin/otg", "novo").add("usr/bin/meu", "de fábrica").done()) { it == "usr/bin/otg" }
        assertEquals("novo", File(root, "usr/bin/otg").readText())
        assertEquals("da pessoa", File(root, "usr/bin/meu").readText())
    }

    @Test
    fun `compara versoes por numero`() {
        assertTrue(ServerActivity.isNewer("1.10.0", "1.9.9"))
        assertFalse(ServerActivity.isNewer("0.22.0", "0.22.0"))
        assertFalse(ServerActivity.isNewer("0.22.0", "0.23.0"))
    }
}
